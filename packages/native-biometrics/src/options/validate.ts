// Argument validation. Throws `invalid_argument` synchronously (a bug in the
// calling code), so it surfaces in development, never as a production outcome.
import type { Isolation } from "../codes.js";
import type { IfWindowHidden } from "../driver.js";
import { invalidArgument } from "../make-error.js";

/** Anything that can own the prompt: an Electron `BrowserWindow`, its native handle `Buffer`, or an HWND as `bigint`. */
export type WindowLike =
  | { getNativeWindowHandle(): Buffer; isDestroyed?(): boolean }
  | Uint8Array
  | bigint;

export interface VerifyOptions {
  /** Short text shown in the OS dialog. Translate it; never put secrets in it. */
  reason: string;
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
  /** Windows only, opt-in workaround for a dialog opening behind other windows (v0.2). */
  focusAssist?: boolean | undefined;
}

export interface NormalizedVerifyOptions {
  reason: string;
  window: WindowLike | undefined;
  timeoutMs: number | undefined;
  signal: AbortSignal | undefined;
  ifWindowHidden: IfWindowHidden;
  focusAssist: boolean;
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
  /** Where native code runs. Default `"none"`. See ARCHITECTURE.md §7. */
  isolation?: Isolation | undefined;
  /** Receives structured events. Never receives the `reason` text. */
  logger?: BiometricsLogger | undefined;
  /** Isolation `"process"`: how long the helper may take to start. Default 5000. */
  helperStartupTimeoutMs?: number | undefined;
}

export interface NormalizedConfig {
  isolation: Isolation;
  logger: BiometricsLogger | undefined;
  helperStartupTimeoutMs: number;
}

export const DEFAULT_HELPER_STARTUP_TIMEOUT_MS = 5_000;
/** setTimeout's upper bound; larger values fire immediately. */
const MAX_TIMER_MS = 2_147_483_647;
const HIDDEN_POLICIES: readonly IfWindowHidden[] = ["restore", "fail", "unowned"];
const ISOLATIONS: readonly Isolation[] = ["none", "worker", "process"];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

export function normalizeVerifyOptions(options: unknown): NormalizedVerifyOptions {
  if (!isPlainObject(options)) {
    throw invalidArgument(
      `verify() needs an options object like { reason: "Unlock your workspace" }, got ${describe(options)}.`,
    );
  }
  const { reason, window, timeoutMs, signal, ifWindowHidden, focusAssist } = options;
  if (typeof reason !== "string" || reason.trim() === "") {
    throw invalidArgument(`"reason" must be a non-empty string, got ${describe(reason)}.`);
  }
  const tooLong = reasonTooLongMessage(reason);
  if (tooLong !== undefined) throw invalidArgument(tooLong);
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
  if (ifWindowHidden !== undefined && !HIDDEN_POLICIES.includes(ifWindowHidden as IfWindowHidden)) {
    throw invalidArgument(
      `"ifWindowHidden" must be "restore", "fail" or "unowned", got ${describe(ifWindowHidden)}.`,
    );
  }
  if (focusAssist !== undefined && typeof focusAssist !== "boolean") {
    throw invalidArgument(`"focusAssist" must be a boolean, got ${describe(focusAssist)}.`);
  }
  return {
    reason,
    window: window === null ? undefined : (window as WindowLike | undefined),
    timeoutMs: timeoutMs === undefined ? undefined : checkTimeout("timeoutMs", timeoutMs),
    signal: signal as AbortSignal | undefined,
    ifWindowHidden: (ifWindowHidden as IfWindowHidden | undefined) ?? "restore",
    focusAssist: focusAssist === true,
  };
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
  const { isolation, logger, helperStartupTimeoutMs } = config;
  if (isolation !== undefined && !ISOLATIONS.includes(isolation as Isolation)) {
    throw invalidArgument(
      `"isolation" must be "none", "worker" or "process", got ${describe(isolation)}.`,
    );
  }
  if (isolation === "worker") {
    throw invalidArgument(
      '"isolation: \\"worker\\"" is not available yet (planned for v0.2). Use "none" (default) or "process".',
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
  return {
    isolation: (isolation as Isolation | undefined) ?? "none",
    logger: logger as BiometricsLogger | undefined,
    helperStartupTimeoutMs:
      helperStartupTimeoutMs === undefined
        ? DEFAULT_HELPER_STARTUP_TIMEOUT_MS
        : checkTimeout("helperStartupTimeoutMs", helperStartupTimeoutMs),
  };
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
