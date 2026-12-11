//! Windows Hello through WinRT `UserConsentVerifier`.
//!
//! - Owned prompts use `IUserConsentVerifierInterop::RequestVerificationForWindowAsync`,
//!   as Microsoft documents for desktop (non-UWP) apps (decision 0008).
//! - Every WinRT call runs on one dedicated thread initialised for the
//!   multithreaded apartment. Electron's main thread is a single-threaded
//!   apartment owned by Chromium; NodeRT called `CoInitializeEx(MTA)` there and
//!   ignored the failure. We never touch the caller's thread apartment.
//! - Completion arrives on a WinRT thread-pool thread through `IAsyncOperation::when`
//!   and is delivered exactly once (`Completion`), whatever races with it.
//! - Windows ignores `Cancel()` on this operation: after a timeout or abort the
//!   dialog stays until the user closes it. A new prompt in that time resolves
//!   `PromptStillOpen` instead of stacking a second dialog (decision 0018).
//!
//! - No panic unwinds into Windows or ends the WinRT thread: each job and each
//!   completion handler runs inside `catch_unwind`, and a caught panic answers
//!   with an internal error instead.
//!
//! Written from Microsoft's documentation and the `windows` crate API only (decision 0009).

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use windows::Foundation::IAsyncOperation;
use windows::Security::Credentials::UI::{
    UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
};
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
use windows::core::{HSTRING, factory};

use super::hresult::interop_unavailable;
use super::window::{
    PreparedWindow, is_foreground, owner_has_hello_dialog, prepare_owner_window, to_hwnd,
};
use super::winrt_thread::{Job, run_on_winrt_thread};
use crate::authenticator::{
    Authenticator, AvailabilityCallback, PendingVerification, VerifyCallback,
};
use crate::completion::Completion;
use crate::types::{
    Availability, AvailabilityReport, BiometryKind, CoreError, OsError, Outcome, OutcomeDetails,
    Policy, Verification, VerifyRequest, WindowHandle,
};

type VerifyOperation = IAsyncOperation<UserConsentVerificationResult>;

/// Verifications started with Windows that Windows has not completed yet.
/// The caller can already have its answer (timeout, abort): Windows ignores
/// `Cancel()` and keeps the dialog open until the user closes it (decision 0018).
static OS_PROMPTS_OPEN: AtomicUsize = AtomicUsize::new(0);

/// The Windows Hello authenticator. Cheap to create; the WinRT thread starts on first use.
#[derive(Debug, Default, Clone, Copy)]
pub struct WindowsAuthenticator;

impl WindowsAuthenticator {
    /// Creates the authenticator. Does not touch the OS.
    #[must_use]
    pub const fn new() -> Self {
        Self
    }
}

impl Authenticator for WindowsAuthenticator {
    fn availability(&self, _policy: &Policy, done: AvailabilityCallback) {
        // Windows Hello always offers the PIN: a biometrics-only policy cannot be
        // honoured, which the report says (`biometrics_only_supported: false`).
        let completion = Completion::new(done);
        let job_completion = completion.clone();
        let job: Job = Box::new(move || {
            or_job_failed(&job_completion, || {
                let started = UserConsentVerifier::CheckAvailabilityAsync().and_then(|op| {
                    let on_done = job_completion.clone();
                    op.when(move |result| {
                        or_job_failed(&on_done, || {
                            on_done.complete(
                                result
                                    .map_err(os_error)
                                    .and_then(map_availability)
                                    .map(windows_report),
                            );
                        });
                    })
                });
                if let Err(e) = started {
                    job_completion.complete(Err(os_error(e)));
                }
            });
        });
        if let Err(e) = run_on_winrt_thread(job) {
            completion.complete(Err(e));
        }
    }

    fn verify(&self, request: VerifyRequest, done: VerifyCallback) -> PendingVerification {
        // Window checks are plain Win32 calls; they are safe on any thread.
        let (owner_window, window_restored) = match request.owner {
            None => (None, false),
            Some(handle) => match prepare_owner_window(handle, request.if_hidden) {
                Ok(PreparedWindow::Owned { restored }) => (Some(handle), restored),
                Ok(PreparedWindow::Unowned) => (None, false),
                Err(problem) => {
                    done(Err(CoreError::WindowUnavailable(problem)));
                    return PendingVerification::finished();
                }
            },
        };
        let completion = Completion::new(done);
        let canceled = Arc::new(AtomicBool::new(false));
        let running: Arc<Mutex<Option<VerifyOperation>>> = Arc::new(Mutex::new(None));

        let job = VerifyJob {
            completion: completion.clone(),
            canceled: Arc::clone(&canceled),
            running: Arc::clone(&running),
            message: request.message,
            owner: owner_window.map(WindowHandle::raw),
            window_restored,
        };
        let on_panic = completion.clone();
        let started = run_on_winrt_thread(Box::new(move || {
            or_job_failed(&on_panic, || run_verify_job(job));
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
            // Answer the caller now: Windows ignores the cancel below and keeps
            // its dialog until the user closes it (decision 0018).
            let delivered = completion.complete(Err(CoreError::Canceled));
            let running = Arc::clone(&running);
            // Ask Windows to cancel anyway (documented contract; ignored today).
            // Runs on the WinRT thread like every WinRT call.
            let _ = run_on_winrt_thread(Box::new(move || {
                if let Some(op) = running
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .take()
                {
                    let _ = op.Cancel();
                }
            }));
            delivered
        })
    }
}

/// Runs `work`; if it panics, answers the caller with an internal error instead
/// of leaving it without an answer (or unwinding into Windows).
fn or_job_failed<T: 'static>(completion: &Completion<Result<T, CoreError>>, work: impl FnOnce()) {
    if catch_unwind(AssertUnwindSafe(work)).is_err() {
        completion.complete(Err(CoreError::Internal(
            "the Windows Hello worker failed".to_owned(),
        )));
    }
}

/// Everything the WinRT thread needs to run one verification.
struct VerifyJob {
    completion: Completion<Result<Verification, CoreError>>,
    canceled: Arc<AtomicBool>,
    running: Arc<Mutex<Option<VerifyOperation>>>,
    message: String,
    owner: Option<isize>,
    window_restored: bool,
}

/// Runs on the WinRT thread: refuses to stack a second dialog, starts the
/// prompt and delivers its result once.
fn run_verify_job(job: VerifyJob) {
    let VerifyJob {
        completion,
        canceled,
        running,
        message,
        owner,
        window_restored,
    } = job;
    // Canceled before the job ran: never show the dialog.
    if canceled.load(Ordering::SeqCst) {
        return;
    }
    // No dialog is shown, so "behind" does not apply: the open old dialog is
    // usually what holds the foreground (device check M17, 2026-12-07).
    if earlier_dialog_open(owner) {
        completion.complete(Ok(Verification {
            outcome: Outcome::PromptStillOpen,
            owned: owner.is_some(),
            window_restored,
            owner_in_background: false,
            details: OutcomeDetails::default(),
        }));
        return;
    }
    // Windows does not let a background app take the foreground; the owned
    // dialog then opens behind the active window (DEVICE-TESTING E3).
    let owner_in_background = owner.is_some_and(|raw| !is_foreground(raw));
    let answer = move |outcome: Outcome, owned: bool| Verification {
        outcome,
        owned,
        window_restored,
        owner_in_background,
        details: OutcomeDetails::default(),
    };
    let (op, owned) = match start_verification(owner, &message) {
        Ok(started) => started,
        Err(e) => {
            completion.complete(Err(os_error(e)));
            return;
        }
    };
    OS_PROMPTS_OPEN.fetch_add(1, Ordering::SeqCst);
    *running.lock().unwrap_or_else(PoisonError::into_inner) = Some(op.clone());
    // cancel() may have run between the check above and storing `op`.
    if canceled.load(Ordering::SeqCst) {
        // Best effort: the caller already received `Canceled`.
        let _ = op.Cancel();
    }
    let on_done = completion.clone();
    let registered = op.when(move |result| {
        os_prompt_closed();
        running
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        or_job_failed(&on_done, || {
            // After our own cancel the caller already has `Canceled` (delivered once).
            let delivered = if canceled.load(Ordering::SeqCst) {
                Err(CoreError::Canceled)
            } else {
                result
                    .map_err(os_error)
                    .and_then(map_outcome)
                    .map(|outcome| answer(outcome, owned))
            };
            on_done.complete(delivered);
        });
    });
    if let Err(e) = registered {
        // The handler will never run, so it cannot count this one as closed.
        os_prompt_closed();
        completion.complete(Err(os_error(e)));
    }
}

/// Starts the owned (interop) or unowned prompt; returns the operation and
/// whether it is owned. Must run on the WinRT thread.
///
/// Microsoft documents `IUserConsentVerifierInterop` from Windows build 22000
/// (Windows 11). Where it is missing (Windows 10), the prompt falls back to the
/// unowned API instead of failing; the caller sees `owned: false` and logs it.
fn start_verification(
    owner: Option<isize>,
    message: &str,
) -> windows::core::Result<(VerifyOperation, bool)> {
    let message = HSTRING::from(message);
    if let Some(raw) = owner {
        match factory::<UserConsentVerifier, IUserConsentVerifierInterop>() {
            Ok(interop) => {
                // SAFETY: `hwnd` was validated with IsWindow just before; if the window
                // was destroyed since, the OS returns an error HRESULT, which we map.
                let started = unsafe {
                    interop.RequestVerificationForWindowAsync::<VerifyOperation>(
                        to_hwnd(raw),
                        &message,
                    )
                };
                match started {
                    Ok(op) => return Ok((op, true)),
                    Err(e) if !interop_unavailable(e.code().0) => return Err(e),
                    Err(_) => {} // fall back to unowned below
                }
            }
            Err(e) if !interop_unavailable(e.code().0) => return Err(e),
            Err(_) => {} // fall back to unowned below
        }
    }
    UserConsentVerifier::RequestVerificationAsync(&message).map(|op| (op, false))
}

/// A Windows Hello dialog from an earlier prompt is still on screen
/// (decision 0018). Call it before starting a prompt, on the thread that starts it.
pub(super) fn earlier_dialog_open(owner: Option<isize>) -> bool {
    OS_PROMPTS_OPEN.load(Ordering::SeqCst) > 0 || owner.is_some_and(owner_has_hello_dialog)
}

/// Counts a protected-key prompt as open until dropped, so `verify()` does not
/// open a second dialog over it.
pub(super) struct PromptOpen(());

impl PromptOpen {
    pub(super) fn new() -> Self {
        OS_PROMPTS_OPEN.fetch_add(1, Ordering::SeqCst);
        Self(())
    }
}

impl Drop for PromptOpen {
    fn drop(&mut self) {
        os_prompt_closed();
    }
}

/// Windows completed (or will never complete) one verification.
fn os_prompt_closed() {
    // Saturating: a stray extra call must not wrap the count. A plain
    // compare-exchange loop (`fetch_update` is deprecated from Rust 1.100 and
    // its replacement `try_update` is newer than our minimum Rust, 1.88).
    let mut current = OS_PROMPTS_OPEN.load(Ordering::SeqCst);
    while current > 0 {
        match OS_PROMPTS_OPEN.compare_exchange_weak(
            current,
            current - 1,
            Ordering::SeqCst,
            Ordering::SeqCst,
        ) {
            Ok(_) => return,
            Err(actual) => current = actual,
        }
    }
}

// Takes the error by value so it can be used as `map_err(os_error)`.
#[allow(clippy::needless_pass_by_value)]
pub(super) fn os_error(e: windows::core::Error) -> CoreError {
    CoreError::Os(OsError {
        code: e.code().0,
        message: e.message(),
        domain: None,
    })
}

/// Windows answers availability only; the rest of the report is fixed.
fn windows_report(availability: Availability) -> AvailabilityReport {
    AvailabilityReport {
        availability,
        biometry: if availability == Availability::Available {
            BiometryKind::WindowsHello
        } else {
            BiometryKind::None
        },
        biometrics_only_supported: false,
        sub_reason: None,
        locked_out: false,
    }
}

fn map_availability(value: UserConsentVerifierAvailability) -> Result<Availability, CoreError> {
    match value.0 {
        0 => Ok(Availability::Available),
        1 => Ok(Availability::DeviceNotPresent),
        2 => Ok(Availability::NotConfigured),
        3 => Ok(Availability::DisabledByPolicy),
        4 => Ok(Availability::DeviceBusy),
        other => Err(CoreError::Internal(format!(
            "Windows returned an unknown UserConsentVerifierAvailability value: {other}"
        ))),
    }
}

fn map_outcome(value: UserConsentVerificationResult) -> Result<Outcome, CoreError> {
    match value.0 {
        0 => Ok(Outcome::Verified),
        1 => Ok(Outcome::DeviceNotPresent),
        2 => Ok(Outcome::NotConfigured),
        3 => Ok(Outcome::DisabledByPolicy),
        4 => Ok(Outcome::DeviceBusy),
        5 => Ok(Outcome::RetriesExhausted),
        6 => Ok(Outcome::Canceled),
        other => Err(CoreError::Internal(format!(
            "Windows returned an unknown UserConsentVerificationResult value: {other}"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use super::*;

    #[test]
    fn maps_every_documented_verification_result() {
        let expected = [
            Outcome::Verified,
            Outcome::DeviceNotPresent,
            Outcome::NotConfigured,
            Outcome::DisabledByPolicy,
            Outcome::DeviceBusy,
            Outcome::RetriesExhausted,
            Outcome::Canceled,
        ];
        for (value, outcome) in (0..).zip(expected) {
            assert_eq!(
                map_outcome(UserConsentVerificationResult(value)),
                Ok(outcome)
            );
        }
        assert!(matches!(
            map_outcome(UserConsentVerificationResult(99)),
            Err(CoreError::Internal(_))
        ));
    }

    #[test]
    fn maps_every_documented_availability() {
        assert_eq!(
            map_availability(UserConsentVerifierAvailability(0)),
            Ok(Availability::Available)
        );
        assert_eq!(
            map_availability(UserConsentVerifierAvailability(2)),
            Ok(Availability::NotConfigured)
        );
        assert!(map_availability(UserConsentVerifierAvailability(7)).is_err());
    }

    #[test]
    fn a_panic_answers_the_caller_with_an_internal_error() {
        let (tx, rx) = mpsc::channel();
        let completion = Completion::new(move |result: Result<(), CoreError>| {
            tx.send(result).unwrap();
        });
        or_job_failed(&completion, || panic!("a bug in one prompt"));
        assert!(matches!(rx.try_recv(), Ok(Err(CoreError::Internal(_)))));
    }

    #[test]
    fn closing_more_prompts_than_opened_does_not_wrap() {
        os_prompt_closed();
        assert_eq!(OS_PROMPTS_OPEN.load(Ordering::SeqCst), 0);
    }

    /// Real Windows Hello. Run by hand: `cargo test -p native-biometrics-core -- --ignored`.
    #[test]
    #[ignore = "needs a Windows machine with Windows Hello set up"]
    fn device_availability_answers() {
        let (tx, rx) = mpsc::channel();
        WindowsAuthenticator::new()
            .availability(&Policy::default(), Box::new(move |r| tx.send(r).unwrap()));
        let result = rx.recv_timeout(std::time::Duration::from_secs(10)).unwrap();
        println!("availability: {result:?}");
        assert!(result.is_ok());
    }
}
