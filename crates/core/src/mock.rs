//! A scriptable authenticator for tests on any OS (feature `mock`).

use std::collections::HashSet;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError, mpsc};
use std::time::Duration;

use crate::authenticator::{
    Authenticator, AvailabilityCallback, PendingVerification, VerifyCallback,
};
use crate::completion::Completion;
use crate::protected_key::{
    KeyAnswer, KeyCallback, KeyName, KeyOperation, KeyRefusal, KeyRequest, KeySecret, KeyStore,
};
use crate::types::{
    Availability, AvailabilityReport, CoreError, Outcome, OutcomeDetails, Policy, Verification,
    VerifyRequest,
};

/// What the mock answers next.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MockScript {
    /// Answer to `availability()`: a full report, so tests can script the
    /// macOS fields (biometry, sub-reason, lockout).
    pub availability: Result<AvailabilityReport, CoreError>,
    /// Answer to `verify()`, delivered after `delay`.
    pub verify: Result<Outcome, CoreError>,
    /// Details delivered with a `verify` outcome (fallback button, system
    /// cancel, lockout, sub-reason). Ignored when `verify` is an error.
    pub details: OutcomeDetails,
    /// Simulated time the user takes at the sensor.
    pub delay: Duration,
}

impl Default for MockScript {
    fn default() -> Self {
        Self {
            availability: Ok(AvailabilityReport::basic(Availability::Available)),
            verify: Ok(Outcome::Verified),
            details: OutcomeDetails::default(),
            delay: Duration::ZERO,
        }
    }
}

/// Answers from a [`MockScript`] that tests can change at any time.
#[derive(Debug, Default, Clone)]
pub struct MockAuthenticator {
    script: Arc<Mutex<MockScript>>,
    workers: Arc<AtomicUsize>,
}

/// Counts a running worker thread; decrements when the thread ends, even by panic.
struct WorkerGuard(Arc<AtomicUsize>);

impl Drop for WorkerGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

impl MockAuthenticator {
    /// A mock that answers `Available` and `Verified` immediately.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Replaces the script for subsequent calls.
    pub fn set_script(&self, script: MockScript) {
        *self.script.lock().unwrap_or_else(PoisonError::into_inner) = script;
    }

    /// Number of simulated-delay worker threads still running. Tests use it to
    /// assert that nothing is left behind after a result, a cancel or a drop.
    #[must_use]
    pub fn active_workers(&self) -> usize {
        self.workers.load(Ordering::SeqCst)
    }

    fn script(&self) -> MockScript {
        self.script
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

impl Authenticator for MockAuthenticator {
    fn availability(&self, _policy: &Policy, done: AvailabilityCallback) {
        done(self.script().availability);
    }

    fn verify(&self, request: VerifyRequest, done: VerifyCallback) -> PendingVerification {
        let script = self.script();
        let owned = request.owner.is_some();
        let completion = Completion::new(done);
        let result = script.verify.map(|outcome| Verification {
            outcome,
            owned,
            window_restored: false,
            owner_in_background: false,
            details: script.details,
        });

        if script.delay.is_zero() {
            completion.complete(result);
            return PendingVerification::finished();
        }

        let worker = completion.clone();
        let (wake, asleep) = mpsc::channel::<()>();
        let wake = Mutex::new(wake);
        self.workers.fetch_add(1, Ordering::SeqCst);
        let guard = WorkerGuard(Arc::clone(&self.workers));
        std::thread::spawn(move || {
            let _guard = guard;
            // A cancel wakes the worker at once. Dropping the handle without
            // canceling does not cancel: the worker still waits out the delay.
            let started = std::time::Instant::now();
            match asleep.recv_timeout(script.delay) {
                Ok(()) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    worker.complete(result);
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    std::thread::sleep(script.delay.saturating_sub(started.elapsed()));
                    worker.complete(result);
                }
            }
        });
        PendingVerification::new(move || {
            let canceled = completion.complete(Err(CoreError::Canceled));
            if canceled {
                // The worker may already be gone; that is fine.
                let _ = wake.lock().unwrap_or_else(PoisonError::into_inner).send(());
            }
            canceled
        })
    }
}

/// Protected keys in memory, for tests: never prompts, and every key is the same
/// fixed bytes, so it protects nothing.
#[derive(Debug, Default, Clone)]
pub struct MockKeyStore {
    names: Arc<Mutex<HashSet<KeyName>>>,
}

impl MockKeyStore {
    /// The bytes every mock key unlocks to.
    pub const KEY: [u8; 32] = [7; 32];
}

impl KeyStore for MockKeyStore {
    fn run(&self, request: KeyRequest, done: KeyCallback) -> PendingVerification {
        let answer = {
            let mut names = self.names.lock().unwrap_or_else(PoisonError::into_inner);
            match request.operation {
                KeyOperation::Check => KeyAnswer::Done,
                KeyOperation::Exists(name) => KeyAnswer::Exists(names.contains(&name)),
                KeyOperation::Create(name) if names.insert(name.clone()) => KeyAnswer::Done,
                KeyOperation::Create(_) => KeyAnswer::Refused(KeyRefusal::AlreadyExists),
                KeyOperation::Unlock(name) if names.contains(&name) => {
                    KeyAnswer::Unlocked(KeySecret::new(Self::KEY))
                }
                KeyOperation::Unlock(_) => KeyAnswer::Refused(KeyRefusal::NotFound),
                KeyOperation::Delete(name) => {
                    names.remove(&name);
                    KeyAnswer::Done
                }
            }
        };
        done(Ok(answer));
        PendingVerification::finished()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{HiddenWindowPolicy, OsError, WindowHandle};
    use std::sync::mpsc;

    fn request(owner: Option<isize>) -> VerifyRequest {
        VerifyRequest {
            owner: owner.and_then(WindowHandle::new),
            message: "Unlock your workspace".into(),
            if_hidden: HiddenWindowPolicy::Restore,
            policy: Policy::default(),
        }
    }

    fn verify_blocking(
        mock: &MockAuthenticator,
        req: VerifyRequest,
    ) -> (
        PendingVerification,
        mpsc::Receiver<Result<Verification, CoreError>>,
    ) {
        let (tx, rx) = mpsc::channel();
        let pending = mock.verify(
            req,
            Box::new(move |r| {
                tx.send(r).unwrap();
            }),
        );
        (pending, rx)
    }

    #[test]
    fn immediate_verified_reports_ownership() {
        let mock = MockAuthenticator::new();
        let (pending, rx) = verify_blocking(&mock, request(Some(42)));
        let v = rx.recv().unwrap().unwrap();
        assert_eq!(v.outcome, Outcome::Verified);
        assert!(v.owned);
        assert!(!pending.cancel(), "already finished");
    }

    #[test]
    fn cancel_before_completion_delivers_canceled_once() {
        let mock = MockAuthenticator::new();
        mock.set_script(MockScript {
            delay: Duration::from_millis(200),
            ..MockScript::default()
        });
        let (pending, rx) = verify_blocking(&mock, request(None));
        assert!(pending.cancel());
        assert!(!pending.cancel(), "second cancel is a no-op");
        assert_eq!(rx.recv().unwrap(), Err(CoreError::Canceled));
        // The late "verified" from the worker thread must not arrive.
        assert!(rx.recv_timeout(Duration::from_millis(400)).is_err());
    }

    #[test]
    fn cancel_after_completion_returns_false() {
        let mock = MockAuthenticator::new();
        mock.set_script(MockScript {
            delay: Duration::from_millis(10),
            ..MockScript::default()
        });
        let (pending, rx) = verify_blocking(&mock, request(None));
        assert!(rx.recv().unwrap().is_ok());
        assert!(!pending.cancel());
    }

    #[test]
    fn scripted_os_error_passes_through() {
        let mock = MockAuthenticator::new();
        let err = CoreError::Os(OsError {
            code: 0x8007_0005_u32.cast_signed(),
            message: "Access is denied.".into(),
            domain: None,
        });
        mock.set_script(MockScript {
            verify: Err(err.clone()),
            ..MockScript::default()
        });
        let (_pending, rx) = verify_blocking(&mock, request(None));
        assert_eq!(rx.recv().unwrap(), Err(err));
    }

    fn wait_for_no_workers(mock: &MockAuthenticator) {
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while mock.active_workers() > 0 {
            assert!(
                std::time::Instant::now() < deadline,
                "worker thread still running"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn slow(mock: &MockAuthenticator, ms: u64) {
        mock.set_script(MockScript {
            delay: Duration::from_millis(ms),
            ..MockScript::default()
        });
    }

    #[test]
    fn dropping_the_authenticator_handle_mid_flight_still_delivers_one_result_and_releases_the_thread()
     {
        // The mock has no `Drop` of its own: this proves a dropped handle neither
        // loses nor duplicates the in-flight result, and the worker ends.
        let mock = MockAuthenticator::new();
        let probe = mock.clone();
        slow(&mock, 500);
        let (pending, rx) = verify_blocking(&mock, request(None));
        assert_eq!(probe.active_workers(), 1);
        drop(mock);
        drop(pending);
        assert!(rx.recv().unwrap().is_ok(), "exactly one terminal result");
        assert!(
            rx.recv_timeout(Duration::from_millis(150)).is_err(),
            "no second result"
        );
        wait_for_no_workers(&probe);
    }

    #[test]
    fn cancel_releases_the_worker_without_waiting_out_the_delay() {
        let mock = MockAuthenticator::new();
        slow(&mock, 60_000);
        let (pending, rx) = verify_blocking(&mock, request(None));
        assert_eq!(mock.active_workers(), 1);
        assert!(pending.cancel());
        assert_eq!(rx.recv().unwrap(), Err(CoreError::Canceled));
        wait_for_no_workers(&mock);
        assert!(rx.try_recv().is_err(), "no second result");
    }

    #[test]
    fn many_in_flight_requests_each_deliver_once_and_leave_no_threads() {
        let mock = MockAuthenticator::new();
        slow(&mock, 2_000);
        let runs: Vec<_> = (0..8)
            .map(|_| verify_blocking(&mock, request(None)))
            .collect();
        assert_eq!(mock.active_workers(), 8);
        let probe = mock.clone();
        drop(mock);
        // Cancel the even ones right away (well before the delay), then let the odd ones finish.
        let (even, odd): (Vec<_>, Vec<_>) =
            runs.into_iter().enumerate().partition(|(i, _)| i % 2 == 0);
        for (_, (pending, rx)) in &even {
            assert!(pending.cancel());
            assert_eq!(rx.recv().unwrap(), Err(CoreError::Canceled));
        }
        for (_, (_, rx)) in &odd {
            assert!(rx.recv().unwrap().is_ok());
        }
        for (_, (_, rx)) in even.iter().chain(odd.iter()) {
            assert!(rx.recv_timeout(Duration::from_millis(50)).is_err());
        }
        wait_for_no_workers(&probe);
    }

    #[test]
    fn scripts_macos_reports_and_details() {
        // A Mac whose Touch ID is locked: the password still works.
        let mock = MockAuthenticator::new();
        let report = AvailabilityReport {
            availability: Availability::Available,
            biometry: crate::BiometryKind::None,
            biometrics_only_supported: true,
            sub_reason: None,
            locked_out: true,
        };
        let details = OutcomeDetails {
            user_fallback: true,
            ..OutcomeDetails::default()
        };
        mock.set_script(MockScript {
            availability: Ok(report),
            verify: Ok(Outcome::Canceled),
            details,
            ..MockScript::default()
        });
        let (tx, rx) = mpsc::channel();
        mock.availability(
            &Policy::default(),
            Box::new(move |r| {
                let _ = tx.send(r);
            }),
        );
        assert_eq!(rx.recv().unwrap(), Ok(report));
        let (_pending, rx) = verify_blocking(&mock, request(None));
        let answer = rx.recv().unwrap().unwrap();
        assert_eq!(answer.outcome, Outcome::Canceled);
        assert_eq!(answer.details, details);
    }
}
