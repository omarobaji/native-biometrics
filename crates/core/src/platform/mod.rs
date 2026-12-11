//! Platform backends, one folder per OS (decision 0023).
//!
//! This is the only place in the crate that dispatches on the target OS. Pure
//! mapping tables inside a platform folder (`windows/hresult.rs`,
//! `macos/laerror.rs`) compile on every OS under `cfg(test)`, so Linux CI tests
//! them.

use std::sync::Arc;

use crate::authenticator::Authenticator;
use crate::protected_key::KeyStore;

#[cfg(any(target_os = "macos", test))]
mod macos;
mod unsupported;
#[cfg(any(windows, test))]
mod windows;

#[cfg(target_os = "macos")]
pub use macos::MacAuthenticator;
pub use unsupported::UnsupportedAuthenticator;
#[cfg(windows)]
pub use windows::WindowsAuthenticator;

/// The authenticator for the OS this crate was compiled for.
pub(crate) fn system_authenticator() -> Arc<dyn Authenticator> {
    #[cfg(windows)]
    {
        Arc::new(WindowsAuthenticator::new())
    }
    #[cfg(target_os = "macos")]
    {
        Arc::new(MacAuthenticator::new())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Arc::new(UnsupportedAuthenticator)
    }
}

/// The protected-key store for the OS this crate was compiled for.
pub(crate) fn system_key_store() -> Arc<dyn KeyStore> {
    #[cfg(windows)]
    {
        Arc::new(windows::WindowsKeyStore)
    }
    #[cfg(not(windows))]
    {
        Arc::new(UnsupportedAuthenticator)
    }
}

/// Package identity of this process for `self-check`; `not applicable` off Windows.
#[must_use]
pub(crate) fn package_identity() -> String {
    #[cfg(windows)]
    {
        windows::package_identity()
    }
    #[cfg(not(windows))]
    {
        "not applicable".to_owned()
    }
}

/// Authenticode signature of the loaded binary for `self-check`; `unknown`
/// off Windows (the check is Windows-only).
#[must_use]
pub(crate) fn binary_signature() -> crate::BinarySignature {
    #[cfg(windows)]
    {
        windows::binary_signature()
    }
    #[cfg(not(windows))]
    {
        crate::BinarySignature {
            status: "unknown".to_owned(),
            signer: None,
            reason: Some("not applicable on this OS".to_owned()),
        }
    }
}
