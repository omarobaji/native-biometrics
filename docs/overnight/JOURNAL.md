# Overnight journal

Newest entries at the bottom. Format is in [RUNBOOK.md](RUNBOOK.md).

## 2026-12-06 00:50 (Beirut) · run 0 (setup, interactive)
- Tasks: audit of commit 67d5948, wrote RUNBOOK, BACKLOG, MANUAL-WINDOWS-CHECKLIST, BLOCKED.
- CI: not yet run on this branch.
- Changed: docs only under `docs/overnight/`.
- Needs owner: yes, see BLOCKED.md (B-0).
- Next: SC1.

## 2026-12-06 (Beirut) · run 1
- Tasks: SC6 ✅ (b7ca7e1), SC2 ✅ (47b08cb), SC3 ✅ (e420218), SC1 ⚠ blocked (see BLOCKED.md B-1)
- CI: green on e420218 (TypeScript Node 22/24/26, Rust, cargo-deny, Windows)
- Changed: CODEOWNERS; workflows now `permissions: {}` with per-job `contents: read` and a `check:workflows` gate (scripts/check-workflows.mjs); `deny.toml` + cargo-deny CI job (validated locally with cargo-deny 0.22.3, all four checks ok).
- Needs owner: yes (SHAs for SC1, B-1)
- Next: SC4

## 2026-12-06 (Beirut) · run 2
- Tasks: SC4 ✅ (10d6a90), SC5 ✅ (2024f86), RC1 ✅ (5fd04e3)
- CI: green on 5fd04e3 (TypeScript 22/24/26, Rust, cargo-deny, cargo-audit, npm audit, CodeQL JS/TS and Rust, Windows)
- Changed: new `Audit` workflow (cargo-audit 0.23.0 pinned, `npm audit --omit=dev --audit-level=high`, `npm audit signatures`; PR on dependency files, weekly, manual); new `CodeQL` workflow (JS/TS + Rust, security-extended); CONTRIBUTING "Triaging an audit failure"; `clippy::undocumented_unsafe_blocks = "deny"` (all 7 blocks already documented).
- Needs owner: yes (B-2: confirm code-scanning alerts; make sure CodeQL default setup is off; B-1 still open)
- Next: RC2

## 2026-12-06 (Beirut) · run 3
- Tasks: RC2 ⚠ partial (47c397c, see BLOCKED.md B-3), RC3 ✅ (b8e5cce)
- CI: green on 47c397c and b8e5cce (TypeScript 22/24/26, Rust, cargo-deny, cargo-audit, npm audit, CodeQL, Windows)
- Changed: HRESULT classification now lives in a platform-independent `hresult` module with Linux tests; proptest (1024 cases) checks the completion primitive delivers at most once under random complete/cancel/drop interleavings.
- Needs owner: yes (B-3 decision; B-1, B-2 still open)
- Next: RC4

## 2026-12-06 (Beirut) · run 4
- Tasks: RC4 ✅ (85d7b9a), RC6 ✅ (f613b96)
- CI: green on f613b96 (TypeScript 22/24/26, Rust, cargo-deny, cargo-audit, npm audit, CodeQL, Windows)
- Changed: mock authenticator now exposes `active_workers()` and wakes its worker on cancel, so tests prove no thread is left after result, cancel or drop; CI runs `cargo doc` with `-D warnings` and core has `#![warn(missing_docs)]`.
- Needs owner: yes (B-1, B-2, B-3 still open)
- Next: RC5 (needs a scripted panic path through napi; larger, left for its own run)

## 2026-12-06 (Beirut) · run 5
- Tasks: RC7 ✅ (8951fc5), RC8 ✅ (8951fc5), RC5 ⚠ blocked (see BLOCKED.md B-4)
- CI: green on 8951fc5 (TypeScript 22/24/26, Rust, MSRV, cargo-machete, cargo-deny, cargo-audit, npm audit, CodeQL, Windows)
- Changed: new CI jobs `msrv` (`cargo +1.88 check --workspace --all-features --locked`, passes: the declared MSRV is real) and `machete` (cargo-machete 0.9.1, no unused dependencies).
- Needs owner: yes (B-4 decision; B-1, B-2, B-3 still open)
- Next: RC9 (needs the text of decision 0018, which is in the gitignored `local/` folder; the code comments only cite it), then TS1

## 2026-12-06 (Beirut) · run 6
- Tasks: RC9 ✅ (fad50f0), TS1 ⚠ partial (381272f, 34ebdfe; see BLOCKED.md B-5)
- CI: green on 34ebdfe (TypeScript 22/24/26, Rust fmt/clippy/tests, MSRV, machete, cargo-deny, cargo-audit, npm audit, CodeQL JS/TS, Windows); CodeQL Rust was still running at the last read and was green on every earlier commit. 381272f was red on the Windows job (my self-check test assumed no binary; fixed in 34ebdfe, attempt 2 of 3 for that commit's tests).
- Changed: 7 tests prove Windows-style "cancel is ignored" behaviour (late verified ignored and logged, single flight released, stale dialog gives `prompt_still_open`, no default timeout); coverage tooling and 38 more tests (driver, wire protocol, self-check): lines 77→85%, branches 67→81%.
- Needs owner: yes (B-5: how to count `helper.ts`; B-1..B-4 still open)
- Next: TS1 after B-5 decision, else TS2

## 2026-12-07 (Beirut) · run 7 (interactive, review fixes)
- Tasks: independent review of PR #2, fixes in 369712f.
- CI: green on 369712f (TypeScript 22/24/26, Rust, MSRV, machete, deny, audit, npm audit, CodeQL JS/TS, Windows); CodeQL Rust still running at last read.
- Changed: RC3 proptest now asserts the winner's value, models cancel/drop distinctly and has a deadlock timeout; RC4 drop test renamed to what it proves and made slower-runner safe; `check-workflows` rejects `write-all`, `secrets: inherit` and non-allow-listed write scopes and has 9 self-tests; RC9 wording no longer claims hand verification; stray 644→755 mode on `bin/native-biometrics.cjs` reverted.
- Needs owner: yes (B-1..B-5, see BLOCKED.md)
- Next: TS1 after B-5, else TS2

## 2026-12-07 (Beirut) · run 8 (interactive, owner decisions B-3/B-4/B-5)
- Tasks: RC5 ✅ (5fc5eaa), TS1 ✅ (5fc5eaa), RC2b added (needs-device, M15), B-3/B-4/B-5 resolved.
- CI: green on 5fc5eaa (TypeScript 22/24/26 incl. the new coverage gate on 26, Rust incl. native-mock on Linux, MSRV, machete, deny, audit, npm audit, CodeQL JS/TS, Windows); CodeQL Rust was still running at the last read.
- Changed: a deliberate, `mock`-feature-only panic proves a Rust panic reaches JS as a structured `unknown` error and the binding keeps working; the helper process logic is now in a tested `helper-core.ts`; coverage is gated in CI at 90/85 (actual 92.5/87.3) and uploaded as an artifact.
- Needs owner: yes (B-1, B-2, B-6; device run M1-M15)
- Next: TS2


## 2026-12-07 (Beirut) · run 9
- Tasks: TS2 ✅ (962c896), TS3 ✅ (97450a6), TS4 ✅ (5ea42da)
- CI: green on 5ea42da (TypeScript 22/24/26, Rust fmt/clippy/tests, MSRV, machete, deny, audit, npm audit, CodeQL JS/TS, Windows); CodeQL Rust was still running at the last read, green on every earlier commit. 962c896's Windows and CodeQL Rust jobs were cancelled by the next push, so TS2 is verified on the later commits that contain it.
- Changed: tests only, no behaviour change. Error contract is checked in both directions with anchors; 17 ways the native binary can fail to load each resolve to a typed result (also through the driver); the public TypeScript surface and runtime export names are locked (`vitest` typecheck mode is now on for `*.test-d.ts`). New manual row M16 (real Windows load-failure messages).
- Needs owner: yes (B-1, B-2, B-6 still open; M16 added to the device run)
- Next: TS5

## 2026-12-07 (Beirut) · run 10
- Tasks: TS5 ✅ (eb41c3f), TS6 ✅ (9283862), TS7 ✅ (c5ba782)
- CI: green on c5ba782 (TypeScript 22/24/26, Rust fmt/clippy/tests, MSRV, machete, deny, audit, npm audit, CodeQL JS/TS, Windows); CodeQL Rust was still running at the last read, green on every earlier commit. eb41c3f (TS5) was green on every job. 9283862 was pushed together with c5ba782, so TS6 is verified on c5ba782.
- Changed: three real fixes found by the new tests, user-visible first: (1) `timeoutMs` / `helperStartupTimeoutMs` below 1 (for example 0.5) now throw `invalid_argument` instead of becoming an immediate 0 ms timeout; (2) with `isolation: "process"`, a helper that cannot be spawned now resolves `helper_failed` / `spawn_failed` instead of `unknown`, and the next call retries instead of failing until `reload()`; (3) README documents the logged events and `NATIVE_BIOMETRICS_DEBUG=1`. New tests: process robustness (spawn failure, silent helper, double cancel, garbage and 5 MB messages, noisy stdout, helper exits when parent disconnects or is killed), logger privacy, fast-check validation fuzz (new dev-dependency `fast-check`).
- Needs owner: yes (B-1, B-2, B-6 still open; nothing new). The three fixes touch runtime behaviour; worth a look in review.
- Next: TS8

## 2026-12-07 (Beirut) · run 11
- Tasks: TS8 ✅ (39f70e6); found PK1 (README missing from the tarball), added to the backlog.
- CI: green on 39f70e6 (TypeScript 22/24/26 with the new package gate, Rust fmt/clippy/tests, MSRV, machete, deny, audit, npm audit, CodeQL JS/TS and Rust, Windows).
- Changed: `npm run check:package` now also asserts the exact published file list (56 files), that every path in `exports`/`main`/`bin` is packed, and a size budget (150 kB packed, 600 kB unpacked), and runs on every Node in the matrix, not only 26. Real finding: `files` lists `README.md` but the package directory has none, so the npm tarball would ship without a README (PK1).
- Needs owner: yes (B-1, B-2, B-6 still open; PK1 needs a decision on how the README reaches the package).
- Next: RE1 (Windows-only workflow change, `risk`), or PK1 if the owner decides.

## 2026-12-07 (Beirut) · run 12
- Tasks: PK1 ✅ (930bd77), TS2b ✅ (1eb912e)
- CI: green on 930bd77 (all 13 jobs incl. Windows, CodeQL JS/TS and Rust); green on aeda1c7 (TypeScript 22/24/26, Rust, MSRV, machete, deny, audit, npm audit, CodeQL JS/TS, Windows); CodeQL Rust was still running at the last read, green on every earlier commit.
- Changed: the npm tarball now includes README.md and LICENSE (copied from the repo root at pack time, 58 files). `why` and `fix` text of every error code is now asserted equal to docs/ERRORS.md; docs and code were aligned (the `not_configured` fix keeps the `ms-settings:signinoptions` hint in both, the `crashed` fix now says "at most 3 restarts per minute, then reload()" in code too).
- Needs owner: yes (B-1, B-2, B-6 still open). PK1 choice (copy at pack time instead of symlink or per-package README) is worth a glance.
- Next: RE1 (Windows-only workflow change, `risk`)

## 2026-12-07 05:25 (Beirut) · run 13
- Tasks: RE1 ✅ (75d568b), RE3 ✅ (4a8b1e2); found PK2, added to the backlog.
- CI: green on 4a8b1e2 (TypeScript 22/24/26, Rust fmt/clippy/tests, MSRV, machete, deny, audit, npm audit, CodeQL JS/TS, Windows); CodeQL Rust still running at last read, green on every earlier commit. `Binaries` was dispatched by hand on the branch (run 47755478273) and is green on all 3 targets with the new gate.
- Changed: the Windows DLL gate now fails on any import outside an allow-list (the 8 DLLs actually observed), not only on the C runtime; `scripts/check-deps.mjs` and `scripts/check-size.mjs` are callable locally; new `check:versions` fails when package, binding or Cargo versions drift.
- Needs owner: yes (PK2: main package has no optionalDependencies on the bindings; B-1, B-2, B-6 still open). Adding a DLL to the allow-list is now a deliberate edit.
- Next: RE2

## 2026-12-07 (Beirut) · run 9 (interactive)
- Tasks: SC1 ✅ (0ad09d3), B-1 resolved with the owner's SHAs.
- CI: green on 0ad09d3 (TypeScript 22/24/26, Rust, MSRV, machete, deny, audit, npm audit, CodeQL JS/TS, Windows); CodeQL Rust was still running at the last read.
- Changed: all 6 distinct actions (26 `uses:` lines) pinned to full SHAs with version comments; the workflow gate rejects any unpinned remote action.
- Needs owner: yes (B-2, B-6, device run, OW1-OW5)
- Next: TS2

## 2026-12-07 (Beirut) · run 10 (interactive)
- Tasks: SC5 confirmed by the owner (B-2 resolved).
- CI: unchanged (docs only).
- Needs owner: yes (B-6, device run M1-M15, OW1-OW5)
- Next: TS2

## 2026-12-07 (Beirut) · run 14 (interactive, device A results)
- Tasks: recorded the owner's device A run (908626d) and the read-only check of OW1-OW5.
- CI: unchanged (docs only).
- Changed: M3, M4, M10, M11, M13, M14 passed on device A; M13 found an orphaned, unowned Hello dialog after a killed helper (new RC10, checks M17/M18); M5 is an unmeasured assumption (`not_configured`); M15 produced no HRESULTs, B-6 reworded; checklist table fixed (stray `||`) and run limits written down; OW1-OW5 states recorded in the backlog (branch protection absent, private vulnerability reporting off, npm names unreserved, no repo description or topics).
- Needs owner: yes (OW1-OW5, open device rows, PK2, B-6 decision)
- Next: TS2, RE2

## 2026-12-07 (Beirut) · run 15 (interactive, owner decisions)
- Tasks: PK2 ✅ (owner: inject at publish time; script and `--release` check added), RC2b closed (B-6 resolved: no named HRESULT codes for now), OW1 ✅, OW2 ✅, OW3 and OW5 partial, OW4 decided (SignPath Foundation).
- CI: pending on this commit.
- Changed: `scripts/inject-bindings.mjs` (+ test) and `check-versions.mjs --release`; repo settings changed by the owner session: ruleset `main-protection`, private vulnerability reporting on, `release` environment, description and topics.
- Needs owner: yes (OW3 npm login and name reservation, OW4 SignPath application, OW5 Discussions, open device rows)
- Next: TS2, RE2; RE4 must call inject-bindings and `check-versions --release`

## 2026-12-08 (UTC) · run 16
- Tasks: TS9 ✅ (073104c), RE2 ✅ (6312485), RC11 ⚠ partial (26b5371). Branch synced with main first; draft PR #20 opened (none existed).
- CI: green on 26b5371 (TypeScript 22/24/26, Rust fmt/clippy/core, MSRV, machete, deny, CodeQL JS/TS and Rust, Windows). The run on 6312485 was cancelled by the newer push.
- Changed: the logging test no longer fails on machines whose username is part of the repo owner's name; `verify-package` logic moved to a unit-tested module (coverage lines 95.5%, branches 90.8%); the MSRV job now also checks the Windows target on 1.88.
- Needs owner: no new items (RC11 negative check optional)
- Next: RE4 dry run needs the owner; otherwise RC2 stays partial, EL3/EL4/DOC1/DOC2 are the next doable tasks


## 2026-12-08 (UTC) · run 17
- Tasks: DOC1 ✅ (a12e3c6). Branch already contained main; draft PR #20 open.
- CI: green on a12e3c6 (TypeScript 22/24/26, Rust fmt/clippy/core, MSRV, machete, deny, CodeQL JS/TS and Rust, Windows).
- Changed: new docs/SECURITY-MODEL.md (what consent-mode `verify()` does and does not protect, threat table, Electron helper limits, key-bound mode as not shipped); linked from README, SECURITY.md, ARCHITECTURE §9 and PLAN.md. It says the helper checks the sender `webContents` only, not the frame; EL3 (full review) is still open.
- Needs owner: no new items. Worth a read in review: the threat table is conservative and says "not assessed" for dialog spoofing.
- Next: DOC2 (README snippet check), EL3/EL4

## 2026-12-08 (UTC) · run 18
- Tasks: DOC2 ✅ (086fdeb). Branch already contained main; draft PR #20 open.
- CI: green on 086fdeb (TypeScript 22/24/26 incl. the new README step, Rust fmt/clippy/core, MSRV, machete, deny, audit, npm audit, CodeQL, Windows).
- Changed: `scripts/check-readme-snippets.mjs` (+ tests) typechecks every README `ts` block against the built package; CI runs it; documented in CONTRIBUTING. `electron` and `vault` are stubs, so it checks our API usage, not Electron's.
- Needs owner: no
- Next: EL3/EL4, DOC3 (lychee needs a pinned action, check SHA policy)

## 2026-12-08 (UTC) · run 19
- Tasks: EL4 ✅ (439145a). Branch already contained main; draft PR #20 open. Stopped after one task (EL3 left for the next run).
- CI: green on 439145a (TypeScript 22/24/26, Rust fmt/clippy/core, MSRV, machete, deny, audit, npm audit, CodeQL, Windows).
- Changed: `test/electron-lifecycle.test.ts` (10 mock-driven tests): window closed, webContents destroyed, will-quit and before-quit during a prompt, second prompt and independent windows, renderer reload, minimized/hidden/tray-only/destroyed window, suspend and lock-screen. Test names carry scenario IDs (W2, W3, W7, W8, W12, R2, R5). No source change.
- Needs owner: no
- Next: EL3, DOC3 (lychee needs a pinned action, check SHA policy)

## 2026-12-08 (UTC) · run 20
- Tasks: EL3 ✅ (aaf0673). DOC3 skipped: lychee needs a SHA-pinned action and this session may not read other repositories to find the SHA (see BLOCKED.md). Branch already contained main; draft PR #20 open.
- CI: green on aaf0673 (TypeScript 22/24/26, Rust fmt/clippy/core, MSRV, machete, deny, audit, npm audit, CodeQL, Windows).
- Changed: `isTrustedSender(webContents, senderFrame)` now receives Electron's `event.senderFrame`; a throwing `isTrustedSender` is treated as untrusted; a throwing `onVerified` now answers `{ ok: false, code: "unknown" }` with a fixed message instead of rejecting with the app's error text. New `test/electron-security.test.ts` (5 tests); review table in docs/SECURITY-MODEL.md.
- Needs owner: yes. Glance in review: the `onVerified` fail-closed change and the stricter `=== true` on `isTrustedSender`. DOC3 SHA (B-8).
- Next: DOC4, EL5, CI3 (DOC3 once the SHA is supplied)

## 2026-12-08 (UTC) · run 21
- Tasks: DOC4 ✅ (17ce87a). Branch already contained main; draft PR #20 open. Stopped after one task.
- CI: green on 17ce87a (TypeScript 22/24/26, Rust fmt/clippy/core, MSRV, machete, deny, audit, npm audit, CodeQL, Windows).
- Changed: new docs/TROUBLESHOOTING.md, one section per result code with the usual cause and what to check; claims come from ERRORS.md or the device A run, everything else says "unconfirmed" and names the checklist row. A test fails if a code has no section or an anchor is broken.
- Needs owner: no new items. DOC3 still waits for B-8. `docsUrl` was left pointing at ERRORS.md (the task text said "linked from every docsUrl"; ERRORS.md links to the new page instead).
- Next: EL5, CI3 (DOC3 once the SHA is supplied)

## 2026-12-08 (UTC) · run 22
- Tasks: EL5 ✅ (b7552ef), CI3 ✅ (43b378a). Branch already contained main; draft PR #20 open.
- CI: green on b7552ef (all 13 checks); green on 43b378a too (all 13 checks).
- Changed: `npm run check:examples` (CI, Node 26) typechecks and builds all four examples against the built package; `electron-isolation` became a real package with a lockfile; the check caught two stale examples (`handling-every-result` handled the never-returned `invalid_argument` and missed `prompt_still_open`; `electron-isolation` left the updater promise floating), both fixed. New `nightly.yml`: newest Node and Electron beta types, both non-blocking, no issues opened.
- Needs owner: no. Nightly cannot run until it is on main (scheduled workflows only run from the default branch); glance at its first run after merge. DOC3 still waits for B-8.
- Next: remaining open items are owner/device/partial; DOC4-adjacent doable ones are DOC5, DOC6, DOC7, CI2

## 2026-12-09 (UTC) · run 23
- Tasks: DV1 ✅ (91fe2ca). EL1 not started: it needs two packager fixtures (electron-builder, Electron Forge) built and run on windows-latest, which cannot be iterated inside this run's budget; left first in the queue. Branch was behind main (macOS work) and was merged with `origin/main` (clean); the earlier PR was merged, so draft PR #27 was opened.
- CI: green on 91fe2ca (all checks except CodeQL · rust, still running when this was written).
- Changed: new "Report a device test" issue form; README "Tested on" table (owner's Lenovo 83JC, Windows 11, x64, PIN row from the run log) linked from the status line; a test checks the form's structure and the README table.
- Needs owner: no. Note: `add_repo` was not available in this session, but the existing clone could push, so access was fine. The form adds a `device-report` label that does not exist yet (GitHub creates it on first use, or create it in settings).
- Next: EL1, then DOC5, DOC6, DOC7


## 2026-12-09 (UTC) · run 23 (addendum)
- Tasks: cargo-audit red on d763dc7 fixed in 7935665: `serde_core` and `serde_derive` 1.0.229 were yanked on crates.io, so `cargo audit --deny warnings` failed (not caused by this PR's diff; main's lockfile has the same pins). Lockfile-only bump to 1.0.230; core tests and clippy pass on stable.
- CI: pending on 7935665. "Fixtures · packaged Electron apps (Windows)" is red on d763dc7 (EL1, pushed by a second session on this branch, session id differs from this run's); I did not touch it, that session owns it.
- Needs owner: no. Two sessions wrote to this branch the same night; check EL1 state in review.
- Next: EL1 (red on d763dc7), then DOC5, DOC6, DOC7

## 2026-12-09 (UTC) · run 24
- Tasks: EL1 ⚠ blocked after 3 CI attempts, reverted (see BLOCKED.md). RC2 not started: its remaining Check cannot be met (RC2b closed by the owner, no named HRESULT codes). `add_repo` was not available again; the existing clone pushed fine. Branch already contained main; draft PR #27 open.
- CI: green on 0a0892c before my work; the three EL1 commits were red on `Fixtures · packaged Electron apps (Windows)` (a new job), everything else green; `cargo-audit` was red on yanked serde crates and fixed by 7935665 (another session). After the revert commits the branch has the same content as before EL1.
- Changed: nothing user-visible. Learned (in BLOCKED.md): the electron-builder fixture runs end to end; the negative case reports `native_load_failed` + `loadReason: binary_in_asar`; `asarUnpack` needs `**/*.node`; Forge writes no exe on Node 26.
- Needs owner: no.
- Next: EL1 again (fresh budget, start from the findings), then DOC5, DOC6, DOC7

## 2026-12-09 (UTC) · run 25
- Tasks: EL1 ✅ (1cb5a43, loader fix 1a932d1). Stopped after one task. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #27 open.
- CI: green on 1a932d1 (all 17 checks, including the new Fixtures job).
- Changed: loader fix, user-visible: in Electron `require.resolve` reports the `app.asar` path even for an unpacked binary, so a correctly unpacked app was answered `native_load_failed`/`binary_in_asar`. The loader now looks in `app.asar.unpacked` first (new unit test). Fixtures: electron-builder (`asarUnpack: **/*.node`), Forge (auto-unpack-natives) and a negative Forge fixture run the packaged exe with the mock binary; CI runs them on Node 24 (Forge wrote no exe on Node 26).
- Needs owner: glance at the loader change. docs/PACKAGING.md advises `**/node_modules/@native-biometrics/**/*.node`; only `**/*.node` was verified on CI, the narrower glob is untested.
- Next: DOC5, DOC6, DOC7

## 2026-12-09 (UTC) · run 26
- Tasks: DOC6 ✅ (3e13ac4, lint fix in 4f54c5c), DOC7 ✅ (4f54c5c). Stopped after two; DOC5 (TypeDoc, a new dependency) left for the next run. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #27 open.
- CI: green on 4f54c5c (all checks; CodeQL · rust still running when written).
- Changed: new SUPPORT.md (supported Node/Electron/Windows/macOS, fix policy for 0.x, how to file a useful issue), linked from README and SECURITY.md; `check:support` fails if its Node row differs from the CI matrix or `engines.node`. `check:scenarios` fails if a scenario ID in design/SCENARIOS.md is missing from PLAN §21 or has no test file naming it, unless listed in `design/scenario-status.json`. PLAN §21 gained the missing O1-O6 row.
- Gaps (DOC7): 54 of 88 scenario IDs are named by no test, recorded as `untraced`: P2 P4 L2 C1-C5 R1 R3 R4 A1-A6 U1-U4 W1 W4 W5 W10 W11 I1-I4 D1 D3-D11 D13 D18-D20 X1-X3 X5-X8 X11 O2 O5. Many are probably covered by tests that never cite the ID; naming them is cheap follow-up work. Run `node scripts/check/check-scenarios.mjs --report`.
- Needs owner: no. Note: local `biome ci .` reports two `useTemplate` infos-as-errors in check-workflows.test.mjs while CI is green; not touched.
- Next: DOC5, then the open owner/device items

## 2026-12-09 (UTC) · run 27
- Tasks: DOC5 ✅ (f068119). Stopped after one task. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #27 open.
- CI: green on f068119 for TypeScript Node 22/24/26 (docs step runs on 26), Rust, MSRV, deny, audit, macOS, Windows; Fixtures and CodeQL · rust still running when written.
- Changed: `npm run docs:api` builds the TypeDoc reference into git-ignored `docs/api/`; CI uploads it as artifact `api-reference` and fails on any warning. TypeDoc 0.28 supports TypeScript only up to 6.0 (repo uses 7), so `tools/typedoc` has its own package.json/lockfile pinning TypeScript 6. Seven types used in public signatures are now exported as types (WebContentsLike, ElectronMainLike, BrowserWindowLike, IpcMainInvokeEventLike, ElectronPreloadLike, BiometricErrorInit, NativeInfo). README links docs/API.md.
- Needs owner: glance at the added type exports (small public API surface growth) and the second TypeScript version in tools/typedoc (`npm audit` there reports 2 moderate advisories in typedoc's minimatch, dev tool only, not covered by the CI audit job).
- Next: the open owner/device items; no unchecked agent-doable task is left except partial ones (RC2, RC11, RE5, SG1) and P2 items (PL1-PL6, EX1-EX3, DOC9, CI1).

## 2026-12-09 (UTC) · run 28
- Tasks: RE6 ✅ (c1ef5cf), PL5 ✅ (802ba56). `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #27 open; CI was green on becf722 at the start.
- CI: first push c1ef5cf red (macOS and Windows checkout, case collision); fixed in 802ba56, all 17 checks green.
- Changed: CONTRIBUTING.md "Changesets and the changelog" section (changesets feed the hand-written root CHANGELOG; `changeset version` must not be run in the release PR, shown by trying it in a copy). Bug form no longer says self-check does not exist; device-report-form test covers the bug form and the existing `pull_request_template.md`. Lesson: a first attempt added `PULL_REQUEST_TEMPLATE.md`, which collided by case with the existing lowercase file and failed the Windows and macOS checkout; removed.
- Needs owner: no (glance: changesets are not used to set versions, by design of set-version.mjs).
- Next: only partial or P2 items remain (RC2/RC11/RE5/SG1, PL1-PL4, PL6, EX1-EX3, DOC9, CI1, CI2).

## 2026-12-09 (UTC) · run 29
- Tasks: DOC3 ✅ (e546bbc, 3 attempts), EL2 ✅ (3859697, 2 attempts). `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #27 open; CI was green on 17e55e8 at the start.
- CI: green on 3859697 (all checks, including the new `links` job and the three Electron matrix jobs).
- Changed: new CI job checking links and anchors in all Markdown (lychee v0.22.0, config in lychee.toml); one stale CHANGELOG link and three dead external links fixed. New Fixtures matrix: electron-builder packaged app runs on Electron 43, 44 and 45; SUPPORT.md Electron row updated.
- Needs owner: glance at the lychee host exclusions (npmjs.com, libraries.io, core.trac.wordpress.org: 403 to bots); lychee is pinned to v0.22.0 on purpose.
- Next: only partial or P2 items remain (RC2/RC11/RE5/SG1, PL1-PL4, PL6, EX1-EX3, DOC9, CI1, CI2).

### Owner review 2026-12-09
- Added `.changeset/loader-asar-unpacked.md` (loader fix from EL1, newly exported types).
- SUPPORT.md: older Electron versions are not blocked, but untested and not fixed.
- B-8 removed from BLOCKED.md (resolved 2026-12-08, recorded on DOC3).
- TS5 runtime fixes reviewed by the owner (eb41c3f): accepted as they are.
- PK1 follow-up: the README copied into the package kept repo-root relative links, which npm resolves under `repository.directory` (packages/native-biometrics) and so break on the npm page. `sync-package-docs.mjs` now rewrites them to `https://github.com/omarobaji/native-biometrics/blob/main/...`, with tests. B-7 now holds only RC10.

## 2026-12-10 (UTC) · run 30
- Tasks: RE5 ✅ (1c8929f). Stopped after one task; everything else left is partial, owner, device or P2 needing new dependencies/design. `add_repo` not available; the existing clone pushed fine. The branch did not exist on origin, so the sync push created it from main. Draft PR #29 opened.
- CI: green on 1c8929f (all checks; macOS smoke still queued when written). Release dry-run (workflow_dispatch, dry_run=true) green: publish and sign skipped.
- Changed: the release dry-run now also writes a Cargo CycloneDX SBOM per shipped target (5 files) next to the npm one, listed in SHA256SUMS; RELEASING.md updated.
- Needs owner: no. Glance: `cargo install cargo-cyclonedx` adds ~1.5 min to the pack job.
- Next: P2 items (PL1-PL4, PL6, EX1-EX3, DOC9, CI1, CI2) or owner/device items.

## 2026-12-10 (UTC) · run 31
- Tasks: EX2 ✅ (6bd8dab). PL4 ⚠ blocked (B-9). Stopped after one task; EX3 needs an MCP SDK dependency and a test hook in `check:examples`, left for the next run. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #29 open; CI was green on 4d53d90 at the start.
- CI: green on 6bd8dab for TypeScript 22/24/26, Rust, MSRV, deny, machete, Windows, macOS, links, Fixtures 44/45 and packaged; Fixtures 43, CodeQL · rust and cargo-audit were still running when written.
- Changed: new `examples/electron-safe-storage-vault` (secret kept with `safeStorage`, revealed only after `verify()`); its README opens by saying it is a UI gate, not a biometric-bound key. Listed in `examples/README.md`; `check:examples` builds it.
- Needs owner: PL4 needs the `ossf/scorecard-action` SHA and a decision about `id-token: write` for the badge (B-9).
- Next: EX3, PL3, PL6, DOC9, CI1, CI2 (PL4 once B-9 is answered)


## 2026-12-10 (UTC) · run 32
- Tasks: DOC9 ✅ (b388662). Stopped after one task; the rest need new dependencies, design or owner input. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #29 open; CI was green on a322ea6 at the start.
- CI: green on b388662, all 19 checks including links.
- Changed: new `docs/NATIVE-BIOMETRICS-VS-WEBAUTHN.md`, linked from README "Why this exists". Claims are limited to what MDN, Chromium's origins page and Clerk's Electron passkeys page say, each linked. None of them mention `file://`, so the page says that and tells readers to test; it does not assert that `file://` fails.
- Needs owner: glance. The README comparison table row "Works from `file://` / custom schemes: No, needs a secure origin" is stronger than the sources; not changed here.
- Next: EX3, PL3, PL6, CI1, CI2 (PL4 once B-9 is answered)

## 2026-12-10 (UTC) · run 33
- Tasks: PL3 ✅ (95c699a). Stopped after one task; EX3, PL6, CI1, CI2 need new dependencies, design or several CI cycles. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #29 open; CI was green at the start.
- CI: green on 95c699a, all 20 checks including the new `Reproducible build` job.
- Changed: new informational workflow `reproducible.yml` builds the x64 release twice and compares hashes. Result: not identical (20 bytes differ, offsets in docs/PACKAGING.md "Reproducible builds"); cause not yet identified, so the doc says so.
- Needs owner: no.
- Next: a possible PL3 follow-up (map offsets, try `/Brepro`), then EX3, PL6, CI1, CI2 (PL4 once B-9 is answered).

## 2026-12-10 (UTC) · run 34
- Tasks: EX3 ✅ (00bae2e). Stopped after one task; PL6, CI1, CI2 need several CI cycles or measured numbers, left for the next run. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #29 open; CI was green at the start.
- CI: green on 00bae2e, all 20 checks including `check:examples`.
- Changed: new `examples/mcp-tool-approval`: a stdio MCP server (official `@modelcontextprotocol/sdk`) whose `run_deploy` tool asks via `verify()` and returns an `isError` message on any non-verified code; `list_deploys` never prompts. The gate (`guard.ts`) has a mock-based test (verified runs; canceled and not_configured refuse). `check-examples` now also runs an example's `test` script when it has one. README states what it does and does not protect against; no Windows prompt behaviour is claimed for MCP-launched servers.
- Needs owner: no. Glance: the example adds `@modelcontextprotocol/sdk` and `zod` as example-only dependencies.
- Next: PL6, CI1, CI2, PL1, PL2 (PL4 once B-9 is answered).

## 2026-12-10 (UTC) · run 35
- Tasks: PL1 ✅ (23130a7, 2 CI attempts). Stopped after one task; PL2 needs a new tool (`cargo-fuzz`) and TS parity design, PL6 needs measured CI numbers. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #29 open; CI was green at the start.
- CI: green on 23130a7, all 23 checks including the new `Rust · Miri (core logic, non-blocking)` job. Attempt 1 failed only because proptest's failure-persistence calls `getcwd`, which Miri's isolation refuses; fixed with `MIRIFLAGS=-Zmiri-disable-isolation` (no UB involved).
- Changed: new non-blocking `miri` job in `ci.yml` (nightly, `cargo miri test -p native-biometrics-core --features mock --lib`); the completion property test runs 16 cases under Miri instead of 1024. Findings triaged: none, 64 tests pass.
- Needs owner: no. Glance: the job installs an unpinned nightly (informational, `continue-on-error`), adds ~3 min to PR CI in parallel.
- Next: PL2, PL6, CI1, CI2 (PL4 once B-9 is answered).

## 2026-12-10 (UTC) · run 36
- Tasks: CI1 ✅ (7b3ae1a). Stopped after one task; PL2 needs a new tool and TS parity design, PL6 and CI2 need measured CI numbers over several runs. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #29 open; CI was green at the start.
- CI: green on 7b3ae1a, all 24 checks including the new `Windows arm64 · debug build and load (native)`.
- Changed: new `windows-arm` job in `ci.yml` on the `windows-11-arm` runner (available to this public repo): native build, load smoke, core tests, mock binding tests and self-check on arm64. The real Hello prompt on arm64 is still a device test (M-row in the checklist).
- Needs owner: optional, add the new job to the `main-protection` required checks.
- Next: PL2, PL6, CI2 (PL4 once B-9 is answered).

## 2026-12-10 (UTC) · run 37
- Tasks: PL6 ✅ (864e4f0 + docs commit below). Stopped after one task; PL2 needs a new tool (`cargo-fuzz`) and TS parity design, CI2 needs measured numbers over several runs. `add_repo` not available; the existing clone pushed fine. The branch did not exist on origin, so the sync push created it from main; no PR was open, so I opened draft PR #34.
- CI: green on 864e4f0, all 22 checks including the new `Benchmarks · Windows release binary (informational)` job.
- Changed: new `scripts/bench/bench.mjs` (`npm run bench`) with unit tests and an informational Windows release-binary CI job; `docs/PERFORMANCE.md` holds a labelled baseline (cold load 3.19 ms, `nativeInfo()` 0.58 µs, `availability()` 180 µs median). Found: the nightly Electron-beta job fails on main because Electron 46 beta typings drop the sync `safeStorage` methods; added as CI4, not fixed.
- Needs owner: no. Glance: CI4 decision (async safeStorage vs pinned Electron range).
- Next: CI4, PL2, CI2 (PL4 once B-9 is answered).

## 2026-12-11 (UTC) · run 38
- Tasks: CI4 ✅ (9be3262). Stopped after one task; PL2 needs a new tool (`cargo-fuzz`) and TS parity design, CI2 needs measured numbers over several runs. `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #34 open; CI was green at the start.
- CI: green on 9be3262, all checks.
- Changed: the nightly Electron-beta job now skips examples that set `skipElectronBeta` in `package.json`; `electron-safe-storage-vault` sets it and its README states the supported range (Electron 45.x). Per Electron's breaking-changes page the sync `safeStorage` methods are deprecated in 45 and removed in 46; async replacements are `isAsyncEncryptionAvailable`, `encryptStringAsync`, `decryptStringAsync`. The example was not migrated or run on the async API (needs a device check).
- Needs owner: optional. Decide whether to migrate the example to the async API (add a backlog item if so).
- Next: PL2, CI2 (PL4 once B-9 is answered).

## 2026-12-11 (UTC) · run 39
- Tasks: CI2 ✅ (026113c). Stopped after one task; PL2 needs a new tool (`cargo-fuzz`) and TS parity design, PL4 blocked (B-9). `add_repo` not available; the existing clone pushed fine. Branch already contained main (4 commits ahead); draft PR #34 open; CI was green at the start.
- CI: green on 026113c, all 22 checks. PR CI wall clock for the last 3 commits: 232 s, 203 s, 205 s (budget 15 min).
- Changed: CI now keeps a JUnit report of the TypeScript tests as an artifact when a test fails (`test-report-node-22/24/26`). The failure path was not exercised (no red test on purpose).
- Needs owner: no.
- Next: PL2, ID1, PV2 (PL4 once B-9 is answered).

## 2026-12-11 (UTC) · run 40
- Tasks: ID1 ✅ (22c8dbb, fix 65c62f8); PV1 ⚠ blocked (B-10, SHA unreadable). `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #34 open; CI was green at the start.
- CI: first push red on `Rust · fmt, clippy, core tests, Windows compile check` (unused constant, Windows-only lint); fixed by 65c62f8, pushed concurrently by another session with identical content, so I dropped my duplicate commit and did not force. Green on 65c62f8, all 25 checks.
- Changed: `self-check` (`binary.native.packageIdentity`) reports `unpackaged`, `packaged (<family name>)`, `unknown (error <code>)` or `not applicable`; Windows CI prints `unpackaged`. README line added; no behaviour is gated on it.
- Needs owner: yes, B-10 (SHA for PV1). Also: someone else pushed to the branch during this run.
- Next: PL2, PV2 (PL4 and PV1 once their SHAs are answered).

## 2026-12-11 (UTC) · run 41
- Tasks: none. `add_repo` not available; the existing clone has push access (verified via the REST API) and the branch already contained main; draft PR #34 open; CI was green on 529f52a (all 25 checks) at the start.
- CI: green on 529f52a; this run only adds journal/backlog notes.
- Why nothing was done: PL2 needs nightly Rust and `cargo-fuzz` (the sandbox has only stable and cannot download toolchains), a `#[doc(hidden)]` export so a separate fuzz crate can reach the private `platform::windows::hresult` module (a public-surface decision), and a cross-language design for "TS validator parity" that the backlog does not define. The Rust half would be fuzzing one `matches!` over three constants. PV2 is Windows-only `unsafe` code that this sandbox cannot compile, so it would be written blind. PL4 and PV1 stay blocked on B-9 and B-10.
- Needs owner: yes. (1) The SHAs for B-9 and B-10 (or a run that can read those repos). (2) Decide whether PL2 is still wanted as written; if so, say whether exporting the HRESULT mapper under `#[doc(hidden)]` is acceptable and what "TS validator parity" should compare.
- Next: PV2 (needs a careful CI-only cycle), PL2 once decided.

## 2026-12-11 (UTC) · run 42
- Tasks: PV2 ✅ (2ef242b, fix 9ea5c3b, 2 CI attempts). Stopped after one task; PL2 needs an owner decision, PL4 and PV1 need SHAs (B-9, B-10). `add_repo` not available; the existing clone pushed fine. Branch already contained main; draft PR #34 open; CI was green at the start. Another session pushed the same typedoc export fix concurrently (afbed68); I rebased onto it, no force.
- CI: green on 9ea5c3b, all 25 checks. Attempt 1 failed on typedoc (unexported `NativeBinarySignature`) and on the fixture's PowerShell (Windows PowerShell 5.1 cannot autoload modules with PowerShell 7's `PSModulePath`; the script now drops it).
- Changed: `self-check` reports `binary.binarySignature` `{ status, signer?, reason? }` through a new `binarySignature()` call (never on `verify()`). On the Windows runner: built binary `unsigned`; a copy signed with a throwaway certificate `invalid` (`WinVerifyTrust returned 0x800B0109`, untrusted root); the same copy with the certificate trusted `signed`, signer = the certificate name. New `scripts/device/smoke-signature.mjs` runs this in CI. ERRORS.md `load_blocked` and README document it.
- Needs owner: yes, glance. `check-pe.mjs` allow-list gained `wintrust.dll` and `crypt32.dll` (the new imports; required by WinVerifyTrust and CertGetNameStringW). The 1.5 MB size gate and DLL gate run in binaries.yml, which did not run on this PR; check them on the next release build. The mock build does not return a fixed value (the real probe runs, which the CI check needs).
- Next: PL2 (decision), PL4 and PV1 (SHAs); otherwise only owner/device items remain.


## 2026-12-11 (UTC) · run 43
- Tasks: none. `add_repo` not available; the existing clone has push access, the branch already contained main, draft PR #34 open, CI green on 21afa52 (all 25 checks).
- Why nothing was done: PL2 still needs the owner decision from run 41; PL4 and PV1 still need the SHAs (B-9, B-10). The only other unchecked agent-doable item is GR3 (`createUnlockSession`). I did not start it: it adds a public export (so the `check:package` file list, typedoc and README snippet gates all change), needs new scenario IDs kept in sync across `design/SCENARIOS.md`, PLAN.md §21, the canvas and snapshots, and its API (event source for lock/suspend/idle in the Electron entry point vs plain Node) is a design choice the backlog only sketches. Doing that unattended and untestable on Windows seemed worse than waiting.
- CI: green on 21afa52; this run only adds this note.
- Needs owner: yes. (1) SHAs for B-9 and B-10. (2) PL2: decide as in run 41. (3) GR3: say go, or answer whether `relockOnLock/Suspend/Idle` should take an injectable event source (works for Electron `powerMonitor` and plain Node) so I can build it in one run.
- Next: GR3 once confirmed; PL2, PL4, PV1 as above.

## 2026-12-12 (UTC) · run 44
- Tasks: none. `add_repo` not available; the existing clone pushed fine. The branch did not exist on origin (main had absorbed #34), so the sync push created it from main; no draft PR was open, so this run opens one.
- CI: nothing to verify; this run only adds this note.
- Why nothing was done: same blockers as runs 41 and 43. PL2 needs the owner decision (HRESULT mapper export under `#[doc(hidden)]`, what "TS validator parity" compares); PL4 and PV1 need the action SHAs (B-9, B-10); GR3 needs a go or the answer on an injectable event source; RC2 stays partial by owner decision. Remaining items are owner/device only.
- Needs owner: yes. SHAs for B-9/B-10, the PL2 decision, a go for GR3.
- Next: GR3 once confirmed; PL2, PL4, PV1 as above.

## 2026-12-12 (UTC) · run 45
- Tasks: none. `add_repo` not available; the existing clone pushed fine. The branch already contained main (one journal commit ahead); draft PR #36 open.
- CI: see PR #36 for 97c3a91; this run only adds this note.
- Why nothing was done: unchanged since run 44. PL2 needs the owner decision, PL4 and PV1 need the action SHAs (B-9, B-10), GR3 needs a go. The rest is owner/device only.
- Needs owner: yes. SHAs for B-9/B-10, the PL2 decision, a go for GR3.
- Next: GR3 once confirmed; PL2, PL4, PV1 as above.

## 2026-12-12 (UTC) · run 46
- Tasks: none. `add_repo` not available; the existing clone pushed fine. The branch already contained main (two journal commits ahead); draft PR #36 open.
- CI: see PR #36 for d95458e; this run only adds this note.
- Why nothing was done: unchanged since run 44. PL2 needs the owner decision, PL4 and PV1 need the action SHAs (B-9, B-10), GR3 needs a go. The rest is owner/device only.
- Needs owner: yes (same as run 45).
- Next: GR3 once confirmed; PL2, PL4, PV1 as above.

## 2026-12-12 (UTC) · run 47
- Tasks: none. `add_repo` not available; the existing clone pushed access works (plain push was non-fast-forward, so I merged: branch already contained main). Draft PR #36 open; CI green on 4cf2420 (21 checks).
- Why nothing was done: unchanged since run 44. PL2 needs the owner decision, PL4 and PV1 need the action SHAs (B-9, B-10), GR3 needs a go. The rest is owner/device only.
- Needs owner: yes (same as run 45).
- Next: GR3 once confirmed; PL2, PL4, PV1 as above.

## 2026-12-12 (UTC) · run 48
- Tasks: none. `add_repo` not available; the existing clone pushed fine (plain sync push was non-fast-forward, so I checked out the branch; it already contained main). Draft PR #36 open; CI green on 8eb07f0 (21 checks).
- Why nothing was done: unchanged since run 44. PL2 needs the owner decision, PL4 and PV1 need the action SHAs (B-9, B-10), GR3 needs a go. The rest is owner/device only.
- Needs owner: yes (same as run 45).
- Next: GR3 once confirmed; PL2, PL4, PV1 as above.

## 2026-12-12 (UTC) · run 49
- Tasks: none. `add_repo` not available; the existing clone pushed fine (plain sync push was non-fast-forward; the branch already contains main). Draft PR #36 open.
- CI: this run only adds this note; see PR #36.
- Why nothing was done: unchanged since run 44. PL2 needs the owner decision, PL4 and PV1 need the action SHAs (B-9, B-10), GR3 needs a go. The rest is owner/device only.
- Needs owner: yes (same as run 45).
- Next: GR3 once confirmed; PL2, PL4, PV1 as above.

## 2026-12-12 (UTC) · run 50
- Tasks: none. `add_repo` not available; the existing clone pushed access works (plain sync push was non-fast-forward; the branch already contains main, 0 behind). Draft PR #36 open.
- CI: this run only adds this note; see PR #36.
- Why nothing was done: unchanged since run 44. PL2 needs the owner decision, PL4 and PV1 need the action SHAs (B-9, B-10), GR3 needs a go. The rest is owner/device only.
- Needs owner: yes (same as run 45).
- Next: GR3 once confirmed; PL2, PL4, PV1 as above.
