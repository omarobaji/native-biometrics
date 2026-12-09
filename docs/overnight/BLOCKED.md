# Blocked items and owner questions

Open items only; delete an item once resolved and note it in JOURNAL.md.
Format is in [RUNBOOK.md](RUNBOOK.md).

### B-0 · Sandbox cannot run the Windows target or the pinned Rust toolchain · 2026-12-06
- What I tried: `rustup` for 1.100.0, `rustup target add x86_64-pc-windows-msvc` in the cloud sandbox.
- What failed: `static.rust-lang.org` is not reachable from the sandbox (proxy refuses the tunnel).
- What I need from the owner: nothing. Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable` (1.97). A green sandbox check is not proof for `crates/core/src/platform/windows/hello.rs`.


### B-7 · Owner decisions waiting (not blocking runs) · 2026-12-07
- RC10: whether to act on the orphaned-dialog finding depends on M18.
- Glance in review: the three runtime fixes from TS5 (sub-millisecond timeouts now throw `invalid_argument`; `spawn_failed` instead of `unknown`; retry after a spawn failure) and PK1 (README copied into the tarball at pack time).

### B-8 · DOC3 needs a pinned lychee action SHA · 2026-12-08
- What I tried: planned the link-check job; check-workflows enforces full-SHA pins (SC1).
- What failed: finding the SHA means reading `lycheeverse/lychee-action`, outside this session's repository scope.
- What I need from the owner: the commit SHA and version of `lycheeverse/lychee-action` to pin.
- Resolved 2026-12-08 (owner): `e7477775783ea5526144ba13e8db5eec57747ce8` = v2.9.0 (latest release; lightweight tag, points at the commit). Recorded on DOC3.


### EL1 · Packaged-app fixtures: 3 attempts used, reverted · 2026-12-09
- What I tried: `.github/workflows/fixtures.yml` + `scripts/fixtures/` (stage the real package tarball and a binding tarball holding the MOCK binary, `npm install` them into a tiny app, package with electron-builder and Electron Forge, run the packaged exe with `--self-check <file>`, assert on the report with a pure, unit-tested `assert-report.mjs`). Code is in history: `git show d763dc7 d7d5bdf 4f86c5e` (all reverted on the branch by the revert commits that follow them).
- What failed: run 1 (d763dc7) and run 2 (d7d5bdf) reached the Windows job; run 3 (4f86c5e) failed only because I switched the job to Node 22 and the root `npm ci` needs npm >= 11 (EBADENGINE), so it never reached the fixtures. Findings from runs 1-2 on windows-latest (Node 26.14, Electron 45.6.2, electron-builder 26.18, Forge 7.11.2):
  1. The pipeline works end to end for electron-builder: the packaged exe ran, `selfCheck()` returned a report.
  2. The negative case is reported as code `native_load_failed` with `details.loadReason: "binary_in_asar"` (not code `binary_in_asar`); `assert-report.mjs` was fixed for that in 4f86c5e.
  3. electron-builder `asarUnpack: ["**/node_modules/@native-biometrics/**"]` did NOT unpack the binary (path stayed inside app.asar); `["**/*.node"]` (the docs/PACKAGING.md advice) is the one to use. Not yet verified on CI.
  4. Electron Forge `package` exits 0 after "Finalizing package" but writes no `NbFixture.exe` (run 2). Suspect Forge 7.11 on Node 26 (unsettled promise); untested. Next try: run the Forge step with Node 22/24 (setup-node a second time, or `npx -p node@24`), and keep root `npm ci` on `.nvmrc`'s Node; or list `out/` (4f86c5e adds a tree listing on a missing exe) to see what Forge wrote. The first Forge failure (`packageJSON.main must be set`) was fixed by moving the work dir out of `fixtures/packaged/` and adding `config.forge` to the app's package.json (d7d5bdf).
- What I need from the owner: nothing. The next run can restart EL1 with a fresh 3-attempt budget from these findings. `assert-report.mjs` and the staging code can be reused as is.
- Also seen: `cargo-audit` failed on the yanked serde crates; fixed on the branch by 7935665 (not mine).
