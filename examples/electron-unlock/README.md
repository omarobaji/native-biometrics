# Electron: unlock a local vault

**Situation:** a desktop app keeps the user's data encrypted on disk. On launch, or after auto-lock, the user unlocks with Windows Hello or Touch ID, falling back to their password.

## Files

| File | Process | Role |
|---|---|---|
| `main.ts` | main | Registers the safe IPC handler; owns the vault |
| `preload.ts` | preload | Exposes `window.biometrics` through `contextBridge` |
| `renderer.ts` | renderer | Unlock screen with the four states: ready, waiting, verified, fallback |
| `index.html` | renderer | Markup: biometric button, cancel link, password form, live status line |
| `vault.ts` | main | Stand-in for an encrypted store |
| `package.json` | — | Links the local build of the package; esbuild scripts |
| `electron-builder.yml` | — | Packaging: `asarUnpack`, universal macOS app, Windows x64 |

## Flow

1. Renderer calls `window.biometrics.isAvailable()`. If not available, the biometric button is never shown.
2. User clicks **Unlock with Windows Hello** (or **Touch ID** on a Mac: the label comes from `isAvailable()`'s `biometryType`). Button switches to "Waiting…" and is disabled (no double prompts).
3. Main process receives the IPC call, checks the sender is our own window, and calls `verify()` with that window as owner, so the dialog sits on top of the app.
4. `ok: true` → main unlocks the vault and the renderer shows "Unlocked". Anything else → renderer shows the password field with a one-line explanation.
5. **Lock again** returns to the unlock screen, like auto-lock would. `Ctrl+R` reloads the window from any state.

Every package event (`prompt.start`, `prompt.end` with its result code, warnings) is printed to the terminal that started the app.

## What to try

| Action | Expected |
|---|---|
| Enter your PIN | "Unlocked"; terminal shows `prompt.end` with `verified` and `owned: true` on `prompt.start` |
| Enter a wrong PIN | Windows shows its own error and asks again; nothing reaches the app yet |
| Press Cancel in the Windows Hello dialog | Password field, no message |
| Try to click the app while the dialog is open | Not possible: an owned dialog is modal, so Windows disables the app window until the dialog closes (like a Save As dialog). The in-app "Cancel and use password" button is only clickable when the dialog is unowned (Windows 10, or no window) |
| Start with `$env:EXAMPLE_TIMEOUT_MS=5000` and leave the dialog alone | After 5 s: password field with the timeout hint; terminal shows `timeout`. The Windows dialog stays (Windows can't be made to close it); a PIN entered there is ignored |
| After that timeout, press `Ctrl+R` and click Unlock while the old dialog is still open | Password field with "Close the open Windows Hello window first"; terminal shows `prompt_still_open`, no second dialog |
| Fail the fingerprint 5 times | "Too many attempts" message, password field |
| `$env:EXAMPLE_PROMPT_AFTER_MS=8000`, start, minimize the window (simulated auto-lock) | Window restores, dialog appears on top |
| `$env:EXAMPLE_ISOLATION="process"`, click Unlock | Same behaviour, prompt runs in the helper process (`helper.ready` in the terminal) |
| Close the app while the dialog is open | Dialog disappears, app exits cleanly |
| Remove `asarUnpack` and package the app | Password field; log shows `native_load_failed` / `binary_in_asar` |

### On a Mac

| Action | Expected |
|---|---|
| Click **Unlock with Touch ID**, touch the sensor | "Unlocked"; the dialog says "Electron is trying to unlock your workspace." (the app's name once packaged) |
| Click **Use Password…** in the dialog and type the Mac password | "Unlocked" (the default policy allows the password) |
| Press Esc | Password field, no message |
| Start with `EXAMPLE_TIMEOUT_MS=5000` and leave the dialog alone | After 5 s the dialog **closes by itself** and the timeout hint shows (unlike Windows) |
| Touch ID locked (too many wrong fingers) | Button says **Unlock with your device password**; the dialog asks for the Mac password |
| `EXAMPLE_ISOLATION=process` | Same behaviour; the dialog may name the app's Helper (spike S3) |
| `npx electron-builder --mac`, then `npx native-biometrics verify-package --platform darwin --arch arm64 "dist/mac-universal/Biometrics Unlock Example.app"` | `OK` with the path inside `app.asar.unpacked` |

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
