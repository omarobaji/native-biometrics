// Argument validation. Throws `invalid_argument` synchronously (a bug in the
// calling code), so it surfaces in development, never as a production outcome.
import type { Isolation } from "../codes.js";
import type { IfWindowHidden } from "../driver.js";
import { invalidArgument } from "../make-error.js";
import type {
  LockableOption,
  PlatformDefaults,
  Reason,
  UnsupportedOptionPolicy,
  VerifyDefaults,
} from "./types.js";

/** Anything that can own the prompt: an Electron `BrowserWindow`, its native handle `Buffer`, or an HWND as `bigint`. */
export type WindowLike =
  | { getNativeWindowHandle(): Buffer; isDestroyed?(): boolean }
  | Uint8Array
  | bigint;

export interface VerifyOptions {
  /**
   * Short text shown in the OS dialog: a string, or one per platform. Translate it;
   * never put secrets in it. Required here unless the client sets it in `defaults`.
   */
  reason?: Reason | undefined;
  /** Owns the dialog on Windows. */
  window?: WindowLike | undefined;
  /**
   * Stop waiting after this many ms and resolve `timeout`. Default: no timeout.
   * Windows keeps its dialog open until the user closes it; that answer is ignored (decision 0018).
   */
  timeoutMs?: number | undefined;
  /** Aborting resolves `aborted` at once. Windows may keep its dialog open until the user closes it. */
  signal?: AbortSignal | undefined;
  /** What to do when the window is minimized or hidden. Default `"restore"`. */
  ifWindowHidden?: IfWindowHidden | undefined;
  /**
   * `true` (default): the device password or PIN is accepted. `false`: biometrics only,
   * where the OS can enforce it; Windows Hello always offers the PIN, so there
   * `onUnsupportedOption` decides.
   */
  allowDevicePassword?: boolean | undefined;
  /** macOS only: password button title in biometrics-only mode; `""` hides it. Ignored elsewhere. */
  fallbackTitle?: string | undefined;
  /** macOS only: cancel button title. Ignored elsewhere. */
  cancelTitle?: string | undefined;
}

export interface NormalizedVerifyOptions {
  /** The reason for this platform. */
  reason: string;
  window: WindowLike | undefined;
  timeoutMs: number | undefined;
  signal: AbortSignal | undefined;
  ifWindowHidden: IfWindowHidden;
  allowDevicePassword: boolean;
  fallbackTitle: string | undefined;
  cancelTitle: string | undefined;
}

/** Structured log events. `event` names are stable; fields may be added. */
export interface BiometricsLogEvent {
  event: string;
  [field: string]: unknown;
}

export interface BiometricsLogger {
  debug(event: BiometricsLogEvent): void;
  info(event: BiometricsLogEvent): void;
  warn(event: BiometricsLogEvent): void;
  error(event: BiometricsLogEvent): void;
}

export interface BiometricsConfig {
  /**
   * Where native code runs. Default `"none"`. See ARCHITECTURE.md §7. Protected
   * keys (`native-biometrics/experimental`) ignore it and always run in this
   * process, so that the key never crosses a pipe.
   */
  isolation?: Isolation | undefined;
  /** Receives structured events. Never receives the `reason` text. */
  logger?: BiometricsLogger | undefined;
  /** Isolation `"process"`: how long the helper may take to start. Default 5000. */
  helperStartupTimeoutMs?: number | undefined;
  /** Verify options for every call of this client (decision 0022). */
  defaults?: VerifyDefaults | undefined;
  /** Verify options for one platform, applied after `defaults`. */
  platforms?: PlatformDefaults | undefined;
  /** Options a call may not change: a different value throws `invalid_argument`. */
  lock?: readonly LockableOption[] | undefined;
  /**
   * What happens when the resolved options ask for something this OS cannot do
   * (today: `allowDevicePassword: false` on Windows). `"fail"` (default): answer
   * `unsupported_platform` without prompting. `"warn"`: prompt anyway and log.
   */
  onUnsupportedOption?: UnsupportedOptionPolicy | undefined;
}

/** A validated `VerifyDefaults` layer (`timeoutMs` floored). */
export type VerifyLayer = VerifyDefaults;

export interface NormalizedConfig {
  isolation: Isolation;
  logger: BiometricsLogger | undefined;
  helperStartupTimeoutMs: number;
  /** Option layers; absent means built-in defaults only. */
  defaults?: VerifyLayer;
  platforms?: { win32?: VerifyLayer; darwin?: VerifyLayer; linux?: VerifyLayer };
  lock?: readonly LockableOption[];
  onUnsupportedOption?: UnsupportedOptionPolicy;
}

export const DEFAULT_HELPER_STARTUP_TIMEOUT_MS = 5_000;
/** setTimeout's upper bound; larger values fire immediately. */
const MAX_TIMER_MS = 2_147_483_647;
const HIDDEN_POLICIES: readonly IfWindowHidden[] = ["restore", "fail", "unowned"];
const ISOLATIONS: readonly Isolation[] = ["none", "worker", "process"];
export const LOCKABLE_OPTIONS: readonly LockableOption[] = [
  "reason",
  "allowDevicePassword",
  "timeoutMs",
  "ifWindowHidden",
];
const LAYER_KEYS: readonly (keyof VerifyDefaults)[] = [
  "reason",
  "allowDevicePassword",
  "timeoutMs",
  "ifWindowHidden",
  "fallbackTitle",
  "cancelTitle",
];
const CALL_KEYS = [...LAYER_KEYS, "window", "signal"] as const;
const CONFIG_KEYS = [
  "isolation",
  "logger",
  "helperStartupTimeoutMs",
  "defaults",
  "platforms",
  "lock",
  "onUnsupportedOption",
] as const;
const PLATFORM_KEYS = ["win32", "darwin", "linux"] as const;
const REASON_KEYS = ["default", "macos", "windows"] as const;
/** Longest macOS button title accepted, in characters. */
export const MAX_TITLE_LENGTH = 64;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Refuses a key outside `allowed`: ignoring a misspelled option would silently drop a policy. */
export function refuseUnknownKeys(name: string, value: object, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw invalidArgument(
        `${name} has an unknown option "${key}". Allowed: ${allowed.join(", ")}.`,
      );
    }
  }
}

function checkTimeout(name: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || value > MAX_TIMER_MS) {
    throw invalidArgument(
      `"${name}" must be a number of milliseconds between 1 and ${MAX_TIMER_MS}, got ${describe(value)}.`,
    );
  }
  return Math.floor(value);
}

export function describe(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string")
    return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "object") return value.constructor?.name ?? "object";
  return String(value);
}

export function isWindowLike(value: unknown): value is WindowLike {
  if (typeof value === "bigint" || value instanceof Uint8Array) return true;
  return isPlainObjectLike(value) && typeof value["getNativeWindowHandle"] === "function";
}

function isPlainObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Longest `reason` accepted, in characters (Unicode code points). Windows does not
 * shorten the text: the dialog grows instead (about 780 px tall at 500 characters
 * on a 1080p screen, DEVICE-TESTING E13), and on a small screen a long text pushes
 * the PIN field off screen while the owned dialog blocks the app (decision 0019).
 */
export const MAX_REASON_LENGTH = 250;

/** Length of `text` in Unicode code points, the unit of `MAX_REASON_LENGTH`. */
export function reasonLength(text: string): number {
  let length = 0;
  for (const _ of text) length++;
  return length;
}

/** The `invalid_argument` message for a too-long reason, or `undefined` when it fits. */
export function reasonTooLongMessage(reason: string): string | undefined {
  const length = reasonLength(reason);
  if (length <= MAX_REASON_LENGTH) return undefined;
  return `"reason" is ${length} characters; the limit is ${MAX_REASON_LENGTH}. Windows shows it in full and grows the dialog, which can push the PIN field off a small screen. Use one short sentence, like "Unlock your workspace".`;
}

/** A call's options after validation; `undefined` means "not given" (the layers decide). */
export interface ValidatedCall {
  reason: Reason | undefined;
  window: WindowLike | undefined;
  timeoutMs: number | undefined;
  signal: AbortSignal | undefined;
  ifWindowHidden: IfWindowHidden | undefined;
  allowDevicePassword: boolean | undefined;
  fallbackTitle: string | undefined;
  cancelTitle: string | undefined;
}

/** Validates what a `verify()` call passed, without applying any default. Throws `invalid_argument`. */
export function validateCallOptions(options: unknown): ValidatedCall {
  if (!isPlainObject(options)) {
    throw invalidArgument(
      `verify() needs an options object like { reason: "Unlock your workspace" }, got ${describe(options)}.`,
    );
  }
  const { window, signal } = options;
  refuseUnknownKeys("The options object", options, CALL_KEYS);
  const layer = readLayer(options);
  if (window !== undefined && window !== null && !isWindowLike(window)) {
    throw invalidArgument(
      `"window" must be a BrowserWindow, the Buffer from getNativeWindowHandle(), or a bigint window handle, got ${describe(window)}.`,
    );
  }
  if (
    signal !== undefined &&
    !(
      isPlainObjectLike(signal) &&
      typeof signal["aborted"] === "boolean" &&
      typeof signal["addEventListener"] === "function"
    )
  ) {
    throw invalidArgument(`"signal" must be an AbortSignal, got ${describe(signal)}.`);
  }
  return {
    reason: layer.reason,
    window: window === null ? undefined : (window as WindowLike | undefined),
    timeoutMs: layer.timeoutMs,
    signal: signal as AbortSignal | undefined,
    ifWindowHidden: layer.ifWindowHidden,
    allowDevicePassword: layer.allowDevicePassword,
    fallbackTitle: layer.fallbackTitle,
    cancelTitle: layer.cancelTitle,
  };
}

/** Validates one reason string: non-empty, at most `MAX_REASON_LENGTH` characters. */
function checkReasonText(name: string, value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw invalidArgument(`"${name}" must be a non-empty string, got ${describe(value)}.`);
  }
  const tooLong = reasonTooLongMessage(value);
  if (tooLong !== undefined) throw invalidArgument(tooLong.replace('"reason"', `"${name}"`));
  return value;
}

/** Validates a `Reason`: a string, or `{ default, macos?, windows? }`. */
export function checkReason(value: unknown): Reason {
  if (!isPlainObject(value)) return checkReasonText("reason", value);
  for (const key of Object.keys(value)) {
    if (!(REASON_KEYS as readonly string[]).includes(key)) {
      throw invalidArgument(
        `"reason" object may only have "default", "macos" and "windows", got "${key}".`,
      );
    }
  }
  const reason: { default: string; macos?: string; windows?: string } = {
    default: checkReasonText("reason.default", value["default"]),
  };
  if (value["macos"] !== undefined) reason.macos = checkReasonText("reason.macos", value["macos"]);
  if (value["windows"] !== undefined)
    reason.windows = checkReasonText("reason.windows", value["windows"]);
  return reason;
}

function checkTitle(name: string, value: unknown, allowEmpty: boolean): string {
  if (typeof value !== "string" || (!allowEmpty && value.trim() === "")) {
    throw invalidArgument(
      `"${name}" must be a ${allowEmpty ? "" : "non-empty "}string, got ${describe(value)}.`,
    );
  }
  if (reasonLength(value) > MAX_TITLE_LENGTH) {
    throw invalidArgument(
      `"${name}" is ${reasonLength(value)} characters; the limit is ${MAX_TITLE_LENGTH}.`,
    );
  }
  return value;
}

/**
 * Validates a `defaults` / `platforms.<os>` layer. Unknown keys are refused (a
 * typo would otherwise be ignored silently).
 */
export function validateLayer(name: string, value: unknown): VerifyLayer {
  if (!isPlainObject(value)) {
    throw invalidArgument(`"${name}" must be an object, got ${describe(value)}.`);
  }
  refuseUnknownKeys(`"${name}"`, value, LAYER_KEYS);
  return readLayer(value);
}

/** The verify options of a layer or a call; its keys are already checked. */
function readLayer(value: Record<string, unknown>): VerifyLayer {
  const { reason, allowDevicePassword, timeoutMs, ifWindowHidden } = value;
  const { fallbackTitle, cancelTitle } = value;
  const layer: VerifyLayer = {};
  if (reason !== undefined) layer.reason = checkReason(reason);
  if (allowDevicePassword !== undefined) {
    if (typeof allowDevicePassword !== "boolean") {
      throw invalidArgument(
        `"allowDevicePassword" must be a boolean, got ${describe(allowDevicePassword)}.`,
      );
    }
    layer.allowDevicePassword = allowDevicePassword;
  }
  if (timeoutMs !== undefined) layer.timeoutMs = checkTimeout("timeoutMs", timeoutMs);
  if (ifWindowHidden !== undefined) {
    if (!HIDDEN_POLICIES.includes(ifWindowHidden as IfWindowHidden)) {
      throw invalidArgument(
        `"ifWindowHidden" must be "restore", "fail" or "unowned", got ${describe(ifWindowHidden)}.`,
      );
    }
    layer.ifWindowHidden = ifWindowHidden as IfWindowHidden;
  }
  if (fallbackTitle !== undefined)
    layer.fallbackTitle = checkTitle("fallbackTitle", fallbackTitle, true);
  if (cancelTitle !== undefined) layer.cancelTitle = checkTitle("cancelTitle", cancelTitle, false);
  return layer;
}

function checkPlatforms(value: unknown): NonNullable<NormalizedConfig["platforms"]> {
  if (!isPlainObject(value)) {
    throw invalidArgument(`"platforms" must be an object, got ${describe(value)}.`);
  }
  const platforms: NonNullable<NormalizedConfig["platforms"]> = {};
  for (const [key, layer] of Object.entries(value)) {
    if (!(PLATFORM_KEYS as readonly string[]).includes(key)) {
      throw invalidArgument(
        `"platforms" has an unknown platform "${key}". Allowed: ${PLATFORM_KEYS.join(", ")}.`,
      );
    }
    if (layer !== undefined) {
      platforms[key as (typeof PLATFORM_KEYS)[number]] = validateLayer(`platforms.${key}`, layer);
    }
  }
  return platforms;
}

function checkLock(value: unknown): readonly LockableOption[] {
  if (!Array.isArray(value)) {
    throw invalidArgument(`"lock" must be an array of option names, got ${describe(value)}.`);
  }
  for (const name of value) {
    if (!LOCKABLE_OPTIONS.includes(name as LockableOption)) {
      throw invalidArgument(
        `"lock" can hold ${LOCKABLE_OPTIONS.map((o) => `"${o}"`).join(", ")}, got ${describe(name)}.`,
      );
    }
  }
  return Object.freeze([...new Set(value as LockableOption[])]);
}

export function normalizeConfig(config: unknown): NormalizedConfig {
  if (config === undefined) {
    return {
      isolation: "none",
      logger: undefined,
      helperStartupTimeoutMs: DEFAULT_HELPER_STARTUP_TIMEOUT_MS,
    };
  }
  if (!isPlainObject(config)) {
    throw invalidArgument(
      `createBiometrics() needs a config object or nothing, got ${describe(config)}.`,
    );
  }
  refuseUnknownKeys("The createBiometrics() config", config, CONFIG_KEYS);
  const { isolation, logger, helperStartupTimeoutMs, defaults, platforms, lock } = config;
  const { onUnsupportedOption } = config;
  if (isolation !== undefined && !ISOLATIONS.includes(isolation as Isolation)) {
    throw invalidArgument(
      `"isolation" must be "none", "worker" or "process", got ${describe(isolation)}.`,
    );
  }
  if (logger !== undefined) {
    const methods = ["debug", "info", "warn", "error"] as const;
    if (!isPlainObjectLike(logger) || methods.some((m) => typeof logger[m] !== "function")) {
      throw invalidArgument(
        `"logger" must have debug, info, warn and error functions, got ${describe(logger)}.`,
      );
    }
  }
  if (
    onUnsupportedOption !== undefined &&
    onUnsupportedOption !== "fail" &&
    onUnsupportedOption !== "warn"
  ) {
    throw invalidArgument(
      `"onUnsupportedOption" must be "fail" or "warn", got ${describe(onUnsupportedOption)}.`,
    );
  }
  const normalized: NormalizedConfig = {
    isolation: (isolation as Isolation | undefined) ?? "none",
    logger: logger as BiometricsLogger | undefined,
    helperStartupTimeoutMs:
      helperStartupTimeoutMs === undefined
        ? DEFAULT_HELPER_STARTUP_TIMEOUT_MS
        : checkTimeout("helperStartupTimeoutMs", helperStartupTimeoutMs),
  };
  if (defaults !== undefined) normalized.defaults = validateLayer("defaults", defaults);
  if (platforms !== undefined) normalized.platforms = checkPlatforms(platforms);
  if (lock !== undefined) normalized.lock = checkLock(lock);
  if (onUnsupportedOption !== undefined)
    normalized.onUnsupportedOption = onUnsupportedOption as UnsupportedOptionPolicy;
  return normalized;
}

/** Result of turning a `WindowLike` into a native handle string. */
export type OwnerHandle = { ok: true; handle: string | null } | { ok: false; problem: "destroyed" };

/** Reads the HWND from a BrowserWindow / Buffer / bigint. Throws only for malformed input. */
export function toOwnerHandle(window: WindowLike | undefined): OwnerHandle {
  if (window === undefined) return { ok: true, handle: null };
  if (typeof window === "bigint") {
    if (window <= 0n)
      throw invalidArgument(`"window" handle must be a positive bigint, got ${window}n.`);
    return { ok: true, handle: window.toString() };
  }
  if (window instanceof Uint8Array) return { ok: true, handle: readHandle(window) };
  if (typeof window.isDestroyed === "function" && window.isDestroyed())
    return { ok: false, problem: "destroyed" };
  let raw: unknown;
  try {
    raw = window.getNativeWindowHandle();
  } catch {
    // Electron throws on a destroyed window in some versions.
    return { ok: false, problem: "destroyed" };
  }
  if (!(raw instanceof Uint8Array)) {
    throw invalidArgument(
      `"window".getNativeWindowHandle() must return a Buffer, got ${describe(raw)}.`,
    );
  }
  return { ok: true, handle: readHandle(raw) };
}

/** A native handle Buffer holds a pointer-sized little-endian integer. */
function readHandle(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let value: bigint;
  if (bytes.byteLength === 8) value = view.getBigUint64(0, true);
  else if (bytes.byteLength === 4) value = BigInt(view.getUint32(0, true));
  else {
    throw invalidArgument(
      `"window" Buffer must be 4 or 8 bytes (a native handle from getNativeWindowHandle()), got ${bytes.byteLength} bytes.`,
    );
  }
  if (value === 0n) throw invalidArgument('"window" handle is 0, which is never a window.');
  return value.toString();
}
