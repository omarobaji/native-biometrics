# Troubleshooting

One section per result code. Each says what usually causes it **in practice**
and what to check first. [ERRORS.md](ERRORS.md) is the contract (message, why,
fix); this page is the field guide and never overrides it.

**How to read it.** Statements about Windows behaviour are only made where they
come from [ERRORS.md](ERRORS.md) or were observed on a real device (device A in
the run log of [the manual checklist](overnight/MANUAL-WINDOWS-CHECKLIST.md):
Windows 11 build 26300, x64, PIN only, unpackaged Electron app). **macOS** lines
come from the Touch ID spikes on a MacBookPro18,1 with macOS 27.0.1
([device-testing/macos.md](device-testing/macos.md), rows S1/S2). Anything else
is marked **unconfirmed** and names the row that would settle it.

**First step for any problem you cannot place:**

```sh
npx native-biometrics self-check
```

and attach its output, plus `error.toJSON()` of the failing result, to a bug
report. `error.details` always carries the raw OS code and message.

## Normal outcomes

### `verified`
Not an error. If it appears when the user did not act, see
[`prompt_still_open`](#prompt_still_open): a late answer to an old dialog is
ignored, it never unlocks anything.

### `canceled`
- **Usual cause:** the user closed the dialog or chose another sign-in option.
  Observed on device A: closing the dialog returns `canceled` and the app stays
  responsive (checklist M3).
- **Check:** nothing is broken. Show your password field; do not re-prompt
  automatically.
- **macOS:** Cancel and Esc both give `canceled` (S1.5, S1.6).
  `details.userFallback: true` means the user clicked the password button of a
  biometrics-only prompt (S1.7): show your own password field right away.
  `details.canceledBy: "system"` means macOS ended the prompt, not the user:
  prompting again when they're back is fine. Locking the screen does not end it:
  the dialog stays open and can be answered after unlocking (S7.1). Sleep and
  fast user switching are not tested yet (S7.2, S7.3).

### `retries_exhausted`
- **Usual cause:** repeated failed biometric attempts; the OS locks biometric
  sign-in until the PIN or password is used.
- **Check:** fall back to the password and say why in one line.
- **Unconfirmed:** the exact lockout behaviour and the result seen on a real
  machine (checklist M6; not run, it would lock out the tester's PIN).
- **macOS:** a finger that isn't enrolled, until the dialog gives up, gives
  `lockedOut: false` (S1.8); Touch ID locked across prompts gives
  `lockedOut: true` (S1.9). Typing the Mac password unlocks Touch ID again
  (S1.10). With `allowDevicePassword: false`, `isAvailable()` answers
  `retries_exhausted` while it's locked; with the password allowed it answers
  `available` and `biometryType: "none"`.

### `device_busy`
- **Usual cause:** another prompt owns the sensor (a Windows sign-in or a UAC
  dialog, per ERRORS.md).
- **Check:** offer "Try again" after a short delay.
- **Unconfirmed:** which concrete situations produce it on a real machine.

## Machine not ready

### `not_configured`
- **Usual cause:** the user has no Windows Hello PIN or biometric set up.
- **Check:** Settings → Accounts → Sign-in options. Hide the biometric option
  and optionally link to `ms-settings:signinoptions`.
- **Unconfirmed:** that an account with nothing set up produces exactly this
  code (checklist M5, not run).
- **macOS:** `details.subReason` says `no_fingerprints` (Touch ID has no
  finger enrolled) or `no_password` (the account has no login password).
  System Settings → Touch ID & Password; link to
  `x-apple.systempreferences:com.apple.Touch-ID-Settings.extension` (S1.17).
  With the password allowed, a Mac without fingerprints still answers
  `available` and `biometryType: "none"` (unconfirmed, S1.16).

### `disabled_by_policy`
- **Usual cause:** an organization policy (Group Policy, Intune, MDM) turned
  biometric sign-in off.
- **Check:** ask the user's IT department; do not nag. Say the option is managed
  by their organization.
- **Unconfirmed:** which specific policies map to this code.

### `device_not_present`
- **Usual cause:** no sensor right now: laptop docked with the lid closed, an
  unplugged USB reader, a Remote Desktop session, a virtual machine.
- **Check:** offer the password; call `isAvailable()` again when the window
  regains focus.
- **Unconfirmed:** the result inside RDP sessions and VMs (checklist M7, M8, not
  run), including whether PIN-only machines report this code.
- **macOS:** `details.subReason` is `keyboard_not_paired` or
  `keyboard_disconnected` on a desktop Mac whose Touch ID keyboard is missing or
  off, and `no_ui` when no dialog is possible (an SSH session, S2.4, or a launch
  agent). A MacBook closed on an external display has no usable sensor
  (unconfirmed, S1.15); with the password allowed it still answers `available`.

### `unsupported_platform`
- **Usual cause:** the OS or CPU has no implementation (Linux, a 32-bit Mac, or
  Windows before 10). No native load is attempted.
- **Check:** do not show the option on that platform.
- **`details.unsupportedOption` is set:** the platform is supported, but the
  app asked for something it cannot do: `allowDevicePassword: false` on Windows,
  where Hello always offers the PIN, with `onUnsupportedOption: "fail"` (the
  default). Allow the PIN for `win32`, or choose `"warn"` to prompt anyway.
  `client.options.unsupported` lists it without prompting.

## Raised by the package

### `timeout`
- **Usual cause:** you passed `timeoutMs` and the user did not finish in time.
  There is no default timeout. `isAvailable()` also returns it when the OS does
  not answer within 10 s.
- **Check:** the Windows dialog stays open after a timeout (observed, checklist
  M4); an answer given there is ignored. Prefer no `timeoutMs`; see
  [Windows keeps the dialog open](ERRORS.md#windows-keeps-the-dialog-open).
  On macOS the dialog closes at once (S1.14).

### `aborted`
- **Usual cause:** your `AbortSignal` fired (window closed, logout, navigation)
  or the app is quitting. Observed on device A: locking the PC with the prompt
  open returned `aborted` (checklist M11).
- **Check:** nothing to show. On Windows the dialog may stay open until the
  user closes it; on macOS it closes (S1.14).

### `already_in_progress`
- **Usual cause:** `verify()` called again before the first call settled, most
  often a double click.
- **Check:** disable the button while waiting, or await the first call.

### `prompt_still_open`
- **Usual cause:** an earlier prompt timed out or was aborted, and its Windows
  dialog is still on screen.
- **Check:** look for a Windows Hello dialog behind other windows. Ask the user
  to finish or cancel it, or show the password field.
- **Observed:** a dialog orphaned by a killed helper stays open, unowned, behind
  other windows (checklist M13). A new helper's `verify()` can stack a second
  dialog in that case, see [ERRORS.md](ERRORS.md#windows-keeps-the-dialog-open).

### `window_unavailable`
- **Usual cause:** the `window` you passed was destroyed, is not shown yet, or is
  minimized with `ifWindowHidden: "fail"`.
- **Check:** show or restore the window first, or use `ifWindowHidden:
  "restore"` (default) or `"unowned"`.
- **Unconfirmed:** focus behaviour for a minimized window on other Windows
  builds (checklist M10 was run on one build only).

### `key_not_found`
Only from protected keys (`native-biometrics/experimental`).
- **Usual cause:** first run, or the user reset their Windows Hello PIN, the TPM
  was cleared, or the app moved to another PC. Those lose the key for good.
- **Check:** the `namespace` and `id` are exactly the ones used to create it.
- **Fix:** open the data through the app's recovery path, then `create()` again.

### `key_already_exists`
Only from protected keys (`native-biometrics/experimental`).
- **Usual cause:** setup ran twice. Call `exists(id)` first, or go on to `unlock(id)`.
- **Never** delete the old key to "fix" this while data still depends on it.

### `native_load_failed`
Read `error.details.loadReason` first.

- **`binary_not_found`:** optional dependencies were skipped, or the build ran on
  a different CPU than the target. Reinstall without `--omit=optional`, or see
  [cross-CPU builds](PACKAGING.md#cross-cpu-builds).
- **`binary_in_asar`:** the packaged app has the `.node` file inside
  `app.asar`. Unpack it, see
  [Keep the binary outside the ASAR](PACKAGING.md#keep-the-binary-outside-the-asar),
  and check a build with `npx native-biometrics verify-package <dir>`.
- **`wrong_arch`:** an x64 binary in an arm64 app or the reverse. See
  [cross-CPU builds](PACKAGING.md#cross-cpu-builds).
- **`load_blocked`:** the OS refused to load the file, usually antivirus or
  application control. Check the security product's log and allow the file; see
  [Code signing and antivirus](PACKAGING.md#code-signing-and-antivirus). Defender
  real-time protection did not block the binary on device A (checklist M14); that
  says nothing about other products.
- **`signature_rejected`** (macOS): the app runs with the hardened runtime and
  library validation, and the `.node` file from npm is only ad-hoc signed. Sign
  the app so nested code is re-signed with your Team ID (electron-builder and
  Forge do it when signing is configured); see [PACKAGING.md](PACKAGING.md#macos).
  `codesign -dv <file.node>` shows which signature the file has.
- **`load_blocked` on macOS:** Gatekeeper quarantine, typically on a binary
  copied from a download instead of installed from npm. `xattr -l <file.node>`
  shows `com.apple.quarantine`.
- **`other`:** read `details.osMessage` and run `self-check`.
- **Unconfirmed:** the exact OS text for each broken-file case (checklist M16),
  and behaviour on a clean machine without the VC++ redistributable (M12).

### `helper_failed`
Only with `isolation: "process"` or `"worker"`. Read `error.details.helperReason`.

- **`start_timeout`:** a slow or busy machine, or antivirus delaying the load of
  the native binary. Raise `helperStartupTimeoutMs`. In `"worker"` mode this is
  also how a load that hangs shows up: the main thread kept running. While that
  load stays blocked, Node.js cannot end the worker, and your app may not be able
  to quit; use `"process"` if you see this.
- **`crashed`:** the helper exited unexpectedly. The next call restarts it (at
  most 3 restarts per minute, then `reload()`). Your app was protected by the
  isolation. Killing the helper mid-prompt returned a typed result on device A
  (checklist M13). A native crash inside a `"worker"` still ends the whole
  process; use `"process"` if that matters.
- **`spawn_failed`:** the OS or a policy refused to start the process or worker,
  or the helper script is missing from the package. Check that the app may start child
  processes and that the package was installed completely.
- **`unresponsive`:** the helper started but then stopped answering for about
  9 seconds while a call was open. It was stopped, and the next call starts a new
  one. An open prompt that waits for the user does not cause this.

### `unknown`
- **Usual cause:** an OS failure with no named code. The raw HRESULT and OS
  message are in `error.details.hresult` and `error.details.osMessage`.
- **Check:** fall back to the password; send `error.toJSON()` to your telemetry
  and open an issue with it. A named code is added only once a real report shows
  a specific HRESULT.

## Thrown

### `invalid_argument`
- **Usual cause:** a bug in the calling code: a wrong option type, an empty
  `reason`, a bad `timeoutMs`. It is thrown synchronously so it shows up in
  development.
- **Check:** the error message names the option.

## Environment-specific notes

Nothing here is verified yet; each line points at the check that would settle it.

- **CI runners and runner image changes:** what availability result a hosted
  Windows runner reports, and whether it changes with a runner image update, is
  **unconfirmed** (the integration plan expects `not_configured` but has not
  recorded it). Do not depend on a real prompt in CI; see
  [INTEGRATION-TESTING.md](INTEGRATION-TESTING.md).
- **Remote Desktop and virtual machines:** **unconfirmed**, checklist M7 and M8.
- **Windows 10 and builds below 22000:** **unconfirmed**; the unowned-dialog
  claim in the README has not been checked there.
- **arm64:** **unconfirmed**, checklist M9.
