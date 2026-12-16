# Error contract

Every failure this package produces follows this document. If the code and this file disagree, this file wins and the code has a bug.

For the real-world causes and what to check first, see [TROUBLESHOOTING.md](TROUBLESHOOTING.md) (one section per code).

## Principles

1. **Expected outcomes resolve.** `verify()` resolves `{ ok: false, code, error }`; `isAvailable()` resolves `{ available: false, reason, error }`.
2. **Only programming mistakes throw**: invalid arguments or config (`invalid_argument`), so they are caught during development.
3. **Nothing is lost.** The raw OS code (Windows HRESULT, macOS `LAError` code) and OS message always travel in `error.details`.
4. **Messages are for the app developer.** No internal function names, no stack-trace riddles.
5. **No private data.** The `reason` text, user names and secrets never appear in errors or logs.

## The `BiometricError` shape

```ts
class BiometricError extends Error {
  code: ResultCode;          // e.g. "native_load_failed"
  message: string;           // what happened, one sentence
  why: string;               // most likely cause, plain words
  fix: string;               // concrete next step for the developer
  docsUrl: string;           // link to this file, at the code's section
  details: {
    platform: string;        // "win32", "darwin", ...
    arch: string;            // "x64", "arm64"
    hresult?: string;        // Windows, as hex: "0x80070005"
    osCode?: number;         // macOS: NSError code (an LAError code for LocalAuthentication)
    osDomain?: string;       // macOS: NSError domain, e.g. "com.apple.LocalAuthentication"
    osMessage?: string;      // raw OS text
    subReason?: "no_fingerprints" | "no_password" | "keyboard_not_paired" | "keyboard_disconnected" | "no_ui"; // macOS
    userFallback?: boolean;  // macOS, canceled: the password button of a biometrics-only prompt
    canceledBy?: "user" | "system"; // macOS, canceled
    lockedOut?: boolean;     // macOS, retries_exhausted: Touch ID locked until the Mac password is used
    loadReason?: "binary_not_found" | "binary_in_asar" | "wrong_arch" | "load_blocked" | "signature_rejected" | "other";
    helperReason?: "start_timeout" | "crashed" | "spawn_failed" | "unresponsive";
    windowProblem?: "destroyed" | "minimized" | "hidden" | "not_shown";
    pathsTried?: string[];
    durationMs?: number;
    isolation?: "none" | "worker" | "process";
    unsupportedOption?: "allowDevicePassword";
  };
}
```

## Message format

`error.toString()` always prints this layout, so logs look the same everywhere:

```
[native-biometrics] native_load_failed: The native binary for win32-arm64 could not be found.
  Why:     npm only installs the binary for the machine that ran "npm install". This build ran on win32-x64.
  Fix:     Run "npm install --os=win32 --cpu=arm64" before packaging. See docs/PACKAGING.md#cross-cpu-builds
  Details: loadReason=binary_not_found platform=win32 arch=arm64 isolation=none
           pathsTried=C:\app\resources\app.asar.unpacked\node_modules\@native-biometrics\binding-win32-arm64-msvc
  Docs:    https://github.com/omarobaji/native-biometrics/blob/main/docs/ERRORS.md#native_load_failed
```

`error.toJSON()` returns the same fields for structured logging and telemetry.

## Owners

- **App decides**: a normal outcome; the app picks the UX.
- **OS limit**: the machine or policy does not allow it; report clearly, offer another way in.
- **Package**: raised by this package's own safety nets.

---

## macOS details

On macOS some codes carry more precise fields, and their **Why** / **Fix** text differs (the `(macOS)` lines below each code; the package picks the text for the platform it runs on). Every Touch ID answer maps to an existing code ([MACOS plan, error contract](plans/MACOS.md#error-contract-on-macos)):

| LocalAuthentication answer | Code | Details |
|---|---|---|
| Cancel or Esc | `canceled` | `canceledBy: "user"` |
| Password button, biometrics-only prompt | `canceled` | `userFallback: true` |
| The system ended the prompt (a screen lock does not: the dialog stays open) | `canceled` | `canceledBy: "system"` |
| Too many wrong fingers in one prompt | `retries_exhausted` | `lockedOut: false` |
| Touch ID locked across prompts | `retries_exhausted` | `lockedOut: true` |
| No fingerprints enrolled / no login password | `not_configured` | `subReason: "no_fingerprints"` / `"no_password"` |
| No sensor, lid closed on an external display | `device_not_present` | |
| Desktop Mac: keyboard not paired / off | `device_not_present` | `subReason: "keyboard_not_paired"` / `"keyboard_disconnected"` |
| SSH session, launch agent | `device_not_present` | `subReason: "no_ui"` |
| Anything else | `unknown` | `osCode`, `osDomain`, `osMessage` |

On macOS a timeout or an abort closes the dialog (`prompt_still_open` never happens there).

## Normal outcomes

### `verified`
Returned as `{ ok: true }`. Not an error. **UX:** continue. No success message needed.

### `canceled`
- **Message:** The user canceled the verification.
- **Why:** The user pressed Cancel or Esc, or chose another sign-in option in the dialog.
- **Fix:** None needed. Offer the password field; do not prompt again automatically.
- **Why (macOS):** The user clicked Cancel or pressed Esc. details.userFallback: they clicked the password button of a biometrics-only prompt. details.canceledBy "system": macOS ended the prompt, not the user (a screen lock does not; the dialog stays open).
- **Fix (macOS):** None needed. Offer the password field, at once if details.userFallback; do not prompt again automatically. After canceledBy "system", prompting again when the user is back is fine.
- **Owner:** App decides.

### `retries_exhausted`
- **Message:** Too many failed attempts; biometrics are temporarily locked.
- **Why:** Windows or macOS locks biometric sign-in after repeated failed scans until the PIN or password is used.
- **Fix:** Fall back to password and tell the user why in one line.
- **Why (macOS):** Touch ID locks after repeated failed attempts until the Mac password is used (details.lockedOut). With allowDevicePassword: false the prompt cannot offer the password.
- **Fix (macOS):** Fall back to password and tell the user why in one line. Touch ID works again once they have used the Mac password.
- **Owner:** OS limit.
- Also from `isAvailable()` as `reason` on macOS with `allowDevicePassword: false` while Touch ID is locked (`details.lockedOut`). With the password allowed, `isAvailable()` answers `available` with `biometryType: "none"`.

### `device_busy`
- **Message:** The biometric device is busy.
- **Why:** Another prompt is using the sensor, for example a Windows sign-in or a UAC dialog.
- **Fix:** Offer "Try again" after a short delay.
- **Owner:** OS limit.

## Machine not ready

These come from `isAvailable()` as `reason`, and from `verify()` as `code` if the state changes between the two calls.

### `not_configured`
- **Message:** Biometric sign-in is not set up for this user.
- **Why:** Windows: no Windows Hello PIN is set up. macOS: no fingerprints are enrolled.
- **Fix:** Hide the biometric option. Optionally link to the OS sign-in settings (`ms-settings:signinoptions` on Windows).
- **Why (macOS):** No fingerprints are enrolled for Touch ID, or the account has no login password (details.subReason).
- **Fix (macOS):** Hide the biometric option. Optionally link to the Touch ID settings (x-apple.systempreferences:com.apple.Touch-ID-Settings.extension).
- **Owner:** OS limit.

### `disabled_by_policy`
- **Message:** Biometric sign-in is disabled by an organization policy.
- **Why:** IT turned it off through Group Policy, Intune or an MDM profile.
- **Fix:** Hide the option and do not nag. Say it is managed by the user's organization.
- **Owner:** OS limit.

### `device_not_present`
- **Message:** No biometric device is available.
- **Why:** No sensor right now: a laptop docked with the lid closed, an unplugged USB reader, or a Remote Desktop session.
- **Fix:** Offer password. Call `isAvailable()` again when the window regains focus.
- **Why (macOS):** No usable Touch ID right now: a MacBook closed on an external display, a desktop Mac without a paired Touch ID keyboard or with the keyboard off, or no user interface (SSH, a launch agent). details.subReason says which.
- **Fix (macOS):** Offer password. With the default allowDevicePassword: true the Mac password still works, so prompting is usually possible; call isAvailable() again when the window regains focus.
- **Owner:** OS limit.

### `unsupported_platform`
- **Message:** Biometric verification is not supported on this platform.
- **Why:** The OS or CPU has no implementation (for example Linux in v1, or Windows before 10).
- **Fix:** Do not show the option. No load is attempted.
- **When an option cannot be honoured:** if the client's resolved options ask for something this OS cannot do and `onUnsupportedOption` is `"fail"` (default), `isAvailable()` and `verify()` answer `unsupported_platform` without prompting, `details.unsupportedOption` names the option, and the message is:

| `unsupportedOption` | Message | Why | Fix |
|---|---|---|---|
| `allowDevicePassword` | This platform cannot restrict the prompt to biometrics (allowDevicePassword: false). | Windows Hello always offers the PIN, so a biometrics-only prompt cannot be enforced, and the client's `onUnsupportedOption` is "fail". | Allow the PIN on this platform (`platforms: { win32: { allowDevicePassword: true } }`), or set `onUnsupportedOption: "warn"` to prompt anyway and log `option.unsupported`. |

- **Owner:** Package (App, for an unsupported option).

## Raised by the package

### `timeout`
- **Message:** No answer within {timeoutMs} ms; stopped waiting.
- **Why:** The user did not finish the dialog in time. Windows keeps its dialog open until the user closes it; an answer given there now is ignored.
- **Fix:** Fall back to password. Prefer no timeout: with `window` passed, the dialog sits in front of your app and waits for the user.
- **Why (macOS):** The user did not finish the dialog in time. macOS closes the dialog.
- **Fix (macOS):** Fall back to password. Prefer no timeout: the dialog waits for the user.
- **Owner:** Package.
- Only when you pass `timeoutMs`; there is no default timeout ([decision 0018](#windows-keeps-the-dialog-open)).
- Also returned by `isAvailable()` as `reason` when the OS does not answer within 10 s.

### `aborted`
- **Message:** The verification was aborted by the app.
- **Why:** The `AbortSignal` fired (window closed, logout, navigation) or the app is quitting.
- **Fix:** Nothing to show. Windows may keep its dialog open until the user closes it; that answer is ignored.
- **Fix (macOS):** Nothing to show. macOS closes the dialog.
- **Owner:** Package.

### `already_in_progress`
- **Message:** A verification is already in progress.
- **Why:** `verify()` was called again before the previous prompt finished, often a double click.
- **Fix:** Disable the button while waiting, or await the first call.
- **Owner:** Package.

### `prompt_still_open`
- **Message:** A Windows Hello dialog from an earlier verification is still open.
- **Why:** An earlier prompt timed out or was aborted. Windows does not close its dialog when an app cancels, so a new prompt would open a second one.
- **Fix:** Show the password field, or ask the user to finish or cancel the open Windows Hello dialog and try again.
- **Owner:** Package.
- Windows only. Ends when the user closes the old dialog; its answer is ignored. See [below](#windows-keeps-the-dialog-open).

### `window_unavailable`
- **Message:** The owner window cannot show a prompt.
- **Why:** The window was destroyed, is not shown yet, or is minimized with `ifWindowHidden: "fail"`.
- **Fix:** Show or restore the window first, or use `ifWindowHidden: "restore"` (default) or `"unowned"`.
- **Owner:** Package.

### `key_not_found`
- **Message:** No protected key with this id exists.
- **Why:** It was never created, or it was lost: deleted, or gone with a Windows Hello reset, a cleared TPM or a new PC.
- **Fix:** Open the data through your recovery path (for example the master password), then create the key again.
- **Owner:** App. Only from protected keys (`native-biometrics/experimental`), never from `verify()`.

### `key_already_exists`
- **Message:** A protected key with this id already exists.
- **Why:** create() never replaces a key: everything encrypted with the old one would be lost.
- **Fix:** Use unlock(). Call delete() first only if nothing depends on the old key.
- **Owner:** App. Only from protected keys (`native-biometrics/experimental`), never from `verify()`.

### `native_load_failed`
- **Message:** depends on `details.loadReason`:

| `loadReason` | Message | Why | Fix |
|---|---|---|---|
| `binary_not_found` | The native binary for {platform}-{arch} could not be found. | The platform package was not installed: optional dependencies were skipped, or the build machine has a different CPU. | Reinstall without `--omit=optional` ({installCommand}). For cross-CPU builds see [PACKAGING.md](PACKAGING.md#cross-cpu-builds). |
| `binary_in_asar` | The native binary is packed inside app.asar and cannot be loaded from there. | Native files must be outside the ASAR archive. | Add `"**/*.node"` to `asarUnpack` (electron-builder) or use the auto-unpack-natives plugin (Forge). See [PACKAGING.md](PACKAGING.md). |
| `wrong_arch` | The native binary was built for a different CPU. | An x64 binary was shipped in an arm64 app, or the reverse. | Install the binary for the target CPU before packaging (`npm install --os={platform} --cpu={arch}`). |
| `load_blocked` | The OS refused to load the native binary (access denied). | Usually antivirus or application control quarantined or blocked the file; on macOS, Gatekeeper quarantine. | Check the security product's log and allow the file (macOS: remove the quarantine attribute, or install from npm instead of a download). The Windows binaries are not code-signed yet; ship the unmodified file from npm (compare its SHA-256 with SHA256SUMS in the GitHub release). |
| `signature_rejected` | The app's code-signing rules rejected the native binary. | macOS library validation (hardened runtime) only loads code signed with the app's own Team ID; the binary from npm is ad-hoc signed. | Sign the app so nested code is re-signed with your Team ID (electron-builder and Forge do this when signing is configured). See [PACKAGING.md](PACKAGING.md#macos). |
| `other` | The native binary failed to load. | See `details.osMessage`. | Run `npx native-biometrics self-check` and open an issue with its output. |

- **Owner:** Package.
- **UX:** treat as unavailable; fall back to password; log `error.toString()`.
- **Diagnosing `load_blocked`:** if the same binary loads on another machine, run `npx native-biometrics self-check` there. `binary.binarySignature.status` of `unsigned` or `invalid` explains many antivirus blocks; `signed` shows the signer. Today every published Windows binary reports `unsigned`. The check is silent and offline (`WinVerifyTrust`, no revocation lookup) and runs only in `self-check`, never on `verify()`.

### `helper_failed`
Isolation `"process"` and `"worker"` only.

| `helperReason` | Message | Why | Fix |
|---|---|---|---|
| `start_timeout` | The biometrics helper did not start within {helperStartupTimeoutMs} ms. | The machine is slow or busy, or antivirus delayed loading the native binary. | Raise the timeout on slow machines; check antivirus logs. |
| `crashed` | The biometrics helper exited unexpectedly. | The native code or the OS failed inside the helper; your app kept running because of isolation. | The next call restarts it (at most 3 restarts per minute, then `reload()`). If it repeats, send `details` in a bug report. |
| `spawn_failed` | The biometrics helper could not be started. | The OS or a security policy refused to start it (a process or a worker thread), or the helper script is missing from the package. | Check that the app may start child processes or worker threads, and that the package was installed completely. |
| `unresponsive` | The biometrics helper stopped responding. | The native code or the OS blocked the helper, so it was stopped; your app kept running because of isolation. | The next call starts a new helper (at most 3 restarts per minute, then `reload()`). If it repeats, send `details` in a bug report. |

- **Owner:** Package. **UX:** fall back to password.

### `unknown`
- **Message:** The OS reported an unexpected error: {osMessage}.
- **Why:** An OS failure not mapped above. The raw HRESULT or OS code is in `details`.
- **Fix:** Fall back to password; send `error.toJSON()` to telemetry and open an issue so it can be mapped.
- **Owner:** Package.

## Thrown

### `invalid_argument`
- **Message:** names the bad option, e.g. `"reason" must be a non-empty string.`
- **Why:** The call itself is wrong. This is a bug in the calling code.
- **Fix:** As stated in the message. Thrown synchronously from `verify()` / `createBiometrics()` so it shows up in development.

## Windows keeps the dialog open

Windows does not close the Windows Hello dialog when an app cancels the verification. Measured on Windows 11 (build 26300) for owned and unowned prompts; the dialog belongs to a separate system process (`CredentialUIBroker`) that apps cannot close.

What the package does about it:

- **No default timeout.** With `window` passed, the dialog sits in front of your app and waits for the user, like any system dialog; the user's own Cancel always works. Pass `timeoutMs` only if your flow really needs to give up.
- **`timeout` and `aborted` mean "stopped waiting".** Your app gets its answer on time. The dialog stays until the user closes it, and whatever they answer there is ignored: a late `verified` never unlocks anything. An owned dialog is modal, so while it stays your window takes no input, password field included. A dialog left by a script or app that has exited stays too, with no owner.
- **No stacked dialogs.** While that old dialog is on screen, `verify()` resolves `prompt_still_open` instead of opening a second one. One exception: with `isolation: "process"` and **no** `window`, a dialog left by a helper that crashed or was killed is unknown to the new helper, so the next prompt opens a second dialog. Pass your window (Electron apps do) and the old dialog is found through it.

Production example: a password manager auto-locks while the user is at lunch, and the app called `verify()` with `timeoutMs: 60_000`. After a minute the app switches to its password field, but the Windows Hello dialog is still in front of it and the app takes no clicks. When the user comes back, entering the PIN in that dialog only closes it; then they type their password. Without `timeoutMs`, the user simply finds the dialog waiting and unlocks with one PIN. If code in the main process prompts again while the old dialog is open (an auto-lock timer, say), it gets `prompt_still_open` instead of a second dialog.
