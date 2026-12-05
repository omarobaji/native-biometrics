# Electron: full isolation for a production app

**Situation:** a production app where a native module that fails to load or hangs must never take the whole app down. You want a guarantee that nothing native can freeze or crash the main process.

Windows Hello runs in a separate process; if anything goes wrong there, the app falls back to the password.

## What it shows

- `createBiometrics({ isolation: "process" })`: native code runs in an Electron `utilityProcess`. A crash or hang kills only the helper.
- Start-up watchdog: if the helper is not ready within `helperStartupTimeoutMs`, calls resolve `helper_failed` / `start_timeout`.
- Logging every event into your existing log file (`electron-log` here).
- Calling `biometrics.shutdown()` before an auto-update installs, so Windows releases the `.node` file.
- A diagnostics menu item that prints `selfCheck()`, for support calls.

## What to try

| Action | Expected |
|---|---|
| Normal unlock | Works as in `electron-unlock`, one extra IPC hop |
| Kill the helper in Task Manager while the dialog is open | `helper_failed` / `crashed`, password field; next unlock starts a new helper |
| Set `helperStartupTimeoutMs: 1` | `helper_failed` / `start_timeout` |
| Help → Diagnostics | Platform, arch, binary path, load result, isolation mode in the log |
