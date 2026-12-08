/** Every result code, in the order of docs/ERRORS.md. `invalid_argument` is thrown, never returned. */
export const RESULT_CODES = [
  "verified",
  "canceled",
  "retries_exhausted",
  "device_busy",
  "not_configured",
  "disabled_by_policy",
  "device_not_present",
  "unsupported_platform",
  "timeout",
  "aborted",
  "already_in_progress",
  "prompt_still_open",
  "window_unavailable",
  "native_load_failed",
  "helper_failed",
  "unknown",
  "invalid_argument",
] as const;

/** A named outcome. See docs/ERRORS.md for when each happens and what to do. */
export type ResultCode = (typeof RESULT_CODES)[number];

/** Codes a failed `verify()` can resolve with (everything except `verified` and the thrown `invalid_argument`). */
export type FailureCode = Exclude<ResultCode, "verified" | "invalid_argument">;

/** Reasons `isAvailable()` can report when no prompt can be shown. */
export type UnavailableReason = Extract<
  ResultCode,
  | "not_configured"
  | "disabled_by_policy"
  | "device_not_present"
  | "device_busy"
  | "retries_exhausted"
  | "unsupported_platform"
  | "native_load_failed"
  | "helper_failed"
  | "timeout"
  | "unknown"
>;

/** Why the native binary could not be loaded (`native_load_failed`). */
export type LoadReason =
  | "binary_not_found"
  | "binary_in_asar"
  | "wrong_arch"
  | "load_blocked"
  | "signature_rejected"
  | "other";

/** Why the helper failed (`helper_failed`, isolation `"process"` or `"worker"`). */
export type HelperReason = "start_timeout" | "crashed" | "spawn_failed";

/** Where native code runs. See ARCHITECTURE.md §7. */
export type Isolation = "none" | "worker" | "process";
