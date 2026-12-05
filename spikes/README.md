# spikes/

Throwaway experiments that answer design questions on real hardware before clean code is written (PLAN.md Phase 1).

- Code here is **never** imported by `crates/` or `packages/`, never published, and may break the project rules for speed.
- Each spike records its results in the journal and in the experiment table in PLAN.md §1.2.
- Delete a spike once its findings are captured in a decision record or in the real implementation.

Planned: `spikes/windows-hello/` (napi-rs crate calling `UserConsentVerifier` and `IUserConsentVerifierInterop`) and `spikes/electron/` (a tiny app passing `getNativeWindowHandle()`).
