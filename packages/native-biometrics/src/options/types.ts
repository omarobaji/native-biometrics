// Option layers (decision 0022, D-M1/D-M2/D-M5/D-M9/D-M10; feature 0004): the app
// decides every verify option once in createBiometrics(), per platform if needed,
// and can lock it; calls adjust only what the app leaves open.
import type { IfWindowHidden } from "../driver.js";

/**
 * Text shown in the OS dialog: one string, or one per platform. macOS shows it as
 * `"<App>" is trying to <reason>`, Windows as given, so cross-platform apps can pass
 * `{ default: "Unlock your vault", macos: "unlock your vault" }`. Every string is
 * capped at `MAX_REASON_LENGTH` characters.
 */
export type Reason = string | { default: string; macos?: string; windows?: string };

/** Verify options the app can set once (in `defaults` or `platforms.<os>`) instead of on every call. */
export interface VerifyDefaults {
  reason?: Reason | undefined;
  /**
   * `true` (built-in default): the user may answer with the device password or PIN
   * (Windows Hello always offers the PIN). `false`: biometrics only, where the OS can
   * enforce it; elsewhere `onUnsupportedOption` decides.
   */
  allowDevicePassword?: boolean | undefined;
  timeoutMs?: number | undefined;
  ifWindowHidden?: IfWindowHidden | undefined;
  /** Windows only. */
  focusAssist?: boolean | undefined;
  /** macOS only: title of the password button in biometrics-only mode; `""` hides it. Ignored elsewhere. */
  fallbackTitle?: string | undefined;
  /** macOS only: title of the cancel button. Ignored elsewhere. */
  cancelTitle?: string | undefined;
}

/** Per-platform layers, applied after `defaults` on that platform only. */
export interface PlatformDefaults {
  win32?: VerifyDefaults | undefined;
  darwin?: VerifyDefaults | undefined;
  linux?: VerifyDefaults | undefined;
}

/** Options the app can lock: a call that passes a different value throws `invalid_argument`. */
export type LockableOption =
  | "reason"
  | "allowDevicePassword"
  | "timeoutMs"
  | "ifWindowHidden"
  | "focusAssist";

/** What to do when the resolved options ask for something this OS cannot do. */
export type UnsupportedOptionPolicy = "fail" | "warn";

/** An option this OS cannot honour (today: biometrics-only on Windows). */
export type UnsupportedOption = "allowDevicePassword";

/** Per-call options for `isAvailable()`. */
export interface AvailabilityOptions {
  /** Checks for this policy instead of the client's. Throws `invalid_argument` when locked to another value. */
  allowDevicePassword?: boolean | undefined;
}

/**
 * The client's resolved configuration for this platform (`client.options`), frozen.
 * Text the user sees (reason, button titles) shows only as `"<set>"` / `"<missing>"`,
 * so it is safe to log and to include in `selfCheck()`.
 */
export interface ClientOptions {
  readonly platform: string;
  readonly reason: "<set>" | "<missing>";
  readonly allowDevicePassword: boolean;
  readonly timeoutMs: number | undefined;
  readonly ifWindowHidden: IfWindowHidden;
  readonly focusAssist: boolean;
  readonly fallbackTitle: "<set>" | undefined;
  readonly cancelTitle: "<set>" | undefined;
  readonly lock: readonly LockableOption[];
  readonly onUnsupportedOption: UnsupportedOptionPolicy;
  /** Options this platform cannot honour with the resolved values. */
  readonly unsupported: readonly UnsupportedOption[];
}
