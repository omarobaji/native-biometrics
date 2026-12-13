//! Node-API bindings for `native-biometrics`.
//!
//! This layer is internal: the TypeScript package wraps it and owns every
//! policy decision and message (ARCHITECTURE.md §2). Rules here:
//! - every exported function uses `catch_unwind`, so a Rust panic becomes a
//!   JavaScript error instead of aborting the host process (CONTRIBUTING rule 2);
//! - expected outcomes and OS errors **resolve** as plain objects; nothing
//!   rejects except a broken invariant;
//! - a verification still pending when its JavaScript environment shuts down
//!   (Electron reload, worker exit) is canceled, and its late result is dropped.

// napi-rs converts JavaScript arguments into owned Rust values; borrowing is not offered.
#![allow(clippy::needless_pass_by_value)]

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex, PoisonError};

use napi::bindgen_prelude::{Buffer, BufferSlice, Env, JsObjectValue, Object, Result};
use napi_derive::napi;
use native_biometrics_core::{
    Authenticator, AvailabilityReport, CoreError, HiddenWindowPolicy, KeyAnswer, KeyName,
    KeyOperation, KeyRequest, KeyStore, PendingVerification, Policy, Verification, VerifyRequest,
    WindowHandle,
};

/// Build facts about the loaded binary, for `self-check` and support logs.
#[napi(object)]
#[derive(Debug)]
pub struct NativeInfo {
    /// Version of the Rust crates the binary was built from.
    pub version: String,
    /// Target OS the binary was compiled for (`windows`, `macos`, `linux`).
    pub target_os: String,
    /// Target CPU the binary was compiled for (`x86_64`, `aarch64`).
    pub target_arch: String,
    /// `true` when the C runtime is linked statically (decision 0004).
    pub crt_static: bool,
    /// `true` for the test build that answers from a script instead of the OS.
    pub mock: bool,
    /// Windows package identity of the process: `unpackaged`,
    /// `packaged (<family name>)`, `unknown (error <code>)`; `not applicable`
    /// off Windows. Informational: no API is gated on it.
    pub package_identity: String,
}

/// Authenticode signature of the loaded binary (`self-check`, backlog PV2).
#[napi(object)]
#[derive(Debug)]
pub struct NativeBinarySignature {
    /// `signed`, `unsigned`, `invalid` or `unknown`.
    pub status: String,
    /// Leaf certificate name; only when `signed`.
    pub signer: Option<String>,
    /// Why the status is `invalid` or `unknown`.
    pub reason: Option<String>,
}

/// How the OS may confirm the user. Resolved by the TypeScript layer from
/// `defaults`, `platforms` and the call (option layers, decision 0022).
#[napi(object)]
#[derive(Debug, Clone)]
pub struct NativePolicy {
    /// `false`: biometrics only (macOS). Windows Hello always offers the PIN;
    /// the TypeScript layer refuses `false` there before calling.
    pub allow_device_password: bool,
    /// macOS fallback button title; `""` hides the button. Ignored on Windows.
    pub fallback_title: Option<String>,
    /// macOS cancel button title. Ignored on Windows.
    pub cancel_title: Option<String>,
}

impl From<NativePolicy> for Policy {
    fn from(policy: NativePolicy) -> Self {
        Self {
            allow_device_password: policy.allow_device_password,
            fallback_title: policy.fallback_title,
            cancel_title: policy.cancel_title,
        }
    }
}

/// A failure that is not an OS answer. `kind` decides which fields are set.
#[napi(object)]
#[derive(Debug, Clone)]
pub struct NativeError {
    /// `os` | `window_unavailable` | `unsupported` | `canceled` | `internal`.
    pub kind: String,
    /// `os`, Windows: the HRESULT (also in `osCode`).
    pub hresult: Option<i32>,
    /// `os`: the OS error code (HRESULT on Windows, `LAError` code on macOS).
    pub os_code: Option<i32>,
    /// `os`, macOS: the `NSError` domain (`com.apple.LocalAuthentication`).
    pub os_domain: Option<String>,
    /// `os`: the OS's message for the code.
    pub os_message: Option<String>,
    /// `window_unavailable`: `destroyed` | `minimized` | `hidden`.
    pub window_problem: Option<String>,
    /// `internal`: what broke.
    pub detail: Option<String>,
}

/// Result of `availability()`. Exactly one of `availability` / `error` is set.
#[napi(object)]
#[derive(Debug)]
pub struct NativeAvailabilityResult {
    pub ok: bool,
    /// `available` | `not_configured` | `disabled_by_policy` | `device_not_present` | `device_busy` | `unsupported_platform`.
    pub availability: Option<String>,
    /// `none` | `touch_id` | `windows_hello`: the biometric method the OS would offer.
    pub biometry_type: Option<String>,
    /// `false` where the OS can't restrict a prompt to biometrics (Windows Hello always offers the PIN).
    pub biometrics_only_supported: Option<bool>,
    /// macOS: `no_fingerprints` | `no_password` | `keyboard_not_paired` | `keyboard_disconnected` | `no_ui`.
    pub sub_reason: Option<String>,
    /// Touch ID is locked until the Mac password is used.
    pub locked_out: Option<bool>,
    pub error: Option<NativeError>,
}

/// Result of a verification. `ok: true` means the OS answered (`outcome`), not that it verified.
#[napi(object)]
#[derive(Debug)]
pub struct NativeVerifyResult {
    pub ok: bool,
    /// `verified` | `canceled` | `retries_exhausted` | `device_busy` | `not_configured` | `disabled_by_policy` | `device_not_present` | `prompt_still_open`.
    pub outcome: Option<String>,
    /// The dialog was owned by the given window.
    pub owned: Option<bool>,
    /// The owner window was restored or shown first (`ifWindowHidden: "restore"`).
    pub window_restored: Option<bool>,
    /// The owner window was not in the foreground: the dialog opened behind the active window.
    pub owner_in_background: Option<bool>,
    /// macOS: a more precise cause for `not_configured` / `device_not_present` (see `NativeAvailabilityResult`).
    pub sub_reason: Option<String>,
    /// macOS: `canceled` because the user chose the password button in biometrics-only mode.
    pub user_fallback: Option<bool>,
    /// macOS: `canceled` by the system, not by the user. A screen lock does not cancel (the dialog stays open).
    pub canceled_by_system: Option<bool>,
    /// macOS, `retries_exhausted`: whether Touch ID is now locked until the password is used.
    pub locked_out: Option<bool>,
    pub error: Option<NativeError>,
}

/// Result of a protected-key operation (experimental). Exactly one of `outcome` / `error` is set.
#[napi(object)]
pub struct NativeKeyResult {
    pub ok: bool,
    /// `done` | `exists` | `missing` | `unlocked` | `key_not_found` | `key_already_exists` | `canceled` |
    /// `user_prefers_password` | `locked` | `not_configured` | `prompt_still_open`.
    pub outcome: Option<String>,
    /// `unlocked`: the 32 secret bytes. Wipe them after use; never log them.
    pub key: Option<Buffer>,
    pub error: Option<NativeError>,
}

impl std::fmt::Debug for NativeKeyResult {
    // Never prints the key.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NativeKeyResult")
            .field("ok", &self.ok)
            .field("outcome", &self.outcome)
            .field("error", &self.error)
            .finish_non_exhaustive()
    }
}

/// Returns build facts about this binary. Never fails and never prompts.
#[napi(catch_unwind)]
#[must_use]
pub fn native_info() -> NativeInfo {
    let info = native_biometrics_core::build_info();
    NativeInfo {
        version: info.version.to_owned(),
        target_os: info.target_os.to_owned(),
        target_arch: info.target_arch.to_owned(),
        crt_static: info.crt_static,
        mock: cfg!(feature = "mock"),
        package_identity: native_biometrics_core::package_identity(),
    }
}

/// Verifies the Authenticode signature of this binary (Windows; `unknown`
/// elsewhere). Silent and offline; used by `self-check` only, never by `verify`.
#[napi(catch_unwind)]
#[must_use]
pub fn binary_signature() -> NativeBinarySignature {
    let found = native_biometrics_core::binary_signature();
    NativeBinarySignature {
        status: found.status,
        signer: found.signer,
        reason: found.reason,
    }
}

/// Asks the OS whether a prompt can be shown. Resolves; never rejects for OS errors.
///
/// # Errors
/// Only if Node-API itself fails to create the promise.
#[napi(catch_unwind, ts_return_type = "Promise<NativeAvailabilityResult>")]
pub fn availability(env: &Env, policy: NativePolicy) -> Result<Object<'_>> {
    let (deferred, promise) = env.create_deferred()?;
    authenticator().availability(
        &Policy::from(policy),
        Box::new(move |result| {
            let value = match result {
                Ok(report) => availability_ok(report),
                Err(error) => NativeAvailabilityResult {
                    ok: false,
                    availability: None,
                    biometry_type: None,
                    biometrics_only_supported: None,
                    sub_reason: None,
                    locked_out: None,
                    error: Some(to_native_error(&error)),
                },
            };
            deferred.resolve(move |_| Ok(value));
        }),
    );
    Ok(promise)
}

/// Starts a verification and returns `{ id, result }`: `id` for `cancel(id)`,
/// `result` a promise that always resolves with a `NativeVerifyResult`.
///
/// `owner` is the window handle as a decimal string (the TS layer converts
/// `BrowserWindow.getNativeWindowHandle()` / `bigint`), or `null` for unowned.
/// `ifHidden` is `restore` | `fail` | `unowned`; `policy` as for `availability()`.
/// Invalid arguments throw: the TS layer validates first, so reaching that is a bug.
///
/// # Errors
/// Invalid `owner` or `ifHidden`, or a Node-API failure creating the result.
#[napi(
    catch_unwind,
    ts_return_type = "{ id: number; result: Promise<NativeVerifyResult> }"
)]
pub fn start_verify(
    env: &Env,
    owner: Option<String>,
    message: String,
    if_hidden: String,
    policy: NativePolicy,
) -> Result<Object<'_>> {
    let owner = match owner {
        None => None,
        Some(text) => Some(parse_window_handle(&text)?),
    };
    let if_hidden = parse_hidden_policy(&if_hidden)?;
    let request = VerifyRequest {
        owner,
        message,
        if_hidden,
        policy: Policy::from(policy),
    };

    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let env_key = env.raw().addr();
    ensure_cleanup_hook(*env, env_key)?;

    let (deferred, promise) = env.create_deferred()?;
    let finished = Arc::new(AtomicBool::new(false));
    let on_finish = Arc::clone(&finished);
    let pending = authenticator().verify(
        request,
        Box::new(move |result| {
            untrack(id, &on_finish);
            let value = verify_result(result);
            deferred.resolve(move |_| Ok(value));
        }),
    );
    track(id, env_key, pending, &finished);

    let mut handle = Object::new(env)?;
    handle.set_named_property("id", id)?;
    handle.set_named_property("result", promise)?;
    Ok(handle)
}

/// Starts a protected-key operation (experimental) and returns `{ id, result }`
/// like `startVerify()`.
///
/// `operation` is `check` | `exists` | `create` | `unlock` | `delete`; only
/// `create` and `unlock` prompt. `owner` and `ifHidden` as for `startVerify()`.
/// Invalid arguments throw: the TS layer validates first, so reaching that is a bug.
///
/// # Errors
/// Invalid arguments, or a Node-API failure creating the result.
#[napi(
    catch_unwind,
    ts_return_type = "{ id: number; result: Promise<NativeKeyResult> }"
)]
pub fn start_key_operation(
    env: &Env,
    operation: String,
    namespace: String,
    id: String,
    owner: Option<String>,
    if_hidden: String,
) -> Result<Object<'_>> {
    let request = KeyRequest {
        operation: parse_key_operation(&operation, &namespace, &id)?,
        owner: match owner {
            None => None,
            Some(text) => Some(parse_window_handle(&text)?),
        },
        if_hidden: parse_hidden_policy(&if_hidden)?,
    };

    let operation_id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let env_key = env.raw().addr();
    ensure_cleanup_hook(*env, env_key)?;

    let (deferred, promise) = env.create_deferred()?;
    let finished = Arc::new(AtomicBool::new(false));
    let on_finish = Arc::clone(&finished);
    let pending = key_store().run(
        request,
        Box::new(move |result| {
            untrack(operation_id, &on_finish);
            // Converted on the JavaScript thread; until then the key stays in
            // a type that wipes itself when dropped.
            deferred.resolve(move |env| key_result(env, result));
        }),
    );
    track(operation_id, env_key, pending, &finished);

    let mut handle = Object::new(env)?;
    handle.set_named_property("id", operation_id)?;
    handle.set_named_property("result", promise)?;
    Ok(handle)
}

/// Cancels a pending verification or key operation. Returns `true` if it was still pending (its
/// promise then resolves with `{ ok: false, error: { kind: "canceled" } }`).
#[napi(catch_unwind)]
#[must_use]
pub fn cancel(id: u32) -> bool {
    let entry = PENDING
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .remove(&id);
    entry.is_some_and(|(_, pending)| pending.cancel())
}

/// Test build only: sets what the mock answers next.
///
/// `availability`: an availability name, a macOS name (`lockout`,
/// `no_fingerprints`, `no_password`, `keyboard_not_paired`, `not_interactive`)
/// or `os_error`. `outcome`: an outcome name, a macOS name (`user_fallback`,
/// `system_cancel`, `lockout`, `not_interactive`, `no_fingerprints`,
/// `no_password`, `keyboard_not_paired`), `os_error`, `window_destroyed`,
/// `window_minimized`, `window_hidden`, `internal`. `delayMs`: simulated time
/// at the sensor.
///
/// Either name may also be `panic`: the very next `availability()` or
/// `startVerify()` call then panics inside the binding, to prove the panic
/// boundary turns it into a JavaScript error (RC5). One-shot.
///
/// # Errors
/// Unknown `availability` or `outcome` name.
#[cfg(feature = "mock")]
#[napi(catch_unwind)]
pub fn mock_configure(
    availability: String,
    outcome: String,
    delay_ms: u32,
    hresult: Option<i32>,
    os_message: Option<String>,
) -> Result<()> {
    mock::configure(&availability, &outcome, delay_ms, hresult, os_message)
}

/// Mock builds only: how many operations `cancel()` can still reach. A finished
/// operation must leave none behind.
#[cfg(feature = "mock")]
#[napi(catch_unwind)]
#[must_use]
pub fn mock_pending_count() -> u32 {
    let pending = PENDING.lock().unwrap_or_else(PoisonError::into_inner).len();
    u32::try_from(pending).unwrap_or(u32::MAX)
}

// ---------------------------------------------------------------------------

static NEXT_ID: AtomicU32 = AtomicU32::new(1);

type PendingMap = HashMap<u32, (usize, PendingVerification)>;
static PENDING: LazyLock<Mutex<PendingMap>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static HOOKED_ENVS: LazyLock<Mutex<HashSet<usize>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// Registers a started operation for `cancel()` and environment cleanup, unless
/// its callback already ran: an OS without support, the mock store and some
/// errors answer before `verify`/`run` returns, and their entry would otherwise
/// stay until the environment shuts down. Pairs with [`untrack`]; both hold the
/// lock, so they cannot interleave.
fn track(id: u32, env_key: usize, pending: PendingVerification, finished: &AtomicBool) {
    let mut map = PENDING.lock().unwrap_or_else(PoisonError::into_inner);
    if !finished.load(Ordering::SeqCst) {
        map.insert(id, (env_key, pending));
    }
}

/// Called from an operation's callback, on any thread.
fn untrack(id: u32, finished: &AtomicBool) {
    let mut map = PENDING.lock().unwrap_or_else(PoisonError::into_inner);
    finished.store(true, Ordering::SeqCst);
    map.remove(&id);
}

#[cfg(not(feature = "mock"))]
fn authenticator() -> Arc<dyn Authenticator> {
    static SYSTEM: LazyLock<Arc<dyn Authenticator>> =
        LazyLock::new(native_biometrics_core::system_authenticator);
    Arc::clone(&SYSTEM)
}

#[cfg(feature = "mock")]
fn authenticator() -> Arc<dyn Authenticator> {
    mock::authenticator()
}

#[cfg(not(feature = "mock"))]
fn key_store() -> Arc<dyn KeyStore> {
    native_biometrics_core::system_key_store()
}

#[cfg(feature = "mock")]
fn key_store() -> Arc<dyn KeyStore> {
    mock::key_store()
}

/// Cancels this environment's pending verifications when it shuts down, so no
/// result is ever delivered into a destroyed environment.
fn ensure_cleanup_hook(env: Env, env_key: usize) -> Result<()> {
    let first_time = HOOKED_ENVS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .insert(env_key);
    if first_time {
        env.add_env_cleanup_hook(env_key, |key| {
            HOOKED_ENVS
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .remove(&key);
            let mine: Vec<PendingVerification> = {
                let mut map = PENDING.lock().unwrap_or_else(PoisonError::into_inner);
                let ids: Vec<u32> = map
                    .iter()
                    .filter(|(_, (owner, _))| *owner == key)
                    .map(|(id, _)| *id)
                    .collect();
                ids.into_iter()
                    .filter_map(|id| map.remove(&id).map(|(_, p)| p))
                    .collect()
            };
            for pending in mine {
                let _ = pending.cancel();
            }
        })?;
    }
    Ok(())
}

fn parse_window_handle(text: &str) -> Result<WindowHandle> {
    text.trim()
        .parse::<isize>()
        .ok()
        .and_then(WindowHandle::new)
        .ok_or_else(|| {
            napi::Error::new(
                napi::Status::InvalidArg,
                format!("owner window handle must be a non-zero integer string, got {text:?}"),
            )
        })
}

fn parse_hidden_policy(text: &str) -> Result<HiddenWindowPolicy> {
    match text {
        "restore" => Ok(HiddenWindowPolicy::Restore),
        "fail" => Ok(HiddenWindowPolicy::Fail),
        "unowned" => Ok(HiddenWindowPolicy::Unowned),
        other => Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("ifHidden must be \"restore\", \"fail\" or \"unowned\", got {other:?}"),
        )),
    }
}

fn parse_key_operation(operation: &str, namespace: &str, id: &str) -> Result<KeyOperation> {
    if operation == "check" {
        return Ok(KeyOperation::Check);
    }
    let invalid = |message: String| napi::Error::new(napi::Status::InvalidArg, message);
    let name = KeyName::new(namespace, id)
        .ok_or_else(|| invalid("invalid protected-key namespace or id".to_owned()))?;
    match operation {
        "exists" => Ok(KeyOperation::Exists(name)),
        "create" => Ok(KeyOperation::Create(name)),
        "unlock" => Ok(KeyOperation::Unlock(name)),
        "delete" => Ok(KeyOperation::Delete(name)),
        other => Err(invalid(format!(
            "unknown protected-key operation {other:?}"
        ))),
    }
}

/// Runs on the JavaScript thread.
fn key_result(
    env: Env,
    result: std::result::Result<KeyAnswer, CoreError>,
) -> Result<NativeKeyResult> {
    let answered = |outcome: &str, key| NativeKeyResult {
        ok: true,
        outcome: Some(outcome.to_owned()),
        key,
        error: None,
    };
    Ok(match result {
        Ok(KeyAnswer::Done) => answered("done", None),
        Ok(KeyAnswer::Exists(true)) => answered("exists", None),
        Ok(KeyAnswer::Exists(false)) => answered("missing", None),
        Ok(KeyAnswer::Unlocked(secret)) => {
            // Copied straight into a buffer V8 owns, which the TypeScript layer
            // wipes. Not `Buffer::from(Vec)`: where external buffers are not
            // allowed (Electron's memory cage) napi-rs copies that Vec and frees
            // it unwiped. `secret` wipes itself when dropped at the end of this arm.
            let key = BufferSlice::copy_from(&env, secret.bytes())?.into_buffer(&env)?;
            answered("unlocked", Some(key))
        }
        Ok(KeyAnswer::Refused(refusal)) => answered(refusal.as_str(), None),
        Err(e) => NativeKeyResult {
            ok: false,
            outcome: None,
            key: None,
            error: Some(to_native_error(&e)),
        },
    })
}

fn availability_ok(report: AvailabilityReport) -> NativeAvailabilityResult {
    NativeAvailabilityResult {
        ok: true,
        availability: Some(report.availability.as_str().to_owned()),
        biometry_type: Some(report.biometry.as_str().to_owned()),
        biometrics_only_supported: Some(report.biometrics_only_supported),
        sub_reason: report.sub_reason.map(|s| s.as_str().to_owned()),
        locked_out: Some(report.locked_out),
        error: None,
    }
}

fn verify_result(result: std::result::Result<Verification, CoreError>) -> NativeVerifyResult {
    match result {
        Ok(v) => NativeVerifyResult {
            ok: true,
            outcome: Some(v.outcome.as_str().to_owned()),
            owned: Some(v.owned),
            window_restored: Some(v.window_restored),
            owner_in_background: Some(v.owner_in_background),
            sub_reason: v.details.sub_reason.map(|s| s.as_str().to_owned()),
            user_fallback: v.details.user_fallback.then_some(true),
            canceled_by_system: v.details.canceled_by_system.then_some(true),
            locked_out: v.details.locked_out,
            error: None,
        },
        Err(e) => NativeVerifyResult {
            ok: false,
            outcome: None,
            owned: None,
            window_restored: None,
            owner_in_background: None,
            sub_reason: None,
            user_fallback: None,
            canceled_by_system: None,
            locked_out: None,
            error: Some(to_native_error(&e)),
        },
    }
}

fn to_native_error(error: &CoreError) -> NativeError {
    let mut native = NativeError {
        kind: String::new(),
        hresult: None,
        os_code: None,
        os_domain: None,
        os_message: None,
        window_problem: None,
        detail: None,
    };
    match error {
        CoreError::Os(os) => {
            "os".clone_into(&mut native.kind);
            native.os_code = Some(os.code);
            native.os_domain.clone_from(&os.domain);
            // Windows reports a bare HRESULT (no domain); keep the field it always had.
            if os.domain.is_none() {
                native.hresult = Some(os.code);
            }
            native.os_message = Some(os.message.clone());
        }
        CoreError::WindowUnavailable(problem) => {
            "window_unavailable".clone_into(&mut native.kind);
            native.window_problem = Some(problem.as_str().to_owned());
        }
        CoreError::Unsupported => "unsupported".clone_into(&mut native.kind),
        CoreError::Canceled => "canceled".clone_into(&mut native.kind),
        CoreError::Internal(detail) => {
            "internal".clone_into(&mut native.kind);
            native.detail = Some(detail.clone());
        }
    }
    native
}

#[cfg(feature = "mock")]
mod mock {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, LazyLock};
    use std::time::Duration;

    use native_biometrics_core::{
        Authenticator, Availability, AvailabilityReport, BiometryKind, CoreError, KeyStore,
        MockAuthenticator, MockKeyStore, MockScript, OsError, Outcome, OutcomeDetails, SubReason,
        WindowProblem,
    };

    static MOCK: LazyLock<MockAuthenticator> = LazyLock::new(MockAuthenticator::new);

    static KEYS: LazyLock<MockKeyStore> = LazyLock::new(MockKeyStore::default);

    pub(crate) fn key_store() -> Arc<dyn KeyStore> {
        Arc::new(KEYS.clone())
    }

    /// Set by `configure("panic", ...)`; consumed by the next `authenticator()` call.
    static PANIC_NEXT: AtomicBool = AtomicBool::new(false);

    /// Test infrastructure for RC5 (decision B-4, option A): a deliberate panic,
    /// compiled only with the `mock` feature, so a test can prove the napi panic
    /// boundary turns it into a JavaScript error instead of crashing the process.
    #[allow(clippy::panic)]
    fn scripted_panic() -> ! {
        panic!("scripted mock panic (RC5)");
    }

    pub(crate) fn authenticator() -> Arc<dyn Authenticator> {
        if PANIC_NEXT.swap(false, Ordering::SeqCst) {
            scripted_panic();
        }
        Arc::new(MOCK.clone())
    }

    pub(crate) fn configure(
        availability: &str,
        outcome: &str,
        delay_ms: u32,
        hresult: Option<i32>,
        os_message: Option<String>,
    ) -> napi::Result<()> {
        if availability == "panic" || outcome == "panic" {
            PANIC_NEXT.store(true, Ordering::SeqCst);
        }
        let (availability, outcome) = (
            if availability == "panic" {
                "available"
            } else {
                availability
            },
            if outcome == "panic" {
                "verified"
            } else {
                outcome
            },
        );
        let os = || {
            CoreError::Os(OsError {
                code: hresult.unwrap_or(-2_147_467_259), // 0x80004005 E_FAIL
                message: os_message.clone().unwrap_or_default(),
                domain: None,
            })
        };
        let availability = scripted_availability(availability, os)?;
        let verify = scripted_verify(outcome, os)?;
        let (verify, details) = match verify {
            Ok((outcome, details)) => (Ok(outcome), details),
            Err(error) => (Err(error), OutcomeDetails::default()),
        };
        MOCK.set_script(MockScript {
            availability,
            verify,
            details,
            delay: Duration::from_millis(u64::from(delay_ms)),
        });
        Ok(())
    }

    /// The scripted availability answer for `name`.
    fn scripted_availability(
        name: &str,
        os: impl Fn() -> CoreError,
    ) -> napi::Result<std::result::Result<AvailabilityReport, CoreError>> {
        let basic = |availability| Ok(AvailabilityReport::basic(availability));
        let mac = |availability, sub_reason, locked_out| {
            Ok(AvailabilityReport {
                availability,
                biometry: BiometryKind::None,
                biometrics_only_supported: true,
                sub_reason,
                locked_out,
            })
        };
        Ok(match name {
            "available" => basic(Availability::Available),
            "not_configured" => basic(Availability::NotConfigured),
            "disabled_by_policy" => basic(Availability::DisabledByPolicy),
            "device_not_present" => basic(Availability::DeviceNotPresent),
            "device_busy" => basic(Availability::DeviceBusy),
            "unsupported_platform" => basic(Availability::Unsupported),
            // macOS (MAC-021): what canEvaluatePolicy answers on a real Mac.
            "lockout" => mac(Availability::DeviceNotPresent, None, true),
            "no_fingerprints" => mac(
                Availability::NotConfigured,
                Some(SubReason::NoFingerprints),
                false,
            ),
            "no_password" => mac(
                Availability::NotConfigured,
                Some(SubReason::NoPassword),
                false,
            ),
            "keyboard_not_paired" => mac(
                Availability::DeviceNotPresent,
                Some(SubReason::KeyboardNotPaired),
                false,
            ),
            "not_interactive" => mac(Availability::DeviceNotPresent, Some(SubReason::NoUi), false),
            "os_error" => Err(os()),
            other => return Err(invalid("availability", other)),
        })
    }

    /// The scripted verify answer and its details for `name`.
    fn scripted_verify(
        name: &str,
        os: impl Fn() -> CoreError,
    ) -> napi::Result<std::result::Result<(Outcome, OutcomeDetails), CoreError>> {
        let plain = |outcome| Ok((outcome, OutcomeDetails::default()));
        let detailed = |outcome, details| Ok((outcome, details));
        let sub_reason = |outcome, sub_reason| {
            Ok((
                outcome,
                OutcomeDetails {
                    sub_reason: Some(sub_reason),
                    ..OutcomeDetails::default()
                },
            ))
        };
        Ok(match name {
            "verified" => plain(Outcome::Verified),
            "canceled" => plain(Outcome::Canceled),
            "retries_exhausted" => plain(Outcome::RetriesExhausted),
            "device_busy" => plain(Outcome::DeviceBusy),
            "not_configured" => plain(Outcome::NotConfigured),
            "disabled_by_policy" => plain(Outcome::DisabledByPolicy),
            "device_not_present" => plain(Outcome::DeviceNotPresent),
            "prompt_still_open" => plain(Outcome::PromptStillOpen),
            // macOS (MAC-021): the LAError answers with their details.
            "user_fallback" => detailed(
                Outcome::Canceled,
                OutcomeDetails {
                    user_fallback: true,
                    ..OutcomeDetails::default()
                },
            ),
            "system_cancel" => detailed(
                Outcome::Canceled,
                OutcomeDetails {
                    canceled_by_system: true,
                    ..OutcomeDetails::default()
                },
            ),
            "lockout" => detailed(
                Outcome::RetriesExhausted,
                OutcomeDetails {
                    locked_out: Some(true),
                    ..OutcomeDetails::default()
                },
            ),
            "not_interactive" => sub_reason(Outcome::DeviceNotPresent, SubReason::NoUi),
            "no_fingerprints" => sub_reason(Outcome::NotConfigured, SubReason::NoFingerprints),
            "no_password" => sub_reason(Outcome::NotConfigured, SubReason::NoPassword),
            "keyboard_not_paired" => {
                sub_reason(Outcome::DeviceNotPresent, SubReason::KeyboardNotPaired)
            }
            "os_error" => Err(os()),
            "window_destroyed" => Err(CoreError::WindowUnavailable(WindowProblem::Destroyed)),
            "window_minimized" => Err(CoreError::WindowUnavailable(WindowProblem::Minimized)),
            "window_hidden" => Err(CoreError::WindowUnavailable(WindowProblem::Hidden)),
            "unsupported" => Err(CoreError::Unsupported),
            "internal" => Err(CoreError::Internal("scripted internal error".to_owned())),
            other => return Err(invalid("outcome", other)),
        })
    }

    fn invalid(what: &str, value: &str) -> napi::Error {
        napi::Error::new(
            napi::Status::InvalidArg,
            format!("unknown mock {what}: {value:?}"),
        )
    }
}
