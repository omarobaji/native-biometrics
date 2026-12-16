// The message catalogue shared by every platform. Mirrors docs/ERRORS.md:
// test/unit/messages.test.ts fails if a
// code or a message differs from the docs. Change both in the same commit.
// `why` and `fix` are written for the app developer (CONTRIBUTING rule 1).
import type { HelperReason, LoadReason, ResultCode } from "../codes.js";
import type { UnsupportedOption } from "../options/types.js";

export interface MessageEntry {
  message: string;
  why: string;
  fix: string;
}

/** Result codes with one message entry each (load and helper failures have their own tables). */
export type SimpleCode = Exclude<ResultCode, "verified" | "native_load_failed" | "helper_failed">;

export const MESSAGES: Record<SimpleCode, MessageEntry> = {
  canceled: {
    message: "The user canceled the verification.",
    why: "The user pressed Cancel or Esc, or chose another sign-in option in the dialog.",
    fix: "None needed. Offer the password field; do not prompt again automatically.",
  },
  retries_exhausted: {
    message: "Too many failed attempts; biometrics are temporarily locked.",
    why: "Windows or macOS locks biometric sign-in after repeated failed scans until the PIN or password is used.",
    fix: "Fall back to password and tell the user why in one line.",
  },
  device_busy: {
    message: "The biometric device is busy.",
    why: "Another prompt is using the sensor, for example a Windows sign-in or a UAC dialog.",
    fix: 'Offer "Try again" after a short delay.',
  },
  not_configured: {
    message: "Biometric sign-in is not set up for this user.",
    why: "Windows: no Windows Hello PIN is set up. macOS: no fingerprints are enrolled.",
    fix: "Hide the biometric option. Optionally link to the OS sign-in settings (ms-settings:signinoptions on Windows).",
  },
  disabled_by_policy: {
    message: "Biometric sign-in is disabled by an organization policy.",
    why: "IT turned it off through Group Policy, Intune or an MDM profile.",
    fix: "Hide the option and do not nag. Say it is managed by the user's organization.",
  },
  device_not_present: {
    message: "No biometric device is available.",
    why: "No sensor right now: a laptop docked with the lid closed, an unplugged USB reader, or a Remote Desktop session.",
    fix: "Offer password. Call isAvailable() again when the window regains focus.",
  },
  unsupported_platform: {
    message: "Biometric verification is not supported on this platform.",
    why: "The OS or CPU has no implementation (for example Linux in v1, or Windows before 10).",
    fix: "Do not show the option. No load is attempted.",
  },
  timeout: {
    message: "No answer within {timeoutMs} ms; stopped waiting.",
    why: "The user did not finish the dialog in time. Windows keeps its dialog open until the user closes it; an answer given there now is ignored.",
    fix: "Fall back to password. Prefer no timeout: with `window` passed, the dialog sits in front of your app and waits for the user.",
  },
  aborted: {
    message: "The verification was aborted by the app.",
    why: "The AbortSignal fired (window closed, logout, navigation) or the app is quitting.",
    fix: "Nothing to show. Windows may keep its dialog open until the user closes it; that answer is ignored.",
  },
  already_in_progress: {
    message: "A verification is already in progress.",
    why: "verify() was called again before the previous prompt finished, often a double click.",
    fix: "Disable the button while waiting, or await the first call.",
  },
  prompt_still_open: {
    message: "A Windows Hello dialog from an earlier verification is still open.",
    why: "An earlier prompt timed out or was aborted. Windows does not close its dialog when an app cancels, so a new prompt would open a second one.",
    fix: "Show the password field, or ask the user to finish or cancel the open Windows Hello dialog and try again.",
  },
  window_unavailable: {
    message: "The owner window cannot show a prompt.",
    why: 'The window was destroyed, is not shown yet, or is minimized with ifWindowHidden: "fail".',
    fix: 'Show or restore the window first, or use ifWindowHidden: "restore" (default) or "unowned".',
  },
  key_not_found: {
    message: "No protected key with this id exists.",
    why: "It was never created, or it was lost: deleted, or gone with a Windows Hello reset, a cleared TPM or a new PC.",
    fix: "Open the data through your recovery path (for example the master password), then create the key again.",
  },
  key_already_exists: {
    message: "A protected key with this id already exists.",
    why: "create() never replaces a key: everything encrypted with the old one would be lost.",
    fix: "Use unlock(). Call delete() first only if nothing depends on the old key.",
  },
  unknown: {
    message: "The OS reported an unexpected error: {osMessage}.",
    why: "An OS failure not mapped above. The raw HRESULT or OS code is in details.",
    fix: "Fall back to password; send error.toJSON() to telemetry and open an issue so it can be mapped.",
  },
  invalid_argument: {
    message: "{argumentMessage}",
    why: "The call itself is wrong. This is a bug in the calling code.",
    fix: "As stated in the message. Thrown synchronously from verify() / createBiometrics() so it shows up in development.",
  },
};

export const LOAD_MESSAGES: Record<LoadReason, MessageEntry> = {
  binary_not_found: {
    message: "The native binary for {platform}-{arch} could not be found.",
    why: "The platform package was not installed: optional dependencies were skipped, or the build machine has a different CPU.",
    fix: "Reinstall without --omit=optional ({installCommand}). For cross-CPU builds see docs/PACKAGING.md#cross-cpu-builds.",
  },
  binary_in_asar: {
    message: "The native binary is packed inside app.asar and cannot be loaded from there.",
    why: "Native files must be outside the ASAR archive.",
    fix: 'Add "**/*.node" to asarUnpack (electron-builder) or use the auto-unpack-natives plugin (Forge). See docs/PACKAGING.md.',
  },
  wrong_arch: {
    message: "The native binary was built for a different CPU.",
    why: "An x64 binary was shipped in an arm64 app, or the reverse.",
    fix: "Install the binary for the target CPU before packaging (npm install --os={platform} --cpu={arch}).",
  },
  load_blocked: {
    message: "The OS refused to load the native binary (access denied).",
    why: "Usually antivirus or application control quarantined or blocked the file; on macOS, Gatekeeper quarantine.",
    fix: "Check the security product's log and allow the file (macOS: remove the quarantine attribute, or install from npm instead of a download). The Windows binaries are not code-signed yet; ship the unmodified file from npm (compare its SHA-256 with SHA256SUMS in the GitHub release).",
  },
  signature_rejected: {
    message: "The app's code-signing rules rejected the native binary.",
    why: "macOS library validation (hardened runtime) only loads code signed with the app's own Team ID; the binary from npm is ad-hoc signed.",
    fix: "Sign the app so nested code is re-signed with your Team ID (electron-builder and Forge do this when signing is configured). See docs/PACKAGING.md#macos.",
  },
  other: {
    message: "The native binary failed to load.",
    why: "See details.osMessage.",
    fix: "Run `npx native-biometrics self-check` and open an issue with its output.",
  },
};

/** `unsupported_platform` when an option the app set cannot be honoured here (`details.unsupportedOption`). */
export const UNSUPPORTED_OPTION_MESSAGES: Record<UnsupportedOption, MessageEntry> = {
  allowDevicePassword: {
    message: "This platform cannot restrict the prompt to biometrics (allowDevicePassword: false).",
    why: 'Windows Hello always offers the PIN, so a biometrics-only prompt cannot be enforced, and the client\'s onUnsupportedOption is "fail".',
    fix: 'Allow the PIN on this platform (platforms: { win32: { allowDevicePassword: true } }), or set onUnsupportedOption: "warn" to prompt anyway and log option.unsupported.',
  },
};

export const HELPER_MESSAGES: Record<HelperReason, MessageEntry> = {
  start_timeout: {
    message: "The biometrics helper did not start within {helperStartupTimeoutMs} ms.",
    why: "The machine is slow or busy, or antivirus delayed loading the native binary.",
    fix: "Raise the timeout on slow machines; check antivirus logs.",
  },
  crashed: {
    message: "The biometrics helper exited unexpectedly.",
    why: "The native code or the OS failed inside the helper; your app kept running because of isolation.",
    fix: "The next call restarts it (at most 3 restarts per minute, then reload()). If it repeats, send details in a bug report.",
  },
  spawn_failed: {
    message: "The biometrics helper could not be started.",
    why: "The OS or a security policy refused to start it (a process or a worker thread), or the helper script is missing from the package.",
    fix: "Check that the app may start child processes or worker threads, and that the package was installed completely.",
  },
  unresponsive: {
    message: "The biometrics helper stopped responding.",
    why: "The native code or the OS blocked the helper, so it was stopped; your app kept running because of isolation.",
    fix: "The next call starts a new helper (at most 3 restarts per minute, then reload()). If it repeats, send details in a bug report.",
  },
};
