import type { HelperReason, Isolation, LoadReason, ResultCode } from "./codes.js";
import {
  BiometricError,
  type BiometricErrorDetails,
  type BiometricErrorJSON,
  formatHresult,
} from "./errors.js";
import {
  fill,
  HELPER_MESSAGES,
  LOAD_MESSAGES,
  MESSAGES,
  messagesFor,
  UNSUPPORTED_OPTION_MESSAGES,
} from "./messages/index.js";
import type { UnsupportedOption } from "./options/types.js";

type SimpleCode = keyof typeof MESSAGES;
type Values = Record<string, string | number | undefined>;

function baseDetails(isolation: Isolation | undefined): BiometricErrorDetails {
  const details: BiometricErrorDetails = { platform: process.platform, arch: process.arch };
  if (isolation !== undefined) details.isolation = isolation;
  return details;
}

/** Builds the error for a code with a fixed message (everything but load/helper failures). */
export function errorFor(
  code: SimpleCode,
  options: {
    isolation?: Isolation;
    values?: Values;
    details?: Partial<BiometricErrorDetails>;
    /** Whose wording to use (`process.platform` values). Default: this process's platform. */
    platform?: string;
  } = {},
): BiometricError {
  const entry = messagesFor(options.platform ?? process.platform)[code];
  const values = options.values ?? {};
  return new BiometricError({
    code,
    message: fill(entry.message, values),
    why: fill(entry.why, values),
    fix: fill(entry.fix, values),
    details: { ...baseDetails(options.isolation), ...options.details },
  });
}

/** `native_load_failed` with its `loadReason`. */
export function loadError(
  reason: LoadReason,
  options: { values?: Values; details?: Partial<BiometricErrorDetails> } = {},
): BiometricError {
  const entry = LOAD_MESSAGES[reason];
  const values = { platform: process.platform, arch: process.arch, ...options.values };
  return new BiometricError({
    code: "native_load_failed",
    message: fill(entry.message, values),
    why: fill(entry.why, values),
    fix: fill(entry.fix, values),
    details: { ...baseDetails(undefined), loadReason: reason, ...options.details },
  });
}

/** `helper_failed` with its `helperReason`. */
export function helperError(
  reason: HelperReason,
  options: {
    values?: Values;
    details?: Partial<BiometricErrorDetails>;
    isolation?: "process" | "worker";
  } = {},
): BiometricError {
  const entry = HELPER_MESSAGES[reason];
  const values = options.values ?? {};
  return new BiometricError({
    code: "helper_failed",
    message: fill(entry.message, values),
    why: fill(entry.why, values),
    fix: fill(entry.fix, values),
    details: {
      ...baseDetails(options.isolation ?? "process"),
      helperReason: reason,
      ...options.details,
    },
  });
}

/** `unsupported_platform` for an option this OS cannot honour (`onUnsupportedOption: "fail"`). */
export function unsupportedOptionError(
  option: UnsupportedOption,
  isolation: Isolation | undefined,
): BiometricError {
  const entry = UNSUPPORTED_OPTION_MESSAGES[option];
  return new BiometricError({
    code: "unsupported_platform",
    message: entry.message,
    why: entry.why,
    fix: entry.fix,
    details: { ...baseDetails(isolation), unsupportedOption: option },
  });
}

/** `unknown` for an OS error, keeping the raw HRESULT and message (principle 3). */
/** An OS error code: a Windows HRESULT (a number), or a macOS `NSError` code with its domain. */
export type OsCode = number | { code: number; domain: string };

export function osError(
  os: OsCode | undefined,
  osMessage: string | undefined,
  isolation: Isolation | undefined,
): BiometricError {
  const message = osMessage?.trim() || "no message from the OS";
  const details: Partial<BiometricErrorDetails> = { osMessage: message };
  if (typeof os === "number") details.hresult = formatHresult(os);
  else if (os !== undefined) {
    details.osCode = os.code;
    details.osDomain = os.domain;
  }
  return errorFor("unknown", {
    ...(isolation === undefined ? {} : { isolation }),
    values: { osMessage: message },
    details,
  });
}

/** The thrown error for a programming mistake. Never returned. */
export function invalidArgument(argumentMessage: string): BiometricError {
  return errorFor("invalid_argument", { values: { argumentMessage } });
}

/** Rebuilds an error that crossed a process boundary as JSON (isolation `"process"`). */
export function errorFromJSON(json: BiometricErrorJSON): BiometricError {
  const error = new BiometricError({
    code: json.code,
    message: json.message,
    why: json.why,
    fix: json.fix,
    details: json.details,
  });
  return error;
}

/** Type guard for codes with a fixed message. */
export function isSimpleCode(code: ResultCode): code is SimpleCode {
  return code in MESSAGES;
}
