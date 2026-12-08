//! macOS backend: Touch ID through LocalAuthentication's `LAContext`.
//!
//! `laerror` (the error table) and `la_thread` (the job loop) are plain Rust
//! and compile on every OS in tests, so Linux CI checks them. The authenticator
//! comes with MAC-014 to MAC-016 and compiles only on macOS.

// Until the authenticator uses them (MAC-014, MAC-015), a non-test macOS build
// sees these modules as unused. Test builds use them, so the expectations apply
// outside tests only.
#[cfg_attr(
    not(test),
    expect(dead_code, reason = "used by the macOS authenticator from MAC-014")
)]
mod la_thread;
#[cfg_attr(
    not(test),
    expect(dead_code, reason = "used by the macOS authenticator from MAC-015")
)]
mod laerror;
