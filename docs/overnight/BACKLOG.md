# Production-readiness backlog

Read [RUNBOOK.md](RUNBOOK.md) first. Work in the order below. A task is done only
when its **Check** passes and CI is green on the commit that holds it.
Tags: `ci` only CI can verify · `owner` needs the owner (record in BLOCKED.md, do
the preparable part) · `needs-device` needs real hardware (add to
MANUAL-WINDOWS-CHECKLIST.md) · `risk` touches Windows-only code, extra care.

Format of an open item: `- [ ] ID (status) · title · Check: ...`
When you finish one, **delete it from "Open" and add one line to "Done"**
(`ID title (short sha)`). Do not paste CI URLs, review notes or long
explanations into this file: they belong in the commit message and the PR. A
caveat that a future run must know goes into "Caveats" as one line.

Full text before the 2026-12-12 cleanup: `git show 133512c:docs/overnight/BACKLOG.md`.

## Open

### Ready to start (owner decisions given 2026-12-12)

- [ ] PV1 `ci` · Artifact attestations in `release.yml`: attest the three `.node` files and the four tarballs with **`actions/attest` v4.2.2, pinned to `1e69f48acb82d1966a394da916b4c1698aa569d6`** (owner-confirmed; not the older `attest-build-provenance` wrapper). The attest job runs in the protected `release` environment (the only place `check-workflows` allows `id-token: write`), permissions `contents: read`, `id-token: write`, `attestations: write`, and only on real runs (`!inputs.dry_run`). No change to the `check-workflows` rule. Document `gh attestation verify <file> --repo omarobaji/native-biometrics` in the README "Code signing policy" and docs/PACKAGING.md. · Check: a dry run skips the attest job, a test or lint proves it cannot run when `dry_run` is true, `check:workflows` passes.
- [ ] PL4 `ci` · OpenSSF Scorecard workflow, **SARIF only, no badge for now**: `ossf/scorecard-action` v2.6.0 pinned to `23f22cd43608bae7a1f1fa2603d7314dee9538a5` (owner-confirmed), `publish_results: false`, permissions `contents: read`, `actions: read`, `security-events: write` (no `id-token`), upload the SARIF with the already-pinned upload-sarif SHA used in `codeql.yml`. Triggers: `push` to `main`, weekly schedule, `workflow_dispatch`. Scorecard does not run on `pull_request`, so the first real run is after merge. List the Scorecard checks that fail and what would fix them in docs/PACKAGING.md or CONTRIBUTING (do not claim a score). · Check: `check:workflows` passes with the new file; the workflow is valid (actionlint-level) and dry-reviewed; first real run noted for the owner after merge.
- [ ] GR3 · `createUnlockSession({ graceMs, relockOnLock, relockOnSuspend, relockOnIdleMs, powerEvents })` in the TypeScript layer. **Owner decision: go, with an injectable event source** (`powerEvents` = `{ onLock(cb), onSuspend(cb), onIdle(ms, cb) }` returning unsubscribers): the Electron entry point supplies a default built on `powerMonitor`, plain Node must pass its own or gets no auto-relock, and the mock supplies a scripted one for tests. `verify()` only when locked; `isUnlocked()`, `lock()`, `onLock`; never caches a result across a lock event. Feature file and new scenario IDs first (design/SCENARIOS.md, PLAN §21, the canvas, snapshots in sync); README section; example updated; mark the API `experimental` in the docs. · Check: mock-driven tests for grace expiry, lock/suspend/idle re-lock, concurrent `unlock()` sharing one prompt, a failed verify leaving the session locked; `check:package`, typedoc, README snippets and `check:scenarios` pass; example builds.

### Waiting on the owner (do not start)

- [ ] RE4 (written, decision 0021; left: first dry run on GitHub, tag trigger stays commented) · `release.yml`. · Check: a manual dry run produces tarballs as artifacts; no step can publish while `dry_run` is true. Before packing: `node scripts/build/inject-bindings.mjs` then `node scripts/check/check-versions.mjs --release`.
- [ ] RC11 (partial) `ci` `risk` · MSRV job covers the Windows target (done). Left: the negative check (a too-new API in `platform/windows/hello.rs` must turn the job red); needs a red commit and a revert, so the owner may do it by hand.
- [ ] SG1 (done: README "Code signing policy", VERSIONINFO in `crates/node/build.rs`, licences inside deny.toml) · Left: confirm VERSIONINFO on the first Binaries run on main; whether SignPath accepts `.node` as a `<pe-file>` (if not, RE4 renames to `.dll` for the signing request).
- [ ] OW4 · SignPath Foundation declined 2026-12-07 (needs external adoption signals). Owner decision: stay unsigned, reapply later; `release.yml` signing stays off (`SIGNPATH_ENABLED` unset).
- [ ] OW5 (partial) · Repo description and topics done; Discussions still off.
- [ ] OW6 · Real-hardware run of MANUAL-WINDOWS-CHECKLIST.md. Device A done for M3, M4, M10, M11, M13, M14; M1, M2, M5–M9, M12, M15–M18 open (see the checklist run log).

### Not started, look doable (ask why before skipping; none is in BLOCKED.md)

- [ ] PK4 `ci` · App-signing guide. Find out in CI what electron-builder (with a self-signed test cert, `signtoolOptions`/`signExts`) and Electron Forge (`@electron/windows-sign`) sign by default on Windows: build the `fixtures/packaged` apps, list files carrying an Authenticode signature (`Get-AuthenticodeSignature`), including our `.node` in `app.asar.unpacked`. Document the exact config that makes the app's certificate sign our binary, for both packagers, in docs/PACKAGING.md with a README pointer. · Check: the CI job asserts the `.node` is signed in both outputs with the documented config; docs show only config that job uses.
- [ ] EX1 `ci` · Starter templates `templates/electron-forge-vite` and `templates/electron-builder`: minimal apps that unlock with `verify({ window })`, password fallback, binary outside the ASAR, `npm start` works after `npm install`. CI packages both on Windows and runs `verify-package` on the output; README "Quick start" links them. · Check: CI packages both templates and `verify-package` passes on each.
- [ ] KB0 · Key-bound mode research spike (PLAN.md phase 12): research and docs only, no public API, no release. (a) `docs/SECURITY-MODEL.md`: what consent mode covers and does not (patched app skipping the check; other processes as the user reading `safeStorage`/DPAPI data), what key-bound mode adds, what neither covers, and the mandatory recovery design (envelope encryption: data key wrapped by the Hello-derived key and by a password-derived key) with loss cases (PIN reset, TPM clear, new machine, macOS `biometryCurrentSet` invalidated by a new finger). (b) Windows prototype behind a Cargo feature, not exported to TypeScript: `KeyCredentialManager` create/open, `RequestSignAsync` on a stored random challenge, HKDF-SHA256 of the signature to 32 bytes. Answer with evidence: is the signature deterministic (across calls, reboots, updates)? Can the prompt be owned by a window? Behaviour without TPM, over RDP, after a PIN reset. Package identity: unpackaged (`electron .`, installed NSIS build), sparse package, MSIX; does create/open/sign work, where is the credential scoped, can a key made in one mode open in another? Device-only questions go to the manual checklist. (c) `docs/rfcs/key-bound-mode.md`: API for both platforms (`createProtectedKey` / `unlockProtectedKey` / `deleteProtectedKey`, existing result codes), macOS mapping from Apple's Keychain access-control docs, `experimental` entry point, go/no-go with effort estimate. · Check: the three documents exist, every OS-API claim links Microsoft/Apple docs or a prototype test; the prototype builds on the Windows CI runner and its unit tests pass; `check:package` file list unchanged.
- [ ] GR1 (owner: npm name reserved as `0.0.0-reserved.0`, trusted publishing set for `release.yml` / env `release`) · NodeRT drop-in package `@native-biometrics/nodert-compat`: same surface as `@nodert-win10-*/windows.security.credentials.ui` (`UserConsentVerifier.checkAvailabilityAsync(cb)`, `requestVerificationAsync(message, cb)`, `UserConsentVerifierAvailability` / `UserConsentVerificationResult` enums with NodeRT's numeric values) on top of `native-biometrics`. Take signatures and values from the NodeRT source already read for `docs/MIGRATING-FROM-NODERT.md`, not from memory; map every result code to a NodeRT value and document the lossy ones. Same version and release pipeline; a new npm name needs a placeholder and trusted publishing first (owner, like OW3). · Check: a test written against the NodeRT API passes unchanged against the shim with the mock binary; MIGRATING-FROM-NODERT.md gains a "one-line migration" section; the package is in the dry run's `release-packages`.
- [ ] GR2 `owner` · Outreach drafts. Agent part: list candidates with links (Stack Overflow questions on Windows Hello / UserConsentVerifier in Electron or Node; GitHub issues about NodeRT build/install failures; open-source Electron apps depending on `@nodert-win10-*/windows.security.credentials.ui`, with usage and stars) and draft each answer or migration-PR description in `docs/outreach/`. **Never post, comment, open PRs or contact anyone outside this repository.** Also draft recipe PRs/discussions for Electron starters and awesome-list submissions. · Check: `docs/outreach/CANDIDATES.md` with at least 10 verified links and a draft per entry; nothing posted.
- [ ] GR4 `owner` for publishing · (a) Make `crates/core` publishable: crate name check, metadata, `cargo publish --dry-run` in CI, docs.rs build, MSRV stated, no Node types in its public API. (b) From Tauri's own docs, record which platforms the official biometric plugin supports in a proposed decision; only if desktop Windows is not covered, scaffold `tauri-plugin-native-biometrics`. · Check: `cargo publish --dry-run -p native-biometrics-core` green in CI; proposed decision with findings and links.

## Done (one line each; details in git history and PRs)

Supply chain: SC1 pin actions to SHAs (0ad09d3) · SC2 workflow permissions + `check-workflows` (e420218) · SC3 cargo-deny (e420218) · SC4 audit workflow (10d6a90) · SC5 CodeQL JS/TS + Rust (2024f86) · SC6 CODEOWNERS (b7ca7e1)

Rust core: RC1 SAFETY comments + lint (5fd04e3) · RC2 and RC2b closed by owner 2026-12-12: no named HRESULT codes (B-6); `interop_unavailable` lives in `hresult.rs` · RC3 proptest of the completion primitive (b8e5cce) · RC4 shutdown/leak tests (85d7b9a) · RC5 panic boundary through napi (5fc5eaa) · RC6 `cargo doc -D warnings` + `missing_docs` (f613b96) · RC7 MSRV 1.88 job (8951fc5) · RC8 cargo-machete (8951fc5) · RC9 cancel/timeout semantics tests (fad50f0) · PL1 Miri job, non-blocking (23130a7)

TypeScript: TS1 coverage gate 90/85 (5fc5eaa) · TS2 error-contract drift test (962c896) · TS2b why/fix equal to ERRORS.md (1eb912e) · TS3 import-never-throws matrix (97450a6) · TS4 public API type tests (5ea42da) · TS5 process-isolation robustness (eb41c3f) · TS6 logger privacy test (9283862) · TS7 validation fuzz (c5ba782) · TS8 package shape gate (39f70e6) · TS9 logging test username fix (073104c)

Packaging and release: PK1 README + LICENSE in tarball (930bd77) · PK2 bindings injected at publish time (owner) · PK3 `prepublishOnly` guard (be6d05d) · RE1 DLL allow-list + size scripts (75d568b) · RE2 `verify-package` unit tests (6312485) · RE3 version-sync check (4a8b1e2) · RE5 SBOMs in dry run (1c8929f) · RE6 changesets documented (c1ef5cf) · RE7 RELEASING.md (owner) · PL3 reproducible-build check (95c699a) · PL6 benchmarks + PERFORMANCE.md (864e4f0)

Electron: EL1 packaged-app fixtures + loader fix for `app.asar.unpacked` (1cb5a43, 1a932d1) · EL2 Electron 43/44/45 matrix (3859697) · EL3 security review + `onVerified` fails closed (aaf0673) · EL4 lifecycle tests (439145a) · EL5 examples built in CI (b7552ef) · EX2 safeStorage vault example (6bd8dab) · EX3 MCP tool-approval example (00bae2e)

Docs: DOC1 SECURITY-MODEL.md (a12e3c6) · DOC2 README snippets typechecked (086fdeb) · DOC3 link check (e546bbc) · DOC4 TROUBLESHOOTING.md (17ce87a) · DOC5 TypeDoc API reference (f068119) · DOC6 SUPPORT.md (3e13ac4) · DOC7 scenario traceability (4f54c5c) · DOC8 README result codes (be6d05d) · DOC9 WebAuthn comparison (b388662) · DV1 device-report form + README "Tested on" (91fe2ca) · PL5 issue/PR templates (802ba56)

CI: CI1 Windows arm64 job (7b3ae1a) · CI2 speed + failure artifacts (026113c) · CI3 nightly (43b378a) · CI4 nightly skips the safeStorage example (9be3262)

Self-check: PV2 binary signature status (2ef242b, 9ea5c3b) · ID1 package identity (22c8dbb, 65c62f8)

Owner: OW1 ruleset `main-protection` · OW2 private vulnerability reporting + secret scanning · OW3 `release` environment, npm names reserved, trusted publishing, `0.1.0-beta.1` published with provenance · OW7 `0.0.0-stage` stubs deprecated

## Caveats (things that are done but not fully proven)

- Windows-only code is verified by CI only; the sandbox cannot compile the Windows target or the pinned Rust 1.100.
- RC9 and RC5 prove the client policy against scripted drivers; real Windows ignoring cancel, and the real `prompt_still_open` detection, were checked on device A only (M3, M4, M10, M11, M13, M14).
- TS3 load-failure messages are injected stand-ins; real Windows text is manual row M16.
- EL3: real-Electron `webPreferences` behaviour needs a device. EL1: only `asarUnpack: **/*.node` was verified; the narrower glob in docs/PACKAGING.md is untested; Forge fixtures run on Node 24, not 26.
- DOC7: 54 of 88 scenario IDs are named by no test (`design/scenario-status.json`); many may be covered under other names. `node scripts/check/check-scenarios.mjs --report`.
- DOC9: the README comparison row "Works from `file://`: No" is stronger than the cited sources.
- CI4: `electron-safe-storage-vault` is not migrated to the async `safeStorage` API (Electron 46 beta removes the sync one); it states the Electron range it supports.
- PL3: two x64 builds differ in 20 bytes; the cause is not mapped yet (try `/Brepro`).
- PV2: `check-pe.mjs` allow-list gained `wintrust.dll` and `crypt32.dll`; the size and DLL gates in `binaries.yml` did not run on that PR, check them on the next release build.
- RE5: the SBOM artifact contents were not opened.
