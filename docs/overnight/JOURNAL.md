# Overnight journal

Keep this file under ~40 lines. Format and rules are in [RUNBOOK.md](RUNBOOK.md):
append one entry only for a run that **changed something**; fold older entries
into the summary. An idle run appends nothing (see "Idle runs" in the runbook).

Full history before the 2026-12-12 cleanup: `git show 133512c:docs/overnight/JOURNAL.md`.

## Summary of runs 0–50 (2026-12-06 → 2026-12-12)

- **Run 0:** audit of commit 67d5948; wrote RUNBOOK, BACKLOG, checklist.
- **Runs 1–6 (06 Dec):** supply chain (SC1–SC6), Rust core hardening (RC1–RC9), coverage start. CI green throughout.
- **Runs 7–15 (07 Dec, partly interactive with the owner):** review fixes of PR #2; owner decisions B-3..B-6; RC5, TS1–TS9, PK1–PK3, RE1–RE3; device A results; `0.1.0-beta.1` published by the owner with provenance.
- **Runs 16–29 (08–09 Dec):** `verify-package` tests, SECURITY-MODEL, README snippet check, Electron lifecycle and security review (EL3–EL5), TROUBLESHOOTING, nightly workflow, packaged-app fixtures (EL1), SUPPORT.md, scenario traceability, TypeDoc, lychee link check, Electron 43/44/45 matrix.
- **Runs 30–42 (10–11 Dec):** SBOMs, safeStorage example, WebAuthn doc, reproducible-build check, Miri, Windows arm64 job, benchmarks, nightly fix, CI timing, package identity, binary signature in `self-check`.
- **Runs 43–50 (11–12 Dec):** idle. The owner answered the open decisions on 2026-12-12 (BACKLOG "Ready to start": PV1, PL4, GR3; PL2 dropped, RC2 closed). What is left needs a device or the owner, or was never started (BACKLOG "Not started").

### Behaviour changes made unattended (worth a human read)

- Loader looks in `app.asar.unpacked` first (run 25, `1a932d1`). `isTrustedSender` now gets `senderFrame`, must return exactly `true`; a throwing one is untrusted; a throwing `onVerified` answers `{ ok: false, code: "unknown" }` (run 20, `aaf0673`).
- Validation: `timeoutMs` / `helperStartupTimeoutMs` below 1 throw `invalid_argument` (TS7). A helper that cannot spawn resolves `helper_failed` / `spawn_failed` and the next call retries (TS5; owner accepted `eb41c3f`).
- Public API: 7 types newly exported (DOC5); `self-check` gained `packageIdentity` and `binarySignature` (new `wintrust`/`crypt32` imports on the DLL allow-list).
- Unpinned/odd choices: Miri job uses an unpinned nightly (non-blocking); lychee excludes npmjs.com, libraries.io, core.trac.wordpress.org; `tools/typedoc` pins TypeScript 6 (2 moderate advisories in a dev tool, not covered by the audit job); `serde_core`/`serde_derive` bumped to 1.0.230 because 1.0.229 was yanked.

## Entries

### 2026-12-11 · run 42
- Done: PV2 `self-check` binary signature (`2ef242b`, fix `9ea5c3b`, CI green, 25 checks).
- Verified on the Windows runner: unsigned build → `unsigned`; self-signed copy → `invalid` (0x800B0109, untrusted root); with the cert trusted → `signed` with signer.
- Needs owner: glance at the DLL allow-list change.
- Next: nothing agent-doable is queued except the "Not started" items in BACKLOG.

Last idle run: run 50 (2026-12-12), same blockers, no commit needed.

### 2026-12-13 · run 51
- Done: PV1 `attest` job in `release.yml` (`actions/attest` v4.2.2, release env, real runs only); `check-workflows` allows `attestations: write` only there; docs in README and PACKAGING. CI green (21 checks).
- Done: PL4 `scorecard.yml` (SARIF only, pinned v2.6.0) + PACKAGING section; CI green (21 checks) for both.
- Needs owner: no (first real release is the first run of the attest job).

### 2026-12-13 · run 52
- Done: GR3 `createUnlockSession` (experimental, `0a297de`), CI green (21 checks); scenarios S1–S8, README, example `unlock-session`, `electronPowerEvents()`, `createMockPowerEvents()`.
- Changed: new public API (`createUnlockSession` + types); `check-package` chunk name `client-HASH.d.*` → `session-HASH.d.*`.
- Needs owner: glance at the API shape; checklist row M19 needs a device.

### 2026-12-13 · run 53
- Done: GR4a `core-publish-dry-run` CI job (`c4492c1`), CI green (22 checks). `publish = false` kept in the repo.
- Needs owner: GR4b (Tauri findings) left; crates.io name and docs.rs unchecked.

### 2026-12-13 · run 54
- Done: GR4b(b) findings as proposed decision 0001 (docs only; official Tauri biometric plugin lists Android/iOS/macOS, not Windows). No code changed.
- Needs owner: accept/reject 0001; no plugin scaffolded.

### 2026-12-13 · run 55
- Done: GR1 `@native-biometrics/nodert-compat` (4d11fc8), CI green (25 checks) on the 2nd attempt (typecheck ran before any build; fix `1a24281`).
- Changed: new package (not yet published); `set-version`/`check-versions` cover it; `release.yml` packs and publishes it last; MIGRATING-FROM-NODERT gains "One-line migration".
- Needs owner: glance at the lossy mapping (codes without a NodeRT value arrive as `err`).
- Note: another Claude session pushed `0783b0e` (root typecheck builds first) to this branch at the same time; both fixes are kept.

### 2026-12-13 · run 56
- Done: PK4 signed fixtures `builder-signed` / `forge-signed` (`d3140b7`, PowerShell env fix `40d3623`), CI green (25 checks); the `.node` in `app.asar.unpacked` carries the app's signature with `signExts: [".node"]` (builder) and `windowsSign` (Forge).
- Changed: docs/PACKAGING.md "Signing your app so it also signs our binary" + README pointer. Without `signExts` was not tested.
- Needs owner: no. Note: another session pushed the same PowerShell fix at the same time; theirs was kept.
