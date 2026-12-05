# Device testing (Windows)

The checks no CI can do: a real Windows Hello prompt on real hardware. They are PLAN.md's Phase 1 experiments (E1–E18), run against the real implementation instead of a throwaway spike (decision 0016). Run them before every minor release and whenever `crates/core/src/windows_hello.rs` changes.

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
| E3 | Hidden owner | `$env:EXAMPLE_HIDDEN=1` + `EXAMPLE_PROMPT_AFTER_MS=3000`; then again with `$env:EXAMPLE_IF_HIDDEN="fail"` | Window shown, dialog in front; with `fail`: `window_unavailable` (`hidden`), no dialog |
| E4 | Cancel | Press Cancel **in the Windows Hello dialog** | Dialog disappears; password field, no message. The app's own "Cancel and use password" button cannot be clicked here: an owned dialog is modal and Windows disables the app window until it closes (seen 2026-12-05). Programmatic cancel of an owned dialog is covered by E5 (timeout, `$env:EXAMPLE_TIMEOUT_MS`) and E6 (quit) |
| E5 | Timeout | `$env:EXAMPLE_TIMEOUT_MS=5000`, click Unlock, leave the dialog | `timeout` after 5 s and the password field. The dialog stays (decision 0018); a PIN entered there closes it and is ignored. Then `Ctrl+R` + Unlock while it is still open → `prompt_still_open`, no second dialog |
| E6 | Quit mid-prompt | Close the app while the dialog is open | App exits cleanly; no zombie Electron process (Task Manager). Record whether the dialog disappears with its owner window |
| E7 | Sleep / lock | Open the dialog, press Win+L, unlock | `aborted` (lock-screen); app usable |
| E8 | Remote Desktop | Connect over RDP, run `npm run self-check` | Record `availability` (expect `device_not_present`) |
| E9 | Lockout | Biometric machines only: fail the scan repeatedly | `retries_exhausted`. **Not testable on a PIN-only machine** |
| E10 | Device busy | Open Settings → Accounts → Sign-in options, then prompt | Record the result (`device_busy`?) |
| E11 | PIN-only machine | Whole flow on a machine without a sensor | `available: true`; PIN dialog; `verified` |
| E12 | Helper-owned prompt | `$env:EXAMPLE_ISOLATION="process"`, click Unlock | Terminal shows `helper.ready` and `isolation":"process"`; dialog still owned (modal, centred) and in front |
| E13 | Message length | `--reason` with 60, 120, 250, 500 characters | Record where Windows truncates |
| E15 | Clean machine | Windows Sandbox without the VC++ redistributable: copy the `.node` + portable Node, run `node -e "console.log(require('./native-biometrics.win32-x64-msvc.node').nativeInfo())"` | Loads; `crtStatic: true` |
| E16 | Size | `dir npm\win32-*-msvc\*.node` | Release binary < 1.5 MB |
| E17 | arm64 | `npm run build:arm64`; run on an arm64 device if available | Builds; loads on arm64. **No arm64 device available yet** |
| E19 | Windows 10 | A Windows 10 22H2 machine or VM: run `npm run example:electron` | Dialog appears (unowned), result correct, log `prompt.owner_ignored`; record the HRESULT the interop call returned |
| E20 | 32-bit (ia32) | `npm run build:ia32`; start the example with a 32-bit Electron (`npm install --prefix examples/electron-unlock electron --arch=ia32`, then `npm start --prefix examples/electron-unlock`) | `self-check` shows `arch: ia32`, binary `win32-ia32-msvc`; prompt works like x64 |
| E18 | HRESULTs | Collect every `hresult` seen in `unknown` errors above, with its trigger | Input for the mapping table in `windows_hello.rs` |

## 3. Results

| Date | Windows build | Hardware | E1 | E2 | E3 | E4 | E5 | E6 | E7 | E8 | E10 | E11 | E12 | E13 | E14 | E15 | E16 | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-05 | 26300 (Windows 11 Home) | x64, PIN only | pending | | | ✓ user Cancel → `canceled` (CLI, unowned) | ✗ see notes | | | | | ✓ | | | ✓ | | ✓ 533 KB | CLI/unowned only so far. Timeout answers `timeout` on time, but the dialog **stays open**: `IAsyncOperation.Cancel()` does not dismiss it, even with the process kept alive (`scripts/probe-cancel.mjs`, both isolations). A new prompt while it is open stacks a second dialog; the new one returns `verified`, the old one stays until closed by hand. Unowned dialog opens top-left. Owned (Electron) still to test. |

**Acceptance gate for the MVP (Phase 1 gate):** E1 (owned), E4 (user cancel), E5 (timeout answers on time, never stacks a second dialog) and E14 (no runtime DLLs) behave as expected. If one fails, stop and record a decision before building on it.

The original gate was "cancel dismisses the dialog". The first run showed Windows cannot do that (decision 0018), so the gate now checks what the package controls.
