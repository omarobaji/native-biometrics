import type { ResultCode, VerifyResult } from "native-biometrics";

export type UnlockAction =
  | { kind: "unlocked" }
  | { kind: "password"; message?: string }
  | { kind: "retry"; message: string }
  | { kind: "hide-biometrics"; message?: string };

export function toUnlockAction(result: VerifyResult, log: (line: string) => void): UnlockAction {
  if (result.ok) return { kind: "unlocked" };

  const code: ResultCode = result.code;

  // Full diagnostic for anything that is not a plain user choice.
  if (code !== "canceled" && code !== "aborted") log(result.error.toString());

  switch (code) {
    // The user chose; stay quiet.
    case "canceled":
    case "aborted":
      return { kind: "password" };

    // Temporary; offer another try.
    case "device_busy":
      return { kind: "retry", message: "Windows Hello is busy. Try again in a moment." };
    case "already_in_progress":
      return { kind: "retry", message: "Finish the open Windows Hello prompt first." };
    // An earlier prompt timed out but its Windows dialog is still on screen.
    case "prompt_still_open":
      return { kind: "retry", message: "Close the open Windows Hello window first." };

    // Locked out or slow; explain in one line.
    case "retries_exhausted":
      return { kind: "password", message: "Too many attempts. Enter your password to continue." };
    case "timeout":
      return {
        kind: "password",
        message: "Windows Hello timed out. Enter your password to continue.",
      };

    // The machine cannot do it; stop offering it.
    case "not_configured":
      return {
        kind: "hide-biometrics",
        message: "Set up Windows Hello in Settings to unlock with your face or fingerprint.",
      };
    case "disabled_by_policy":
      return { kind: "hide-biometrics", message: "Windows Hello is managed by your organization." };
    case "device_not_present":
    case "unsupported_platform":
      return { kind: "hide-biometrics" };

    // Our side or the OS failed unexpectedly; fall back quietly, the log has the detail.
    case "window_unavailable":
    case "native_load_failed":
    case "helper_failed":
    case "unknown":
      return { kind: "password" };

    // invalid_argument is thrown, never returned, so it is not a case here.

    default: {
      const unhandled: never = code; // compile error if a new code appears
      log(`Unhandled biometrics result: ${String(unhandled)}`);
      return { kind: "password" };
    }
  }
}
