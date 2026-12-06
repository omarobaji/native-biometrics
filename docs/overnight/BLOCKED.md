# Blocked items and owner questions

Open items only; delete an item once resolved and note it in JOURNAL.md.
Format is in [RUNBOOK.md](RUNBOOK.md).

### B-0 · Sandbox cannot run the Windows target or the pinned Rust toolchain · 2026-12-06
- What I tried: `rustup` for 1.100.0, `rustup target add x86_64-pc-windows-msvc` in the cloud sandbox.
- What failed: `static.rust-lang.org` is not reachable from the sandbox (proxy refuses the tunnel).
- What I need from the owner: nothing. Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable` (1.97). A green sandbox check is not proof for `crates/core/src/windows_hello.rs`.

### B-1 · SC1 cannot resolve action tags to SHAs · 2026-12-06
- What I tried: `gh api repos/{actions/checkout,actions/setup-node,actions/upload-artifact,Swatinem/rust-cache}/git/matching-refs/tags/...` to find the commit SHAs.
- What failed: HTTP 403, GitHub access in a scheduled run is scoped to omarobaji/native-biometrics only; other repositories are not readable.
- What I need from the owner: either run `gh api` for those four tags yourself (or in an interactive session) and paste the SHAs, or add a scheduled-task environment that can read public repos. SC1 is otherwise a mechanical edit plus the Check grep.

### B-2 · Cannot read code-scanning alerts to confirm "no unresolved alerts at medium+" (SC5) · 2026-12-06
- What I tried: `gh api repos/omarobaji/native-biometrics/code-scanning/alerts`.
- What failed: HTTP 403 "Resource not accessible by integration".
- What I need from the owner: glance at Security > Code scanning on the PR; both CodeQL jobs ran green. If the repo has CodeQL "default setup" enabled, disable it, since the advanced workflow `codeql.yml` conflicts with it.

### B-3 · RC2 assumes an HRESULT → result-code mapping that does not exist · 2026-12-06
- What I tried: searched `crates/` and `packages/` for a mapping; found only `interop_unavailable` (fallback decision) and the generic `unknown` path carrying the raw HRESULT.
- What failed: RC2's Check asks for table-driven tests for every code in `docs/ERRORS.md` and a doc/code table agreement test, but no such table is defined. Inventing one would assert Windows behaviour I cannot verify (RUNBOOK rule 7).
- What I need from the owner: decide whether specific HRESULTs (for example E_ACCESSDENIED, device-removed codes) should map to named codes. If yes, list them after checking on a real device (add to MANUAL-WINDOWS-CHECKLIST.md); if no, reword RC2 as done.

### B-4 · RC5 needs a deliberate panic in non-test code · 2026-12-06
- What I tried: read `crates/node/src/lib.rs` and `crates/core/src/mock.rs`. A panic caught by `#[napi(catch_unwind)]` has to happen synchronously inside `availability`/`start_verify`, i.e. in the mock authenticator, which is feature-gated (`mock`) but not `#[cfg(test)]`. A panic on the mock's worker thread would not be caught and the promise would never settle.
- What failed: nothing was built. It needs a `panic!` (denied by `[workspace.lints.clippy]`) in non-test code, which RUNBOOK hard limit 6 forbids, and working around the lint another way would weaken it.
- What I need from the owner: a decision. Option A: allow one narrowly scoped `#[allow(clippy::panic)]` on a `mock`-feature-only hook (e.g. a `panic` mock outcome), documented as test infrastructure. Option B: reword RC5 to a Rust-level `catch_unwind` test in `crates/node` instead. Once decided, RC5 is about 30 lines plus a TS test in `native-mock.test.ts`.

### B-5 · TS1 thresholds (90% lines / 85% branches) cannot be met honestly yet · 2026-12-06
- What I tried: added v8 coverage with the exact thresholds, then tests for `driver.ts` (now 100% lines), `protocol.ts`, `self-check.ts`. Lines 77% → 85%, branches 67% → 81%.
- What failed: `src/isolation/helper.ts` (75 lines, 12% of all lines) shows 0%: it only runs inside the spawned helper process, which Vitest's v8 coverage does not see. Even with everything else perfect the line target is out of reach, and lowering the thresholds or excluding `helper.ts` would weaken a gate (RUNBOOK rule 6). Also thin: `electron/preload.ts` (58%), `electron/index.ts` (branches 68%), `process-driver.ts` (branches 72%). `npm run test:coverage` therefore fails and is NOT in CI.
- What I need from the owner: decide how `helper.ts` counts. Option A: exclude it from coverage (add to the exclude list with a note that `process.test.ts` exercises it end to end). Option B: refactor its body into a testable function called by a tiny entry file and test it in-process. Then the next run can add preload/electron/process-driver tests and wire `test:coverage` into CI.

