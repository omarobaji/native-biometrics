# Plan: native-biometrics, A to Z

> Living document. Update the checkboxes as work lands, and record every change of direction in `local/decisions/` and `local/journal/`.
> Inputs: the research session of 2026-12-05 (see `local/journal/2026-12-05-research-and-design.md`), decisions 0001–0011, and the scenario map in [`design/SCENARIOS.md`](design/SCENARIOS.md). Scenario IDs (L1, W7, D12…) refer to that file.

---

## Contents

1. [Summary](#1-summary)
2. [Milestones and versions](#2-milestones-and-versions)
3. [How to work through this plan](#3-how-to-work-through-this-plan)
4. [Phase 0: Foundations](#phase-0-foundations)
5. [Phase 1: Windows spike](#phase-1-windows-spike-prove-the-risky-parts)
6. [Phase 2: Rust core (Windows)](#phase-2-rust-core-windows)
7. [Phase 3: Node bindings](#phase-3-node-bindings-napi-rs)
8. [Phase 4: TypeScript layer](#phase-4-typescript-layer)
9. [Phase 5: Electron integration](#phase-5-electron-integration)
10. [Phase 6: Isolation (process mode)](#phase-6-isolation-process-mode)
11. [Phase 7: Packaging, CI and release pipeline](#phase-7-packaging-ci-and-release-pipeline)
12. [Phase 8: Dogfood (reference app and early adopters)](#phase-8-dogfood-reference-app-and-early-adopters)
13. [Phase 9: v0.1 public release](#phase-9-v01-public-release)
14. [Phase 10: v0.2 hardening](#phase-10-v02-hardening-focus-assist-worker-mode)
15. [Phase 11: macOS and v1.0](#phase-11-macos-and-v10)
16. [Phase 12: Key-bound mode (v1.x)](#phase-12-key-bound-mode-v1x)
17. [Phase 13: Linux (later)](#phase-13-linux-later)
18. [Phase 14: Maintenance and community](#phase-14-maintenance-and-community)
19. [Testing strategy](#19-testing-strategy)
20. [Documentation workflow](#20-documentation-workflow)
21. [Scenario traceability](#21-scenario-traceability)
22. [Risk register](#22-risk-register)
23. [Open questions](#23-open-questions)
24. [Timeline estimate](#24-timeline-estimate)
25. [Global definition of done](#25-global-definition-of-done)

---

## 1. Summary

**What:** a free, MIT-licensed package that lets Node.js and Electron apps ask the OS "is this the device owner?" through Windows Hello (and Touch ID from v1), with prebuilt binaries, no C++ runtime dependency, typed results and no way to freeze or crash the host app.

**Why:** Electron apps that need Windows Hello depend on NodeRT's `windows.security.credentials.ui`, which is unmaintained, compiles with node-gyp, needs the VC++ runtime DLLs, cannot attach the dialog to the app's window and can crash. No maintained, standalone alternative exists.

**How (decided):** Rust core (`crates/core`) → napi-rs bindings (`crates/node`) → TypeScript API, loader, errors and isolation (`packages/native-biometrics`) → Electron helpers. Published as one npm package plus per-platform binary packages. Static C runtime, enforced in CI.

**Rules (non-negotiable):** very clear errors; graceful failure; every step documented. See [CONTRIBUTING.md](CONTRIBUTING.md).

---

## 2. Milestones and versions

| Milestone | Version | Contents | Exit gate |
|---|---|---|---|
| M0 | — | Repo, tooling, CI skeleton, decisions | Phase 0 done |
| M1 | — | Spike proves HWND prompt, cancel, static CRT on a real device | Phase 1 gate passed |
| M2 | 0.1.0-alpha.N | Windows core + bindings + TS layer + Electron helpers, local builds | Phases 2–5 done |
| M3 | 0.1.0-beta.N | Process isolation + CI-built, signed binaries on npm (prerelease tag) | Phases 6–7 done |
| M4 | 0.1.0 | Dogfooded in a reference app and by early adopters, public release | Phases 8–9 done |
| M5 | 0.2.0 | Focus assist, worker mode, option layers and locks (decision 0022), fixes from real-world reports | Phase 10 done |
| M6 | 0.3.0-beta.N → 1.0.0 | macOS (betas on `next`), then API frozen, stable in production | Phase 11 done |
| M7 | 1.x | Key-bound secrets (experimental first) | Phase 12 done |
| M8 | later | Linux | Phase 13 |

Versioning: semver. During `0.x`, a minor version may contain breaking changes, always listed in the changelog with a migration note. From `1.0.0`, breaking changes only in majors.

---

## 3. How to work through this plan

- **One phase at a time**, in order, except where marked "can run in parallel".
- Each phase has: **Goal**, **Tasks**, **Deliverables**, **Scenarios delivered**, **Tests**, **Docs**, **Exit gate**, **Risks**. Do not start the next phase until the exit gate is met or a decision record explains why it is skipped.
- Before starting a phase: create `local/features/NNNN-<phase>.md` from the template if the phase builds a feature.
- During a phase: one journal file per session in `local/journal/`.
- When a phase ends: tick its boxes here, update the public docs it touches, write a short "phase retro" in the journal (what took longer, what we learned).

---

## Phase 0: Foundations

**Goal:** a repository anyone can clone and build, with the guard rails (lint, tests, CI, docs) in place before real code arrives.

### 0.1 Ownership and naming
- [x] Personal project, MIT. Keep it independent: own time, own machine, own accounts; no third-party code, data or credentials. Record in `local/decisions/0012-project-ownership.md`.
- [ ] **(owner action, prepared in `local/npm-reservation/`)** Reserve the npm name `native-biometrics` (publish a `0.0.0` with only a README stating "in development"), and create the free npm organisation `native-biometrics` for the `@native-biometrics/*` platform packages.
- [ ] **(owner action)** Create the GitHub repository `omarobaji/native-biometrics`. Decided: public from day one (decision 0012).
- [x] Replace `[OWNER]` and `[YOUR NAME]` placeholders in LICENSE, README, SETUP, docs/ERRORS, features.

### 0.2 Repository layout
- [x] Generate a napi-rs project with the napi-rs CLI to see its current conventions (config keys, npm/ folder layout, generated loader), then shape it into:
  ```
  Cargo.toml                    workspace: crates/core, crates/node
  crates/core/                  Rust, no Node dependency
  crates/node/                  napi-rs cdylib → .node
  packages/native-biometrics/   TypeScript package (the one users install)
  npm/                          per-platform packages (generated)
  examples/  docs/  design/  scripts/  spikes/
  ```
- [x] Decide where the napi-rs `package.json` "napi" config lives (napi-rs expects it next to the package that owns the platform packages). Record in `local/decisions/0013-repo-layout.md`, mirror in ARCHITECTURE.md §3.
- [x] npm workspaces for `packages/*` (examples join in Phase 5 when runnable; decision 0013).

### 0.3 Rust tooling
- [x] `rust-toolchain.toml` pinned to a stable version (bump deliberately).
- [x] `.cargo/config.toml` with `+crt-static` for `x86_64-pc-windows-msvc` and `aarch64-pc-windows-msvc` (decision 0004).
- [x] Workspace lints (plus `indexing_slicing`, `unreachable`, `dbg_macro`, `print_*`, `exit`): `unwrap_used`, `expect_used`, `panic`, `todo`, `unimplemented` = deny outside tests; `clippy::pedantic` = warn.
- [x] Release profile: `lto = true`, `codegen-units = 1`, `opt-level = "s"`, `strip = true`, `panic = "unwind"`.
- [x] `rustfmt.toml`.

### 0.4 TypeScript tooling
- [x] TypeScript strict mode, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`.
- [x] Linter/formatter: Biome (decision 0015).
- [x] Test runner: Vitest.
- [x] Build: tsdown producing ESM + CJS + `.d.ts` (Electron main processes are still often CommonJS).
- [x] `exports` map in place (entry stubs, tested for ESM + CJS): `.`, `./electron`, `./electron/preload`, `./testing`, `./package.json`.

### 0.5 Support matrix (decide and record as `local/decisions/0014-support-matrix.md`)
- [x] Node.js: ≥ 22 (Node 20 reached EOL on 2026-04-30).
- [x] Electron: the majors Electron supports plus one older (42–45 today); `utilityProcess` requires Electron 22+.
- [x] Windows: 11 and 10 22H2 / LTSC while Microsoft ships security updates (ESU to 2027–2028); x64 and arm64.
- [x] Node-API version: napi8 (revisit in Phase 3).

### 0.6 CI skeleton (GitHub Actions)
- [x] `ci.yml` on pull requests (first run pending: repository not pushed yet): TS lint + type-check + unit tests (Ubuntu), `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test -p native-biometrics-core` (Ubuntu, mock only), Windows debug build.
- [ ] **(owner action, after the first CI run)** Branch protection on `main`: CI required, no direct pushes.
- [x] Dependabot for npm and Cargo, grouped weekly.

### 0.7 Repository hygiene
- [x] `.editorconfig`, `.gitattributes` (`* text=auto eol=lf`, `*.ps1 eol=crlf`).
- [x] `SECURITY.md` (private vulnerability reporting via GitHub), `CODE_OF_CONDUCT.md`, issue templates (bug report **requires** `npx native-biometrics self-check` output), PR template mirroring the CONTRIBUTING checklist.
- [x] Changesets for changelog and versioning.

**Deliverables:** buildable empty workspace; CI green; decisions 0012–0014.
**Scenarios delivered:** none directly; L2 groundwork (static CRT config).
**Tests:** CI runs an empty test suite on both languages.
**Docs:** SETUP.md scripts made real; ARCHITECTURE §3 updated with the final layout.
**Exit gate:** fresh clone → `npm install && npm run build && npm test` works on Windows and Ubuntu; CI green on a PR.
**Risks:** napi-rs conventions differ from our layout (adapt the layout, not the tool).

---

## Phase 1: Windows spike (prove the risky parts)

**Goal:** answer, on real hardware, the questions that could change the design, before investing in clean code. Spike code lives in `spikes/` and is thrown away.

> **2026-12-05:** run against the real implementation instead of a spike (decision 0016). Checklist and results table: [docs/device-testing/windows.md](docs/device-testing/windows.md). Boxes stay open until the owner runs it on hardware (PIN-only machine: E9 and E17 cannot run there).

### 1.1 Build the spike
- [ ] Minimal napi-rs function `spike_check()` calling `UserConsentVerifier::CheckAvailabilityAsync`.
- [ ] Minimal `spike_verify(hwnd, message)` calling `IUserConsentVerifierInterop::RequestVerificationForWindowAsync` (from the `windows` crate; confirm the module and feature flags that expose it), plus the unowned `RequestVerificationAsync` for comparison.
- [ ] Run WinRT calls on a dedicated thread initialised for the multithreaded apartment. **Never** on Electron's main thread, which Chromium has already set up as a single-threaded apartment (NodeRT called `CoInitializeEx(MTA)` there and ignored the failure).
- [ ] Tiny Electron app in `spikes/electron/` passing `BrowserWindow.getNativeWindowHandle()` (a Buffer holding the HWND).

### 1.2 Experiments (record each result in the journal and in the table below)

| # | Experiment | Question | Result |
|---|---|---|---|
| E1 | Owned vs unowned dialog | Does passing the HWND reliably put the dialog on top of the app? | |
| E2 | Minimized owner window | Does the call fail, restore the window, or show unowned? | |
| E3 | Hidden owner window (`show: false`, tray app) | Same question | |
| E4 | Cancel | Does `IAsyncInfo::Cancel()` dismiss the dialog? What does the operation report? | No: the dialog stays (2026-12-05, decision 0018) |
| E5 | Timeout race | Cancel fires as the user verifies: which result wins? Any late callback? | |
| E6 | App quits mid-prompt | Does the dialog close? Any crash, zombie process or late callback? | |
| E7 | Sleep / lock during prompt | What does the operation return after resume or unlock? | |
| E8 | Remote Desktop session | What do availability and verify return? | |
| E9 | Lockout | How to reproduce `RetriesExhausted`; what the user sees | |
| E10 | Device busy | Can we reproduce `DeviceBusy` (e.g. sign-in settings open)? | |
| E11 | PIN-only machine | Availability and flow with no biometric sensor, PIN only | |
| E12 | Prompt from a helper process | HWND from main passed to a `utilityProcess`: is the dialog still owned and focused? Are foreground rights an issue? | |
| E13 | Message length | Longest `reason` shown without truncation; behaviour beyond | |
| E14 | Static CRT | `dumpbin /dependents` shows no `VCRUNTIME*`, `MSVCP*`, `VCCORLIB*` | |
| E15 | Clean machine | Binary loads in Windows Sandbox without the VC++ redistributable | |
| E16 | Size | Release `.node` size, x64 and arm64 | |
| E17 | arm64 | Cross-build from x64 compiles; runs on an arm64 device if available | |
| E18 | HRESULT catalogue | Every HRESULT observed across E1–E13, with its trigger | |

### 1.3 Outputs
- [ ] Journal entries for each experiment session.
- [ ] Draft HRESULT → result-code mapping table (input to Phase 2).
- [ ] Updated decisions where results contradict assumptions (most likely 0007 and 0008).
- [ ] Answers moved into [§23 Open questions](#23-open-questions).

**Deliverables:** completed experiment table; mapping draft; updated decisions.
**Scenarios informed:** R1, R2, R5, R6, W1–W3, W8–W10, L2.
**Exit gate:** E1, E4 and E14 behave as expected (owned dialog, cancel works, no runtime DLLs). If any fails, stop and write a decision on how to proceed before Phase 2.
**Risks:** the interop call misbehaves for Electron windows; no arm64 or fingerprint hardware available (borrow, or test on a PIN-only machine and note the gap).

---

## Phase 2: Rust core (Windows)

**Goal:** a clean, tested, Node-free Rust crate that does the OS work for Windows.

> **MVP 2026-12-05:** implemented; compiles and passes tests on Linux (mock); the Windows module is written against the `windows` 0.101 sources but **not yet compiled** (no Windows toolchain here). Window policy lives in the core (`HiddenWindowPolicy`) so raw HWND callers get it too.

### 2.1 Public Rust API (`native-biometrics-core`)
- [x] Types:
  - `Availability`: `Available | NotConfigured | DisabledByPolicy | DeviceNotPresent | DeviceBusy | Unsupported`
  - `Outcome`: `Verified | Canceled | RetriesExhausted | DeviceBusy | NotConfigured | DisabledByPolicy | DeviceNotPresent`
  - `OsError { hresult: i32, message: String }`
  - `CoreError` (with `thiserror`): `Os(OsError)`, `WindowUnavailable { reason }`, `Unsupported`, `Canceled`
  - `WindowHandle(isize)` newtype with validation helpers
  - `VerifyRequest { owner: Option<WindowHandle>, message: String }`
- [x] Trait `Authenticator`: `availability()`, `verify(request) -> PendingVerification`, where `PendingVerification` exposes `cancel()` and delivers exactly one result through a callback (no async runtime dependency).
- [x] Implementations: `WindowsAuthenticator`, `UnsupportedAuthenticator`, `MockAuthenticator` (behind a `mock` feature; scriptable results and delays).

### 2.2 Windows implementation
- [x] Dedicated MTA worker thread owning all WinRT calls; requests queued to it.
- [x] Availability via `CheckAvailabilityAsync`.
- [x] Verify via the interop API when `owner` is set, else unowned, with a warning flag in the result so TS can log it.
- [x] Window checks before prompting: `IsWindow`, `IsWindowVisible`, `IsIconic`. Return `WindowUnavailable` with the precise reason; restoring is decided by the caller (TS / Electron helper).
- [x] Completion handler covers completed, error and canceled states. Exactly-once delivery guaranteed with an atomic flag.
- [x] `cancel()` calls `IAsyncInfo::Cancel`; a late completion after cancel is dropped and counted.
- [ ] HRESULT mapping table from Phase 1, unit-tested; unknown HRESULTs pass through as `OsError`. (Pass-through and enum mapping done; table waits for E18.)
- [x] No `unwrap`/`expect`; every `windows::core::Error` mapped with its HRESULT and message.

### 2.3 Tests
- [x] Unit tests with `MockAuthenticator` for exactly-once delivery, cancel-before-start, cancel-after-complete, late completion.
- [x] Mapping tests for every known HRESULT.
- [x] Windows-only integration tests marked `#[ignore]`, run by hand with `cargo test -- --ignored` on a device (needs a human).

**Deliverables:** `crates/core` with docs (`cargo doc`), tests, CI on Windows and Ubuntu.
**Scenarios delivered (core part):** C1–C4, C6, R1, R2 (detection), R6 (cancel), A-stage codes.
**Docs:** ARCHITECTURE §6, §8, §10 updated with what was actually built.
**Exit gate:** all tests green; manual device run of availability + verify + cancel recorded in the journal.

---

## Phase 3: Node bindings (napi-rs)

**Goal:** expose the core to JavaScript safely. Thin layer, no policy.

> **MVP 2026-12-05:** implemented and tested end to end on Linux with the `mock` feature. The HWND crosses the boundary as a decimal string (TS reads the Buffer/bigint), the same format as the helper protocol.

- [x] Internal native API (not public; wrapped by TS):
  - `availability(): Promise<NativeAvailability>`
  - `startVerify(owner: Buffer | bigint | null, message: string): number` (operation id) plus a completion promise
  - `cancel(opId: number): boolean`
  - `nativeInfo(): { version, arch, target, crtStatic }` for self-check
- [x] Promises resolved from the core's callback thread through a napi deferred / threadsafe function. No Tokio.
- [x] HWND conversion: accept the Buffer from `getNativeWindowHandle()` (read pointer-sized little-endian integer) or a `bigint`.
- [x] Panic boundary: enable napi-rs panic catching on every exported function; a panic becomes a JS error with code `unknown` and the panic message in details.
- [x] Operation registry with cleanup when the JS environment shuts down (Electron reload, worker exit), so no callback fires into a dead environment.
- [x] Generated `.d.ts` for the internal API, checked into `packages/native-biometrics/src/native.d.ts`.

**Tests:** Node tests against the real binary on Windows CI (availability only; no prompt in CI); against the mock-feature build on Ubuntu.
**Deliverables:** `.node` built locally for win32-x64 (and arm64 cross).
**Scenarios delivered:** P3 (no crash path), groundwork for R5 (environment cleanup).
**Exit gate:** a Node script on your Windows machine prompts, verifies, cancels and reports the HRESULT on failure; `dumpbin` clean.

---

## Phase 4: TypeScript layer

**Goal:** the public API, exactly as documented in README.md and docs/ERRORS.md.

> **MVP 2026-12-05:** implemented; 154 tests (mock driver, real mock binding, fake Electron, forked helper).

### 4.1 Modules (`packages/native-biometrics/src/`)
- [x] `loader.ts` — ARCHITECTURE §5 steps 1–6: platform detection, `require.resolve` of the platform package with `pathsTried`, ASAR detection, guarded `require`, OS error → `loadReason` mapping, cached result, `reload()`.
- [x] `errors.ts` — `BiometricError` (code, message, why, fix, docsUrl, details), `toString()` in the fixed layout, `toJSON()`.
- [x] `messages.ts` — the message catalogue as data, one entry per code and sub-reason, mirroring docs/ERRORS.md. A test fails if the two drift (parse the Markdown headings).
- [x] `validate.ts` — argument validation; throws `invalid_argument` synchronously (so `verify` is a normal function returning a promise, not an `async` function).
- [x] `window.ts` — normalise `BrowserWindow | Buffer | bigint | undefined` without importing Electron at top level.
- [x] `client.ts` — `createBiometrics(config)`: single flight (W7), timeout (R6), `AbortSignal` (R5), `ifWindowHidden` (W2), late-reply suppression, logger events.
- [x] `logger.ts` — event schema: `load`, `availability`, `prompt.start`, `prompt.end` (code, durationMs), `prompt.late_reply`, `helper.*`; never includes the `reason` text (X12).
- [x] `self-check.ts` — `selfCheck()` report (X4, D15).
- [x] `testing.ts` — `createMockBiometrics({ availability, next, delayMs })` exported as `native-biometrics/testing` (X2, X3).
- [x] `index.ts` — default `biometrics` client, types, re-exports.
- [x] `bin/native-biometrics.js` — CLI: `self-check`, `verify-package` (stub until Phase 7).

### 4.2 Tests (Vitest, any OS, mock driver)
- [x] Every result code produced and documented; `why` and `fix` non-empty for each.
- [x] `toString()` snapshot per code.
- [x] Timeout, abort before start, abort mid-prompt, abort after completion, double call.
- [x] Loader: not found, in ASAR, wrong arch, blocked, other (simulated through an injectable `require`).
- [x] `invalid_argument` cases: empty reason, wrong window type, negative timeout, unknown isolation.
- [x] Import has no side effects (no load until first call) (P1).

**Deliverables:** public API working end-to-end on Windows with the real binary.
**Scenarios delivered:** P1, P2 (in-process part), P4, L3, L4, C6, R4, R5, R6, all result codes, X1–X3, X10–X13.
**Docs:** README API tables verified against the code; docs/ERRORS.md and `messages.ts` in sync.
**Exit gate:** `examples/handling-every-result` and `examples/node-cli-deploy-guard` run on your machine; all tests green.

---

## Phase 5: Electron integration

**Goal:** the safest way to use the package in Electron is also the easiest.

> **MVP 2026-12-05:** helpers implemented and unit-tested against a fake Electron; `examples/electron-unlock` bundles and type-checks. Real-Electron e2e (Playwright) and the hardware run are open.

- [x] `native-biometrics/electron`: `registerBiometricsIpc({ client, isTrustedSender, onVerified?, onFailed?, channelPrefix? })`
  - `ipcMain.handle` for `isAvailable`, `verify`, `cancel`.
  - Rejects calls from untrusted senders (logs and returns `invalid_argument`-style refusal without details).
  - Uses `BrowserWindow.fromWebContents(event.sender)` as owner; restores a minimized window when `ifWindowHidden: "restore"` using Electron's own `restore()`/`show()` (W2).
  - One `AbortController` per window: aborts on window `closed`, app `before-quit` (W8), `powerMonitor` `suspend` and `lock-screen` (W9).
  - Sends the renderer only `{ ok, code, message }`; full details stay in the main process (`onFailed`).
- [x] `native-biometrics/electron/preload`: `exposeBiometrics({ key })` through `contextBridge`, typed `BiometricsBridge` (W12, D17).
- [x] Visibility helper for W6: `isWindowReadyForPrompt(win)` (visible, not minimized, focused).
- [ ] Make `examples/electron-unlock` and `examples/electron-isolation` (isolation part after Phase 6) runnable. (electron-unlock done; electron-isolation stays a reference: needs electron-updater/electron-log.)
- [ ] End-to-end tests with Playwright (now planned as layers L1/L2 of [docs/INTEGRATION-TESTING.md](docs/INTEGRATION-TESTING.md))'s Electron support against the example app using the mock driver injected by the example (never via a package environment variable).

**Scenarios delivered:** W1, W2, W5, W6, W7, W8, W9, W12, U1–U4 (example), D17–D19, A1–A6 (example).
**Docs:** README Electron section; example READMEs; PACKAGING.md checked against the example's builder config.
**Exit gate:** the example app, packaged with electron-builder, unlocks with Windows Hello on your machine; closing it mid-prompt exits cleanly; e2e tests green.

---

## Phase 6: Isolation (process mode)

**Goal:** out-of-process isolation, built in and robust: a native crash or hang ends only a helper process.

> **MVP 2026-12-05:** implemented; tested with a scripted helper and a real `child_process.fork` of `dist/helper.cjs`. `utilityProcess` path needs a run inside Electron.

- [x] Helper entry `helper.js` shipped in the package; loads the binary with the same loader.
- [x] Spawn: Electron main → `utilityProcess.fork(helperPath, [], { serviceName: "native-biometrics" })`; plain Node → `child_process.fork`.
- [x] Protocol over the process message channel, versioned: `{ v: 1, id, type: "ready" | "availability" | "verify" | "cancel" | "result" | "log" | "error", payload }`. Unknown version or type → `helper_failed` with details, never a crash.
- [x] Start-up watchdog `helperStartupTimeoutMs` → `helper_failed` / `start_timeout`.
- [x] Exit handling: open calls resolve `helper_failed` / `crashed`; restart on next call; at most 3 restarts per 60 s, then stay failed until `reload()`.
- [x] HWND passed as a string-encoded integer across the channel (Buffers are not structured-clone-safe in every path).
- [ ] Apply Phase 1 E12 findings on foreground/focus for helper-owned prompts. (Waits for E12.)
- [x] `client.shutdown()`: cancels open prompts, stops the helper, resolves when it has exited (D14 support).
- [x] Logs from the helper forwarded to the client logger with `isolation: "process"`.

**Tests:** kill the helper mid-prompt; helper that never sends `ready`; protocol fuzzing with malformed messages; restart rate limit; shutdown during a prompt.
**Scenarios delivered:** L6, I5, D16, X9.
**Docs:** ARCHITECTURE §7 updated with the real protocol; electron-isolation example runnable.
**Exit gate:** forced helper crash during a real prompt → app keeps running, falls back, next unlock works.

---

## Phase 7: Packaging, CI and release pipeline

**Goal:** every release is built, checked, signed and published by CI; nothing is built on a laptop.

### 7.1 Build matrix
- [ ] Windows x64 on `windows-latest`.
- [ ] Windows arm64: native arm64 runner if available for the repo, else cross-compile on x64 (then run tests on real arm64 hardware manually before release).
- [ ] macOS jobs added in Phase 11.

### 7.2 Gates (all release-blocking)
- [x] `scripts/check/check-pe.mjs` (was `scripts/check-deps.mjs`, renamed in decision 0023): parses `dumpbin /dependents` output and fails on any import outside an allow-list of Windows system DLLs, which includes `vcruntime*`, `msvcp*`, `vccorlib*` (D7, I4). Run by `binaries.yml`; parsing is unit-tested on Linux.
- [x] `scripts/check-size`: fail above 1.5 MB per binary. Run by `binaries.yml`.
- [ ] Clean-machine smoke test: a Windows Server Core container (or similar image confirmed **not** to contain the VC++ redistributable) loads the binary with a portable Node and runs `self-check` (D8, E15).
- [ ] Packaged-app fixtures built in CI: electron-builder with `asarUnpack`, Forge with auto-unpack-natives; run the packaged app with a `--self-check` flag that prints JSON and exits; assert the binary loads from `app.asar.unpacked` (D11, D12, I3).
- [ ] Negative fixture without unpacking → asserts `native_load_failed` / `binary_in_asar` (L4).
- [x] `verify-package` CLI implemented (logic in `src/verify-package.ts`, unit-tested) and used by the fixtures; it checks the target platform/CPU binary is present in a packaged output folder (I3, cross-CPU builds).

### 7.3 Signing
- [ ] Choose Windows signing: free open-source signing programmes (e.g. SignPath Foundation) or a paid cloud signing service. Record in a new decision record `local/decisions/NNNN-code-signing.md` (next free number).
- [ ] Sign `.node` files in CI before packaging the platform packages (D9).

### 7.4 Publishing
- [ ] napi-rs pre-publish step creates/updates `@native-biometrics/binding-win32-x64-msvc` and `@native-biometrics/binding-win32-arm64-msvc` with matching versions (decision 0013). Remove `"private": true` from `packages/native-biometrics/package.json`.
- [ ] npm trusted publishing / provenance from GitHub Actions (no long-lived npm tokens) (D10).
- [ ] Release workflow: tag → build matrix → gates → sign → publish platform packages → publish main package → GitHub release with changelog.
- [ ] Prerelease channel: `next` dist-tag for alpha/beta builds.
- [ ] Rollback procedure documented: `npm deprecate` a bad version, publish a patch; never unpublish.

**Scenarios delivered:** L1, L2, L3, D1–D4, D6–D12, D15, I1–I4.
**Docs:** SETUP §3 and §5, PACKAGING.md, a `RELEASING.md` checklist.
**Exit gate:** `0.1.0-beta.1` published to the `next` tag by CI; installing it in a fresh Electron app on a clean Windows VM works with no build tools present.

---

## Phase 8: Dogfood (reference app and early adopters)

**Goal:** prove it in realistic use before telling the world. This is a personal project, so dogfooding happens in apps you control and with volunteers; any team can adopt it later on its own terms.

- [ ] Grow `examples/electron-unlock` into a **reference app**: realistic vault-unlock flow, packaged with electron-builder, auto-update wired, `isolation: "process"` behind a setting. Use it daily on your own Windows machine(s).
- [ ] Optional: add a `nodert` provider to the reference app behind a flag (`biometricsProvider = "nodert" | "native-biometrics"`) to compare behaviour side by side on the same machine.
- [ ] Opt-in diagnostics in the reference app (no personal data): counts per result code, `native_load_failed` by `loadReason`, `helper_failed` by `helperReason`, prompt durations, isolation mode. Stored locally; exportable for bug reports.
- [ ] Test matrix on real hardware: fingerprint laptop, face camera, PIN-only desktop, arm64 device (borrow), Remote Desktop, sleep/lock, clean VM without the VC++ runtime.
- [ ] Recruit 3–5 early adopters from the `0.1.0-beta` (Electron community, people who hit NodeRT issues on GitHub); ask each for `self-check` output and feedback.
- [ ] Success criteria (write them down before starting): zero freezes or crashes attributable to the package across the test matrix and adopters; every failure seen maps to a documented code with a useful message; no open issue tagged `crash`.
- [ ] Feed every surprise back into the package as an issue + test + docs change.

**Scenarios validated:** all Windows scenarios, especially I1–I5, W4, W9, W10.
**Exit gate:** success criteria met for an agreed period (e.g. four weeks of daily use plus adopter feedback).

---

## Phase 9: v0.1 public release

- [ ] Docs complete and checked against the shipped API: README, ARCHITECTURE, SETUP, ERRORS, PACKAGING, MIGRATING, examples, design/SCENARIOS.
- [ ] `CHANGELOG.md` generated; migration notes from betas.
- [ ] Support policy published (Node, Electron, Windows versions; how long 0.x minors get fixes).
- [ ] `SECURITY.md` live with private reporting enabled.
- [ ] npm keywords and GitHub topics: `electron`, `windows-hello`, `biometrics`, `touch-id`, `napi-rs`, `nodert`.
- [ ] Publish `0.1.0` to `latest`.
- [ ] Announce: a write-up of the native-module failure modes and how the design prevents them (dev.to / personal blog), Electron community channels, relevant subreddits, a PR to awesome-electron lists.
- [ ] Answer early issues quickly; tag "good first issue" items.

**Exit gate:** `0.1.0` on npm; announcement published; issue templates working.

---

## Phase 10: v0.2 hardening (focus assist, worker mode)

- [ ] **Focus assist** (W4, R3; the placeholder `focusAssist` option was removed until this is built): feature file first. Detect the credential dialog window owned by the system's credential UI process, bring it forward using documented Win32 calls, retry briefly, log every attempt and outcome. Opt-in `focusAssist: true`. Written from Microsoft documentation only (decision 0009).
- [x] **Worker mode** (`isolation: "worker"`): load and run the binary in a `worker_thread`; confirm Node-API environment cleanup on worker exit. (2026-12-08: the process helper over a `worker_threads` spawner, same watchdog and restarts; cleanup tested with the mock binding; feature 0006.)
- [x] `reason` length handling based on E13 results (decision 0019: capped at 250 characters; 250 also fit in full on macOS, spike S1.13).
- [ ] Fixes and new HRESULT mappings from dogfood telemetry and public issues.
- [ ] Optional: combined Windows binary package (x64 + arm64) if cross-CPU confusion shows up in issues (decision 0003 follow-up).
- [x] **Option layers and locks** (decision 0022, D-M12): `createBiometrics({ defaults, platforms, lock, onUnsupportedOption })`, `isAvailable({ allowDevicePassword })`, per-platform `reason`, `registerBiometricsIpc({ rendererOptions, resolveOptions })`, `client.options`. Tickets MAC-030 to MAC-036 in [`docs/plans/MACOS-RUNBOOK.md`](docs/plans/MACOS-RUNBOOK.md); design in `local/features/0004-macos-touch-id.md`. Ships on Windows first so adopters move before macOS adds platform keys.

**Exit gate:** `0.2.0` released; focus assist validated on the machines that showed the bug.

---

## Phase 11: macOS and v1.0

The macOS work has its own plan and runbook; they replace the task list that was here (the old draft LAError table is superseded by the error contract in the plan).

- **Plan:** [`docs/plans/MACOS.md`](docs/plans/MACOS.md): architecture, API changes, option layers, error contract, scenarios, packaging, phases M0–M8, spikes S1–S8, risks.
- **Tickets:** [`docs/plans/MACOS-RUNBOOK.md`](docs/plans/MACOS-RUNBOOK.md): MAC-001 to MAC-052, one PR each, ticked there.
- **Design:** [`design/macos/`](design/macos/README.md). **Competitors:** [`docs/research/COMPETITIVE.md`](docs/research/COMPETITIVE.md).
- **Decisions:** 0022 (macOS platform, release placement), 0023 (repository layout v2). **Feature:** `local/features/0004-macos-touch-id.md`.
- **Progress:** MAC-001 to MAC-019 merged (PRs #21 to #23); MAC-020 to MAC-050 in the single `0.2.0-beta.0` PR. Live status: the runbook's Progress section.
- **Releases (0022, D-M12, amended 2026-12-08):** everything ships as `0.2.0-beta.0` on `next` for a whole-package test; `0.2.0` stable waits for Phase 10's exit gate; macOS leaves beta after the device matrix (MAC-051); then `1.0.0`.

### 11.3 1.0 criteria
- [ ] API reviewed and frozen; deprecated names removed.
- [ ] Windows stable in production for at least two months.
- [ ] macOS tested on both CPU types; examples updated ("Unlock with Touch ID").
- [ ] Docs complete for both platforms.

**Scenarios delivered:** platform plan rows for macOS; D13.
**Exit gate:** `1.0.0` released.

---

## Phase 12: Key-bound mode (v1.x)

**Goal:** a secret that can only be released after the OS prompt succeeds (ARCHITECTURE §9), for apps that need more than a UI gate.

- [x] **Threat model first** (`docs/SECURITY-MODEL.md`): what consent mode protects, what key-bound mode adds, what neither protects against (malware running as the user while the app is unlocked).
- [x] API, as built: [docs/rfcs/key-bound-mode.md](docs/rfcs/key-bound-mode.md). First proposal:
  - `createProtectedKey(id, { reason, window })`
  - `unlockProtectedKey(id, { reason, window }) → { ok: true, key: Uint8Array(32) } | { ok: false, code, error }`
  - `deleteProtectedKey(id)`
- [x] Windows: `KeyCredentialManager` create/open, sign a fixed challenge, derive a key from the signature with HKDF-SHA256 (device checks KB1 to KB3, 2026-12-11; KB4 to KB6 open). The signing prompt cannot be owned by a window: the app's window is brought forward first (Q9).
- [ ] macOS: Keychain item protected by an access control requiring current biometrics (`biometryCurrentSet`), so enrolling a new finger invalidates it (document this behaviour).
- [ ] (entry point built, not released) Ship as experimental (`native-biometrics/experimental`) first; independent security review before marking stable.

**Exit gate:** reviewed, documented, tested on both platforms; dogfooded in the reference app.

---

## Phase 13: Linux (later)

- [ ] Research PAM / polkit / fprintd options and distribution differences; prior art: Bitwarden's polkit unlock, node-fprintd.
- [ ] Decide scope: fingerprint via fprintd only, or polkit authentication (password or fingerprint depending on PAM config).
- [ ] Packaging concerns: Flatpak and Snap sandboxes.
- [ ] Until then, `unsupported_platform` with a clear message (C6).

---

## Phase 14: Maintenance and community

- [ ] Test each new Electron major (beta) and Windows feature update (Insider builds when practical).
- [ ] Monthly dependency updates; Rust toolchain bump each quarter.
- [ ] Issue triage within a week; security reports within 72 hours.
- [ ] Find a second maintainer (bus factor), ideally from a team using the package in production.
- [ ] Keep `design/SCENARIOS.md` and the error contract current; every bug becomes a scenario row and a test.
- [ ] Watch for Electron adding a Windows Hello API; if it does, document how this package relates (extras, isolation, key-bound mode) or recommend the built-in.

---

## 19. Testing strategy

| Layer | What | Where it runs | When |
|---|---|---|---|
| Rust unit | Mapping, exactly-once delivery, cancel races (mock authenticator) | Ubuntu + Windows CI | Every PR |
| Rust device | Real availability / verify / cancel | Your Windows machine (`--ignored`) | Each core change, before release |
| TS unit | API, errors, loader, timeouts, abort, single flight (mock driver) | Any OS CI | Every PR |
| Native smoke | Binary loads, `self-check` passes | Windows CI | Every PR |
| Clean machine | Loads without VC++ runtime | CI container + Windows Sandbox | Every release |
| DLL / size gates | Imports and size budget | Windows CI | Every PR |
| Electron e2e | Example app with mock driver (Playwright) | Windows CI | Every PR touching electron helpers |
| Packaged fixtures | electron-builder, Forge, negative ASAR | Windows CI | Every release candidate |
| Manual device matrix | Fingerprint laptop, face camera, PIN-only desktop, arm64, RDP, sleep/lock | By hand, checklist in `RELEASING.md` | Every minor release |
| Real use | Opt-in diagnostics by result code and load reason | Reference app + early adopters | Continuous from Phase 8 |

The scenario table in `design/SCENARIOS.md` doubles as the test checklist: every row must point to an automated test or a manual checklist line.

---

## 20. Documentation workflow

| When | Update |
|---|---|
| Every session | `local/journal/YYYY-MM-DD-topic.md` |
| Every decision | `local/decisions/NNNN-*.md` + ARCHITECTURE §13 row if public |
| Before a feature | `local/features/NNNN-*.md` from the template |
| API change | README tables, examples, `design/SCENARIOS.md` if behaviour changes |
| New/changed error | docs/ERRORS.md + `messages.ts` (test enforces sync) |
| Build/tooling change | SETUP.md |
| Packaging change | docs/PACKAGING.md |
| Phase end | Tick this plan; phase retro in the journal |

Back up `local/` (private repo or synced folder) since git ignores it.

---

## 21. Scenario traceability

| Scenario IDs (design/SCENARIOS.md) | Delivered in |
|---|---|
| P1 Never throws on import | Phase 4 |
| P2 Never blocks the main thread | Phases 3–4 (in-process), 6 (process), 10 (worker) |
| P3 Never crashes the process | Phases 2–3 |
| P4 Every outcome has a name | Phase 4 |
| L1 Prebuilt per OS/CPU | Phase 7 |
| L2 No C++ runtime DLLs | Phase 0 (config), 1 (proof), 7 (gate) |
| L3 Missing optional dependency | Phase 4 (error), 7 (verify-package) |
| L4 Inside ASAR | Phase 4 (detection), 7 (fixture) |
| L5 Antivirus quarantine | Phase 4 (`load_blocked`), 7 (signing) |
| L6 Load hangs → isolation | Phase 6 |
| C1–C4, C6 Availability | Phase 2 |
| C5 Remote Desktop / locked | Phase 1 (E8), Phase 2 |
| R1 Owned dialog | Phases 1–2 |
| R2 Minimized / hidden / tray | Phases 1, 2 (detect), 5 (restore) |
| R3 Dialog behind windows | Phase 10 (focus assist) |
| R4 Second request | Phase 4 |
| R5 Quit / close mid-prompt | Phases 3 (cleanup), 5 (wiring) |
| R6 Timeout | Phases 2 (cancel), 4 (timer) |
| A1–A6, U1–U4 App behaviour | Phase 5 (examples), docs/ERRORS.md guidance |
| W1, W5 Owner window, monitors | Phases 1–2, 5 |
| W2, W3 Hidden / tray | Phase 5 |
| W4 Behind other windows | Phase 10 |
| W6 Launch vs click | Phase 5 |
| W7 Double click | Phase 4 |
| W8 Quit mid-prompt | Phase 5 |
| W9 Sleep / lock | Phases 1 (E7), 5 |
| W10 Remote Desktop | Phases 1 (E8), 2 |
| W11 Message text | Phases 1 (E13), 4, 10 |
| W12 Renderer request | Phase 5 |
| I1–I5 Native-module failure modes | Phases 0, 3, 4, 6, 7 |
| D1–D4, D6–D12, D15 | Phase 7 |
| D5 Mixed-OS lockfiles | Phase 7 docs |
| D13 Universal macOS | Phase 11 |
| D14 Auto-update lock | Phase 6 (`shutdown()`), PACKAGING.md |
| D16–D19 Runtime | Phases 5–6 |
| D20 Logger hook | Phase 4 |
| X1–X13 Developer experience | Phases 4–5, 8 (migration) |
| S1–S8 Unlock sessions (experimental, `createUnlockSession`) | Phase 5 (Electron `powerMonitor` source), TypeScript layer (backlog GR3) |
| O1–O6 Option layers and locks | macOS beta (decision 0022, MAC-030 to MAC-035) |

---

## 22. Risk register

| # | Risk | Likelihood | Impact | Mitigation | Owner |
|---|---|---|---|---|---|
| R-1 | Limited personal time; scope creeps | High | Medium | Strict phase gates; v0.1 is Windows-only; park ideas in `local/features/` instead of building them | You |
| R-2 | Interop API misbehaves with Electron windows | Low | High | Phase 1 E1 gate; unowned fallback | You |
| R-3 | Windows Hello focus bug persists despite HWND | Medium | Medium | Opt-in focus assist (Phase 10); timeout + fallback always | You |
| R-4 | Cross-CPU builds ship without the binary | Medium | High | `verify-package`, clear `binary_not_found`, PACKAGING docs | You |
| R-5 | Code signing cost or approval delays | Medium | Medium | Apply to open-source signing programme early (Phase 7 can start in parallel) | You |
| R-6 | No access to arm64 or face-camera hardware | Medium | Medium | Borrow devices; mark untested configurations in release notes | You |
| R-7 | Single maintainer burnout / bus factor | High | Medium | Keep scope tight; recruit a second maintainer after v0.1 | You |
| R-8 | GPL code accidentally copied | Low | High | Rule in CONTRIBUTING; implement from OS docs; review PRs for it | You |
| R-9 | Electron ships a Windows Hello API | Low | Medium | Value remains in isolation, errors, key-bound mode; reassess | You |
| R-10 | WinRT threading bugs (apartment, late callbacks) | Medium | High | Dedicated MTA thread; exactly-once flag; cancel/late tests | You |
| R-11 | Package name taken before reservation | Low | Low | Reserve in Phase 0; alternatives checked free on 2026-12-05 | You |
| R-12 | Supply-chain attack on the published package | Low | High | Trusted publishing, provenance, 2FA, no install scripts, minimal deps | You |

---

## 23. Open questions

| # | Question | Answered by |
|---|---|---|
| Q1 | Exact behaviour with minimized vs hidden owner windows | Phase 1 E2–E3 |
| Q2 | Does `IAsyncInfo::Cancel` dismiss the dialog every time? | Answered 2026-12-05: **no**, never (build 26300, owned and unowned). Decision 0018 |
| Q3 | What Remote Desktop returns | Phase 1 E8 |
| Q4 | Reason text length limit | Phase 1 E13 |
| Q5 | Do helper-process prompts keep ownership and focus? | Phase 1 E12 |
| Q6 | What exactly freezes an Electron main process when a native module fails (loader dialog vs blocking wait)? | Reproduce with NodeRT on a clean VM during Phase 1; note in journal |
| Q7 | Which code-signing route | Phase 7, code-signing decision record |
| Q8 | Public or private repo until v0.1 | Phase 0 |
| Q9 | Can the KeyCredentialManager signing prompt be owned by a window? | Answered 2026-12-11: no, `KeyCredentialManager` takes no window; the app's window is brought forward first (docs/rfcs/key-bound-mode.md) |
| Q10 | `allowDevicePassword` default on macOS | Answered 2026-12-08: `true`, set and lockable by the app (decision 0022, D-M1) |
| Q11 | Does the dialog show, and with which name and icon, from a plain Node CLI? | macOS spike S2 (MAC-008) |
| Q12 | Does a `utilityProcess` prompt show the app's or the Electron Helper's name? | macOS spike S3 (MAC-008); decides D-M7 |
| Q13 | Does `LARightStore` (macOS 13+) need the same entitlements as a keychain item with `biometryCurrentSet`? | Phase 12 research (KB0) |
| Q14 | Should `timeoutMs` get a macOS-only default, now that cancel closes the dialog there? | Recommendation: no, one behaviour on every platform; confirm in M4 |

---

## 24. Timeline estimate

Assumes about 10 hours per week of focused work. Treat as a planning aid, not a promise; revisit after Phase 1.

| Phase | Effort (hours) | Calendar at 10 h/week |
|---|---|---|
| 0 Foundations | 10–15 | ~1.5 weeks |
| 1 Windows spike | 15–25 | ~2 weeks |
| 2 Rust core | 20–30 | ~2.5 weeks |
| 3 Node bindings | 10–15 | ~1.5 weeks |
| 4 TypeScript layer | 20–30 | ~2.5 weeks |
| 5 Electron integration | 15–20 | ~2 weeks |
| 6 Process isolation | 15–20 | ~2 weeks |
| 7 Packaging / CI / release | 20–30 | ~2.5 weeks (signing can start in parallel from Phase 2) |
| **Subtotal to 0.1.0-beta** | **125–185** | **~3–4.5 months** |
| 8 Dogfood | 15–25 + waiting for feedback | ~4–6 weeks |
| 9 Public 0.1.0 | 5–10 | ~1 week |
| 10 v0.2 (incl. option layers, MAC-030 to MAC-036: 8–11 h) | 28–41 | ~3.5 weeks |
| 11 macOS + 1.0 (`docs/plans/MACOS.md`: 60–85 h, less the option layers above) | 52–74 | ~6–7 weeks + dogfood time |
| 12 Key-bound mode | 40–60 | ~5 weeks |

Biggest uncertainties: Phase 1 findings (could add or remove work in 2, 5, 6, 10) and code signing lead time.

---

## 25. Global definition of done

A task, feature or phase is done only when:

- [ ] Code merged with CI green (lint, types, clippy, tests, DLL and size gates where relevant).
- [ ] Every failure path returns a typed result or a `BiometricError` with message, why, fix, docs link and details (Rule 1).
- [ ] No path can throw on import, block the JS thread or crash the process (Rule 2).
- [ ] Tests cover the happy path and each failure path.
- [ ] Public docs updated in the same PR; examples still run.
- [ ] `local/` journal, decision and feature files updated (Rule 3).
- [ ] Relevant rows in `design/SCENARIOS.md` and §21 of this plan point to the delivering code and tests.
