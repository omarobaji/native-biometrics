// Types and constants shared by the main-process handler and the preload bridge.
// Kept dependency-free: the preload bundle must not pull in the client.
import type { ResultCode, UnavailableReason } from "../codes.js";

export const CHANNEL_PREFIX = "native-biometrics";

/** What the renderer receives from `isAvailable()`. */
export type RendererAvailability =
  | { available: true }
  | { available: false; reason: UnavailableReason; message: string };

/** What the renderer receives from `verify()`: the code and a one-line message, never full details. */
export type RendererVerifyResult =
  | { ok: true }
  | { ok: false; code: Exclude<ResultCode, "verified">; message: string };
