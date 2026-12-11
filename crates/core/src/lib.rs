//! Platform code for `native-biometrics`, with no Node.js dependency.
//!
//! [`system_authenticator`] returns the implementation for this OS: Windows
//! Hello on Windows, Touch ID (LocalAuthentication) on macOS,
//! [`UnsupportedAuthenticator`] elsewhere.
//! Every call is non-blocking and delivers exactly one result to its callback.

#![warn(missing_docs)]

mod authenticator;
#[cfg(any(windows, target_os = "macos", test, feature = "mock"))]
mod completion;
#[cfg(any(test, feature = "mock"))]
mod mock;
mod platform;
mod protected_key;
mod types;

use std::sync::Arc;

pub use authenticator::{Authenticator, AvailabilityCallback, PendingVerification, VerifyCallback};
#[cfg(any(test, feature = "mock"))]
pub use mock::{MockAuthenticator, MockKeyStore, MockScript};
#[cfg(target_os = "macos")]
pub use platform::MacAuthenticator;
pub use platform::UnsupportedAuthenticator;
#[cfg(windows)]
pub use platform::WindowsAuthenticator;
pub use protected_key::{
    KeyAnswer, KeyCallback, KeyName, KeyOperation, KeyRefusal, KeyRequest, KeySecret, KeyStore,
    MAX_KEY_NAME_PART,
};
pub use types::{
    Availability, AvailabilityReport, BiometryKind, CoreError, HiddenWindowPolicy, OsError,
    Outcome, OutcomeDetails, Policy, SubReason, Verification, VerifyRequest, WindowHandle,
    WindowProblem,
};

/// How this copy of the crate was built.
///
/// Surfaced by `self-check` so a support engineer can see, from a customer's
/// log, which binary was loaded and whether its C runtime is static.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BuildInfo {
    /// Crate version, e.g. `"0.0.0"`.
    pub version: &'static str,
    /// Target OS, e.g. `"windows"`, `"macos"`, `"linux"`.
    pub target_os: &'static str,
    /// Target CPU, e.g. `"x86_64"`, `"aarch64"`.
    pub target_arch: &'static str,
    /// `true` when the C runtime is linked statically (decision 0004).
    /// Always `true` for the Windows binaries we publish.
    pub crt_static: bool,
}

/// Returns how this binary was built. Never fails.
#[must_use]
pub const fn build_info() -> BuildInfo {
    BuildInfo {
        version: env!("CARGO_PKG_VERSION"),
        target_os: std::env::consts::OS,
        target_arch: std::env::consts::ARCH,
        crt_static: cfg!(target_feature = "crt-static"),
    }
}

/// Package identity of this process, for `self-check`: `unpackaged`,
/// `packaged (<family name>)`, `unknown (error <code>)`, or `not applicable`
/// where the OS has no such concept. Never fails and never prompts.
#[must_use]
pub fn package_identity() -> String {
    platform::package_identity()
}

/// Authenticode signature of the loaded binary (backlog PV2), for `self-check`.
///
/// `status` is `signed` (Windows verified signature and chain), `unsigned`,
/// `invalid` (a signature is present but fails, for example an untrusted root
/// or a tampered file) or `unknown` (could not be checked; `reason` says why).
/// `signer` is the leaf certificate's display name, only when `signed`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BinarySignature {
    /// `signed`, `unsigned`, `invalid` or `unknown`.
    pub status: String,
    /// Leaf certificate name, when `signed`.
    pub signer: Option<String>,
    /// Why the status is `invalid` or `unknown`.
    pub reason: Option<String>,
}

/// Authenticode signature of this binary, for `self-check`. Never fails, never
/// prompts, never used on the `verify()` path.
#[must_use]
pub fn binary_signature() -> BinarySignature {
    platform::binary_signature()
}

/// The authenticator for this OS.
#[must_use]
pub fn system_authenticator() -> Arc<dyn Authenticator> {
    platform::system_authenticator()
}

/// The store of protected keys for this OS (experimental; Windows only).
#[must_use]
pub fn system_key_store() -> Arc<dyn KeyStore> {
    platform::system_key_store()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_info_matches_the_compilation_target() {
        let info = build_info();
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(info.target_os, std::env::consts::OS);
        assert_eq!(info.target_arch, std::env::consts::ARCH);
    }

    #[cfg(windows)]
    #[test]
    fn windows_builds_link_the_c_runtime_statically() {
        // Fails if .cargo/config.toml loses `+crt-static` (decision 0004).
        assert!(build_info().crt_static);
    }

    #[test]
    fn dispatches_to_the_authenticator_for_this_os() {
        let expected = if cfg!(windows) {
            "WindowsAuthenticator"
        } else if cfg!(target_os = "macos") {
            "MacAuthenticator"
        } else {
            "UnsupportedAuthenticator"
        };
        assert_eq!(format!("{:?}", system_authenticator()), expected);
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    #[test]
    fn other_platforms_are_unsupported() {
        let (tx, rx) = std::sync::mpsc::channel();
        system_authenticator()
            .availability(&Policy::default(), Box::new(move |r| tx.send(r).unwrap()));
        assert_eq!(
            rx.recv().unwrap(),
            Ok(AvailabilityReport::basic(Availability::Unsupported))
        );
    }
}
