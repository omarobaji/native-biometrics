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

Do nothing for 5 s. Expected: `timeout`, **and the dialog disappears** (E4/E5). If the dialog stays open, record it: cancellation does not dismiss it on this build.

```powershell
npm run test:device:process
```

Same through the helper process (isolation `"process"`).

## 2. Prompt from Electron (owned)

```powershell
npm run example:electron
```

| # | Experiment | Steps | Expected |
|---|---|---|---|
| E1 | Owned dialog | Click "Unlock with Windows Hello" | Dialog centred on the app window, in front of it |
| E2 | Minimized owner | Minimize the window, trigger unlock from a tray/menu or a timer | Window restores, dialog in front |
| E3 | Hidden owner | `show: false` window (edit example) | Window shown, dialog in front; or `window_unavailable` with `ifWindowHidden: "fail"` |
| E4 | Cancel | Click "Cancel and use password" while the dialog is open | Dialog disappears; password field |
| E5 | Timeout race | `timeoutMs: 3000`, enter the PIN right at 3 s | One answer only; no crash; `prompt.late_reply` in the log is fine |
| E6 | Quit mid-prompt | Close the app while the dialog is open | Dialog disappears; no crash, no zombie process (Task Manager) |
| E7 | Sleep / lock | Open the dialog, press Win+L, unlock | `aborted` (lock-screen); app usable |
| E8 | Remote Desktop | Connect over RDP, run `npm run self-check` | Record `availability` (expect `device_not_present`) |
| E9 | Lockout | Biometric machines only: fail the scan repeatedly | `retries_exhausted`. **Not testable on a PIN-only machine** |
| E10 | Device busy | Open Settings → Accounts → Sign-in options, then prompt | Record the result (`device_busy`?) |
| E11 | PIN-only machine | Whole flow on a machine without a sensor | `available: true`; PIN dialog; `verified` |
| E12 | Helper-owned prompt | Switch the example to `createBiometrics({ isolation: "process" })` | Dialog still owned and in front |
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
| | | | | | | | | | | | | | | | | | | |

**Acceptance gate for the MVP (Phase 1 gate):** E1 (owned), E4 (cancel dismisses) and E14 (no runtime DLLs) behave as expected. If one fails, stop and record a decision before building on it.
