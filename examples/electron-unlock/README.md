# Electron: unlock a local vault

**Situation:** a desktop app keeps the user's data encrypted on disk. On launch, or after auto-lock, the user unlocks with Windows Hello (or Touch ID later), falling back to their password.

## Files

| File | Process | Role |
|---|---|---|
| `main.ts` | main | Registers the safe IPC handler; owns the vault |
| `preload.ts` | preload | Exposes `window.biometrics` through `contextBridge` |
| `renderer.ts` | renderer | Unlock screen with the four states: ready, waiting, verified, fallback |
| `index.html` | renderer | Markup: biometric button, cancel link, password form, live status line |
| `vault.ts` | main | Stand-in for an encrypted store |
| `package.json` | — | Links the local build of the package; esbuild scripts |

## Flow

1. Renderer calls `window.biometrics.isAvailable()`. If not available, the biometric button is never shown.
2. User clicks **Unlock with Windows Hello**. Button switches to "Waiting…" and is disabled (no double prompts).
3. Main process receives the IPC call, checks the sender is our own window, and calls `verify()` with that window as owner, so the dialog sits on top of the app.
4. `ok: true` → main unlocks the vault. Anything else → renderer shows the password field with a one-line explanation.

## What to try

| Action | Expected |
|---|---|
| Press Cancel in the Windows Hello dialog | Password field, no message |
| Fail the fingerprint 5 times | "Too many attempts" message, password field |
| Minimize the window, then trigger auto-lock | Window restores, dialog appears on top |
| Close the app while the dialog is open | Dialog disappears, app exits cleanly |
| Remove `asarUnpack` and package the app | Password field; log shows `native_load_failed` / `binary_in_asar` |

## Run (Windows)

From the repository root, after `npm run build`:

```bash
npm run example:electron
```

or by hand:

```bash
cd examples/electron-unlock
npm install      # links ../../packages/native-biometrics and downloads Electron
npm start        # bundles main, preload and renderer with esbuild, then starts Electron
```

The preload is bundled because sandboxed preloads (Electron's default) can only `require("electron")`.
