//! The macOS authenticator: Touch ID (or the Mac password) through
//! LocalAuthentication's `LAContext`.
//!
//! # Threading (ARCHITECTURE.md §6)
//!
//! Every `LAContext` call runs on the LocalAuthentication thread
//! ([`run_on_la_thread`]), and every context lives and dies there: the open
//! ones sit in a thread-local table keyed by a request id. The bindings don't
//! mark `LAContext` as `Send`, and Apple doesn't document it as thread-safe,
//! so no context ever crosses a thread. The caller's thread (Electron's main
//! thread, a Node.js worker) is never blocked.
//!
//! # Replies
//!
//! LocalAuthentication answers on one of its own queues. The reply block maps
//! the answer with [`verify_answer`] (pure, tested on every OS), delivers it exactly once
//! ([`Completion`]) and then posts a job that drops the context on the
//! LocalAuthentication thread. Nothing in the block can unwind into
//! Objective-C: its body runs inside `catch_unwind`, and a caught panic
//! answers with an internal error instead.
//!
//! # Cancel, timeout and abort
//!
//! [`PendingVerification::cancel`] answers the caller with
//! [`CoreError::Canceled`] at once, then posts `invalidate()` to the
//! LocalAuthentication thread. Jobs run in the order sent, so the invalidate
//! always runs after the job that started the prompt: there is no window in
//! which a cancel can miss a prompt that is about to open. Unlike Windows,
//! `invalidate()` really closes the dialog (spike S1.14: the reply, `appCancel`,
//! came 11 ms later and is dropped), so macOS never needs `PromptStillOpen`.
//!
//! # The owner window (ARCHITECTURE.md §11)
//!
//! LocalAuthentication has no owner-window parameter: macOS places the dialog
//! itself, centred on screen (spike S2.1). `request.owner` and
//! `request.if_hidden` are ignored, and every answer says `owned: false`. The
//! Electron helper still restores and shows the app window before prompting.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::Bool;
use objc2_foundation::{NSError, NSString};
use objc2_local_authentication::{LABiometryType, LAContext, LAPolicy};

use super::input::check_request;
use super::la_thread::{Job, run_on_la_thread};
use super::laerror::{LaError, availability_report, verify_answer};
use crate::authenticator::{
    Authenticator, AvailabilityCallback, PendingVerification, VerifyCallback,
};
use crate::completion::Completion;
use crate::types::{AvailabilityReport, CoreError, Policy, Verification, VerifyRequest};

/// Ids for open prompts, unique for the life of the process.
static NEXT_REQUEST: AtomicU64 = AtomicU64::new(1);

thread_local! {
    /// Contexts of prompts that are open, keyed by request id. Touched only by
    /// jobs on the LocalAuthentication thread.
    static OPEN: RefCell<BTreeMap<u64, Retained<LAContext>>> = const { RefCell::new(BTreeMap::new()) };
}

/// The Touch ID authenticator. Cheap to create; the LocalAuthentication
/// thread starts on first use.
#[derive(Debug, Default, Clone, Copy)]
pub struct MacAuthenticator;

impl MacAuthenticator {
    /// Creates the authenticator. Does not touch the OS.
    #[must_use]
    pub const fn new() -> Self {
        Self
    }
}

impl Authenticator for MacAuthenticator {
    fn availability(&self, policy: &Policy, done: AvailabilityCallback) {
        let completion = Completion::new(done);
        let job_completion = completion.clone();
        let allow_device_password = policy.allow_device_password;
        let job: Job = Box::new(move || {
            let report = catch_unwind(|| check_availability(allow_device_password))
                .unwrap_or_else(|_| Err(job_failed()));
            job_completion.complete(report);
        });
        if let Err(e) = run_on_la_thread(job) {
            completion.complete(Err(e));
        }
    }

    fn verify(&self, request: VerifyRequest, done: VerifyCallback) -> PendingVerification {
        // Checked before any Objective-C call (input.rs).
        if let Err(e) = check_request(&request.message, &request.policy) {
            done(Err(e));
            return PendingVerification::finished();
        }
        let completion = Completion::new(done);
        let canceled = Arc::new(AtomicBool::new(false));
        let id = NEXT_REQUEST.fetch_add(1, Ordering::Relaxed);

        let job = VerifyJob {
            id,
            completion: completion.clone(),
            canceled: Arc::clone(&canceled),
            reason: request.message,
            policy: request.policy,
        };
        let on_panic = completion.clone();
        let started = run_on_la_thread(Box::new(move || {
            // Answer the caller even if opening the prompt failed in Rust.
            if catch_unwind(AssertUnwindSafe(|| run_verify_job(job))).is_err() {
                on_panic.complete(Err(job_failed()));
            }
        }));
        if let Err(e) = started {
            completion.complete(Err(e));
            return PendingVerification::finished();
        }

        PendingVerification::new(move || {
            if !completion.is_pending() {
                return false;
            }
            canceled.store(true, Ordering::SeqCst);
            let delivered = completion.complete(Err(CoreError::Canceled));
            // Closes the dialog. Queued after the job that opened it.
            let _ = run_on_la_thread(Box::new(move || {
                if let Some(context) = take_open(id) {
                    // SAFETY: on the LocalAuthentication thread, which created
                    // this context; invalidate() may be called at any time.
                    unsafe { context.invalidate() };
                }
            }));
            delivered
        })
    }
}

/// The answer when a job on the LocalAuthentication thread panicked: the
/// thread survives (`la_thread.rs`), and the caller still gets an answer.
fn job_failed() -> CoreError {
    CoreError::Internal("the Touch ID worker failed".to_owned())
}

/// Runs on the LocalAuthentication thread. The biometrics-only policy is
/// checked first, whatever the requested policy, because `biometryType` is only
/// set after that check; [`availability_report`] decides from both answers.
fn check_availability(allow_device_password: bool) -> Result<AvailabilityReport, CoreError> {
    // SAFETY: a new context, used only on this thread and dropped here.
    let context = unsafe { LAContext::new() };
    // SAFETY: a documented policy value on the thread that owns the context.
    let biometrics = unsafe {
        context.canEvaluatePolicy_error(LAPolicy::DeviceOwnerAuthenticationWithBiometrics)
    }
    .map_err(|error| la_error(&error));
    // SAFETY: as above; valid once canEvaluatePolicy has run.
    let touch_id = unsafe { context.biometryType() } == LABiometryType::TouchID;
    let device_owner = allow_device_password.then(|| {
        // SAFETY: as above.
        unsafe { context.canEvaluatePolicy_error(LAPolicy::DeviceOwnerAuthentication) }
            .map_err(|error| la_error(&error))
    });
    availability_report(biometrics, touch_id, device_owner)
}

/// Everything the LocalAuthentication thread needs to run one verification.
struct VerifyJob {
    id: u64,
    completion: Completion<Result<Verification, CoreError>>,
    canceled: Arc<AtomicBool>,
    reason: String,
    policy: Policy,
}

/// Runs on the LocalAuthentication thread: opens the dialog. The reply block
/// delivers the answer.
fn run_verify_job(job: VerifyJob) {
    let VerifyJob {
        id,
        completion,
        canceled,
        reason,
        policy,
    } = job;
    // Canceled before the job ran: never show the dialog.
    if canceled.load(Ordering::SeqCst) {
        return;
    }
    // SAFETY: a new context, used only on this thread.
    let context = unsafe { LAContext::new() };
    if let Some(title) = &policy.fallback_title {
        // SAFETY: a valid NSString on the owning thread. An empty title hides
        // the fallback button (documented; spike S1.11).
        unsafe { context.setLocalizedFallbackTitle(Some(&NSString::from_str(title))) };
    }
    if let Some(title) = &policy.cancel_title {
        // SAFETY: a valid NSString on the owning thread.
        unsafe { context.setLocalizedCancelTitle(Some(&NSString::from_str(title))) };
    }
    let la_policy = if policy.allow_device_password {
        LAPolicy::DeviceOwnerAuthentication
    } else {
        LAPolicy::DeviceOwnerAuthenticationWithBiometrics
    };

    let on_reply = completion.clone();
    let reply = RcBlock::new(move |success: Bool, error: *mut NSError| {
        // Runs on a LocalAuthentication queue; must not unwind into Objective-C.
        let answer = catch_unwind(AssertUnwindSafe(|| {
            // SAFETY: the framework passes null or a valid NSError for the
            // duration of this call.
            let error = unsafe { error.as_ref() }.map(la_error);
            verify_answer(success.as_bool(), error)
        }))
        .unwrap_or_else(|_| {
            Err(CoreError::Internal(
                "the Touch ID reply handler failed".to_owned(),
            ))
        });
        // After our own cancel the caller already has `Canceled`; this
        // late `appCancel` is dropped by the completion.
        let _ = catch_unwind(AssertUnwindSafe(|| on_reply.complete(answer)));
        // Drop the context on the thread that created it.
        let _ = run_on_la_thread(Box::new(move || drop(take_open(id))));
    });

    let reason = NSString::from_str(&reason);
    OPEN.with(|open| open.borrow_mut().insert(id, context.clone()));
    // SAFETY: a reason and titles checked by check_request (input.rs),
    // a documented policy, and a block with the documented signature; the
    // framework copies the block, and the context stays alive in OPEN until
    // the reply has been handled.
    unsafe { context.evaluatePolicy_localizedReason_reply(la_policy, &reason, &reply) };
}

/// Removes an open context from the table. On the LocalAuthentication thread.
fn take_open(id: u64) -> Option<Retained<LAContext>> {
    OPEN.with(|open| open.borrow_mut().remove(&id))
}

/// Copies the parts of an `NSError` the package keeps, so no Objective-C
/// object outlives the call that produced it.
fn la_error(error: &NSError) -> LaError {
    LaError {
        domain: error.domain().to_string(),
        code: i64::try_from(error.code()).unwrap_or(i64::MIN),
        message: error.localizedDescription().to_string(),
    }
}

#[cfg(test)]
mod tests {
    //! Device tests: they show a real Touch ID dialog, so they are ignored by
    //! default. Run on a Mac with Touch ID set up, one at a time:
    //! `cargo test -p native-biometrics-core -- --ignored --test-threads=1 device_`
    use super::*;
    use crate::types::{Availability, BiometryKind, Outcome};
    use std::sync::Mutex;
    use std::sync::mpsc;
    use std::time::Duration;

    fn request(message: &str) -> VerifyRequest {
        VerifyRequest {
            owner: None,
            message: message.to_owned(),
            if_hidden: crate::HiddenWindowPolicy::Unowned,
            policy: Policy::default(),
        }
    }

    #[test]
    #[ignore = "needs a Mac with Touch ID"]
    fn device_availability_reports_touch_id() {
        let (tx, rx) = mpsc::channel();
        MacAuthenticator::new().availability(
            &Policy::default(),
            Box::new(move |report| {
                let _ = tx.send(report);
            }),
        );
        let report = rx.recv_timeout(Duration::from_secs(10)).unwrap().unwrap();
        assert_eq!(report.availability, Availability::Available);
        assert_eq!(report.biometry, BiometryKind::TouchId);
        assert!(report.biometrics_only_supported);
    }

    #[test]
    #[ignore = "needs a Mac with Touch ID and a person: touch the sensor"]
    fn device_verify_succeeds() {
        let (tx, rx) = mpsc::channel();
        let _pending = MacAuthenticator::new().verify(
            request("run the native-biometrics device test (touch the sensor)"),
            Box::new(move |result| {
                let _ = tx.send(result);
            }),
        );
        let answer = rx.recv_timeout(Duration::from_secs(60)).unwrap().unwrap();
        assert_eq!(answer.outcome, Outcome::Verified);
        assert!(!answer.owned);
    }

    #[test]
    #[ignore = "needs a Mac with Touch ID: the dialog must close by itself"]
    fn device_cancel_closes_the_dialog_and_drops_the_late_reply() {
        let calls = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&calls);
        let pending = MacAuthenticator::new().verify(
            request("run the native-biometrics device test (do nothing)"),
            Box::new(move |result| sink.lock().unwrap().push(result)),
        );
        std::thread::sleep(Duration::from_secs(1));
        assert!(pending.cancel());
        // The appCancel reply arrives within milliseconds (S1.14); give it time.
        std::thread::sleep(Duration::from_secs(2));
        let calls = calls.lock().unwrap();
        assert_eq!(*calls, vec![Err(CoreError::Canceled)]);
        assert!(!pending.cancel());
    }

    #[test]
    fn empty_and_oversized_reasons_are_refused_without_a_prompt() {
        // Runs on any Mac, Touch ID or not: no Objective-C call is made.
        for reason in [
            String::new(),
            "x".repeat(crate::platform::macos::input::MAX_REASON_BYTES + 1),
        ] {
            let (tx, rx) = mpsc::channel();
            let pending = MacAuthenticator::new().verify(
                request(&reason),
                Box::new(move |result| {
                    let _ = tx.send(result);
                }),
            );
            let answer = rx.recv_timeout(Duration::from_secs(1)).unwrap();
            assert!(matches!(answer, Err(CoreError::Internal(_))), "{answer:?}");
            assert!(!pending.cancel());
        }
    }
}
