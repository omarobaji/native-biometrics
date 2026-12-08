# native-biometrics-core

The platform layer of [native-biometrics](../../README.md): Rust code that asks the OS to confirm the device owner. It has **no Node.js dependency**, so Rust apps can use it directly and it can be unit-tested anywhere.

> Status: Windows Hello (`WindowsAuthenticator`) ships in 0.1. Touch ID (`MacAuthenticator`, LocalAuthentication) is in progress for the macOS release (decision 0022, [docs/plans/MACOS.md](../../docs/plans/MACOS.md)). `MockAuthenticator` (feature `mock`) scripts every outcome for tests.

Rules that apply to every line here (see [CONTRIBUTING.md](../../CONTRIBUTING.md)):

- No `unwrap()`, `expect()`, `panic!`, indexing or `unreachable!` outside tests. Workspace lints make them compile errors.
- Every OS error keeps its raw code (HRESULT / `LAError`) and message.
