# Production-readiness backlog

Read [RUNBOOK.md](RUNBOOK.md) first. Work top to bottom by priority. A task is
done only when its **Check** passes and CI is green on the commit that holds it.
Tags: `ci` verified only by CI · `owner` needs the owner (record in BLOCKED.md,
do the preparable part) · `needs-device` needs real hardware (add to
MANUAL-WINDOWS-CHECKLIST.md) · `risk` touches Windows-only code, extra care.

Format: `- [ ] ID · title · Check: ...`

## Baseline (audit of commit 67d5948, 2026-12-06)

What already holds, so nothing below should regress it:

- Sandbox (Linux, stable Rust 1.97): `npm run lint` clean (57 files), `tsc`
  clean, Vitest 153 passed / 13 skipped, `cargo clippy --workspace
  --all-targets --all-features -D warnings` clean, core tests 7 passed.
- No `unwrap`/`expect`/`panic` in non-test Rust. Clippy denies them workspace-wide.
- 7 `unsafe` blocks, all in `crates/core/src/windows_hello.rs`.
- CI: `ci.yml` (TS on Node 22/24/26, Rust fmt/clippy/mock tests, Windows build +
  smoke + arm64/ia32 `cargo check`), `binaries.yml` (release builds, DLL import
  check, 1.5 MB budget). No release workflow.
- 13 `uses:` lines in workflows are tag-pinned, not SHA-pinned.
- Missing: `CHANGELOG.md`, `CODEOWNERS`, `deny.toml`, release workflow, coverage
  gate, packaged-app fixtures, `verify-package`, threat model doc, macOS.
- Open PLAN items by phase: 7 (packaging/release gates), 8 (dogfood, mostly
  owner/device), 9 (v0.1 docs/release), later phases are out of scope here.

## P0 · Before anything is published to npm

### Supply chain and CI hygiene
- [ ] SC1 `blocked` (see BLOCKED.md B-1) · Pin every `uses:` in `.github/workflows/*.yml` to a full commit SHA with a trailing `# vX.Y.Z` comment; keep Dependabot's `github-actions` ecosystem. · Check: `grep -rn "uses:" .github/workflows | grep -v '@[0-9a-f]\{40\}'` prints nothing.
- [x] SC2 (b7ca7e1..e420218, CI https://github.com/omarobaji/native-biometrics/actions/runs/47581955465/job/145868183522) · Add `permissions: {}` at top level of each workflow and the minimum per job; no `pull_request_target`; no secrets in PR workflows. · Check: a script `scripts/check-workflows.mjs` run in CI asserts this and passes.
- [x] SC3 (e420218, CI https://github.com/omarobaji/native-biometrics/actions/runs/47581955465/job/145868183522) · `deny.toml` + `cargo-deny` job: advisories deny, licenses allow-list compatible with MIT, `[bans] multiple-versions = "warn"`, sources allow only crates.io. · Check: `cargo deny check` green in CI.
- [x] SC4 (10d6a90, CI https://github.com/omarobaji/native-biometrics/actions/runs/47592407385/job/145901570728) · Scheduled (weekly) + on-PR advisory scan: `cargo audit` or OSV-Scanner for Cargo.lock and package-lock.json; `npm audit --omit=dev --audit-level=high`; `npm audit signatures`. · Check: workflow green; document in CONTRIBUTING how to triage.
- [x] SC5 (2024f86, CI https://github.com/omarobaji/native-biometrics/actions/runs/47592693416/job/145902476469; alert list not readable by the scheduled token, see BLOCKED.md B-2) · CodeQL workflow for JavaScript/TypeScript (and Rust if supported by the action) on PR + weekly. · Check: workflow green, no unresolved alerts at medium+.
- [x] SC6 (b7ca7e1, CI https://github.com/omarobaji/native-biometrics/actions/runs/47581955465/job/145868183522) · `.github/CODEOWNERS` (`* @omarobaji`). · Check: file exists.

### Rust core
- [x] RC1 (5fd04e3, CI https://github.com/omarobaji/native-biometrics/actions/runs/47592955970/job/145903317909; the 7 blocks already had SAFETY comments, lint added) · `// SAFETY:` comment on each of the 7 `unsafe` blocks stating the invariant (valid HWND, thread, lifetime), and enable `clippy::undocumented_unsafe_blocks = "deny"`. `risk` · Check: clippy green on Linux and in the Windows CI job; the lint is in `[workspace.lints.clippy]`.
- [ ] RC2 · Move the HRESULT → result-code mapping into a platform-independent module (pure function on `i32`/`u32`) so it is unit-tested on Linux; table-driven tests for every code in `docs/ERRORS.md` plus unknown-HRESULT pass-through with the raw value in `details`. `risk` · Check: `cargo test -p native-biometrics-core` runs the mapping tests on Linux; mapping table in docs matches the code (a test asserts the doc table rows and code agree). **Partial (47c397c, CI https://github.com/omarobaji/native-biometrics/actions/runs/47597580655/job/145918087751):** `interop_unavailable` moved to `crates/core/src/hresult.rs` (pure on `i32`, Linux-tested, plus unknown-HRESULT display pass-through). The rest of the Check cannot be met: no HRESULT→result-code table exists in the code or docs (every OS failure is `unknown` with the raw HRESULT), see BLOCKED.md B-3. **Owner decision 2026-12-07 (B-3): yes, specific HRESULTs get named codes.** That is now RC2b, which needs device-observed HRESULTs (M15), so RC2 stays partial until then.
- [ ] RC2b `needs-device` `risk` · Named HRESULT codes (owner decision B-3): once M15 in MANUAL-WINDOWS-CHECKLIST.md lists the HRESULTs actually observed per scenario, add each as a named result code (code, message, why, fix, docsUrl in `docs/ERRORS.md` and `codes.ts`), map it in `crates/core/src/hresult.rs`, table-driven tests on Linux, and a test that the ERRORS.md rows and the code agree. Do NOT guess HRESULT values. · Check: `cargo test -p native-biometrics-core` runs the mapping tests; doc table and code agree (a test asserts it).
- [x] RC3 · Property tests (proptest, dev-dependency only) for the completion primitive: exactly-once delivery under random interleavings of complete / cancel / drop; callback never invoked twice; no deadlock. If `loom` is practical, add a loom test behind `cfg(loom)`. · Check: tests pass in CI; 1000+ cases default. (b8e5cce, CI https://github.com/omarobaji/native-biometrics/actions/runs/47598099934/job/145919767973; proptest 1024 cases; review fix: cancel/drop are modelled as a distinct delivered value and an early handle drop, the winner's value is asserted and a 10 s deadlock timeout added; real cancel is covered in mock.rs; loom not added: it needs `cfg(loom)` plumbing and a new dev-dependency, left optional)
- [x] RC4 (85d7b9a, CI https://github.com/omarobaji/native-biometrics/actions/runs/47602621097/job/145934054221; mock gained `active_workers()` and cancel now wakes the worker; 3 tests. Review fix: the mock has no `Drop`, so the "drop" test proves a dropped handle neither loses nor duplicates the in-flight result and the worker ends, not an authenticator shutdown) · Shutdown and leak tests: dropping an authenticator with an in-flight request delivers exactly one terminal result and joins/releases its threads (mock). · Check: test passes; no thread left running (assert via a counter in the mock).
- [x] RC5 (5fc5eaa, CI https://github.com/omarobaji/native-biometrics/actions/runs/47709218110/job/146270732799 (Linux, `test:native-mock`) and https://github.com/omarobaji/native-biometrics/actions/runs/47709218110/job/146270732874 (Windows); owner decision B-4 option A: a one-shot, `mock`-feature-only panic hook with one scoped `allow(clippy::panic)`; panic in `startVerify` resolves `unknown` with the full error shape, panic in `availability` resolves unavailable, the binding works afterwards) · Panic boundary: a test that makes the mock panic inside a callback/driver path and asserts JS-visible result is a structured error (code `internal_error` or the contract's equivalent), not a crash. Run it through `npm run test:native-mock`. · Check: test passes in CI Linux job and Windows job.
- [x] RC6 (f613b96, CI https://github.com/omarobaji/native-biometrics/actions/runs/47602955026/job/145935106750) · `cargo doc --workspace --no-deps` with `RUSTDOCFLAGS="-D warnings"` and `#![warn(missing_docs)]` on `crates/core` public items. · Check: CI step green.
- [x] RC7 (8951fc5, CI job `Rust · MSRV (1.88)` green on 8951fc5; 1.88 passes, no MSRV bump needed) · MSRV job: `cargo +1.88 check --workspace` (rust-version in Cargo.toml). · Check: job green, or MSRV in Cargo.toml raised with a proposed-decision note if 1.88 genuinely fails.
- [x] RC8 (8951fc5, CI job `Rust · unused dependencies (cargo-machete)` green on 8951fc5; cargo-machete 0.9.1 pinned, 0.10.1 needs a newer rustc than the sandbox's) · `cargo machete` or `cargo udeps`-equivalent: no unused dependencies. · Check: CI step green.
- [x] RC9 (fad50f0, CI https://github.com/omarobaji/native-biometrics/actions/runs/47612476077/job/145965044315; `test/cancel-semantics.test.ts`, 7 tests, a fake driver that ignores cancel like Windows; these prove the client's policy against a scripted driver only; Windows ignoring cancel and the native `prompt_still_open` detection are NOT verified here, they need the device run in MANUAL-WINDOWS-CHECKLIST.md) · Cancel/timeout semantic tests against decision 0018 (Windows keeps the Hello dialog open, no default timeout, `prompt_still_open`): mock-level tests for each branch. · Check: tests named after the scenario IDs they cover.

### TypeScript
- [x] TS1 (5fc5eaa, CI https://github.com/omarobaji/native-biometrics/actions/runs/47709218110/job/146270732778; lines 92.5% / branches 87.3% without the mock binary; `helper.ts` split into tested `helper-core.ts` per owner decision B-5 option B, and the 5-line `helper.ts` entry is the only coverage exclusion besides `cli.ts` / `testing.ts` / declarations; report uploaded as the `coverage` artifact) · Vitest coverage (v8) with thresholds: 90% lines / 85% branches on `src/` excluding `cli.ts` and `testing.ts`; upload report as CI artifact. · Check: `npm run test:coverage` meets thresholds in CI; thresholds written in `vitest.config.ts`.
- [x] TS2 (962c896, CI https://github.com/omarobaji/native-biometrics/actions/runs/47715811157/job/146291655517 (TypeScript Node 24) and the other jobs of run 47715811157 on 5ea42da; `test/error-contract.test.ts`: code↔docs both ways, full shape for every builder, docsUrl anchors and internal ERRORS.md links resolve; verified by adding a fake code, which fails 3 tests. Message text drift stays in messages.test.ts. Not covered: why/fix text vs docs, `not_configured` fix has an extra ms-settings hint in code) · Error-contract drift test, both directions: every code in `codes.ts` has an entry in `docs/ERRORS.md` and vice versa; every `make-error` path produces `code, message, why, fix, docsUrl, details`; `docsUrl` anchors exist. · Check: test passes; it fails if a code is added without doc.
- [x] TS3 (97450a6, CI run 47715811157 on 5ea42da; 17 rows x 2 (loadBinding and in-process driver) in `loader.test.ts`, SCENARIOS L-rows point at them; injected messages are stand-ins, real Windows text is manual row M16) · Import-never-throws matrix: missing binary, wrong arch, wrong platform, corrupted `.node`, binary inside `app.asar`, ABI mismatch (fixtures or mocks of `require`). Each resolves to the documented `native_load_failed` / `binary_in_asar` / `unsupported_platform` result with `loadReason`. · Check: `loader.test.ts` covers each row; `design/SCENARIOS.md` L-rows point at the tests.
- [x] TS4 (5ea42da, CI run 47715811157 (TypeScript 22/24/26); `public-api.test-d.ts` runs in vitest typecheck mode inside `npm test`, `public-api.test.ts` pins export names; verified by widening `Isolation`, which fails the suite. Types are checked from `src/`, not from the built `.d.ts` (TS8 covers the packed output)) · Public API type tests (`expect-type` or `tsd`) locking the exported surface: result unions, error shape, exports map entries. · Check: tests run in `npm test`; changing a public type fails them.
- [ ] TS2b · Extend the contract test to `Why`/`Fix` text: docs/ERRORS.md and `messages.ts` differ today (for example `not_configured` fix has an extra `ms-settings:signinoptions` hint in code only; several fixes drop backticks or add `docs/PACKAGING.md` links). Decide per entry which side wins (docs win by contract), align, then assert equality. P2. · Check: test compares why and fix for every code and table row.
- [ ] TS5 · Process-isolation robustness with a fake helper: helper crash mid-prompt, garbage on stdout, huge message, never responds, parent exits (no orphan), helper spawn failure, double `cancel`. · Check: `process.test.ts` covers each; every case resolves to a typed result, never hangs (test-level timeout).
- [ ] TS6 · Logger: assert no `reason` text, user names or file paths outside documented fields are logged by default; opt-in verbose mode documented. · Check: test with a capturing logger passes.
- [ ] TS7 · Argument validation fuzz (fast-check, dev-dependency): random non-string/odd `reason`, `hwnd`, `timeout`, options objects either throw the documented invalid-argument error or are accepted; never crash or hang. · Check: test passes with 1000 runs.
- [ ] TS8 · `check:package` (publint + are-the-types-wrong) for ESM, CJS, `node10`/`node16`/`bundler` resolutions run on all Node versions in the matrix, plus `npm pack --dry-run` file-list assertion (no `src/`, `test/`, `.map` unless intended; size budget). · Check: CI green; script asserts exact file list.

### Release engineering (no real publishing)
- [ ] RE1 · Extract the inline PowerShell DLL-import and size checks in `binaries.yml` into `scripts/check-deps` and `scripts/check-size` (also callable locally); fail on any import outside an allow-list of Windows system DLLs, not only on `vcruntime|msvcp|vccorlib`. `ci` `risk` · Check: `binaries.yml` calls the scripts; deliberately-broken test run documented in the PR description proves the gate fails.
- [ ] RE2 · `scripts/verify-package` + CLI subcommand `native-biometrics verify-package <dir>`: given a packaged app output, checks the right platform/CPU binary exists and is outside `app.asar`. Unit-tested with fixture directories. · Check: tests pass; PLAN 7.2 box ticked.
- [ ] RE3 · Version-sync check: root, `packages/native-biometrics`, `npm/*`, `Cargo.toml` versions and `optionalDependencies` agree. · Check: script in CI; fails when one drifts.
- [ ] RE4 · `release.yml`: tag → build matrix → gates (RE1) → pack all packages → provenance-ready publish steps. Triggers: `workflow_dispatch` with `dry_run` default `true`; tag trigger only after the owner enables it (leave commented with a note). Publish steps use `npm publish --provenance --access public` and `--dry-run` when `dry_run`. Uses a protected `release` environment (owner creates it). · Check: a manual dry-run produces tarballs as artifacts; no step can publish while `dry_run` is true; `scripts/check-workflows.mjs` knows about it.
- [ ] RE5 · SBOM (CycloneDX for npm and cargo) generated in the release dry-run and attached as an artifact. · Check: artifacts present in a dry-run.
- [ ] RE6 · Changesets: confirm `.changeset/config.json` is correct for a monorepo with a private root and one public package; `CHANGELOG.md` generated on version step; document in CONTRIBUTING. · Check: `npx changeset status` works; a sample changeset flow is documented.
- [ ] RE7 · Draft the rollback procedure doc (`docs/RELEASING.md`): deprecate-not-unpublish, how to cut a patch, how to revoke/rotate trusted-publisher config. · Check: doc exists and is linked from CONTRIBUTING.

## P1 · Before 0.1.0-beta

### Electron
- [ ] EL1 · Packaged-app fixtures in CI (windows-latest): electron-builder with `asarUnpack` and Electron Forge with auto-unpack-natives, each running the packaged app with a `--self-check` flag using the mock binary; plus a negative fixture without unpacking asserting `binary_in_asar`. `ci` `risk` · Check: new `fixtures.yml` (or job) green; negative fixture passes only when the expected error appears.
- [ ] EL2 · Electron version matrix smoke test (current stable and the two previous majors; read supported range from decision 0014 / README). `ci` · Check: matrix job green.
- [ ] EL3 · Security review of the Electron helpers and preload: IPC channels allow-listed and namespaced, sender frame validated, arguments validated in main, no secrets or `reason` echoed to renderer logs, works with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`. Document the review in `docs/SECURITY-MODEL.md`. · Check: tests in `preload-sandbox.test.ts` cover each; doc written.
- [ ] EL4 · Lifecycle tests: window destroyed mid-prompt, `will-quit` during prompt, second prompt while one is open, renderer reload, app minimized. Mock-driven. · Check: tests pass; each maps to scenario IDs.
- [ ] EL5 · Make `examples/*` build and typecheck in CI against the built package; examples have their own README run instructions verified. · Check: CI job green.

### Docs
- [ ] DOC1 · `docs/SECURITY-MODEL.md`: what consent-mode unlock does and does not protect (it is a local user-presence check, not a cryptographic key; an attacker with code execution as the user is out of scope), threat model table, what key-bound mode would add (Phase 12, not shipped). Be explicit and conservative; do not overclaim. · Check: doc exists, README links it, SECURITY.md links it.
- [ ] DOC2 · README code snippets are extracted and typechecked against the built package in CI. · Check: `scripts/check-readme-snippets.mjs` passes.
- [ ] DOC3 · Link checker (lychee) on all Markdown, internal anchors included. · Check: CI green.
- [ ] DOC4 · `docs/TROUBLESHOOTING.md`: one section per error code with the real-world cause (packaged app, VM, RDP, locked-out, CI runner image change), linked from every `docsUrl`. Do not assert unverified Windows behaviour; mark unverified items "unconfirmed, see manual checklist". · Check: every code in `codes.ts` has a section (test from TS2).
- [ ] DOC5 · API reference generated with TypeDoc into `docs/api/` or published by CI artifact; README links it. · Check: generation step in CI succeeds with zero warnings.
- [ ] DOC6 · Support policy (`SUPPORT.md`): Node, Electron, Windows versions from decision 0014; how long 0.x gets fixes; how to file a useful issue (`native-biometrics self-check` output). · Check: file exists; matches CI matrix (a test reads both).
- [ ] DOC7 · Scenario traceability: script verifies every scenario ID in `design/SCENARIOS.md` appears in PLAN §21 and is referenced by at least one test name or marked `manual`/`future`. · Check: `scripts/check-scenarios.mjs` in CI; list of gaps written to JOURNAL.

### CI breadth
- [ ] CI1 · arm64: add a `windows-11-arm` job if the runner is available to public repos; build, load and run mock tests natively. `ci` · Check: job green, or runner unavailable noted in BLOCKED.md with the cross-compile fallback documented.
- [ ] CI2 · Cache and speed: nothing flaky, total PR CI under 15 minutes; failing-test artifacts uploaded. · Check: last 3 runs under budget.
- [ ] CI3 · Nightly scheduled CI against `latest` Node and latest Electron beta (non-blocking, opens no issues automatically). · Check: workflow exists, `continue-on-error`.

## P2 · Polish and later

- [ ] PL1 · Miri on the pure logic of `crates/core` (completion, mapping) on nightly in a non-blocking job. · Check: job runs; findings triaged in JOURNAL.
- [ ] PL2 · `cargo-fuzz` target for the HRESULT mapper and TS validator parity. · Check: 60-second fuzz run in CI, non-blocking.
- [ ] PL3 · Reproducible-build check: build x64 release twice on CI and compare hashes (expect differences from timestamps; document or fix). `ci` · Check: result documented in `docs/PACKAGING.md`.
- [ ] PL4 · OpenSSF Scorecard workflow and badge. · Check: workflow green; actions to improve the score listed.
- [ ] PL5 · Issue/PR templates audited against CONTRIBUTING; `self-check` output required in bug reports. · Check: templates updated.
- [ ] PL6 · Benchmarks (call overhead, cold-load time) with a recorded baseline in `docs/PERFORMANCE.md`, measured on CI runner and labelled as such. · Check: script exists; numbers labelled with environment.

## Owner actions (do not attempt; record and prepare only)

- [ ] OW1 · Enable branch protection on `main` (require CI jobs, no direct pushes, require PR review) and require signed commits if wanted.
- [ ] OW2 · Enable private vulnerability reporting and secret scanning push protection; confirm `SECURITY.md` contact.
- [ ] OW3 · Reserve the npm name and the `@native-biometrics` scope; configure npm trusted publishing for `release.yml` and create the protected `release` environment.
- [ ] OW4 · Choose the Windows code-signing route (SignPath Foundation or a paid cloud signer); then the signing step can be added to `release.yml` (draft in a proposed decision).
- [ ] OW5 · Repo topics and description; Discussions on/off.
- [ ] OW6 · Run `MANUAL-WINDOWS-CHECKLIST.md` on real hardware (fingerprint, face, PIN-only, arm64, RDP, VM) and paste results into the journal.
