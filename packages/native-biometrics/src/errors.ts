import type { HelperReason, Isolation, LoadReason, ResultCode } from "./codes.js";
import type { UnsupportedOption } from "./options/types.js";

/** macOS: why Touch ID can't be used, more precisely than the result code. */
export type SubReason =
  | "no_fingerprints"
  | "no_password"
  | "keyboard_not_paired"
  | "keyboard_disconnected"
  | "no_ui";

const DOCS_BASE = "https://github.com/omarobaji/native-biometrics/blob/main/docs/ERRORS.md";

/** Raw facts attached to every error. Never contains the `reason` text or personal data. */
export interface BiometricErrorDetails {
  platform: string;
  arch: string;
  /** Windows HRESULT as hex, e.g. `"0x80070005"`. */
  hresult?: string;
  /** macOS: the `NSError` code (an `LAError` code for LocalAuthentication). */
  osCode?: number;
  /** macOS: the `NSError` domain, e.g. `"com.apple.LocalAuthentication"`. */
  osDomain?: string;
  /** Raw OS message. */
  osMessage?: string;
  /**
   * macOS: a more precise cause for `not_configured` (`no_fingerprints`,
   * `no_password`) or `device_not_present` (`keyboard_not_paired`,
   * `keyboard_disconnected`, `no_ui`).
   */
  subReason?: SubReason;
  /** macOS, `canceled`: the user chose the password button in a biometrics-only prompt. */
  userFallback?: boolean;
  /** macOS, `canceled`: `"system"` when macOS ended the prompt, not the user (a screen lock does not; the dialog stays open). */
  canceledBy?: "user" | "system";
  /** macOS, `retries_exhausted`: Touch ID stays locked until the Mac password is used. */
  lockedOut?: boolean;
  loadReason?: LoadReason;
  helperReason?: HelperReason;
  /** `window_unavailable`: `destroyed`, `minimized`, `hidden` or `not_shown`. */
  windowProblem?: string;
  pathsTried?: string[];
  durationMs?: number;
  isolation?: Isolation;
  /** `unsupported_platform`: the option this OS cannot honour (`onUnsupportedOption: "fail"`). */
  unsupportedOption?: UnsupportedOption;
}

/** Fields needed to build a {@link BiometricError}. */
export interface BiometricErrorInit {
  code: ResultCode;
  message: string;
  why: string;
  fix: string;
  details: BiometricErrorDetails;
}

/** The shape of `error.toJSON()`, for structured logs and telemetry. */
export interface BiometricErrorJSON {
  name: "BiometricError";
  code: ResultCode;
  message: string;
  why: string;
  fix: string;
  docsUrl: string;
  details: BiometricErrorDetails;
}

/**
 * Every failure this package produces. `message` says what happened, `why` the
 * most likely cause, `fix` the next step; `details` keeps the raw OS facts.
 * Format and fields: docs/ERRORS.md.
 */
export class BiometricError extends Error {
  override readonly name = "BiometricError" as const;
  readonly code: ResultCode;
  readonly why: string;
  readonly fix: string;
  readonly docsUrl: string;
  readonly details: BiometricErrorDetails;

  constructor(init: BiometricErrorInit) {
    super(init.message);
    this.code = init.code;
    this.why = init.why;
    this.fix = init.fix;
    this.docsUrl = `${DOCS_BASE}#${init.code}`;
    this.details = init.details;
  }

  /** The fixed multi-line layout from docs/ERRORS.md#message-format. */
  override toString(): string {
    const lines = [
      `[native-biometrics] ${this.code}: ${this.message}`,
      `  Why:     ${this.why}`,
      `  Fix:     ${this.fix}`,
    ];
    const { pathsTried, ...rest } = this.details;
    // The most specific facts first, as in docs/ERRORS.md#message-format.
    const order = [
      "loadReason",
      "helperReason",
      "windowProblem",
      "hresult",
      "osCode",
      "osMessage",
      "platform",
      "arch",
      "isolation",
      "durationMs",
    ];
    const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
    const pairs = Object.entries(rest)
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => rank(a) - rank(b))
      .map(([key, value]) => `${key}=${String(value)}`);
    lines.push(`  Details: ${pairs.join(" ")}`);
    for (const path of pathsTried ?? []) lines.push(`           pathsTried=${path}`);
    lines.push(`  Docs:    ${this.docsUrl}`);
    return lines.join("\n");
  }

  toJSON(): BiometricErrorJSON {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      why: this.why,
      fix: this.fix,
      docsUrl: this.docsUrl,
      details: this.details,
    };
  }
}

/** Formats an HRESULT (signed 32-bit) as `0x8007000E`. */
export function formatHresult(value: number): string {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}
