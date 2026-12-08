//! macOS backend: Touch ID through LocalAuthentication's `LAContext`.
//!
//! `laerror` (the error table and answer mapping), `input` (checks before any
//! Objective-C call) and `la_thread` (the job loop) are plain Rust and compile
//! on every OS in tests, so Linux CI checks them. The authenticator (`local_authentication`) makes the Objective-C calls
//! and compiles only on macOS.

mod input;
mod la_thread;
mod laerror;
#[cfg(target_os = "macos")]
mod local_authentication;

#[cfg(target_os = "macos")]
pub use local_authentication::MacAuthenticator;
