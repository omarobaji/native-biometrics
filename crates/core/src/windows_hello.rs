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
//! Written from Microsoft's documentation and the `windows` crate API only (decision 0009).

use std::ffi::c_void;
use std::ptr;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError, mpsc};

use windows::Foundation::IAsyncOperation;
use windows::Security::Credentials::UI::{
    UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::WinRT::{
    IUserConsentVerifierInterop, RO_INIT_MULTITHREADED, RoInitialize,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GW_ENABLEDPOPUP, GetClassNameW, GetForegroundWindow, GetWindow, IsIconic, IsWindow,
    IsWindowVisible, SW_RESTORE, SW_SHOW, SetForegroundWindow, ShowWindow,
};
use windows::core::{HSTRING, factory};

use crate::authenticator::{
    Authenticator, AvailabilityCallback, PendingVerification, VerifyCallback,
};
use crate::completion::Completion;
use crate::types::{
    Availability, CoreError, HiddenWindowPolicy, OsError, Outcome, Verification, VerifyRequest,
    WindowHandle, WindowProblem,
};

type Job = Box<dyn FnOnce() + Send + 'static>;
type VerifyOperation = IAsyncOperation<UserConsentVerificationResult>;

/// Verifications started with Windows that Windows has not completed yet.
/// The caller can already have its answer (timeout, abort): Windows ignores
/// `Cancel()` and keeps the dialog open until the user closes it (decision 0018).
static OS_PROMPTS_OPEN: AtomicUsize = AtomicUsize::new(0);

/// Window class of the Windows Hello dialog (process `CredentialUIBroker`), seen
/// on Windows 11 build 26300 (decision 0018, spike S5). Not a documented
/// contract: if Windows renames it, `owner_has_hello_dialog` finds nothing and
/// `OS_PROMPTS_OPEN` is the only guard.
const HELLO_DIALOG_CLASS: &str = "Credential Dialog Xaml Host";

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
    fn availability(&self, done: AvailabilityCallback) {
        let completion = Completion::new(done);
        let job_completion = completion.clone();
        let job: Job = Box::new(move || {
            let started = UserConsentVerifier::CheckAvailabilityAsync().and_then(|op| {
                let on_done = job_completion.clone();
                op.when(move |result| {
                    on_done.complete(result.map_err(os_error).and_then(map_availability));
                })
            });
            if let Err(e) = started {
                job_completion.complete(Err(os_error(e)));
            }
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
        if let Err(e) = run_on_winrt_thread(Box::new(move || run_verify_job(job))) {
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
    // Windows does not let a background app take the foreground; the owned
    // dialog then opens behind the active window (DEVICE-TESTING E3).
    let owner_in_background = owner.is_some_and(|raw| !is_foreground(raw));
    let answer = move |outcome: Outcome, owned: bool| Verification {
        outcome,
        owned,
        window_restored,
        owner_in_background,
    };
    if earlier_dialog_open(owner) {
        completion.complete(Ok(answer(Outcome::PromptStillOpen, owner.is_some())));
        return;
    }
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
    if let Err(e) = registered {
        // The handler will never run, so it cannot count this one as closed.
        os_prompt_closed();
        completion.complete(Err(os_error(e)));
    }
}

/// Is this window the one the user is working in right now?
fn is_foreground(raw: isize) -> bool {
    // SAFETY: GetForegroundWindow takes no arguments and only reads state.
    let foreground = unsafe { GetForegroundWindow() };
    foreground == to_hwnd(raw)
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
                    Err(e) if !interop_unavailable(e.code()) => return Err(e),
                    Err(_) => {} // fall back to unowned below
                }
            }
            Err(e) if !interop_unavailable(e.code()) => return Err(e),
            Err(_) => {} // fall back to unowned below
        }
    }
    UserConsentVerifier::RequestVerificationAsync(&message).map(|op| (op, false))
}

/// A Windows Hello dialog from an earlier verification is still on screen
/// (decision 0018). Must run on the WinRT thread, before starting a prompt.
fn earlier_dialog_open(owner: Option<isize>) -> bool {
    OS_PROMPTS_OPEN.load(Ordering::SeqCst) > 0 || owner.is_some_and(owner_has_hello_dialog)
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

/// Is a Windows Hello dialog owned by this window on screen? Covers dialogs
/// Windows has already reported as done (or that another client started) while
/// they are still visible. Safe on any thread.
fn owner_has_hello_dialog(raw: isize) -> bool {
    let hwnd = to_hwnd(raw);
    // SAFETY: GetWindow accepts any handle value and reports invalid ones as an
    // error. With no popup it returns `hwnd` itself.
    let Ok(popup) = (unsafe { GetWindow(hwnd, GW_ENABLEDPOPUP) }) else {
        return false;
    };
    // SAFETY: `popup` came from GetWindow; both calls accept any handle value.
    let (visible, class_len, class) = unsafe {
        let mut class = [0_u16; 64];
        let len = GetClassNameW(popup, &mut class);
        (IsWindowVisible(popup).as_bool(), len, class)
    };
    if popup == hwnd || !visible {
        return false;
    }
    usize::try_from(class_len)
        .ok()
        .and_then(|len| class.get(..len))
        .is_some_and(|name| String::from_utf16_lossy(name) == HELLO_DIALOG_CLASS)
}

/// HRESULTs meaning "this Windows build has no interop API", as opposed to a real failure.
fn interop_unavailable(code: windows::core::HRESULT) -> bool {
    const E_NOINTERFACE: i32 = 0x8000_4002_u32.cast_signed();
    const E_NOTIMPL: i32 = 0x8000_4001_u32.cast_signed();
    const REGDB_E_CLASSNOTREG: i32 = 0x8004_0154_u32.cast_signed();
    matches!(code.0, E_NOINTERFACE | E_NOTIMPL | REGDB_E_CLASSNOTREG)
}

enum PreparedWindow {
    Owned { restored: bool },
    Unowned,
}

/// Applies `ifWindowHidden` (decision 0008, scenarios W2/W3).
fn prepare_owner_window(
    handle: WindowHandle,
    policy: HiddenWindowPolicy,
) -> Result<PreparedWindow, WindowProblem> {
    let hwnd = to_hwnd(handle.raw());
    // SAFETY: these Win32 functions accept any handle value and report invalid ones.
    let (exists, minimized, visible) = unsafe {
        (
            IsWindow(Some(hwnd)).as_bool(),
            IsIconic(hwnd).as_bool(),
            IsWindowVisible(hwnd).as_bool(),
        )
    };
    if !exists {
        return Err(WindowProblem::Destroyed);
    }
    if visible && !minimized {
        return Ok(PreparedWindow::Owned { restored: false });
    }
    match policy {
        HiddenWindowPolicy::Fail => Err(if minimized {
            WindowProblem::Minimized
        } else {
            WindowProblem::Hidden
        }),
        HiddenWindowPolicy::Unowned => Ok(PreparedWindow::Unowned),
        HiddenWindowPolicy::Restore => {
            // SAFETY: valid window handle (checked above). Return values are the
            // previous visibility / whether Windows allowed the focus change; a
            // refused SetForegroundWindow is fine, the dialog is still owned.
            unsafe {
                let _ = ShowWindow(hwnd, if minimized { SW_RESTORE } else { SW_SHOW });
                let _ = SetForegroundWindow(hwnd);
            }
            Ok(PreparedWindow::Owned { restored: true })
        }
    }
}

fn to_hwnd(raw: isize) -> HWND {
    // A window handle is an opaque value, not a pointer to memory we own.
    HWND(ptr::without_provenance_mut::<c_void>(raw.cast_unsigned()))
}

// Takes the error by value so it can be used as `map_err(os_error)`.
#[allow(clippy::needless_pass_by_value)]
fn os_error(e: windows::core::Error) -> CoreError {
    CoreError::Os(OsError {
        code: e.code().0,
        message: e.message(),
    })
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

/// Sends `job` to the WinRT thread, starting it on first use.
fn run_on_winrt_thread(job: Job) -> Result<(), CoreError> {
    static THREAD: OnceLock<Result<mpsc::Sender<Job>, CoreError>> = OnceLock::new();
    let sender = THREAD
        .get_or_init(start_winrt_thread)
        .as_ref()
        .map_err(Clone::clone)?;
    sender
        .send(job)
        .map_err(|_| CoreError::Internal("the Windows Hello worker thread has stopped".to_owned()))
}

fn start_winrt_thread() -> Result<mpsc::Sender<Job>, CoreError> {
    let (jobs, inbox) = mpsc::channel::<Job>();
    let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), CoreError>>(1);
    std::thread::Builder::new()
        .name("native-biometrics-winrt".to_owned())
        .spawn(move || {
            // SAFETY: called once on this new thread before any WinRT use.
            let init = unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(os_error);
            let ok = init.is_ok();
            let _ = ready_tx.send(init);
            if !ok {
                return;
            }
            // Runs until every Sender is dropped (process exit).
            for job in inbox {
                job();
            }
        })
        .map_err(|e| {
            CoreError::Internal(format!(
                "could not start the Windows Hello worker thread: {e}"
            ))
        })?;
    ready_rx.recv().map_err(|_| {
        CoreError::Internal("the Windows Hello worker thread exited during start-up".to_owned())
    })??;
    Ok(jobs)
}

#[cfg(test)]
mod tests {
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
    fn only_missing_interface_errors_trigger_the_unowned_fallback() {
        assert!(interop_unavailable(windows::core::HRESULT(
            0x8000_4002_u32.cast_signed()
        )));
        assert!(interop_unavailable(windows::core::HRESULT(
            0x8004_0154_u32.cast_signed()
        )));
        // Access denied is a real failure, not a missing API.
        assert!(!interop_unavailable(windows::core::HRESULT(
            0x8007_0005_u32.cast_signed()
        )));
    }

    #[test]
    fn destroyed_window_is_reported_before_prompting() {
        // 0x1 is never a valid top-level window handle.
        let handle = WindowHandle::new(1).expect("non-zero");
        assert!(matches!(
            prepare_owner_window(handle, HiddenWindowPolicy::Restore),
            Err(WindowProblem::Destroyed)
        ));
    }

    #[test]
    fn invalid_owner_has_no_hello_dialog() {
        assert!(!owner_has_hello_dialog(1));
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
        WindowsAuthenticator::new().availability(Box::new(move |r| tx.send(r).unwrap()));
        let result = rx.recv_timeout(std::time::Duration::from_secs(10)).unwrap();
        println!("availability: {result:?}");
        assert!(result.is_ok());
    }
}
