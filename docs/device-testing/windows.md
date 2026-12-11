# Device testing (Windows)

The checks no CI can do: a real Windows Hello prompt on real hardware. They are PLAN.md's Phase 1 experiments (E1–E18), run against the real implementation instead of a throwaway spike (decision 0016). Run them before every minor release and whenever `crates/core/src/platform/windows/hello.rs` changes.

Record each run in the table at the end (copy it into the journal), with the Windows build (`winver`) and the hardware.

## 0. Build and smoke

From the repository root in PowerShell:

```powershell
npm install
npm run build          # release .node into npm\win32-x64-msvc\ + TypeScript
npm run smoke:native   # expect "crtStatic": true
npm run self-check     # expect binary.loaded: true and availability
```

**Gate (E14, decision 0004):** from a "Developer PowerShell for VS":

```powershell
dumpbin /dependents .\npm\win32-x64-msvc\native-biometrics.win32-x64-msvc.node
```

Only Windows system DLLs may appear (`KERNEL32.dll`, `ntdll.dll`, `api-ms-win-*`, `combase.dll`, `USER32.dll`, `OLEAUT32.dll`…). Any `VCRUNTIME140.dll`, `MSVCP140.dll` or `VCCORLIB140.DLL` fails the gate.

## 1. Prompt from Node (unowned)

```powershell
npm run test:device
```

A Windows Hello dialog appears (PIN on a PIN-only machine). Expected output: `verified` after entering the PIN; the full `canceled` error after pressing Cancel. The log line `prompt.unowned` is expected here: the CLI has no window.

```powershell
node packages\native-biometrics\bin\native-biometrics.cjs verify --timeout 5000
```

Do nothing for 5 s. Expected: `timeout` after 5 s. The dialog **stays open**: Windows ignores cancellation (decision 0018). Close it by hand before the next test.

```powershell
node scripts\probe-cancel.mjs                      # and again with --isolation process
```

Step 1 times out and keeps the process alive; step 2 prompts again while the old dialog is still open. Expected for step 2: `prompt_still_open`, **no second dialog**. If a second dialog opens, record it: Windows completed the old operation at cancel time, and only owned prompts are protected (by the window check).

```powershell
npm run test:device:process
```

Same through the helper process (isolation `"process"`).

## 2. Prompt from Electron (owned)

```powershell
npm run example:electron
```

Test switches (environment variables, see `examples/electron-unlock/main.ts`): `EXAMPLE_TIMEOUT_MS`, `EXAMPLE_PROMPT_AFTER_MS`, `EXAMPLE_HIDDEN`, `EXAMPLE_IF_HIDDEN`, `EXAMPLE_ISOLATION`. Clear them between tests: `Get-ChildItem Env:EXAMPLE_* | Remove-Item`.

| # | Experiment | Steps | Expected |
|---|---|---|---|
| E1 | Owned dialog | Click "Unlock with Windows Hello" | Dialog centred on the app window, in front of it |
| E2 | Minimized owner | `$env:EXAMPLE_PROMPT_AFTER_MS=8000`, start, minimize the window within 8 s | Window restores, dialog in front; terminal: `window before={"minimized":true,...}` |
| E3 | Hidden owner | `$env:EXAMPLE_HIDDEN=1` + `EXAMPLE_PROMPT_AFTER_MS=3000`; then again with `$env:EXAMPLE_IF_HIDDEN="fail"` | Window shown and dialog owned. In front only if your app may take the foreground; if another app is active (e.g. a game), Windows opens both behind it, lights the taskbar button, and the log shows `prompt.behind`. With `fail`: `window_unavailable` (`hidden`), no dialog |
| E4 | Cancel | Press Cancel **in the Windows Hello dialog** | Dialog disappears; password field, no message. The app's own "Cancel and use password" button cannot be clicked here: an owned dialog is modal and Windows disables the app window until it closes (seen 2026-12-05). Programmatic cancel of an owned dialog is covered by E5 (timeout, `$env:EXAMPLE_TIMEOUT_MS`) and E6 (quit) |
| E5 | Timeout | `$env:EXAMPLE_TIMEOUT_MS=5000`, click Unlock, leave the dialog | `timeout` after 5 s and the password field. The dialog stays (decision 0018); a PIN entered there closes it and is ignored. Then `Ctrl+R` + Unlock while it is still open → `prompt_still_open`, no second dialog |
| E6 | Quit mid-prompt | Close the app while the dialog is open (the window's X is blocked by the modal dialog: use the taskbar "Close window" or Ctrl+C in the terminal) | `aborted` logged for every open prompt (also those started from main), no zombie Electron process. The dialog stays, unowned (decision 0018) |
| E7 | Sleep / lock | Open the dialog, press Win+L, unlock | `aborted` (lock-screen); app usable |
| E8 | Remote Desktop | Connect over RDP, run `npm run self-check` | Record `availability` (expect `device_not_present`) |
| E9 | Lockout | Biometric machines only: fail the scan repeatedly | `retries_exhausted`. **Not testable on a PIN-only machine** |
| E10 | Device busy | Open Settings → Accounts → Sign-in options, then prompt | Record the result. 2026-12-05: an open Sign-in options page does **not** make Windows Hello busy (normal prompt) |
| E11 | PIN-only machine | Whole flow on a machine without a sensor | `available: true`; PIN dialog; `verified` |
| E12 | Helper-owned prompt | `$env:EXAMPLE_ISOLATION="process"`, click Unlock | Terminal shows `helper.ready` and `isolation":"process"`; dialog still owned (modal, centred) and in front |
| E13 | Message length | `--reason` with 60, 120, 250, 500 characters | Record where Windows truncates. 2026-12-05: no truncation up to 500; the dialog grows (≈780 px at 500 on a 1080p screen). The client warns above 200 (`prompt.long_reason`) and, since decision 0019, refuses more than 250 with `invalid_argument` |
| E15 | Clean machine | Windows Sandbox without the VC++ redistributable: copy the `.node` + portable Node, run `node -e "console.log(require('./native-biometrics.win32-x64-msvc.node').nativeInfo())"` | Loads; `crtStatic: true` |
| E16 | Size | `dir npm\win32-*-msvc\*.node` | Release binary < 1.5 MB |
| E17 | arm64 | `npm run build:arm64`; run on an arm64 device if available | Builds; loads on arm64. **No arm64 device available yet** |
| E19 | Windows 10 | A Windows 10 22H2 machine or VM: run `npm run example:electron` | Dialog appears (unowned), result correct, log `prompt.owner_ignored`; record the HRESULT the interop call returned |
| E20 | 32-bit (ia32) | `npm run build:ia32`; start the example with a 32-bit Electron (`npm install --prefix examples/electron-unlock electron --arch=ia32`, then `npm start --prefix examples/electron-unlock`) | `self-check` shows `arch: ia32`, binary `win32-ia32-msvc`; prompt works like x64 |
| E18 | HRESULTs | Collect every `hresult` seen in `unknown` errors above, with its trigger | Input for the mapping table in `platform/windows/hello.rs` |

## 2b. Before 0.1.0-beta.0

The four checks that could still change Windows Hello code before the first pre-release. Clear the example's switches between runs: `Get-ChildItem Env:EXAMPLE_* | Remove-Item`.

| # | Check | Run | Expected | If not |
|---|---|---|---|---|
| M17 | Owned prompt while an old dialog is open | `$env:EXAMPLE_TIMEOUT_MS=5000; $env:EXAMPLE_PROMPT_AFTER_MS=3000; $env:EXAMPLE_PROMPT_AGAIN_MS=5000; npm run example:electron`. Touch nothing until both `[example] prompt from main` lines are printed | `#1 … → timeout`, then `#2 … → prompt_still_open`, and only one dialog on screen | A second dialog: the window-class check in `owner_has_hello_dialog` missed it; record the class name with `local/spikes/hello-dialog.ps1` |
| M18 | New helper after the old one was killed | `node scripts/device/probe-helper-restart.mjs` | Step 1 `helper_failed`; step 2 `prompt_still_open` or a second dialog — record which | A second dialog is the expected weakness for unowned prompts (backlog RC10): the new helper does not know the old dialog. Owned prompts are still guarded by the window check |
| M5 | Account without a PIN | Create a local Windows account (Settings → Accounts → Other users), do **not** set up a PIN, sign in to it, copy `npm\win32-x64-msvc\*.node` and `packages\native-biometrics` there with a portable Node, run `node packages\native-biometrics\bin\native-biometrics.cjs self-check` | `available: false`, `reason: "not_configured"` | Paste `self-check` output: an `unknown` with an HRESULT means the availability mapping needs that code |
| E19 | Windows 10 | A Windows 10 22H2 VM (VirtualBox runs on Windows 11 Home) with a PIN set up; Node 22+; run `self-check`, `verify`, then the Electron example | `prompt.owner_ignored` logged, the dialog appears unowned, results correct | `unknown` on every owned prompt: the interop failure code is not one of the three in `crates/core/src/platform/windows/hresult.rs`. Record `details.hresult` from the error and add it there |

## 3. Results

| Date | Windows build | Hardware | E1 | E2 | E3 | E4 | E5 | E6 | E7 | E8 | E10 | E11 | E12 | E13 | E14 | E15 | E16 | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-05 | 26300 (Windows 11 Home) | x64, PIN only | ✓ owned, modal, centred | ✓ restored, in front | ◐ restore: shown + owned, but behind the active app (foreground lock) → `prompt.behind` added; `fail` ✓ | ✓ user Cancel → `canceled` | ✓ timeout on time; dialog stays (0018); guard: unowned `prompt_still_open` in 1 ms, owned not reachable via UI (stale modal dialog blocks the app) | ◐ app exits clean, no zombie; dialog stays; main-started prompts logged nothing → fixed (client shutdown on will-quit) | pending | n/a (Home) | ✓ no `device_busy` from Settings page | ✓ | ✓ helper ready 197 ms, owned, verified | ✓ no truncation ≤ 500 | ✓ | n/a (no Sandbox on Home) | ✓ 533 KB | Run partly by an assistant on the owner's PC; Windows ignored synthetic input on the dialog, so the owner did every cancel. Unowned dialogs open top-left. Stale dialogs (timeout, quit, script exit) stay until closed by hand. `helper.exit` code 0 on quit was logged as error → now warn. |
| 2026-12-07 | 26300 (Windows 11 Home) | x64, PIN only | | | | | ✓ M17: owned, `#1 → timeout`, `#2 → prompt_still_open` in 1 ms, one dialog | | | | | | ✓ helper | | | | | Pre-beta checks (§2b). M17 passes; it also showed a spurious `prompt.behind` on the `prompt_still_open` answer (the old dialog held the foreground), fixed in the core. M18 (`probe-helper-restart.mjs`): step 1 `helper_failed` (helper killed at 6.7 s), step 2 opened a **second** dialog: a new helper does not know an unowned dialog left by the old one. Documented in ERRORS.md; owned prompts are covered by the window check. M5 and E19 pending. |

**Key-bound mode** (experimental; checks KB1 to KB6 in [MANUAL-WINDOWS-CHECKLIST.md](../overnight/MANUAL-WINDOWS-CHECKLIST.md#kb--key-bound-mode-experimental)): 2026-12-11, build 26300, x64, PIN only, Node 26.14.0 and Electron 45.6.1. Every unlock prompted, the key was the same on every unlock and after a reboot, prompts opened in front with focus, Cancel → `canceled`, a timeout answered on time. The first run found two bugs (key names with `/`, a crash on the second operation), fixed in the PR. KB4 to KB6 pending.

**Acceptance gate for the MVP (Phase 1 gate):** E1 (owned), E4 (user cancel), E5 (timeout answers on time, never stacks a second dialog) and E14 (no runtime DLLs) behave as expected. If one fails, stop and record a decision before building on it.

The original gate was "cancel dismisses the dialog". The first run showed Windows cannot do that (decision 0018), so the gate now checks what the package controls.
