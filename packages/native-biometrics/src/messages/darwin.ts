// macOS wording that replaces parts of the common catalogue (decision 0023).
// docs/ERRORS.md documents each field as "- **Why (macOS):**" (and Message /
// Fix); test/unit/messages.test.ts fails if they drift.
import type { MessageEntry, SimpleCode } from "./common.js";

/** Touch ID settings in System Settings (spike S1.17, macOS 27). */
export const TOUCH_ID_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.Touch-ID-Settings.extension";

export const DARWIN_MESSAGES: Partial<Record<SimpleCode, Partial<MessageEntry>>> = {
  canceled: {
    why: 'The user clicked Cancel or pressed Esc. details.userFallback: they clicked the password button of a biometrics-only prompt. details.canceledBy "system": macOS ended the prompt, not the user (a screen lock does not; the dialog stays open).',
    fix: 'None needed. Offer the password field, at once if details.userFallback; do not prompt again automatically. After canceledBy "system", prompting again when the user is back is fine.',
  },
  retries_exhausted: {
    why: "Touch ID locks after repeated failed attempts until the Mac password is used (details.lockedOut). With allowDevicePassword: false the prompt cannot offer the password.",
    fix: "Fall back to password and tell the user why in one line. Touch ID works again once they have used the Mac password.",
  },
  not_configured: {
    why: "No fingerprints are enrolled for Touch ID, or the account has no login password (details.subReason).",
    fix: `Hide the biometric option. Optionally link to the Touch ID settings (${TOUCH_ID_SETTINGS_URL}).`,
  },
  device_not_present: {
    why: "No usable Touch ID right now: a MacBook closed on an external display, a desktop Mac without a paired Touch ID keyboard or with the keyboard off, or no user interface (SSH, a launch agent). details.subReason says which.",
    fix: "Offer password. With the default allowDevicePassword: true the Mac password still works, so prompting is usually possible; call isAvailable() again when the window regains focus.",
  },
  timeout: {
    why: "The user did not finish the dialog in time. macOS closes the dialog.",
    fix: "Fall back to password. Prefer no timeout: the dialog waits for the user.",
  },
  aborted: {
    fix: "Nothing to show. macOS closes the dialog.",
  },
};
