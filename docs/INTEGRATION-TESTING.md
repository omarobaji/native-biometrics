# Integration testing plan: the Test Bench

> Status: plan, 2026-12-05. Owner: omarobaji. Feature file: `local/features/0002-test-bench.md`.
> Goal: prove the package the way an app team would use it, by installing it into a real Electron app, first by hand together, then as much as possible automatically.

Unit tests already prove the logic (154 tests, mock driver and real binding with a mock authenticator). What they cannot prove is the integration: a real `npm install` into an app, the real binary loading inside Electron, the real Windows Hello dialog, real windows being minimized or closed, a real packaged installer. That is where native modules typically fail in the field: a binary missing from the installed app, missing VC++ runtime DLLs on end-user machines, a frozen main process.

## 1. Approach in one picture

```
Stage 1  Build the Test Bench           an Electron app that installs native-biometrics like a customer app
Stage 2  Manual session together        you click through a scenario runbook; the app records everything;
                                        I read the reports from your folder and fix what breaks
Stage 3  Automate, in layers            L1 mock driver in CI → L2 real binary in CI (no prompt) →
                                        L3 real prompt on a machine with Windows Hello (spike first)
```

Manual first is deliberate: it tells us what the real dialog does (owner, focus, cancel, timing) before we encode expectations in automation. Automating a guess would only make wrong expectations repeatable.

## 2. Stage 1: the Test Bench app

A dedicated Electron app in `apps/test-bench/` (not an example: examples show how to use the package, the Test Bench exists to break it). Not an npm workspace, so contributors and the normal CI do not download Electron.

### 2.1 How it gets the package: two install modes

| Mode | How | Tests | When |
|---|---|---|---|
| `link` | `"native-biometrics": "file:../../packages/native-biometrics"` | Fast loop after a code change | Day-to-day |
| `pack` | `scripts/pack-local.mjs` builds the release tarballs exactly as a release would: `native-biometrics-<v>.tgz` with `optionalDependencies` on `@native-biometrics/binding-win32-x64-msvc`, plus that platform package's tarball; the Test Bench installs them from `.packs/` | The real install path: `files` list, `exports` map, optional dependency resolution, `bin`, no install scripts | Before every merge that touches packaging, before every release |

`pack` mode is the one that catches the classic failure "works in the repo, missing in the installed app". It also rehearses Phase 7's publishing steps.

### 2.2 What the window offers

One screen, one control per scenario, nothing hidden:

- **Setup panel:** isolation (`none` / `process`), `ifWindowHidden`, `timeoutMs`, reason text (with length presets 60/120/250/500 for E13), owner window on/off.
- **Actions:** Check availability · Verify · Verify twice (double click, W7) · Verify after minimizing (W2, delay 3 s) · Verify from a hidden window (W3) · Close window mid-prompt (W8) · Quit app mid-prompt (R5) · Abort after N s · Kill helper mid-prompt (isolation `process`, I5) · Self-check · Shutdown helper (D14).
- **Live log:** every logger event and every full `error.toString()`, with timestamps.
- **Session report:** one JSON file per session with environment (`selfCheck()` report, Windows build, Electron and Node versions, install mode), every action, every result and every log event. Written to `local/test-runs/<timestamp>.json` **inside the repository folder**, so I can read it directly from your machine; no copy-paste.
- **Driver switch (for automation, §4):** started with `--driver=mock`, the app uses `native-biometrics/testing` instead of the real package. The switch lives in the app, never in the package (no environment variable can change the package's behaviour in production).
- **Packaged build:** `npm run dist` builds an electron-builder installer with `asarUnpack` for `**/*.node`, plus a `--self-check` flag that prints the report as JSON and exits (D15). A second "broken" build without `asarUnpack` must report `native_load_failed` / `binary_in_asar` (L4).

### 2.3 Stage 1 exit criteria

- Starts in `link` mode and in `pack` mode on your machine; self-check shows the binary path coming from `node_modules\@native-biometrics\binding-win32-x64-msvc\` in `pack` mode.
- A session report appears in `local/test-runs/`.

## 3. Stage 2: the manual session (together)

### 3.1 How we work

1. I build or update the Test Bench and write the runbook rows for the session.
2. You run `npm run test-bench` (or the packaged build), go through the rows, and type one word per row in the app's "observed" box when something differs from "expected" (the app records the rest).
3. You tell me "session done". I read the report from `local/test-runs/`, compare with expectations, and fix code, docs or expectations. Every surprise becomes a test, an error-table entry or a decision record.

### 3.2 Runbook (session 1, PIN-only machine)

Scenario IDs come from `design/SCENARIOS.md` and the experiments in `docs/device-testing/windows.md`.

| # | Scenario | Setup | Action | Expected |
|---|---|---|---|---|
| 1 | Install (`pack`) | Fresh `apps/test-bench/node_modules` | `npm run test-bench:pack` | Installs without build tools or scripts; self-check `loaded: true`, path under `node_modules` |
| 2 | C1 available | Your account (PIN set) | Check availability | `available: true` |
| 3 | E1 / W1 owned dialog | Owner on | Verify, enter PIN | Dialog centred on and in front of the Test Bench; `verified`; log `prompt.start` `owned: true` |
| 4 | Canceled | Owner on | Verify, press Cancel | `canceled`, full error in the log |
| 5 | E4 cancel from app | Owner on | Verify, then "Abort after 3 s" | Dialog disappears; `aborted` |
| 6 | R6 / E5 timeout | `timeoutMs` 5000 | Verify, wait | Dialog disappears at 5 s; `timeout`; no second result later |
| 7 | W7 double click | | "Verify twice" | Second call `already_in_progress`; one dialog |
| 8 | W2 / E2 minimized | `ifWindowHidden` restore | "Verify after minimizing" | Window restores, dialog in front |
| 9 | W2 fail policy | `ifWindowHidden` fail | "Verify after minimizing" | `window_unavailable` / `minimized`; no dialog |
| 10 | W3 / E3 hidden | restore | "Verify from hidden window" | Window shown, dialog in front |
| 11 | No owner | Owner off | Verify | Dialog may appear anywhere; log `prompt.unowned` |
| 12 | W8 close mid-prompt | | "Close window mid-prompt" | Dialog disappears; `aborted`; app stays up |
| 13 | R5 / E6 quit mid-prompt | | "Quit app mid-prompt" | Dialog disappears; no crash; no leftover process in Task Manager |
| 14 | W9 / E7 lock | | Verify, press Win+L, unlock | `aborted`; app usable |
| 15 | E12 helper process | isolation `process` | Repeat rows 3, 5, 6 | Same results; dialog still owned and in front |
| 16 | I5 helper crash | isolation `process` | "Kill helper mid-prompt" | `helper_failed` / `crashed`; next Verify works |
| 17 | E13 long reason | presets 60…250, then 251 | Verify | Windows does not truncate (2026-12-05); 251 must answer `invalid_argument` without a dialog (decision 0019) |
| 18 | E10 device busy | Settings → Sign-in options open | Verify | Record the result |
| 19 | L4 ASAR | "Broken" packaged build | Start it | `native_load_failed` / `binary_in_asar`, app usable |
| 20 | D15 packaged self-check | Good packaged build | `TestBench.exe --self-check` | JSON, binary from `app.asar.unpacked` |

Later sessions (need extra setup; optional, and never by changing your own account):

| Scenario | Setup without touching your account |
|---|---|
| C2 `not_configured` | A second local Windows user with no PIN |
| C3 `disabled_by_policy` | On that test user: Local Group Policy "Allow the use of biometrics" disabled (Windows Pro/Enterprise) |
| C4 / C5 / E8 `device_not_present` | Connect to your PC over Remote Desktop and run the Test Bench there |
| E9 `retries_exhausted` | A fingerprint or face machine (borrowed) |
| E15 clean machine | Windows Sandbox (no VC++ redistributable), packaged build only |
| E17 arm64 | A borrowed arm64 laptop, `pack` mode with the arm64 tarball |

### 3.3 Stage 2 exit criteria

- Rows 1–16 pass, or every difference has an issue, a fix or a decision record.
- The MVP gate holds: owned dialog (row 3), user cancel and timeout answer correctly without stacking dialogs (rows 5–6), no runtime DLLs (`docs/device-testing/windows.md` §0).
- `docs/device-testing/windows.md` results table filled in for this machine.

## 4. Stage 3: automation, in layers

Not everything can run in GitHub's cloud: its Windows runners have no Windows Hello set up, and nobody is there to type a PIN. So each layer automates what its environment allows.

| Layer | Runs on | Driver | Covers | Cannot cover |
|---|---|---|---|---|
| **L0** (exists) | Ubuntu + Windows CI | mock / real binding with mock authenticator | Client logic, errors, isolation protocol | Anything Electron or OS |
| **L1** | Ubuntu (xvfb) + `windows-latest` | Test Bench `--driver=mock`, Playwright `_electron` | Renderer → preload → IPC → main wiring; trusted senders; abort on close/quit; UI states; double click; every result code shown correctly | The real binary and dialog |
| **L2** | `windows-latest` | Real binary, Playwright | `pack`-mode install; binary loads inside Electron (main and `utilityProcess`); availability as reported on the runner (record what it says: likely `not_configured`); packaged build self-check; ASAR negative fixture; `verify-package`; DLL gate; clean-container smoke | Completing a prompt |
| **L3** | A machine **with** Windows Hello: your PC locally, or a dedicated VM | Real binary, Playwright + a "dialog driver" | Owned dialog position (E1), cancel/timeout/abort/close/quit answer on time and never stack a second dialog (E4–E6; Windows keeps the dialog open, decision 0018), minimized/hidden restore (E2/E3), helper-owned prompt (E12); `verified` if PIN entry can be automated | Biometric-only paths (lockout) unless the machine has a sensor |

### 4.1 L1: Playwright with the mock driver (no spike needed)

- `@playwright/test` `_electron.launch({ args: ["apps/test-bench", "--driver=mock"] })`, one test per runbook row that does not need the OS.
- Runs on every PR that touches `packages/native-biometrics/src/electron/` or the Test Bench. This is the planned Phase 5 e2e task.

### 4.2 L2: real binary on GitHub's Windows runner (no spike needed)

- Same Playwright suite in a `real` project: asserts that the binary loads and availability answers *some* documented code within the timeout, never that it is `available`.
- Packaged fixtures from Phase 7 (electron-builder good + broken build, Forge build) run here.

### 4.3 L3: real prompt automation (spike first)

The open question is whether a test can see and operate the Windows Hello dialog. Known facts: the dialog is an ordinary top-level window owned by the system's credential UI process (users and password managers already script it to bring it forward), and Windows Hello PIN works inside Hyper-V VMs with a virtual TPM, but not over an enhanced (RDP) session. Unknown: whether UI Automation or `SendInput` may type into the PIN box (security UI may refuse synthetic input).

**Spike S (half a day, on your PC, with Windows Hello set):**

| # | Question | How | If yes | If no |
|---|---|---|---|---|
| S1 | Can a script find the dialog and its owner window? | Win32 `EnumWindows` + `GetWindow(GW_OWNER)` / UI Automation tree, while the Test Bench prompts | E1 becomes an assertion: owner = Test Bench HWND, dialog rect inside the owner's monitor | E1 stays a screenshot check |
| S2 | Can it dismiss the dialog (Esc / Cancel button)? | UIA `InvokePattern` on Cancel, or `SendInput` Esc | `canceled` path automated | Use the app's abort (still tests E4 from our side) |
| S3 | Can it type the PIN? | UIA `ValuePattern` / `SendInput` digits into the PIN box | `verified` path automated (test PIN on a disposable VM only) | `verified` stays a manual row |
| S4 | Does Hello work in a Hyper-V VM in a basic session? | VM with virtual TPM, local test user with a PIN | A dedicated, resettable test machine | L3 runs only on your PC, by hand-started script |

The dialog driver would be a tiny helper (PowerShell or a small Rust/Node tool using UI Automation) that Playwright calls: `waitForDialog() → { owner, rect }`, `cancelDialog()`, `typePin()`. Written from Microsoft's UI Automation docs, MIT (decision 0009).

**Where L3 runs:**
- **Your PC, on demand:** `npm run test:integration:device` starts Playwright against the real binary; S2 means no PIN is ever stored. Safe default.
- **A dedicated VM as a GitHub self-hosted runner (only if S3 + S4 succeed):** resettable checkpoint, throwaway local user and PIN stored as a runner secret. GitHub advises against self-hosted runners on public repositories, because a pull request from a fork could run code on them. So this workflow runs only on `workflow_dispatch` and on pushes to `main` by the owner, never on `pull_request`, and the VM has no access to anything else.

The test PIN never goes on your personal account, in the repository, or in logs.

### 4.4 Stage 3 exit criteria

- L1 and L2 green in CI on every relevant PR.
- L3 run before every release, with its report attached to the release checklist.
- The runbook rows that stay manual are listed in `RELEASING.md` (Phase 7) with who runs them.

## 5. Order of work and estimate

| Step | What | Who | Effort |
|---|---|---|---|
| 1 | Test Bench app, `link` mode, report writer | Claude | 3–4 h |
| 2 | `scripts/pack-local.mjs`, `pack` mode | Claude | 1–2 h |
| 3 | Session 1 (rows 1–18), report analysis, fixes | Together | 1–2 h of your time + fixes |
| 4 | Packaged builds (good + broken), rows 19–20 | Claude, then you run | 2 h |
| 5 | L1 Playwright suite + CI job | Claude | 3 h |
| 6 | L2 real-binary suite + CI job | Claude | 2 h |
| 7 | Spike S1–S4 | Together (needs your PC; S4 needs Hyper-V) | 0.5 day |
| 8 | L3 dialog driver + device suite (scope from the spike) | Claude, you run | 0.5–1 day |

Steps 1–3 need nothing new from you except running the app. Step 4 can start in parallel with step 3's fixes.

## 6. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| First Windows compile fails | Blocks everything with the real binary | Fix before Stage 1 (the commands in SETUP.md); L1 can proceed meanwhile |
| Hello dialog refuses automation (S2/S3 fail) | `verified` and OS-side cancel stay manual | They are a handful of rows; keep them in the release checklist |
| Playwright Electron support is experimental | Breaking changes | Pin the version; the suite is small; WebdriverIO is the documented alternative |
| Self-hosted runner on a public repo | Code from forks on your machine | Only `workflow_dispatch`/owner pushes; isolated VM; or local-only L3 |
| Tests depend on Windows UI timing | Flaky L3 | Generous waits on dialog appearance, retries only around "find the dialog", never around results |
