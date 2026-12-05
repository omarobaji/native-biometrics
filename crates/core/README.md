# native-biometrics-core

The platform layer of [native-biometrics](../../README.md): Rust code that asks the OS to confirm the device owner. It has **no Node.js dependency**, so Rust apps can use it directly and it can be unit-tested anywhere.

> Status: Phase 0 scaffold. Only `build_info()` exists. The `Authenticator` trait, the Windows implementation and the mock arrive in Phase 2 (see [PLAN.md](../../PLAN.md#phase-2-rust-core-windows)).

Rules that apply to every line here (see [CONTRIBUTING.md](../../CONTRIBUTING.md)):

- No `unwrap()`, `expect()`, `panic!`, indexing or `unreachable!` outside tests. Workspace lints make them compile errors.
- Every OS error keeps its raw code (HRESULT / `LAError`) and message.
