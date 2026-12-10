# macOS runbook: tickets from repo restructure to 1.0

Companion to [`MACOS.md`](MACOS.md) (the why and the design). This file is the **how**: numbered tickets in execution order, each with files, signatures, tests and a done-check. An agent should be able to take tickets top to bottom without design calls of its own; where a hardware spike can change a ticket, both branches are written out.

Written 2026-12-08 against `522c9ea` (0.1.0-beta.1 published); reconciled the same day with `main` at `601ced8` (overnight hardening, PR #20: `src/verify-package.ts`, `docs/TROUBLESHOOTING.md` with a drift test, `docs/SECURITY-MODEL.md`, README snippet and example typechecks, Electron `senderFrame`, nightly workflow). Decisions: 0022 (macOS platform), 0023 (layout v2); 0024 is reserved by `LINUX.md`.

## Progress

- **Done:** MAC-001 to MAC-006 (PR #21). MAC-007, MAC-008 first run (PR #22). MAC-010 to MAC-019 (PR #23).
- **Shipped as `0.2.0-beta.0` (PR #26, owner 2026-12-08, amends D-M12):** MAC-020 to MAC-024, MAC-030 to MAC-035, MAC-037 to MAC-048, MAC-050; PLAN Phase 10 worker mode.
- **Done on the Mac 2026-12-10 (through the npm package, [device-testing/macos.md](../device-testing/macos.md#package-checks-2026-12-10)):** install, self-check, verify (touch, password, Cancel, Esc, timeout, lockout), `isolation` process and worker, `verify --electron`; S2.2 (Cursor), S4.1, S4.2, S7.1, S8 (Rosetta). The `device_*` Rust tests are covered by those runs (no clone on that Mac). **MAC-049 closed with no change:** the dialog comes to the front and takes focus (S4.1, S4.2), so macOS needs no focus workaround. S7.1 corrected the docs: a screen lock does not end the prompt.
- **Still open on a Mac:** S1.15 clamshell, S1.16 no fingerprints, S2.4 ssh, S3 helper name, S4.3 second display, S5, S6, S7.2 sleep, S7.3 user switch; MAC-051 device matrix (an Intel Mac, a Mac without Touch ID).
- **Not started:** focus assist (Phase 10, Windows, needs the owner's Windows machine); MAC-052 (docs and 1.0).

## How to use this file

- One ticket = one branch = one PR, unless the ticket says otherwise. Branch name `mac/<ticket-id>-<slug>`.
- Every PR follows CONTRIBUTING (rules 1–3), adds a changeset when it changes published behaviour, and updates the docs listed in the ticket.
- A ticket is done when its **Check** passes and CI is green. Tick it here and in `PLAN.md`.
- **Needs Mac** marks tickets that need the Mac with Touch ID; everything else runs on Windows, in the Linux VM or in CI.
- Spike-dependent tickets say **If S1…** / **If S3…**. Do the branch the spike result picks and delete the other from this file in the same PR.

## Release placement (decision 0022, D-M12; owner 2026-12-08)

| Release | Contents | Dist-tag |
|---|---|---|
| no release | MAC-001 to MAC-009 (decisions, restructure, CI scaffolding, spikes): internal only | — |
| **0.1.0** | Windows, PLAN.md Phase 9 (unchanged) | `latest` |
| **0.2.0** | Option layers and locks (MAC-030 to MAC-036) **together with PLAN.md Phase 10** (focus assist, worker mode); Phase 10's exit gate applies | `next`, then `latest` per RELEASING.md |
| **0.3.0-beta.N** | macOS binary and backend (MAC-010 to MAC-029, MAC-037 to MAC-052) | `next` only |
| **1.0.0** | macOS stable after M7 dogfood; API frozen (PLAN.md 1.0 criteria). No `0.3.0` stable in between. | `latest` |

**Amended 2026-12-08 (owner):** everything (option layers, worker mode, the whole macOS switch-on) goes into one PR and ships as **`0.2.0-beta.0` on `next`**, installed and tested as a whole from npm. `latest` is not touched. Rules 1 and 2 below are superseded for this beta; the 0.2.0 stable release still waits for Phase 10's exit gate (focus assist) and the macOS device matrix decides when macOS leaves beta.

Rules (original):
1. No macOS package is published before `0.1.0` and `0.2.0` are on `latest`.
2. **Switch-on tickets** merge to `main` only after `0.2.0` is cut: MAC-023 (darwin loader targets), MAC-037 to MAC-043 (TS macOS surface), MAC-047 (publish the darwin package). Earlier macOS tickets change nothing for Windows users and may merge before; otherwise a `0.2.x` cut from `main` would point Macs at an unpublished package (`binary_not_found` instead of `unsupported_platform`).
3. Backlog RC2 (edits `hresult.rs`) lands before MAC-003 or after it, and overnight runs pause while MAC-003 is open.

Why options first: they change the public API on every platform. Shipping them on Windows first lets current adopters move before macOS adds platform keys. Tying them to Phase 10 means the macOS betas also wait for focus assist (owner's choice; Rust work can still merge).

---

## Dependency graph

```mermaid
flowchart LR
  M0[MAC-001..006<br/>decisions, restructure, CI] --> S[MAC-007..009<br/>spikes S1-S8]
  M0 --> O[MAC-030..036<br/>option layers, 0.2.0]
  S --> C[MAC-010..019<br/>Rust core]
  C --> N[MAC-020..024<br/>bindings, build]
  N --> T[MAC-037..043<br/>TS macOS]
  O --> T
  N --> CI[MAC-044..048<br/>CI, packaging]
  T --> E[MAC-049..050<br/>Electron, examples]
  CI --> D[MAC-051<br/>device matrix]
  E --> D --> R[MAC-052<br/>docs, 1.0]
```

---

## M0 · Decisions, restructure, scaffolding

### MAC-001 · Decision record 0022 (macOS platform) · done
- **Files:** `local/decisions/0022-macos-platform.md` (template `local/templates/decision.md`), ARCHITECTURE §13 row.
- **Content:** D-M1 to D-M10 and D-M12 from `MACOS.md` §Decisions and this file. Amend 0003 (package list), 0011 (scope wording), 0013 (universal package name), 0014 (macOS row: macOS 11.0+, x64 + arm64 via one universal binary).
- **Check:** each amended record has a "Changelog" line pointing to 0022.

### MAC-002 · Decision record 0023 (repo layout v2) and feature file · done
- **Files:** `local/decisions/0023-repo-layout-v2.md`, `local/features/0004-macos-touch-id.md`, `PLAN.md` Phase 11 (replace its task list with a link to this runbook).
- **Check:** PLAN.md Phase 11 links `docs/plans/MACOS.md` and this file.
- **Also:** PLAN.md §2 M5/M6 rows, Phase 10 (option layers), §23 Q10–Q14, §24 hours; ARCHITECTURE §13 row 0023; this runbook and `MACOS.md` reconciled with `main` at `601ced8`.

### MAC-003 · Moves-only restructure (one PR, no behaviour change) · done
Run on the owner's machine or after delete permission (git moves delete). Use `git mv` for every row.

| From | To |
|---|---|
| `crates/core/src/windows_hello.rs` | `crates/core/src/platform/windows/hello.rs` (split in MAC-004); new thin `windows/mod.rs` declares `hresult` (every OS in tests) and the Windows-only modules |
| `crates/core/src/hresult.rs` | `crates/core/src/platform/windows/hresult.rs` |
| `crates/core/src/unsupported.rs` | `crates/core/src/platform/unsupported.rs` |
| (new) | `crates/core/src/platform/mod.rs`: `cfg` dispatch and `system_authenticator()` body |
| `packages/native-biometrics/src/validate.ts` | `src/options/validate.ts` |
| `packages/native-biometrics/src/loader.ts` | `src/loader/index.ts` (split in MAC-005) |
| `packages/native-biometrics/src/messages.ts` | `src/messages/index.ts` (split in MAC-005) |
| `test/{client,cancel-semantics,driver,error-contract,messages,logging,validate-edge,validate-fuzz,self-check,cli,verify-package}.test.ts` | `test/unit/` |
| `test/loader.test.ts` | `test/loader/` |
| `test/{process,helper,protocol}.test.ts` | `test/isolation/` |
| `test/{electron,electron-lifecycle,electron-security,preload-sandbox,preload-unit}.test.ts` | `test/electron/` |
| `test/{exports,public-api}.test.ts`, `public-api.test-d.ts` | `test/types/` |
| `test/native-mock.test.ts` | `test/unit/` |
| `scripts/{build-native,inject-bindings,sync-package-docs,set-version}.mjs` (+ their `*.test.mjs`) | `scripts/build/` |
| `scripts/check-*.mjs` and their `*.test.mjs` (incl. `check-examples`, `check-readme-snippets`), `release-guard*.mjs` | `scripts/check/` (`check-deps` → `check-pe`) |
| `scripts/{smoke-native,probe-cancel,probe-helper-restart}.mjs` | `scripts/device/` |
| `scripts/check-prereqs.ps1` | `scripts/setup/` |
| `docs/DEVICE-TESTING.md` | `docs/device-testing/windows.md` |
| ARCHITECTURE.md §10 | `docs/platforms/windows.md` (ARCHITECTURE keeps one paragraph and a link) |

- **Also update in the same PR:** root `package.json` scripts, package `package.json` scripts, `tsdown.config.ts` entries, `vitest.config.ts` include globs and coverage paths, `.github/workflows/*.yml` script paths (incl. `nightly.yml`), `scripts/check/check-workflows.mjs` expectations, `scripts/check/check-package.mjs` exact file list (dist paths unchanged), import paths in moved files, `CONTRIBUTING.md`, `SETUP.md`, `ARCHITECTURE.md` §3, README links, `docs/RELEASING.md`, `docs/TROUBLESHOOTING.md` and `docs/SECURITY-MODEL.md` links, `docs/overnight/RUNBOOK.md` and `BACKLOG.md` paths, `local/README.md`. `src/verify-package.ts`, `src/cli.ts` and `src/self-check.ts` stay where they are.
- **Check:** `npm run check` green; `git log --follow` works on a moved file; packed tarball file list identical to `main` (the `check:package` gate proves it); `grep -rn "scripts/check-deps\|src/validate.ts\|windows_hello.rs" --include=*.{md,json,yml,mjs,ts,rs}` returns nothing outside CHANGELOG history.

### MAC-004 · Split the Windows module · done
- `platform/windows/hello.rs` keeps `WindowsAuthenticator`; move the WinRT worker (`run_on_winrt_thread`, `start_winrt_thread`, `Job`) to `winrt_thread.rs`; move `prepare_owner_window`, `owner_has_hello_dialog`, `is_foreground`, `to_hwnd` to `window.rs`. No logic change.
- **Check:** `cargo test`, `cargo clippy --target x86_64-pc-windows-msvc -D warnings` green; Windows CI job green.

### MAC-005 · Split loader and messages · done
- `src/loader/targets.ts`: `SUPPORTED_TARGETS` and `platformPackageName`/`binaryFileName`; `src/loader/classify.ts`: `classifyLoadError`, `isInsideAsar`; `src/loader/index.ts`: `loadBinding`, `defaultLoaderEnvironment`.
- `src/messages/common.ts`: today's `MESSAGES`, `LOAD_MESSAGES`, `HELPER_MESSAGES`; `src/messages/win32.ts`: empty override map typed `Partial<Record<SimpleCode, Partial<MessageEntry>>>`; `src/messages/index.ts`: `messagesFor(platform)` merging common + overrides; `fill` unchanged.
- **Check:** messages drift test unchanged and green; no public export changes (`exports.test.ts`).

### MAC-006 · CI scaffolding for Apple targets (no macOS code yet) · done
- `rust-toolchain.toml` targets add `aarch64-apple-darwin`, `x86_64-apple-darwin`; `deny.toml` `[graph] targets` add both.
- `ci.yml` rust job: `cargo check --workspace --all-targets --target aarch64-apple-darwin` and the x86_64 one (expected to pass now; no Apple code yet).
- `ci.yml` msrv job: the same Apple check on 1.88 (`cargo +1.88 check ... --target aarch64-apple-darwin`), for the reason RC11 added the Windows one: macOS-only code is not compiled on Linux. The objc2 crates' `rust-version` must stay ≤ 1.88 (MAC-011 checks it).
- **Check:** CI green. If the check needs an Apple SDK on Linux once objc2 lands (MAC-011), move it to the macOS job and note it in SETUP.
- **Result (PR #21):** both Apple `cargo check` steps pass on `ubuntu-latest` without an SDK (no Apple code yet). Note for MAC-011: `objc2` and `block2` refuse non-Apple targets at compile time, so the Linux check covers macOS code only for the Apple triples, which is what these steps run.

---

## M1 · Hardware spikes (Needs Mac)

### MAC-007 · Spike harness
- `spikes/macos/la-probe/` (throwaway crate, not a workspace member): a CLI that runs one scenario per flag: `--availability <policy>`, `--verify <policy> --reason <text>`, `--cancel-after <ms>`, `--titles`. Prints JSON: `{ ok, domain, code, localizedDescription, ms }`. Uses `objc2-local-authentication` exactly as MAC-012 will.
- `spikes/macos/README.md`: Mac setup (build on the Mac, or download the universal binary from the `spikes.yml` workflow) and exact steps for S1, S2, S4–S8 with what to record.
- `.github/workflows/spikes.yml`: builds both slices on `macos-26`, merges, ad-hoc signs, runs `info` and `availability` (never `verify`), uploads `la-probe-universal`.
- **Moved:** `node-probe.mjs` and spike S3 (prompt from an Electron `utilityProcess`) need the real binding, so they come with MAC-020. S2.3 in the guide runs the probe as a child of `node` as a first look. S3 only decides D-M7 (docs recommendation), not the core, so M2 is gated by S1 and S2.
- **Check:** builds on the Mac with `cargo run`, or the `spikes.yml` run is green. Type-checked and clippy-clean (pedantic) on Linux against the real bindings via objc2's GNUstep backend, which is an approximation.

### MAC-008 · Run spikes S1–S6, record results
Record every row in `docs/device-testing/macos.md` (new, same table shape as Windows).

| Spike | Steps (exact) | Record |
|---|---|---|
| S1 codes | For each: cancel; Esc; "Use Password…" (biometrics policy); 3 wrong fingers; 5+ wrong across calls (lockout); remove all fingerprints; close the lid on an external display; reason at 50/100/250 chars; open the Touch ID settings URL candidates | domain, code, description per case; truncation point; working settings URL |
| S2 CLI | `node node-probe.mjs` from Terminal, iTerm, VS Code terminal; `ssh localhost` then run | dialog shown? app name and icon shown; result code over SSH |
| S3 helper (after MAC-020) | `examples/electron-unlock` packaged, `EXAMPLE_ISOLATION=process` | dialog name/icon; focus; result |
| S4 focus | Prompt from a timer while another app is frontmost; from a full-screen Space; on a second display | dialog in front? which display? |
| S5 concurrency | Two probes started within 100 ms | second queued, or first ends with systemCancel? |
| S6 first call | Log out and in; run availability then verify immediately | errors on first call? |

### MAC-009 · Spikes S7–S8 and decisions from results
- S7: lock, sleep, fast user switch, Screen Sharing with the dialog open. S8: Rosetta (x64 Node on Apple silicon), Intel Mac with and without Touch ID.
- Write the outcome into `MACOS.md` (error table numbers confirmed) and decide D-M7 (recommended isolation) in 0022.
- **Check:** every S row filled; any contradiction with `MACOS.md` resolved in the same PR.

---

## M2 · Rust core

### MAC-010 · Core types (all platforms)
`crates/core/src/types.rs`:

```rust
/// How the user may prove presence. Windows ignores what it cannot honour and says so.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Policy {
    pub allow_device_password: bool,      // default true
    pub fallback_title: Option<String>,   // macOS; Some("") hides the button
    pub cancel_title: Option<String>,     // macOS
}
impl Default for Policy { /* allow_device_password: true, None, None */ }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BiometryKind { None, TouchId, WindowsHello }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubReason {
    NoFingerprints, NoPassword, KeyboardNotPaired, KeyboardDisconnected, NoUi,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AvailabilityReport {
    pub availability: Availability,
    pub biometry: BiometryKind,
    /// false where the OS cannot restrict to biometrics (Windows Hello offers the PIN).
    pub biometrics_only_supported: bool,
    pub sub_reason: Option<SubReason>,
    /// Touch ID locked out (biometrics-only policy). Maps to `retries_exhausted`.
    pub locked_out: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct OutcomeDetails {
    pub sub_reason: Option<SubReason>,
    pub user_fallback: bool,
    pub canceled_by_system: bool,
    pub locked_out: Option<bool>,
}
```
- `OsError` gains `pub domain: Option<String>` (`None` on Windows).
- `VerifyRequest` gains `pub policy: Policy`; `Verification` gains `pub details: OutcomeDetails`.
- `Authenticator::availability(&self, policy: &Policy, done: AvailabilityCallback)` where the callback receives `Result<AvailabilityReport, CoreError>`.
- Windows and mock implementations updated: Windows returns `biometry: WindowsHello`, `biometrics_only_supported: false`.
- **Tests:** existing tests updated; `Policy::default()` asserts `allow_device_password == true`.
- **Check:** all crates compile on every target in CI; Windows device test unchanged.

### MAC-011 · Dependencies
`crates/core/Cargo.toml`:
```toml
[target.'cfg(target_os = "macos")'.dependencies]
objc2 = "0.6"
objc2-foundation = { version = "0.3", default-features = false, features = ["std", "NSString", "NSError"] }
objc2-local-authentication = { version = "0.3", default-features = false, features = ["std", "block2", "LAContext", "LAError"] }
block2 = "0.6"
```
Pin to the versions current on the day; confirm feature names on docs.rs. `cargo deny check` must pass (licences Zlib OR Apache-2.0 OR MIT).
- **Check:** `cargo check --target aarch64-apple-darwin` green on the macOS runner (and on Linux if MAC-006 showed it works).

### MAC-012 · `platform/macos/laerror.rs` (pure, every OS)
```rust
pub(crate) const LA_DOMAIN: &str = "com.apple.LocalAuthentication";

pub(crate) enum Classified {
    Outcome(Outcome, OutcomeDetails),
    Unavailable { availability: Availability, sub_reason: Option<SubReason>, locked_out: bool },
    OurCancel,            // appCancel after our invalidate()
    Unknown,              // pass through as OsError
}

pub(crate) fn classify_verify(domain: &str, code: i64) -> Classified;
pub(crate) fn classify_availability(domain: &str, code: i64) -> Classified;
```
Table from `MACOS.md` §Error contract (numbers confirmed by S1). `cfg(any(target_os = "macos", test))`.
- **Tests (`#[test]`, run on Linux CI):** one test per row (`user_cancel_is_canceled`, `user_fallback_sets_flag`, `system_cancel_sets_canceled_by_system`, `authentication_failed_is_retries_exhausted_not_locked`, `lockout_is_retries_exhausted_locked`, `not_enrolled_is_not_configured_no_fingerprints`, `passcode_not_set_is_not_configured_no_password`, `not_available_is_device_not_present`, `not_paired_sub_reason`, `disconnected_sub_reason`, `companion_not_available_is_device_not_present`, `not_interactive_is_no_ui`, `invalid_context_is_unknown`, `other_domain_is_unknown`, `unknown_la_code_is_unknown`); a proptest that every `i64` in any domain classifies without panicking.

### MAC-013 · `platform/macos/la_thread.rs`
- `pub(crate) fn run_on_la_thread(job: Job) -> Result<(), CoreError>`, a `OnceLock<Result<mpsc::Sender<Job>, CoreError>>`, thread name `native-biometrics-la`, each job wrapped in `objc2::rc::autoreleasepool(|_| job())`. Mirror of `winrt_thread.rs` (no apartment init).
- **Tests:** start-up once; a job panicking inside does not kill later jobs (catch_unwind around `job()`); jobs run in order.

### MAC-014 · `platform/macos/local_authentication.rs`: `MacAuthenticator::availability`
- `platform/macos/mod.rs` mirrors `platform/windows/mod.rs` (MAC-003/004): `mod laerror;` on every OS in tests, `#[cfg(target_os = "macos")] mod la_thread; mod local_authentication;`, `pub use local_authentication::MacAuthenticator`.
- On the LA thread: new `LAContext`; `canEvaluatePolicy(policy, &mut error)`; report `biometry` from `biometryType` (evaluate `canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics)` first so `biometryType` is populated); `biometrics_only_supported: true`.
- With `allow_device_password: true`: available if `.deviceOwnerAuthentication` passes; `biometry` is `TouchId` only if the biometrics check also passes.
- **If S6 shows first-call failures:** retry `canEvaluatePolicy` once after 250 ms on the same thread; log nothing in Rust (TS logs).
- **Check:** `#[ignore]` device test `device_availability_reports_touch_id` passes on the Mac.

### MAC-015 · `MacAuthenticator::verify`
- Validate `request.message` non-empty and ≤ 1000 UTF-8 bytes (defence in depth; TS enforces 250 code points) → `CoreError::Internal("empty reason")` before any Objective-C call.
- Ignore `request.owner` and `request.if_hidden`; set `Verification { owned: false, window_restored: false, owner_in_background: false, .. }`.
- On the LA thread: new `LAContext`; set `localizedCancelTitle` / `localizedFallbackTitle` from policy; store the context in `Arc<Mutex<Option<Retained<LAContext>>>>`; call `evaluatePolicy_localizedReason_reply` with a `block2::RcBlock` whose body is `std::panic::catch_unwind(AssertUnwindSafe(|| { classify + completion.complete(..) }))`. A caught panic completes with `CoreError::Internal`.
- Map: success → `Verification { outcome: Verified }`; `Classified::Outcome` → that outcome + details; `Classified::Unavailable` → the matching `Outcome` (`NotConfigured`, `DeviceNotPresent`, `RetriesExhausted`) + details; `OurCancel` → `CoreError::Canceled`; `Unknown` → `CoreError::Os(OsError { code, message, domain: Some(domain) })`.
- `PendingVerification` cancel: mark canceled, complete with `CoreError::Canceled` now, post `invalidate()` to the LA thread.
- **Tests:** `#[ignore]` device tests: verify succeeds; cancel after 1 s closes the dialog and the late reply is dropped (assert one callback); empty reason rejected without a prompt.
- **Check:** the three device tests pass on the Mac; journal entry.

### MAC-016 · Dispatch
`platform/mod.rs`: `#[cfg(target_os = "macos")] Arc::new(MacAuthenticator::new())`. `lib.rs` crate docs and `Cargo.toml` `description`/`categories` mention macOS (`os::macos-apis`).

### MAC-017 · Mock parity
`mock.rs` scripts accept `OutcomeDetails` and `AvailabilityReport`; napi mock names added in MAC-021: `user_fallback`, `system_cancel`, `lockout`, `not_interactive`, `no_fingerprints`, `no_password`, `keyboard_not_paired`.

### MAC-018 · Rust docs
`cargo doc` clean; module docs in `platform/macos/local_authentication.rs` explain threading, cancel and why the owner is ignored (link ARCHITECTURE §6).

### MAC-019 · Core review gate
Read-through against CONTRIBUTING rule 2: no `unwrap`/`expect`, every `unsafe` has a `// SAFETY:` comment, no Objective-C call with unchecked input.

---

## M3 · Bindings and build

### MAC-020 · napi surface
`crates/node/src/lib.rs`:
```rust
#[napi(object)] pub struct NativePolicy { pub allow_device_password: bool, pub fallback_title: Option<String>, pub cancel_title: Option<String> }
pub fn availability(env: &Env, policy: NativePolicy) -> Result<Object<'_>>
pub fn start_verify(env: &Env, owner: Option<String>, message: String, if_hidden: String, policy: NativePolicy) -> Result<Object<'_>>
```
- `NativeAvailabilityResult` adds `biometryType`, `biometricsOnlySupported`, `subReason`, `lockedOut`. `NativeVerifyResult` adds `subReason`, `userFallback`, `canceledBySystem`, `lockedOut`. `NativeError` adds `osCode` and `osDomain` (keep `hresult` for Windows).
- Regenerate `src/native.d.ts`.
- **Check:** `npm run test:native-mock` green on Linux and Windows.

### MAC-021 · Mock names in the binding
`mock_configure` accepts the MAC-017 names; `test/unit/native-mock.test.ts` drives each one end to end.

### MAC-022 · Build script and targets
- `packages/native-biometrics/package.json` `napi.targets` add `aarch64-apple-darwin`, `x86_64-apple-darwin`.
- `scripts/build/build-native.mjs`: `TARGETS` add the two triples → folder `darwin-universal`; `HOST_DEFAULTS` add `darwin-arm64`, `darwin-x64`; new `--universal` flag builds both and runs `lipo -create -output npm/darwin-universal/native-biometrics.darwin-universal.node <arm64> <x64>`, then `codesign -s - --force` and `codesign -v`. `MACOSX_DEPLOYMENT_TARGET=11.0` set in the spawned environment.
- `npm/darwin-universal/package.json`: `name: @native-biometrics/binding-darwin-universal`, `os: ["darwin"]`, no `cpu`, `main: native-biometrics.darwin-universal.node`, same version.
- **Check:** `npm run build -- --universal` on the Mac produces one file; `lipo -info` lists `x86_64 arm64`.

### MAC-023 · Loader
- `loader/targets.ts`: `"darwin-x64": "darwin-universal"`, `"darwin-arm64": "darwin-universal"`.
- `loader/classify.ts`: messages containing `different Team IDs`, `code signature`, `not valid for use in process` → new `LoadReason` `signature_rejected`; `incompatible architecture` stays `wrong_arch`.
- **Tests (`test/loader/`):** darwin x64 and arm64 resolve the universal package; the old "darwin is unsupported" row moves to `freebsd`; three classify rows for signature messages; ASAR detection with a macOS path (`/Applications/X.app/Contents/Resources/app.asar/...`).

### MAC-024 · Version and package scripts
`set-version.mjs`, `check-versions.mjs`, `inject-bindings.mjs`, `check-package.mjs` include the darwin package; their tests gain a darwin row.
- **Check:** `npm run check:versions` and `check:package` green.

---

## Option layers (ships in 0.2.0, all platforms)

### MAC-030 · Config types
`src/options/types.ts` (exported from the index):
```ts
export interface VerifyDefaults {
  reason?: Reason; allowDevicePassword?: boolean; timeoutMs?: number;
  ifWindowHidden?: IfWindowHidden; focusAssist?: boolean;
  fallbackTitle?: string; cancelTitle?: string;
}
export type Reason = string | { default: string; macos?: string; windows?: string }; // no `linux`: polkit cannot show a per-call reason (0022 D-M5)
export type LockableOption = "reason" | "allowDevicePassword" | "timeoutMs" | "ifWindowHidden" | "focusAssist";
export interface BiometricsConfig {
  isolation?: Isolation; logger?: BiometricsLogger; helperStartupTimeoutMs?: number;
  defaults?: VerifyDefaults;
  platforms?: { win32?: VerifyDefaults; darwin?: VerifyDefaults; linux?: VerifyDefaults };
  lock?: readonly LockableOption[];
  onUnsupportedOption?: "fail" | "warn";   // default "fail"
}
```
`VerifyOptions` gains `allowDevicePassword`, `fallbackTitle`, `cancelTitle`; `reason` becomes optional (required after resolution). `isAvailable(options?: { allowDevicePassword?: boolean })`.

### MAC-031 · `src/options/resolve.ts`
```ts
export function resolveVerifyOptions(config: NormalizedConfig, platform: NodeJS.Platform, call: VerifyOptions): NormalizedVerifyOptions; // throws invalid_argument
export function resolveReason(reason: Reason, platform: NodeJS.Platform): string;
```
Order: built-in → `defaults` → `platforms[platform]` → call. A call value for a locked key that differs from the resolved value throws `invalid_argument` with the message `"allowDevicePassword" is locked by the app's configuration.`. Missing reason after resolution throws. Each reason string goes through the 250-code-point check.
- **Tests (`test/unit/options-resolve.test.ts`):** precedence for each key; platform overrides `defaults`; lock throws only when different; reason object per platform with fallback to `default`; missing reason throws; fast-check property: resolution never returns a value from a lower layer when a higher layer sets it.

### MAC-032 · `onUnsupportedOption`
In `client.ts`, after availability or before a prompt: if `allowDevicePassword === false` and the native report says `biometricsOnlySupported: false`: `"fail"` → `isAvailable()` answers `unsupported_platform` with `details.unsupportedOption: "allowDevicePassword"` and `verify()` resolves the same without prompting; `"warn"` → log `option.unsupported` (warn) and prompt.
- **Tests:** both modes on a mocked Windows report; logging test lists the new event.

### MAC-033 · `client.options`
A frozen, resolved view without reason text (`reason: "<set>"` or `"<missing>"`); `selfCheck()` includes it.
- **Tests:** `self-check.test.ts`, `logging.test.ts` (no reason text anywhere).

### MAC-034 · Electron IPC
`registerBiometricsIpc({ rendererOptions?: readonly ("reason" | "timeoutMs")[], resolveOptions?: (webContents, senderFrame?) => VerifyOptions })` (same arguments as `isTrustedSender` since EL3; a throwing `resolveOptions` fails closed with `unknown` and a fixed message, like `onVerified`). Renderer keys outside the allow-list → `{ ok: false, code: "invalid_argument", message: "Option \"x\" is not allowed from the renderer." }`. `resolveOptions` result merges before renderer values; locks apply.
- **Tests (`test/electron/`, next to `electron-security.test.ts`):** allow-list refusal; per-window options; lock through IPC answers `invalid_argument`; throwing `resolveOptions` fails closed.

### MAC-035 · Docs for 0.2.0
README "Configuration" section (layers table, example; must pass `npm run check:readme`), ERRORS.md and TROUBLESHOOTING.md (`unsupported_platform` details and its "usual cause" text, `invalid_argument` lock message), SECURITY-MODEL.md (what `lock` and `onUnsupportedOption` protect), CHANGELOG via changeset, `public-api.test-d.ts` types.

### MAC-036 · Release 0.2.0
Follow `docs/RELEASING.md`. **Check:** `0.2.0` on `next` (then `latest` per policy); a Windows Electron app using `defaults` + `lock` works.

---

## TypeScript: macOS

### MAC-037 · Codes and details
`codes.ts`: `LoadReason` adds `signature_rejected`; `UnavailableReason` adds `retries_exhausted`. `errors.ts` `BiometricErrorDetails` adds `osDomain`, `subReason`, `userFallback`, `canceledBy`, `lockedOut`, `unsupportedOption`. `make-error.ts` `osError` takes `{ code, domain }` and sets `osCode`/`osDomain` on macOS, `hresult` on Windows.

### MAC-038 · Client mapping
`mapNativeVerify` copies the new native fields into `details`; `#mapAvailability` maps `lockedOut` → `retries_exhausted`; `Availability` (available) gains `biometryType` and `biometricsOnly`. On darwin, a passed window logs `prompt.system_placed` at debug instead of `prompt.owner_ignored`.

### MAC-039 · Messages
`messages/darwin.ts` overrides (exact text in `MACOS.md` §Message changes; the Touch ID settings URL from S1). ERRORS.md gains the macOS sub-rows; `test/unit/messages.test.ts` parses platform sections. `load_blocked` text becomes OS-neutral. `docs/TROUBLESHOOTING.md` gets macOS causes in each affected section and new sections for `signature_rejected` and availability `retries_exhausted` (CONTRIBUTING checklist; the DOC4 drift test in `error-contract.test.ts` fails otherwise); its `unsupported_platform` text stops listing macOS.

### MAC-040 · Validation
`options/validate.ts`: `allowDevicePassword` boolean, `fallbackTitle`/`cancelTitle` strings ≤ 64 code points, reason object shape. Fuzz test extended.

### MAC-041 · Self-check
`runtime.osVersion` (`os.release()` mapped to the macOS version), `availability.biometryType`; `crtStatic` reported as `n/a` on darwin.

### MAC-042 · Testing entry point
`createMockBiometrics` accepts the macOS outcomes and details; README testing section shows a `userFallback` example.

### MAC-043 · Public API lock
`exports.test.ts` and `public-api.test-d.ts` updated; `check:package` file list gains the darwin package only in the release dry run.

---

## CI, packaging, release

### MAC-044 · `scripts/check/check-macho.mjs` (+ test)
Parses `otool -L` output: allow-list `/usr/lib/libSystem.B.dylib`, `/usr/lib/libobjc.A.dylib`, `/System/Library/Frameworks/{Foundation,CoreFoundation,LocalAuthentication}.framework/...`; parses `vtool -show-build` (or `otool -l` `LC_BUILD_VERSION`) for `minos 11.0` on each slice; `lipo -archs` must equal `x86_64 arm64`. Unit tests use captured text fixtures (Linux CI).

### MAC-045 · `binaries.yml` macOS job
`runs-on: macos-26`: build `--universal`, `check-macho`, `check-size` per slice (extract with `lipo -thin`), smoke load with arm64 Node, upload artifact. Second job `macos-15-intel`: download the artifact, load with x64 Node, `self-check`. Actions pinned to SHAs; `check-workflows` updated.

### MAC-046 · `ci.yml` macOS job
On PRs: debug build, `test:rust`, `test:native-mock`, availability smoke with the real binary (assert it resolves within 10 s with a documented reason, never prompts).

### MAC-047 · Release workflow
`release.yml` builds and publishes `binding-darwin-universal` with provenance; `inject-bindings` adds it to `optionalDependencies`; release dry run lists it. The darwin binary stays out of the `collect` → SignPath request (Authenticode only; it is ad-hoc signed in the build job, 0022 D-M4); README "Code signing policy" and RELEASING say "ad-hoc signed" for macOS, never "signed".

### MAC-048 · Packaging docs and verify-package
`verify-package --platform darwin <dir>` (logic in `src/verify-package.ts` since RE2; extend its table and `test/unit/verify-package.test.ts`) finds `Contents/Resources/app.asar.unpacked/node_modules/@native-biometrics/binding-darwin-universal/*.node`. `docs/PACKAGING.md` macOS section: `asarUnpack`, universal builds (no `singleArchFiles` needed), signing and notarising nested code, hardened runtime.

---

## Electron, examples, device matrix, 1.0

### MAC-049 · Electron helper behaviour (closed 2026-12-10, no change: S4.1 and S4.2 show the dialog in front)
`registerBiometricsIpc` keeps restore/show; on darwin also calls `app.focus({ steal: true })` only **if S4 shows the dialog opens behind**; otherwise no change. Document D-M7 outcome in README.

### MAC-050 · Examples
`examples/electron-unlock`: platform-aware button text, reason object, `electron-builder` mac target `universal` with `asarUnpack`; `examples/node-cli-deploy-guard` README notes the S2 result.

### MAC-051 · Device matrix (Needs Mac)
Run `docs/device-testing/macos.md` rows: Apple silicon MacBook (Touch ID, password, lockout, no fingerprints, clamshell), desktop Mac with Touch ID keyboard (unpaired, off, unplugged mid-prompt), Intel Mac, Rosetta, signed and notarised universal app, helper and CLI, Spaces and full screen, lock/sleep/user switch/Screen Sharing, Mac App Store sandbox build. Publish `0.3.0-beta.1` to `next` before this ticket so adopters can join. The device-report issue form (backlog DV1) gains macOS fields (Mac model, macOS version, Touch ID / keyboard, CPU).
- **Check:** every row recorded; no crash or freeze attributable to the package; every failure maps to a documented code.

### MAC-052 · Docs and 1.0
ARCHITECTURE §4 (packages), §6 (LA thread), §11 → `docs/platforms/macos.md`; `design/SCENARIOS.md` M rows each pointing to a test or a device row; PLAN.md §21 traceability; README platform table and status line; CHANGELOG for 1.0.0.
- **Check:** PLAN.md 1.0 criteria met; owner approves the 1.0 release.

---

## Effort by ticket group

| Group | Tickets | Hours |
|---|---|---|
| M0 decisions, restructure, scaffolding | MAC-001…006 | 6–9 |
| M1 spikes | MAC-007…009 | 8–10 |
| M2 Rust core | MAC-010…019 | 12–16 |
| M3 bindings, build | MAC-020…024 | 5–7 |
| Option layers (0.2.0) | MAC-030…036 | 8–11 |
| TS macOS | MAC-037…043 | 4–6 |
| CI, packaging, release | MAC-044…048 | 8–10 |
| Electron, examples, device matrix, docs | MAC-049…052 | 9–16 |
| **Total** | | **60–85** |
