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

- **Runs 51–54 (13 Dec):** PV1 attest job, PL4 Scorecard, GR3 `createUnlockSession` (new experimental API, `0a297de`; checklist M19 needs a device), GR4a core-publish dry run, GR4b findings (proposed decision 0001). CI green.

### Behaviour changes made unattended (worth a human read)

- Loader looks in `app.asar.unpacked` first (run 25, `1a932d1`). `isTrustedSender` now gets `senderFrame`, must return exactly `true`; a throwing one is untrusted; a throwing `onVerified` answers `{ ok: false, code: "unknown" }` (run 20, `aaf0673`).
- Validation: `timeoutMs` / `helperStartupTimeoutMs` below 1 throw `invalid_argument` (TS7). A helper that cannot spawn resolves `helper_failed` / `spawn_failed` and the next call retries (TS5; owner accepted `eb41c3f`).
- Public API: 7 types newly exported (DOC5); `self-check` gained `packageIdentity` and `binarySignature` (new `wintrust`/`crypt32` imports on the DLL allow-list).
- Unpinned/odd choices: Miri job uses an unpinned nightly (non-blocking); lychee excludes npmjs.com, libraries.io, core.trac.wordpress.org; `tools/typedoc` pins TypeScript 6 (2 moderate advisories in a dev tool, not covered by the audit job); `serde_core`/`serde_derive` bumped to 1.0.230 because 1.0.229 was yanked.

## Entries

### 2026-12-13 · run 55
- Done: GR1 `@native-biometrics/nodert-compat` (4d11fc8), CI green (25 checks) on the 2nd attempt (typecheck ran before any build; fix `1a24281`).
- Changed: new package (not yet published); `set-version`/`check-versions` cover it; `release.yml` packs and publishes it last; MIGRATING-FROM-NODERT gains "One-line migration".
- Needs owner: glance at the lossy mapping (codes without a NodeRT value arrive as `err`).
- Note: another Claude session pushed `0783b0e` (root typecheck builds first) to this branch at the same time; both fixes are kept.

### 2026-12-13 · run 56
- Done: PK4 signed fixtures `builder-signed` / `forge-signed` (`d3140b7`, PowerShell env fix `40d3623`), CI green (25 checks); the `.node` in `app.asar.unpacked` carries the app's signature with `signExts: [".node"]` (builder) and `windowsSign` (Forge).
- Changed: docs/PACKAGING.md "Signing your app so it also signs our binary" + README pointer. Without `signExts` was not tested.
- Needs owner: no. Note: another session pushed the same PowerShell fix at the same time; theirs was kept.

### 2026-12-13 · run 57
- Done: EX1 `templates/electron-builder` and `templates/electron-forge-vite` (`1ffb072`), CI green (25 checks); fixtures runner packages both on Windows and `verify-package` passes.
- Changed: new folders, README links them. Forge+Vite needs `packagerConfig.ignore` to keep `node_modules/native-biometrics` (the Vite plugin packs only `.vite/`); the template does it.
- Needs owner: no (launching the templates on a device is untested).

### 2026-12-13 · owner request: GR1 shim moved into the main package
- Done: `@native-biometrics/nodert-compat` removed; the same code and tests now live at `packages/native-biometrics/src/nodert.ts` and `test/unit/nodert.test.ts`, exported as `native-biometrics/nodert`. Removed from `release.yml`, `set-version`, `check-versions` and the root scripts; RELEASING.md is back to five packages; B-11 closed (no sixth npm name to reserve); MIGRATING-FROM-NODERT.md and README point at the new import.
- Changed: `check-package.mjs` expects the extra `nodert` files and the shared `index`/`src` chunks (nodert imports `./index.js`, so both entries share one default client).
- Needs owner: no. The unpublished-package README is gone; its content is in docs/MIGRATING-FROM-NODERT.md.

### 2026-12-14 · run 58
- Done: fixed Biome lint error in `check-workflows.test.mjs` (`5592986`); lint now green. CI still red only on the size budget (B-12).
- Changed: nothing user-visible (test file formatting).
- Needs owner: yes, B-12 (raise the package size budgets or cut code).

### 2026-12-14 · owner request: CI red on size budget
- Done: raised `check-package.mjs` budgets to 110 kB packed / 380 kB unpacked (measured 102 381 / 359 988); B-12 closed. RUNBOOK hard limit 9: never leave CI red.
- Needs owner: no.

### 2026-12-15 · run 59
- Done: main CI was red only on a lychee 503 (googlesource); re-run once, green. GR2 moved to BLOCKED (B-13), nothing built.
- Changed: docs only (BACKLOG, BLOCKED, JOURNAL).
- Needs owner: yes, B-13 (GR2 needs a live session to verify links).

### 2026-12-15 · run 60
- Done: KB0 closed as superseded by #35 (all three documents exist, device questions are in the checklist); docs only.
- Changed: BACKLOG only.
- Needs owner: no (B-13 still open).

### 2026-12-25 · run 61
- Done: PR #46 was red only on a cancelled macOS job (no runner, B-14); re-ran it, passed; CI green (22 checks) on `4bab325`. macOS queued again on the docs commit, B-14 reopened.
- Changed: docs only (BLOCKED, JOURNAL).
- Needs owner: no (B-13 still open).

### 2026-12-26 · run 62
- Done: no backlog task doable; CI green (22 checks, incl. both macOS jobs) on `0d69b4a`, but the macOS fixtures job queued again on the docs commit; B-14 stays open.
- Changed: docs only (BLOCKED, JOURNAL).
- Needs owner: no (B-13 still open).
