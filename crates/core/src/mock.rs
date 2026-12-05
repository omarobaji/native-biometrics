//! A scriptable authenticator for tests on any OS (feature `mock`).

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use crate::authenticator::{
    Authenticator, AvailabilityCallback, PendingVerification, VerifyCallback,
};
use crate::completion::Completion;
use crate::types::{Availability, CoreError, Outcome, Verification, VerifyRequest};

/// What the mock answers next.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MockScript {
    /// Answer to `availability()`.
    pub availability: Result<Availability, CoreError>,
    /// Answer to `verify()`, delivered after `delay`.
    pub verify: Result<Outcome, CoreError>,
    /// Simulated time the user takes at the sensor.
    pub delay: Duration,
}

impl Default for MockScript {
    fn default() -> Self {
        Self {
            availability: Ok(Availability::Available),
            verify: Ok(Outcome::Verified),
            delay: Duration::ZERO,
        }
    }
}

/// Answers from a [`MockScript`] that tests can change at any time.
#[derive(Debug, Default, Clone)]
pub struct MockAuthenticator {
    script: Arc<Mutex<MockScript>>,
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

    fn script(&self) -> MockScript {
        self.script
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

impl Authenticator for MockAuthenticator {
    fn availability(&self, done: AvailabilityCallback) {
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
        });

        if script.delay.is_zero() {
            completion.complete(result);
            return PendingVerification::finished();
        }

        let worker = completion.clone();
        std::thread::spawn(move || {
            std::thread::sleep(script.delay);
            worker.complete(result);
        });
        PendingVerification::new(move || completion.complete(Err(CoreError::Canceled)))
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
        });
        mock.set_script(MockScript {
            verify: Err(err.clone()),
            ..MockScript::default()
        });
        let (_pending, rx) = verify_blocking(&mock, request(None));
        assert_eq!(rx.recv().unwrap(), Err(err));
    }
}
