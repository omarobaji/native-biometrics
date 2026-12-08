//! Platform backends, one folder per OS (decision 0023).
//!
//! This is the only place in the crate that dispatches on the target OS. Pure
//! mapping tables inside a platform folder (`windows/hresult.rs`,
//! `macos/laerror.rs`) compile on every OS under `cfg(test)`, so Linux CI tests
//! them.

use std::sync::Arc;

use crate::authenticator::Authenticator;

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
