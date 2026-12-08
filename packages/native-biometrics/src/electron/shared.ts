// Types and constants shared by the main-process handler and the preload bridge.
// Kept dependency-free: the preload bundle must not pull in the client.
import type { BiometryType } from "../client.js";
import type { ResultCode, UnavailableReason } from "../codes.js";

export const CHANNEL_PREFIX = "native-biometrics";

/** What the renderer receives from `isAvailable()`. */
export type RendererAvailability =
  | {
      available: true;
      /** For the button label: `"touch_id"`, `"windows_hello"`, or `"none"` (only the device password right now). */
      biometryType?: BiometryType;
    }
  | { available: false; reason: UnavailableReason; message: string };

/** What the renderer receives from `verify()`: the code and a one-line message, never full details. */
export type RendererVerifyResult =
  | { ok: true }
  | { ok: false; code: Exclude<ResultCode, "verified">; message: string };
