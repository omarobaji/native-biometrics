//! Windows backend: Windows Hello through WinRT `UserConsentVerifier`.
//!
//! `hresult` is a pure mapping and compiles on every OS in tests; the
//! authenticator (`hello`), its owner-window checks (`window`) and the WinRT
//! worker thread (`winrt_thread`) only on Windows.

#[cfg(windows)]
mod authenticode;
#[cfg(windows)]
mod hello;
mod hresult;
mod identity;
#[cfg(windows)]
mod package;
mod trust;
#[cfg(windows)]
mod window;
#[cfg(windows)]
mod winrt_thread;

#[cfg(windows)]
pub use hello::WindowsAuthenticator;

/// How the process is packaged: `unpackaged`, `packaged (<family name>)` or
/// `unknown (error <code>)`. Never fails.
#[cfg(windows)]
pub(crate) fn package_identity() -> String {
    package::current()
}

/// Authenticode signature of the loaded binary, for `self-check`. Never fails.
#[cfg(windows)]
pub(crate) fn binary_signature() -> crate::BinarySignature {
    authenticode::of_loaded_module()
}
