/**
 * native-biometrics/testing: a mock client for your app's tests, on any OS (X2, X3).
 *
 * It runs the real client logic (single flight, timeout, abort, messages) over
 * a scripted driver, so `timeout`, `aborted` and `already_in_progress` behave
 * exactly as in production. Nothing native is loaded.
 *
 * ```ts
 * const biometrics = createMockBiometrics({ next: "canceled" });
 * const result = await biometrics.verify({ reason: "Unlock" });
 * // result.code === "canceled"
 * ```
 */
import { type BiometricsClient, Client } from "./client.js";
import type { FailureCode, UnavailableReason } from "./codes.js";
import type {
  Driver,
  DriverAvailability,
  DriverVerify,
  IfWindowHidden,
  NativePolicy,
} from "./driver.js";
import { helperError, loadError } from "./make-error.js";
import { checkConfigConsistency } from "./options/resolve.js";
import type { BiometricsConfig, BiometricsLogger } from "./options/validate.js";
import { normalizeConfig } from "./options/validate.js";
import type { PowerEvents } from "./session.js";

/** What the OS "answers" to a verify. Client-side codes (timeout, aborted, already_in_progress) come from the client itself. */
export type MockOutcome =
  | "verified"
  | Exclude<FailureCode, "timeout" | "aborted" | "already_in_progress">
  | MacMockName;

/**
 * Touch ID answers with their details (the same names as the native mock):
 * - `user_fallback`: `canceled`, `details.userFallback` (password button, biometrics-only prompt)
 * - `system_cancel`: `canceled`, `details.canceledBy: "system"` (macOS ended the prompt)
 * - `lockout`: `retries_exhausted`, `details.lockedOut`
 * - `no_fingerprints` / `no_password`: `not_configured` with that `details.subReason`
 * - `keyboard_not_paired`: `device_not_present`, `details.subReason`
 * - `not_interactive`: `device_not_present`, `details.subReason: "no_ui"` (SSH)
 */
export type MacMockName =
  | "user_fallback"
  | "system_cancel"
  | "lockout"
  | "no_fingerprints"
  | "no_password"
  | "keyboard_not_paired"
  | "not_interactive";

/** Touch ID availability answers (macOS names as for {@link MacMockName}). */
export type MacMockAvailability = Exclude<MacMockName, "user_fallback" | "system_cancel">;

export interface MockOptions {
  /**
   * Answer to `isAvailable()`. Default `"available"`. Use a {@link MacMockAvailability}
   * name for a Touch ID answer with its details (`"lockout"` answers
   * `retries_exhausted`).
   */
  availability?: "available" | Exclude<UnavailableReason, "timeout"> | MacMockAvailability;
  /** Answer(s) to `verify()`, used in order; the last one repeats. Default `"verified"`. */
  next?: MockOutcome | MockOutcome[];
  /** Simulated time at the sensor, in ms. Default 0. Use it to test timeouts and aborts. */
  delayMs?: number;
  logger?: BiometricsLogger;
  /** Option layers, as in `createBiometrics()`: test your app's policy against the mock. */
  defaults?: BiometricsConfig["defaults"];
  platforms?: BiometricsConfig["platforms"];
  lock?: BiometricsConfig["lock"];
  onUnsupportedOption?: BiometricsConfig["onUnsupportedOption"];
  /** The platform the client acts as (`process.platform` values). Default: the real one. */
  platform?: NodeJS.Platform;
}

export interface MockCall {
  /** Length of the `reason` text (the text itself is never recorded, like in production logs). */
  reasonLength: number;
  owned: boolean;
  ifWindowHidden: IfWindowHidden;
  /** The resolved policy sent to the OS: `false` means biometrics only. */
  allowDevicePassword: boolean;
}

export interface MockBiometricsClient extends BiometricsClient {
  /** Every verify that reached the "OS", in order. */
  readonly calls: readonly MockCall[];
  setNext(next: MockOutcome | MockOutcome[]): void;
  setAvailability(availability: NonNullable<MockOptions["availability"]>): void;
  setDelay(delayMs: number): void;
}

class MockDriver implements Driver {
  availabilityAnswer: NonNullable<MockOptions["availability"]>;
  queue: MockOutcome[];
  delayMs: number;
  readonly calls: MockCall[] = [];
  #timers = new Map<number, { timer: NodeJS.Timeout; resolve: (v: DriverVerify) => void }>();
  #nextId = 1;

  readonly #platform: string;

  constructor(options: MockOptions) {
    this.availabilityAnswer = options.availability ?? "available";
    this.queue = toQueue(options.next ?? "verified");
    this.delayMs = options.delayMs ?? 0;
    this.#platform = options.platform ?? process.platform;
  }

  async availability(): Promise<DriverAvailability> {
    const a = this.availabilityAnswer;
    if (a === "native_load_failed")
      return { ok: false, failure: loadError("binary_not_found").toJSON() };
    if (a === "helper_failed") return { ok: false, failure: helperError("crashed").toJSON() };
    if (a === "unknown")
      return {
        ok: false,
        error: { kind: "os", hresult: -2147467259, osMessage: "Unspecified error (mock)" },
      };
    const mac = MAC_AVAILABILITY[a as MacMockAvailability];
    if (mac !== undefined) return { ok: true, biometricsOnlySupported: true, ...mac };
    if (a === "available") {
      // What a real binding reports for the platform the mock acts as.
      if (this.#platform === "darwin")
        return {
          ok: true,
          availability: a,
          biometryType: "touch_id",
          biometricsOnlySupported: true,
        };
      if (this.#platform === "win32")
        return {
          ok: true,
          availability: a,
          biometryType: "windows_hello",
          biometricsOnlySupported: false,
        };
    }
    return { ok: true, availability: a };
  }

  startVerify(
    owner: string | null,
    message: string,
    ifHidden: IfWindowHidden,
    policy: NativePolicy,
  ) {
    const id = this.#nextId++;
    this.calls.push({
      reasonLength: message.length,
      owned: owner !== null,
      ifWindowHidden: ifHidden,
      allowDevicePassword: policy.allowDevicePassword,
    });
    const outcome =
      this.queue.length > 1 ? (this.queue.shift() as MockOutcome) : (this.queue[0] ?? "verified");
    const answer = toAnswer(outcome, owner !== null);
    const result = new Promise<DriverVerify>((resolve) => {
      const timer = setTimeout(() => {
        this.#timers.delete(id);
        resolve(answer);
      }, this.delayMs);
      this.#timers.set(id, { timer, resolve });
    });
    return { id, result };
  }

  cancel(id: number): void {
    const pending = this.#timers.get(id);
    if (pending === undefined) return;
    clearTimeout(pending.timer);
    this.#timers.delete(id);
    pending.resolve({ ok: false, error: { kind: "canceled" } });
  }

  async info() {
    return { loaded: true, binaryPath: "(mock)" };
  }

  async shutdown(): Promise<void> {
    for (const id of [...this.#timers.keys()]) this.cancel(id);
  }
}

function toQueue(next: MockOutcome | MockOutcome[]): MockOutcome[] {
  const list = Array.isArray(next) ? [...next] : [next];
  return list.length === 0 ? ["verified"] : list;
}

const MAC_AVAILABILITY: Record<
  MacMockAvailability,
  { availability: string; subReason?: string; lockedOut?: boolean }
> = {
  lockout: { availability: "device_not_present", lockedOut: true },
  no_fingerprints: { availability: "not_configured", subReason: "no_fingerprints" },
  no_password: { availability: "not_configured", subReason: "no_password" },
  keyboard_not_paired: { availability: "device_not_present", subReason: "keyboard_not_paired" },
  not_interactive: { availability: "device_not_present", subReason: "no_ui" },
};

function toAnswer(outcome: MockOutcome, owned: boolean): DriverVerify {
  const answered = { ok: true as const, owned, windowRestored: false };
  switch (outcome) {
    case "user_fallback":
      return { ...answered, outcome: "canceled", userFallback: true };
    case "system_cancel":
      return { ...answered, outcome: "canceled", canceledBySystem: true };
    case "lockout":
      return { ...answered, outcome: "retries_exhausted", lockedOut: true };
    case "no_fingerprints":
    case "no_password":
      return { ...answered, outcome: "not_configured", subReason: outcome };
    case "keyboard_not_paired":
      return { ...answered, outcome: "device_not_present", subReason: outcome };
    case "not_interactive":
      return { ...answered, outcome: "device_not_present", subReason: "no_ui" };
    case "verified":
    case "canceled":
    case "retries_exhausted":
    case "device_busy":
    case "not_configured":
    case "disabled_by_policy":
    case "device_not_present":
    case "prompt_still_open":
      return { ok: true, outcome, owned, windowRestored: false };
    case "window_unavailable":
      return { ok: false, error: { kind: "window_unavailable", windowProblem: "minimized" } };
    case "unsupported_platform":
      return { ok: false, error: { kind: "unsupported" } };
    case "native_load_failed":
      return { ok: false, failure: loadError("binary_not_found").toJSON() };
    case "helper_failed":
      return { ok: false, failure: helperError("crashed").toJSON() };
    case "unknown":
      return {
        ok: false,
        error: { kind: "os", hresult: -2147467259, osMessage: "Unspecified error (mock)" },
      };
  }
}

/** Creates a mock client. Same API as `createBiometrics()`, plus script controls. */
export function createMockBiometrics(options: MockOptions = {}): MockBiometricsClient {
  const driver = new MockDriver(options);
  const config = normalizeConfig({
    isolation: "none",
    logger: options.logger,
    defaults: options.defaults,
    platforms: options.platforms,
    lock: options.lock,
    onUnsupportedOption: options.onUnsupportedOption,
  });
  checkConfigConsistency(config);
  const client = new Client(config, () => driver, options.platform ?? process.platform);
  return Object.assign(client, {
    get calls(): readonly MockCall[] {
      return driver.calls;
    },
    setNext(next: MockOutcome | MockOutcome[]): void {
      driver.queue = toQueue(next);
    },
    setAvailability(availability: NonNullable<MockOptions["availability"]>): void {
      driver.availabilityAnswer = availability;
    },
    setDelay(delayMs: number): void {
      driver.delayMs = delayMs;
    },
  });
}

/** A scripted {@link PowerEvents} for testing `createUnlockSession()`: you decide when the machine locks, sleeps or idles. */
export interface MockPowerEvents extends PowerEvents {
  /** Simulates the screen locking. */
  emitLock(): void;
  /** Simulates the machine going to sleep. */
  emitSuspend(): void;
  /** Simulates the user having been idle for `idleMs`: runs every idle subscription whose threshold is at most `idleMs`. */
  emitIdle(idleMs: number): void;
  /** How many subscriptions are active, per signal. */
  readonly subscribers: { lock: number; suspend: number; idle: number };
}

/** Creates scripted re-lock signals (GR3, experimental). */
export function createMockPowerEvents(): MockPowerEvents {
  const lock = new Set<() => void>();
  const suspend = new Set<() => void>();
  const idle = new Set<{ ms: number; callback: () => void }>();
  const add = <T>(set: Set<T>, item: T): (() => void) => {
    set.add(item);
    return () => {
      set.delete(item);
    };
  };
  return {
    onLock: (callback) => add(lock, callback),
    onSuspend: (callback) => add(suspend, callback),
    onIdle: (ms, callback) => add(idle, { ms, callback }),
    emitLock: () => {
      for (const callback of [...lock]) callback();
    },
    emitSuspend: () => {
      for (const callback of [...suspend]) callback();
    },
    emitIdle: (idleMs) => {
      for (const entry of [...idle]) if (entry.ms <= idleMs) entry.callback();
    },
    get subscribers() {
      return { lock: lock.size, suspend: suspend.size, idle: idle.size };
    },
  };
}
