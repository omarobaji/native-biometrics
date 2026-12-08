# Troubleshooting

One section per result code. Each says what usually causes it **in practice**
and what to check first. [ERRORS.md](ERRORS.md) is the contract (message, why,
fix); this page is the field guide and never overrides it.

**How to read it.** Statements about Windows behaviour are only made where they
come from [ERRORS.md](ERRORS.md) or were observed on a real device (device A in
the run log of [the manual checklist](overnight/MANUAL-WINDOWS-CHECKLIST.md):
Windows 11 build 26300, x64, PIN only, unpackaged Electron app). Anything else
is marked **unconfirmed** and names the checklist row that would settle it.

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

### `retries_exhausted`
- **Usual cause:** repeated failed biometric attempts; the OS locks biometric
  sign-in until the PIN or password is used.
- **Check:** fall back to the password and say why in one line.
- **Unconfirmed:** the exact lockout behaviour and the result seen on a real
  machine (checklist M6; not run, it would lock out the tester's PIN).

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

### `unsupported_platform`
- **Usual cause:** the OS or CPU has no implementation (Linux, macOS, or Windows
  before 10). No native load is attempted.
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

### `aborted`
- **Usual cause:** your `AbortSignal` fired (window closed, logout, navigation)
  or the app is quitting. Observed on device A: locking the PC with the prompt
  open returned `aborted` (checklist M11).
- **Check:** nothing to show. The dialog may stay open until the user closes it.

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
- **`load_blocked`:** Windows refused to load the file, usually antivirus or
  application control. Check the security product's log and allow the file; see
  [Code signing and antivirus](PACKAGING.md#code-signing-and-antivirus). Defender
  real-time protection did not block the binary on device A (checklist M14); that
  says nothing about other products.
- **`other`:** read `details.osMessage` and run `self-check`.
- **Unconfirmed:** the exact OS text for each broken-file case (checklist M16),
  and behaviour on a clean machine without the VC++ redistributable (M12).

### `helper_failed`
Only with `isolation: "process"`. Read `error.details.helperReason`.

- **`start_timeout`:** a slow or busy machine, or antivirus delaying the new
  process. Raise `helperStartupTimeoutMs`.
- **`crashed`:** the helper exited unexpectedly. The next call restarts it (at
  most 3 restarts per minute, then `reload()`). Your app was protected by the
  isolation. Killing the helper mid-prompt returned a typed result on device A
  (checklist M13).
- **`spawn_failed`:** the OS or a policy refused to start the process, or the
  helper script is missing from the package. Check that the app may start child
  processes and that the package was installed completely.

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
