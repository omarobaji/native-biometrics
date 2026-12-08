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
import type { Driver, DriverAvailability, DriverVerify, IfWindowHidden } from "./driver.js";
import { helperError, loadError } from "./make-error.js";
import { checkConfigConsistency } from "./options/resolve.js";
import type { BiometricsConfig, BiometricsLogger } from "./options/validate.js";
import { normalizeConfig } from "./options/validate.js";

/** What the OS "answers" to a verify. Client-side codes (timeout, aborted, already_in_progress) come from the client itself. */
export type MockOutcome =
  | "verified"
  | Exclude<FailureCode, "timeout" | "aborted" | "already_in_progress">;

export interface MockOptions {
  /** Answer to `isAvailable()`. Default `"available"`. */
  availability?: "available" | Exclude<UnavailableReason, "timeout">;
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

  constructor(options: MockOptions) {
    this.availabilityAnswer = options.availability ?? "available";
    this.queue = toQueue(options.next ?? "verified");
    this.delayMs = options.delayMs ?? 0;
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
    return { ok: true, availability: a };
  }

  startVerify(owner: string | null, message: string, ifHidden: IfWindowHidden) {
    const id = this.#nextId++;
    this.calls.push({
      reasonLength: message.length,
      owned: owner !== null,
      ifWindowHidden: ifHidden,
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

function toAnswer(outcome: MockOutcome, owned: boolean): DriverVerify {
  switch (outcome) {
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
