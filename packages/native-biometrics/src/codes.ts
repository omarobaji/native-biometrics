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
  "key_not_found",
  "key_already_exists",
  "native_load_failed",
  "helper_failed",
  "unknown",
  "invalid_argument",
] as const;

/** A named outcome. See docs/ERRORS.md for when each happens and what to do. */
export type ResultCode = (typeof RESULT_CODES)[number];

/** Codes a failed `verify()` can resolve with (not `verified`, the thrown `invalid_argument` or the protected-key codes). */
export type FailureCode = Exclude<
  ResultCode,
  "verified" | "invalid_argument" | "key_not_found" | "key_already_exists"
>;

/** Codes a protected-key call can fail with (`native-biometrics/experimental`). */
export type KeyFailureCode = Exclude<ResultCode, "verified" | "invalid_argument" | "helper_failed">;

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
export type HelperReason = "start_timeout" | "crashed" | "spawn_failed" | "unresponsive";

/** Where native code runs. See ARCHITECTURE.md §7. */
export type Isolation = "none" | "worker" | "process";
