//! Protected keys on Windows: `KeyCredentialManager`, the Windows Hello API for
//! per-user key pairs whose private key signs only after the Hello prompt.
//!
//! - The app's key is HKDF-SHA256 of the signature of a fixed challenge
//!   (`key_derivation`). Nothing is stored by this package.
//! - Each operation runs on a thread of its own, because it waits for the user;
//!   the shared WinRT thread stays free for `verify()` and its cancel.
//! - Windows' sign prompt takes no owner window and no text. The app's window is
//!   brought forward first, so that the prompt opens over it.
//! - One Windows Hello dialog at a time, shared with `verify()`: a prompt is
//!   reserved atomically before it starts, and a prompt Windows will not close
//!   still counts as open (decision 0018).
//! - A key the app gave up on (timeout, abort) is never left behind: a created
//!   key that cannot be delivered is deleted, an unlocked one is wiped.
//!
//! Written from Microsoft's documentation only (decision 0009):
//! <https://learn.microsoft.com/uwp/api/windows.security.credentials.keycredentialmanager>

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use windows::Foundation::IAsyncOperation;
use windows::Security::Credentials::{
    KeyCredentialCreationOption, KeyCredentialManager, KeyCredentialRetrievalResult,
};
use windows::Security::Cryptography::Core::CryptographicPublicKeyBlobType;
use windows::Security::Cryptography::CryptographicBuffer;
use windows::Storage::Streams::IBuffer;
use windows::Win32::System::WinRT::{
    IBufferByteAccess, RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize,
};
use windows::core::{Array, HSTRING, Interface, RuntimeType};
use zeroize::Zeroize;

use super::hello::{PromptOpen, os_error, reserve_prompt};
use super::window::prepare_owner_window;
use super::winrt_thread::{Job, run_on_winrt_thread};
use super::{key_derivation, key_status};
use crate::authenticator::PendingVerification;
use crate::completion::Completion;
use crate::protected_key::{
    KeyAnswer, KeyCallback, KeyName, KeyOperation, KeyRefusal, KeyRequest, KeyStore,
};
use crate::types::{CoreError, WindowHandle};

/// `ERROR_NOT_FOUND`: what deleting a key that is not there may report.
const NOT_FOUND: i32 = 0x8007_0490_u32.cast_signed();
/// `NTE_NO_KEY`: the same, from the key storage provider.
const NO_KEY: i32 = 0x8009_000D_u32.cast_signed();
/// `NTE_BAD_KEYSET` ("keyset does not exist"): the same, from the key storage provider.
const BAD_KEYSET: i32 = 0x8009_0016_u32.cast_signed();

/// Protected keys backed by Windows Hello.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct WindowsKeyStore;

impl KeyStore for WindowsKeyStore {
    fn run(&self, request: KeyRequest, done: KeyCallback) -> PendingVerification {
        let completion = Completion::new(done);
        let control = Arc::new(Control::default());

        let worker_completion = completion.clone();
        let worker_control = Arc::clone(&control);
        let started = std::thread::Builder::new()
            .name("native-biometrics-key".to_owned())
            .spawn(move || {
                let ran = catch_unwind(AssertUnwindSafe(|| {
                    run_in_apartment(&request, &worker_control, &worker_completion)
                }));
                let failed = match ran {
                    Ok(Ok(())) => return,
                    Ok(Err(e)) => e,
                    Err(_) => CoreError::Internal("the protected-key worker failed".to_owned()),
                };
                worker_completion.complete(Err(failed));
            });
        if let Err(e) = started {
            completion.complete(Err(CoreError::Internal(format!(
                "could not start the protected-key worker thread: {e}"
            ))));
            return PendingVerification::finished();
        }

        PendingVerification::new(move || {
            control.cancel();
            completion.complete(Err(CoreError::Canceled))
        })
    }
}

/// Lets `cancel()` reach the operation the worker is waiting for.
#[derive(Default)]
struct Control {
    canceled: AtomicBool,
    /// Asks Windows to cancel the operation.
    running: Mutex<Option<Job>>,
}

impl Control {
    /// Called on the app's thread, so it must not block: Windows is asked on the
    /// `WinRT` thread, like every `WinRT` call.
    fn cancel(&self) {
        self.canceled.store(true, Ordering::SeqCst);
        let running = self.set_running(None);
        if let Some(cancel_operation) = running {
            // Best effort: the caller gets its answer either way.
            let _ = run_on_winrt_thread(cancel_operation);
        }
    }

    fn set_running(&self, operation: Option<Job>) -> Option<Job> {
        std::mem::replace(
            &mut *self.running.lock().unwrap_or_else(PoisonError::into_inner),
            operation,
        )
    }

    fn check(&self) -> Result<(), CoreError> {
        if self.canceled.load(Ordering::SeqCst) {
            return Err(CoreError::Canceled);
        }
        Ok(())
    }

    /// Waits, on the worker thread, for the user to answer a prompt.
    fn wait<T: RuntimeType + 'static>(
        &self,
        operation: &IAsyncOperation<T>,
    ) -> Result<T, CoreError> {
        let to_cancel = operation.clone();
        self.set_running(Some(Box::new(move || {
            // Best effort: Windows may keep the dialog open (decision 0018).
            let _ = to_cancel.Cancel();
        })));
        // cancel() may have run before the line above stored the operation.
        if self.canceled.load(Ordering::SeqCst) {
            let _ = operation.Cancel();
        }
        let result = operation.join().map_err(os_error);
        self.set_running(None);
        result
    }
}

/// Leaves the apartment when the worker thread ends, even by panic.
struct Apartment;

impl Drop for Apartment {
    fn drop(&mut self) {
        // SAFETY: paired with the successful RoInitialize on this thread.
        unsafe { RoUninitialize() };
    }
}

/// Runs the operation and delivers its answer, inside this thread's apartment.
/// `Err` only if the apartment could not be entered.
fn run_in_apartment(
    request: &KeyRequest,
    control: &Control,
    completion: &Completion<Result<KeyAnswer, CoreError>>,
) -> Result<(), CoreError> {
    // Start the shared WinRT thread, which never ends and so keeps the process's
    // multithreaded apartment alive. If this worker's apartment were the only
    // one, leaving it would unload WinRT's DLLs while the `windows` crate still
    // caches pointers into them, and the next operation would crash the process.
    run_on_winrt_thread(Box::new(|| {}))?;
    // SAFETY: called once on this new thread before any WinRT use.
    unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(os_error)?;
    let _apartment = Apartment;
    let answer = operate(request, control);
    let created = match (&request.operation, &answer) {
        (KeyOperation::Create(name), Ok(KeyAnswer::Done)) => Some(name),
        _ => None,
    };
    // After a cancel the caller already has its answer. An unlocked key is then
    // dropped here (and wiped); a key the user created as the app gave up is
    // deleted, so the next `create` does not find a key nobody knows about.
    if !completion.complete(answer)
        && let Some(name) = created
    {
        let _ = delete(name);
    }
    Ok(())
}

fn operate(request: &KeyRequest, control: &Control) -> Result<KeyAnswer, CoreError> {
    match &request.operation {
        KeyOperation::Check => Ok(if supported()? {
            KeyAnswer::Done
        } else {
            KeyAnswer::Refused(KeyRefusal::NotConfigured)
        }),
        KeyOperation::Exists(name) => Ok(match open(name)? {
            Opened::Found(_) => KeyAnswer::Exists(true),
            Opened::Refused(KeyRefusal::NotFound) => KeyAnswer::Exists(false),
            Opened::Refused(refusal) => KeyAnswer::Refused(refusal),
        }),
        KeyOperation::Delete(name) => delete(name),
        KeyOperation::Create(name) => create(name, request, control),
        KeyOperation::Unlock(name) => unlock(name, request, control),
    }
}

fn supported() -> Result<bool, CoreError> {
    KeyCredentialManager::IsSupportedAsync()
        .and_then(|operation| operation.join())
        .map_err(os_error)
}

enum Opened {
    Found(KeyCredentialRetrievalResult),
    Refused(KeyRefusal),
}

/// Opens a key without prompting.
fn open(name: &KeyName) -> Result<Opened, CoreError> {
    let result = KeyCredentialManager::OpenAsync(&HSTRING::from(name.as_str()))
        .and_then(|operation| operation.join())
        .map_err(os_error)?;
    let status = result.Status().map_err(os_error)?;
    Ok(match key_status::map(status.0)? {
        None => Opened::Found(result),
        Some(refusal) => Opened::Refused(refusal),
    })
}

fn delete(name: &KeyName) -> Result<KeyAnswer, CoreError> {
    let deleted = KeyCredentialManager::DeleteAsync(&HSTRING::from(name.as_str()))
        .and_then(|action| action.join());
    match deleted {
        Ok(()) => Ok(KeyAnswer::Done),
        Err(e) if matches!(e.code().0, NOT_FOUND | NO_KEY | BAD_KEYSET) => Ok(KeyAnswer::Done),
        Err(e) => Err(os_error(e)),
    }
}

/// Gets ready to prompt: not canceled, the one dialog slot reserved (shared
/// with `verify()`), window in front. Hold the reservation until the prompt ends.
fn before_prompt(
    request: &KeyRequest,
    control: &Control,
) -> Result<Result<PromptOpen, KeyRefusal>, CoreError> {
    control.check()?;
    let Some(reservation) = reserve_prompt(request.owner.map(WindowHandle::raw)) else {
        return Ok(Err(KeyRefusal::PromptStillOpen));
    };
    if let Some(owner) = request.owner {
        prepare_owner_window(owner, request.if_hidden).map_err(CoreError::WindowUnavailable)?;
    }
    Ok(Ok(reservation))
}

fn create(name: &KeyName, request: &KeyRequest, control: &Control) -> Result<KeyAnswer, CoreError> {
    if !supported()? {
        return Ok(KeyAnswer::Refused(KeyRefusal::NotConfigured));
    }
    // FailIfExists below is the real guard; this one avoids a pointless prompt.
    if let Opened::Found(_) = open(name)? {
        return Ok(KeyAnswer::Refused(KeyRefusal::AlreadyExists));
    }
    let result = {
        let _prompt = match before_prompt(request, control)? {
            Ok(reservation) => reservation,
            Err(refusal) => return Ok(KeyAnswer::Refused(refusal)),
        };
        let operation = KeyCredentialManager::RequestCreateAsync(
            &HSTRING::from(name.as_str()),
            KeyCredentialCreationOption::FailIfExists,
        )
        .map_err(os_error)?;
        control.wait(&operation)?
    };
    let status = result.Status().map_err(os_error)?;
    if let Some(refusal) = key_status::map(status.0)? {
        return Ok(KeyAnswer::Refused(refusal));
    }
    // A key the app gave up on is deleted by `run_in_apartment`, which knows
    // whether the answer was delivered.
    Ok(KeyAnswer::Done)
}

fn unlock(name: &KeyName, request: &KeyRequest, control: &Control) -> Result<KeyAnswer, CoreError> {
    let credential = match open(name)? {
        Opened::Found(result) => result.Credential().map_err(os_error)?,
        Opened::Refused(refusal) => return Ok(KeyAnswer::Refused(refusal)),
    };
    let public_key = credential
        .RetrievePublicKeyWithBlobType(CryptographicPublicKeyBlobType::BCryptPublicKey)
        .and_then(|buffer| bytes_of(&buffer))
        .map_err(os_error)?;
    let challenge = key_derivation::challenge(name);
    let message = CryptographicBuffer::CreateFromByteArray(&challenge).map_err(os_error)?;

    let result = {
        let _prompt = match before_prompt(request, control)? {
            Ok(reservation) => reservation,
            Err(refusal) => return Ok(KeyAnswer::Refused(refusal)),
        };
        let operation = credential.RequestSignAsync(&message).map_err(os_error)?;
        control.wait(&operation)?
    };
    if let Some(refusal) = key_status::map(result.Status().map_err(os_error)?.0)? {
        return Ok(KeyAnswer::Refused(refusal));
    }
    let signed = result.Result().map_err(os_error)?;
    // The user answered a prompt the app had given up on: derive nothing.
    if let Err(canceled) = control.check() {
        wipe(&signed);
        return Err(canceled);
    }
    let copied = bytes_of(&signed);
    // Windows' own buffer of the signature is wiped too, not only our copy.
    wipe(&signed);
    let mut signature = copied.map_err(os_error)?;
    let derived = if key_derivation::verify_pkcs1(&public_key, &challenge, &signature).is_ok() {
        key_derivation::derive(&signature, name).map_err(os_error)
    } else {
        Err(CoreError::Internal(
            "Windows Hello signed with an algorithm that cannot give a stable key".to_owned(),
        ))
    };
    (*signature).zeroize();
    derived.map(KeyAnswer::Unlocked)
}

fn bytes_of(buffer: &IBuffer) -> windows::core::Result<Array<u8>> {
    let mut bytes = Array::new();
    CryptographicBuffer::CopyToByteArray(buffer, &mut bytes)?;
    Ok(bytes)
}

/// Zeroes a WinRT buffer in place, through `IBufferByteAccess`. Best effort: a
/// buffer that does not expose its bytes is left as it is.
fn wipe(buffer: &IBuffer) {
    let (Ok(access), Ok(length)) = (buffer.cast::<IBufferByteAccess>(), buffer.Length()) else {
        return;
    };
    // SAFETY: `Buffer()` returns the buffer's own memory, valid while `buffer`
    // is alive, with at least `Length()` bytes in use; nothing else writes to
    // this buffer, which this thread alone holds.
    unsafe {
        if let Ok(bytes) = access.Buffer()
            && !bytes.is_null()
            && let Ok(length) = usize::try_from(length)
        {
            std::slice::from_raw_parts_mut(bytes, length).zeroize();
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;
    use std::time::Duration;

    use super::*;
    use crate::types::HiddenWindowPolicy;

    fn request(operation: KeyOperation) -> KeyRequest {
        KeyRequest {
            operation,
            owner: None,
            if_hidden: HiddenWindowPolicy::Restore,
        }
    }

    fn run(operation: KeyOperation) -> Result<KeyAnswer, CoreError> {
        let (tx, rx) = mpsc::channel();
        let _pending =
            WindowsKeyStore.run(request(operation), Box::new(move |r| tx.send(r).unwrap()));
        rx.recv_timeout(Duration::from_secs(60)).unwrap()
    }

    #[test]
    fn a_canceled_operation_never_prompts() {
        let control = Control::default();
        assert_eq!(control.check(), Ok(()));
        control.cancel();
        assert!(matches!(
            before_prompt(&request(KeyOperation::Check), &control),
            Err(CoreError::Canceled)
        ));
    }

    #[test]
    fn cancel_asks_windows_on_the_winrt_thread_not_the_callers() {
        let (tx, rx) = mpsc::channel();
        let control = Control::default();
        control.set_running(Some(Box::new(move || {
            tx.send(std::thread::current().name().map(str::to_owned))
                .unwrap();
        })));
        control.cancel();
        let thread = rx.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(thread.as_deref(), Some("native-biometrics-winrt"));
    }

    #[test]
    fn wipe_zeroes_a_winrt_buffer_in_place() {
        let buffer = CryptographicBuffer::CreateFromByteArray(&[0xAB; 64]).unwrap();
        wipe(&buffer);
        assert_eq!(buffer.Length().unwrap(), 64);
        assert!(bytes_of(&buffer).unwrap().iter().all(|&b| b == 0));
    }

    /// The second operation in a process used to crash it. No prompt; runs in CI,
    /// where Windows Hello is not set up, so any answer will do.
    #[test]
    fn repeated_operations_do_not_crash() {
        for _ in 0..3 {
            println!("check: {:?}", run(KeyOperation::Check));
        }
    }

    /// Real Windows, no prompt. Run by hand: `cargo test -p native-biometrics-core -- --ignored`.
    #[test]
    #[ignore = "needs a Windows machine with Windows Hello set up"]
    fn device_silent_operations_answer() {
        let name = KeyName::new("native-biometrics-tests", "missing").unwrap();
        println!("check: {:?}", run(KeyOperation::Check));
        assert!(matches!(
            run(KeyOperation::Exists(name.clone())),
            Ok(KeyAnswer::Exists(false))
        ));
        assert!(matches!(
            run(KeyOperation::Unlock(name.clone())),
            Ok(KeyAnswer::Refused(KeyRefusal::NotFound))
        ));
        assert!(matches!(
            run(KeyOperation::Delete(name)),
            Ok(KeyAnswer::Done)
        ));
    }
}
