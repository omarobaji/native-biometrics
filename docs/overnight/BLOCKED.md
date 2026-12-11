# Blocked items and owner questions

Open items only; delete an item once resolved and note it in JOURNAL.md.
Format is in [RUNBOOK.md](RUNBOOK.md).

### B-0 · Sandbox cannot run the Windows target or the pinned Rust toolchain · 2026-12-06
- What I tried: `rustup` for 1.100.0, `rustup target add x86_64-pc-windows-msvc` in the cloud sandbox.
- What failed: `static.rust-lang.org` is not reachable from the sandbox (proxy refuses the tunnel).
- What I need from the owner: nothing. Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable` (1.97). A green sandbox check is not proof for `crates/core/src/platform/windows/hello.rs`.


### B-7 · Owner decisions waiting (not blocking runs) · 2026-12-07
- RC10: whether to act on the orphaned-dialog finding depends on M18.

### B-9 · PL4 Scorecard workflow needs a pinned `ossf/scorecard-action` SHA · 2026-12-10
- What I tried: reading the latest release tag and its commit SHA of `ossf/scorecard-action` with `gh api`, to pin it like every other action (check-workflows requires a full 40-hex SHA).
- What failed: this run's GitHub access covers only `omarobaji/native-biometrics`, so the read was refused (HTTP 403). I did not invent a SHA or look for another route.
- What I need from the owner: either a run with that repository readable, or the SHA of the current `ossf/scorecard-action` release. Two design points for whoever writes it: (1) `publish_results: true` (needed for the badge) requires `id-token: write`, which `check-workflows` allows only in the `release` environment, so the badge needs an owner decision on that rule (proposal first); without it the workflow can upload SARIF with `security-events: write` only. (2) Scorecard does not run on `pull_request`, so the first real run happens after merge to main (like `nightly.yml`).


### B-10 · PV1 attestations need a pinned `actions/attest-build-provenance` SHA · 2026-12-11
- What I tried: reading the latest release tag and commit SHA of `actions/attest-build-provenance` with `gh api` to pin it (check-workflows requires a full 40-hex SHA).
- What failed: the run's GitHub access covers only `omarobaji/native-biometrics`; the read was refused (HTTP 403). I did not invent a SHA or look for another route.
- What I need from the owner: the SHA of the current `actions/attest-build-provenance` release (or a run with that repo readable). Design note: attest job after `pack`, real runs only (`!inputs.dry_run`), permissions `contents: read`, `id-token: write`, `attestations: write`; `check-workflows` allows `id-token: write` only in the `release` environment, so either the job uses that environment or the rule needs an owner decision (proposal first).
