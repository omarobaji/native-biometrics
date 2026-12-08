//! Windows backend: Windows Hello through WinRT `UserConsentVerifier`.
//!
//! `hresult` is a pure mapping and compiles on every OS in tests; the
//! authenticator (`hello`), its owner-window checks (`window`) and the WinRT
//! worker thread (`winrt_thread`) only on Windows.

#[cfg(windows)]
mod hello;
mod hresult;
#[cfg(windows)]
mod window;
#[cfg(windows)]
mod winrt_thread;

#[cfg(windows)]
pub use hello::WindowsAuthenticator;
