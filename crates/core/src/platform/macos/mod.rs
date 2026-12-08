//! macOS backend: Touch ID through LocalAuthentication's `LAContext`.
//!
//! `laerror` is a pure mapping and compiles on every OS in tests, so Linux CI
//! checks the table. The authenticator and its LocalAuthentication thread come
//! with MAC-013 to MAC-016 and compile only on macOS.

// Until the authenticator uses the table (MAC-015), a non-test macOS build sees
// it as unused. Test builds use it, so the expectation applies outside tests only.
#[cfg_attr(
    not(test),
    expect(dead_code, reason = "used by the macOS authenticator from MAC-015")
)]
mod laerror;
