# Blocked items and owner questions

Open items only. Delete an item when it is resolved. Format is in
[RUNBOOK.md](RUNBOOK.md). Full history: `git show 133512c:docs/overnight/BLOCKED.md`.

### B-0 · The sandbox cannot run the Windows target or the pinned Rust toolchain
- `static.rust-lang.org` is unreachable (proxy refuses the tunnel). Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable`. A green sandbox check is not proof for `crates/core/src/platform/windows/hello.rs`.
- Needs from the owner: nothing.

### B-7 · RC10 orphaned Hello dialog
- Confirmed on device A (M18): a second dialog stacks after a helper restart when the first was unowned. Documented as a limit; no fix planned.
- Needs from the owner: say whether to propose a fix (BACKLOG RC10).

### B-9 · PL4 Scorecard workflow needs a pinned `ossf/scorecard-action` SHA
- Runs can read only this repository (403 on others), so they cannot look the SHA up.
- Candidate read from the release tag by the owner's chat on 2026-12-12, **not yet confirmed by the owner**: `ossf/scorecard-action` v2.6.0 = `23f22cd43608bae7a1f1fa2603d7314dee9538a5`. Do not use it until the owner confirms.
- Decision needed: `publish_results: true` (badge) needs `id-token: write`, which `check-workflows` allows only in the `release` environment. Without it the workflow can upload SARIF with `security-events: write` only. Scorecard does not run on `pull_request`, so the first real run is after merge.

### B-10 · PV1 attestations need a pinned attest action SHA
- Same limitation as B-9. Candidate, **unconfirmed**: `actions/attest-build-provenance` v4.2.2 = `4d101475d8b20a2381f78447822ac1eab6504dd8`. That action is now a wrapper around `actions/attest`; GitHub says new setups should use `actions/attest` instead.
- Decision needed: the attest job needs `id-token: write` and `attestations: write`; either it runs in the `release` environment or the `check-workflows` rule needs a proposal.

### B-11 · PL2 fuzzing: owner decision
- Needs nightly Rust and `cargo-fuzz` (not installable in the sandbox), a `#[doc(hidden)]` export of the HRESULT mapper so a fuzz crate can reach it (public-surface decision), and a definition of what "TS validator parity" compares. The Rust half would fuzz one `matches!` over three constants.
- Needs from the owner: keep PL2 as written, redefine it, or drop it.

### B-12 · GR3 `createUnlockSession`: go or no-go
- Adds a public export (changes the `check:package` file list, typedoc, README snippet gates), needs new scenario IDs kept in sync across SCENARIOS.md, PLAN §21, the canvas and snapshots, and has an API choice: should `relockOnLock/Suspend/Idle` take an injectable event source (works with Electron `powerMonitor` and plain Node)?
- Needs from the owner: a go, plus that answer.
