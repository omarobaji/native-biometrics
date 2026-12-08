// The client: every policy the README promises, on top of a driver.
import type { FailureCode, Isolation, UnavailableReason } from "./codes.js";
import {
  type Driver,
  type DriverAvailability,
  type DriverVerify,
  InProcessDriver,
  isFailure,
} from "./driver.js";
import type { BiometricError, BiometricErrorDetails, SubReason } from "./errors.js";
import { ProcessDriver, workerSpawner } from "./isolation/process-driver.js";
import { SafeLogger } from "./logger.js";
import {
  errorFor,
  errorFromJSON,
  type OsCode,
  osError,
  unsupportedOptionError,
} from "./make-error.js";
import type { NativeError, NativePolicy, NativeVerifyResult } from "./native.js";
import {
  checkConfigConsistency,
  clientOptionsView,
  resolveAvailabilityOptions,
  resolveVerifyOptions,
  unsupportedOptions,
} from "./options/resolve.js";
import type { AvailabilityOptions, ClientOptions, UnsupportedOption } from "./options/types.js";
import {
  type BiometricsConfig,
  type NormalizedConfig,
  type NormalizedVerifyOptions,
  normalizeConfig,
  reasonLength,
  toOwnerHandle,
  type VerifyOptions,
} from "./options/validate.js";

/** Result of `isAvailable()`. Never throws. */
export type Availability =
  | {
      available: true;
      platform: NodeJS.Platform;
      /**
       * The biometric method the OS would offer: `"touch_id"`, `"windows_hello"`,
       * or `"none"` when only the device password is usable right now (macOS:
       * Touch ID locked or the lid closed, with `allowDevicePassword: true`).
       * Missing when the binary did not say (mock driver, older binary).
       */
      biometryType?: BiometryType;
      /** `false` where the OS can't restrict a prompt to biometrics (Windows Hello always offers the PIN). */
      biometricsOnly?: boolean;
    }
  | { available: false; reason: UnavailableReason; error: BiometricError };

/** The biometric method behind `isAvailable()`. */
export type BiometryType = "touch_id" | "windows_hello" | "none";

/** Result of `verify()`. Only invalid arguments throw. */
export type VerifyResult = { ok: true } | { ok: false; code: FailureCode; error: BiometricError };

export interface BiometricsClient {
  /** Where native code runs for this client. */
  readonly isolation: Isolation;
  /** The resolved configuration for this platform, frozen; user-visible text shows only as `"<set>"`. */
  readonly options: ClientOptions;
  /**
   * Can this machine show a prompt right now, with the client's policy (or the
   * `allowDevicePassword` given here)? Throws `invalid_argument` synchronously only
   * for invalid or locked options; every other outcome resolves.
   */
  isAvailable(options?: AvailabilityOptions): Promise<Availability>;
  /**
   * Shows the OS prompt. Options come from the client's layers (`defaults`,
   * `platforms`) and this call. Throws `invalid_argument` synchronously for bad or
   * locked options; everything else resolves.
   */
  verify(options?: VerifyOptions): Promise<VerifyResult>;
  /** Cancels an open prompt (resolves `aborted`) and stops the helper process, e.g. before an auto-update. Never throws. */
  shutdown(): Promise<void>;
  /** Retries loading the native binary after `native_load_failed` / `helper_failed`. Never throws. */
  reload(): Promise<void>;
}

/** How long `isAvailable()` waits for the OS before answering `timeout`. */
export const AVAILABILITY_TIMEOUT_MS = 10_000;
/** `reason` longer than this (up to `MAX_REASON_LENGTH`, which throws) is logged as a warning: the dialog grows with the text (DEVICE-TESTING E13). */
export const LONG_REASON_WARNING = 200;

export type DriverFactory = (config: NormalizedConfig, logger: SafeLogger) => Driver;

const defaultDriverFactory: DriverFactory = (config, logger) => {
  if (config.isolation === "process") return new ProcessDriver(config, logger);
  if (config.isolation === "worker") return new ProcessDriver(config, logger, workerSpawner);
  return new InProcessDriver();
};

/** Creates a client with its own isolation mode and logger. Throws only for invalid config. */
export function createBiometrics(config?: BiometricsConfig): BiometricsClient {
  const normalized = normalizeConfig(config);
  checkConfigConsistency(normalized);
  return new Client(normalized, defaultDriverFactory);
}

interface InFlight {
  driverId: number;
  settle: (result: VerifyResult) => void;
}

export class Client implements BiometricsClient {
  readonly isolation: Isolation;
  readonly options: ClientOptions;
  readonly #config: NormalizedConfig;
  readonly #platform: string;
  readonly #logger: SafeLogger;
  readonly #factory: DriverFactory;
  #driver: Driver | undefined;
  #inFlight: InFlight | undefined;

  /** `platform` is injectable for tests (`createMockBiometrics({ platform })`); default `process.platform`. */
  constructor(
    config: NormalizedConfig,
    factory: DriverFactory,
    platform: string = process.platform,
  ) {
    this.isolation = config.isolation;
    this.#config = config;
    this.#platform = platform;
    this.options = clientOptionsView(config, platform);
    this.#logger = new SafeLogger(config.logger);
    this.#factory = factory;
  }

  /** The driver, created on first use: importing or creating a client loads nothing (P1). */
  driver(): Driver {
    this.#driver ??= this.#factory(this.#config, this.#logger);
    return this.#driver;
  }

  get logger(): SafeLogger {
    return this.#logger;
  }

  isAvailable(options?: AvailabilityOptions): Promise<Availability> {
    // Synchronous on purpose: invalid or locked options throw here, not as a rejection.
    const policy = resolveAvailabilityOptions(this.#config, this.#platform, options);
    return this.#isAvailable(policy);
  }

  async #isAvailable(policy: { allowDevicePassword: boolean }): Promise<Availability> {
    const started = Date.now();
    let result: Availability;
    const refused = this.#refusedOption(policy);
    if (refused !== undefined) {
      result = {
        available: false,
        reason: "unsupported_platform",
        error: unsupportedOptionError(refused, this.isolation),
      };
      this.#logAvailability(result);
      return result;
    }
    try {
      const answer = await withTimeout(
        this.driver().availability({ allowDevicePassword: policy.allowDevicePassword }),
        AVAILABILITY_TIMEOUT_MS,
      );
      result =
        answer === "timeout"
          ? {
              available: false,
              reason: "timeout",
              error: errorFor("timeout", {
                isolation: this.isolation,
                platform: this.#platform,
                values: { timeoutMs: AVAILABILITY_TIMEOUT_MS },
                details: { durationMs: Date.now() - started },
              }),
            }
          : this.#mapAvailability(answer);
    } catch (error) {
      result = {
        available: false,
        reason: "unknown",
        error: osError(undefined, String(error), this.isolation),
      };
    }
    this.#logAvailability(result);
    return result;
  }

  #logAvailability(result: Availability): void {
    if (result.available) {
      this.#logger.info({ event: "availability", available: true, isolation: this.isolation });
    } else {
      this.#logger.info({
        event: "availability",
        available: false,
        reason: result.reason,
        isolation: this.isolation,
        error: result.error.toJSON(),
      });
    }
  }

  /**
   * An option this OS cannot honour, when the client says "fail" (default); with
   * "warn" it is logged and the prompt goes ahead (decision 0022, D-M2/D-M9).
   */
  #refusedOption(resolved: { allowDevicePassword: boolean }): UnsupportedOption | undefined {
    const [option] = unsupportedOptions(this.#platform, resolved);
    if (option === undefined) return undefined;
    if ((this.#config.onUnsupportedOption ?? "fail") === "fail") return option;
    this.#logger.warn({
      event: "option.unsupported",
      option,
      platform: this.#platform,
      message:
        'This platform cannot enforce biometrics only; the prompt still offers the PIN (onUnsupportedOption: "warn").',
    });
    return undefined;
  }

  verify(options?: VerifyOptions): Promise<VerifyResult> {
    // Synchronous on purpose: invalid arguments throw here, not as a rejection.
    const normalized = resolveVerifyOptions(this.#config, this.#platform, options ?? {});
    const owner = toOwnerHandle(normalized.window);
    return this.#verify(normalized, owner);
  }

  async #verify(
    options: NormalizedVerifyOptions,
    owner: ReturnType<typeof toOwnerHandle>,
  ): Promise<VerifyResult> {
    if (this.#inFlight !== undefined) {
      return this.#fail("already_in_progress", {});
    }
    if (options.signal?.aborted) {
      return this.#fail("aborted", {});
    }
    const refused = this.#refusedOption(options);
    if (refused !== undefined) {
      const result: VerifyResult = {
        ok: false,
        code: "unsupported_platform",
        error: unsupportedOptionError(refused, this.isolation),
      };
      this.#logger.info({
        event: "prompt.end",
        code: "unsupported_platform",
        durationMs: 0,
        isolation: this.isolation,
      });
      return result;
    }
    if (this.#platform !== "darwin") {
      // Button titles exist only in the macOS dialog.
      for (const option of ["fallbackTitle", "cancelTitle"] as const) {
        if (options[option] !== undefined) {
          this.#logger.debug({ event: "option.ignored", option, platform: this.#platform });
        }
      }
    }
    if (!owner.ok) {
      return this.#fail("window_unavailable", { details: { windowProblem: owner.problem } });
    }
    if (owner.handle === null) {
      this.#logger.warn({
        event: "prompt.unowned",
        message: "No window passed: the dialog is not owned by your app and may open behind it.",
      });
    }
    const reasonChars = reasonLength(options.reason);
    if (reasonChars > LONG_REASON_WARNING) {
      this.#logger.warn({ event: "prompt.long_reason", length: reasonChars });
    }
    if (options.focusAssist) {
      this.#logger.warn({
        event: "focus_assist.unavailable",
        message: "focusAssist arrives in v0.2; ignored.",
      });
    }

    const started = Date.now();
    const driver = this.driver();
    const { id, result } = driver.startVerify(
      owner.handle,
      options.reason,
      options.ifWindowHidden,
      nativePolicy(options, this.#platform),
    );
    this.#logger.info({
      event: "prompt.start",
      owned: owner.handle !== null,
      timeoutMs: options.timeoutMs,
      ifWindowHidden: options.ifWindowHidden,
      isolation: this.isolation,
    });

    return new Promise<VerifyResult>((resolve) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        if (this.#inFlight === inFlight) this.#inFlight = undefined;
      };
      const settle = (value: VerifyResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        const durationMs = Date.now() - started;
        this.#logger.info({
          event: "prompt.end",
          code: value.ok ? "verified" : value.code,
          durationMs,
          isolation: this.isolation,
        });
        resolve(value);
      };
      const inFlight: InFlight = { driverId: id, settle };
      this.#inFlight = inFlight;

      // No timeout unless asked for: Windows cannot close its dialog for us (decision 0018).
      const { timeoutMs } = options;
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              driver.cancel(id);
              settle(
                this.#failure("timeout", {
                  values: { timeoutMs },
                  details: { durationMs: Date.now() - started },
                }),
              );
            }, timeoutMs);
      const onAbort = () => {
        driver.cancel(id);
        settle(this.#failure("aborted", { details: { durationMs: Date.now() - started } }));
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });

      result.then(
        (answer) => {
          if (settled) {
            // Timeout/abort already answered; the OS replied late (R6, PLAN.md E5).
            const lateCode = isFailure(answer)
              ? answer.failure.code
              : answer.ok
                ? answer.outcome
                : answer.error?.kind;
            if (lateCode !== "canceled") {
              this.#logger.debug({ event: "prompt.late_reply", code: lateCode });
            }
            return;
          }
          settle(this.#mapVerify(answer, Date.now() - started, owner.handle !== null));
        },
        (error: unknown) => {
          // Drivers never reject; this is a safety net.
          settle({
            ok: false,
            code: "unknown",
            error: osError(undefined, String(error), this.isolation),
          });
        },
      );
    });
  }

  async shutdown(): Promise<void> {
    const inFlight = this.#inFlight;
    if (inFlight !== undefined) {
      this.#driver?.cancel(inFlight.driverId);
      inFlight.settle(this.#failure("aborted", {}));
    }
    try {
      await this.#driver?.shutdown();
    } catch {
      // Never throws (README).
    }
    this.#logger.info({ event: "shutdown", isolation: this.isolation });
  }

  async reload(): Promise<void> {
    const driver = this.#driver;
    if (driver instanceof InProcessDriver) driver.reset();
    else if (driver !== undefined) {
      try {
        await driver.shutdown();
      } catch {
        // ignore
      }
      this.#driver = undefined;
    }
    this.#logger.info({ event: "reload", isolation: this.isolation });
  }

  // -------------------------------------------------------------------------

  #failure(
    code: Exclude<FailureCode, "native_load_failed" | "helper_failed">,
    options: Parameters<typeof errorFor>[1],
  ): VerifyResult {
    return {
      ok: false,
      code,
      error: errorFor(code, {
        isolation: this.isolation,
        platform: this.#platform,
        ...options,
      }),
    };
  }

  #fail(
    code: Exclude<FailureCode, "native_load_failed" | "helper_failed">,
    options: Parameters<typeof errorFor>[1],
  ) {
    const result = this.#failure(code, options);
    this.#logger.info({ event: "prompt.end", code, durationMs: 0, isolation: this.isolation });
    return Promise.resolve(result);
  }

  #mapAvailability(answer: DriverAvailability): Availability {
    if ("failure" in answer) {
      const error = errorFromJSON(answer.failure);
      return { available: false, reason: asUnavailableReason(error.code), error };
    }
    if (answer.ok && answer.availability !== undefined) {
      if (answer.availability === "available") {
        const available: Availability = { available: true, platform: process.platform };
        const biometry = asBiometryType(answer.biometryType);
        if (biometry !== undefined) available.biometryType = biometry;
        if (answer.biometricsOnlySupported !== undefined)
          available.biometricsOnly = answer.biometricsOnlySupported;
        return available;
      }
      const subReason = asSubReason(answer.subReason);
      const macDetails = subReason === undefined ? {} : { subReason };
      // macOS, biometrics only: Touch ID is locked until the Mac password is used.
      if (answer.lockedOut === true) {
        return {
          available: false,
          reason: "retries_exhausted",
          error: errorFor("retries_exhausted", {
            isolation: this.isolation,
            platform: this.#platform,
            details: { lockedOut: true, ...macDetails },
          }),
        };
      }
      const reason = asUnavailableReason(answer.availability);
      if (reason === "unknown") {
        return {
          available: false,
          reason,
          error: osError(
            undefined,
            `unexpected availability "${answer.availability}"`,
            this.isolation,
          ),
        };
      }
      return {
        available: false,
        reason,
        error: errorFor(
          reason as Exclude<UnavailableReason, "native_load_failed" | "helper_failed">,
          { isolation: this.isolation, platform: this.#platform, details: macDetails },
        ),
      };
    }
    const nativeError = answer.error;
    if (nativeError?.kind === "unsupported") {
      return {
        available: false,
        reason: "unsupported_platform",
        error: errorFor("unsupported_platform", {
          isolation: this.isolation,
          platform: this.#platform,
        }),
      };
    }
    return {
      available: false,
      reason: "unknown",
      error: osError(
        osCodeOf(nativeError),
        nativeError?.osMessage ?? nativeError?.detail,
        this.isolation,
      ),
    };
  }

  #mapVerify(answer: DriverVerify, durationMs: number, windowGiven: boolean): VerifyResult {
    if (isFailure(answer)) {
      const error = errorFromJSON({
        ...answer.failure,
        details: { ...answer.failure.details, durationMs },
      });
      return { ok: false, code: error.code as FailureCode, error };
    }
    return mapNativeVerify(
      answer,
      this.isolation,
      durationMs,
      this.#logger,
      windowGiven,
      this.#platform,
    );
  }
}

export function mapNativeVerify(
  answer: NativeVerifyResult,
  isolation: Isolation,
  durationMs: number,
  logger: SafeLogger,
  windowGiven = false,
  platform: string = process.platform,
): VerifyResult {
  if (answer.ok) {
    if (answer.owned === false && windowGiven && platform === "darwin") {
      // macOS has no owner-window parameter: the system places the dialog,
      // centred on screen (spike S2.1). Expected, so not a warning.
      logger.debug({ event: "prompt.system_placed" });
    } else if (answer.owned === false && windowGiven) {
      logger.warn({
        event: "prompt.owner_ignored",
        message:
          'The dialog was shown without its owner window: owning it needs Windows 11 (build 22000+), or ifWindowHidden is "unowned".',
      });
    }
    if (answer.windowRestored === true) logger.info({ event: "window.restored" });
    if (answer.ownerInBackground === true) {
      logger.warn({
        event: "prompt.behind",
        message:
          "Your window was not in the foreground, and Windows does not let a background app take focus: the dialog opened behind the active window and the taskbar button is highlighted. Prompt while the user is in your app (isWindowReadyForPrompt).",
      });
    }
    if (answer.outcome === "verified") return { ok: true };
    const code = OUTCOME_CODES.get(answer.outcome ?? "");
    if (code !== undefined) {
      return {
        ok: false,
        code,
        error: errorFor(code, {
          isolation,
          platform,
          details: { durationMs, ...outcomeDetails(answer, platform) },
        }),
      };
    }
    return {
      ok: false,
      code: "unknown",
      error: osError(undefined, `unexpected outcome "${answer.outcome}"`, isolation),
    };
  }
  const error = answer.error;
  switch (error?.kind) {
    case "window_unavailable":
      return {
        ok: false,
        code: "window_unavailable",
        error: errorFor("window_unavailable", {
          isolation,
          platform,
          details: {
            durationMs,
            ...(error.windowProblem === undefined ? {} : { windowProblem: error.windowProblem }),
          },
        }),
      };
    case "unsupported":
      return {
        ok: false,
        code: "unsupported_platform",
        error: errorFor("unsupported_platform", { isolation, platform }),
      };
    case "canceled":
      // Only our own cancel produces this, and timeout/abort answer first; kept as a safety net.
      return {
        ok: false,
        code: "aborted",
        error: errorFor("aborted", { isolation, platform, details: { durationMs } }),
      };
    default: {
      const unknown = osError(osCodeOf(error), error?.osMessage ?? error?.detail, isolation);
      unknown.details.durationMs = durationMs;
      return { ok: false, code: "unknown", error: unknown };
    }
  }
}

const OUTCOME_CODES: ReadonlyMap<
  string,
  Exclude<FailureCode, "native_load_failed" | "helper_failed">
> = new Map([
  ["canceled", "canceled"],
  ["retries_exhausted", "retries_exhausted"],
  ["device_busy", "device_busy"],
  ["not_configured", "not_configured"],
  ["disabled_by_policy", "disabled_by_policy"],
  ["device_not_present", "device_not_present"],
  ["prompt_still_open", "prompt_still_open"],
] as const);

const UNAVAILABLE_REASONS: ReadonlySet<string> = new Set<UnavailableReason>([
  "not_configured",
  "disabled_by_policy",
  "device_not_present",
  "device_busy",
  "retries_exhausted",
  "unsupported_platform",
  "native_load_failed",
  "helper_failed",
  "unknown",
  "timeout",
]);

/** The macOS details of an outcome (all absent on Windows). */
function outcomeDetails(
  answer: NativeVerifyResult,
  platform: string,
): Partial<BiometricErrorDetails> {
  const details: Partial<BiometricErrorDetails> = {};
  const subReason = asSubReason(answer.subReason);
  if (subReason !== undefined) details.subReason = subReason;
  if (answer.userFallback === true) details.userFallback = true;
  // The binding flags only a system cancel; on macOS every other cancel is the user's.
  if (answer.canceledBySystem === true) details.canceledBy = "system";
  else if (answer.outcome === "canceled" && platform === "darwin") details.canceledBy = "user";
  if (answer.lockedOut !== undefined) details.lockedOut = answer.lockedOut;
  return details;
}

/** The OS code of a native error: an HRESULT on Windows, code and domain on macOS. */
function osCodeOf(error: NativeError | undefined): OsCode | undefined {
  if (error === undefined) return undefined;
  if (error.osDomain !== undefined && error.osCode !== undefined)
    return { code: error.osCode, domain: error.osDomain };
  return error.hresult ?? error.osCode;
}

const SUB_REASONS: ReadonlySet<string> = new Set<SubReason>([
  "no_fingerprints",
  "no_password",
  "keyboard_not_paired",
  "keyboard_disconnected",
  "no_ui",
]);

function asSubReason(value: string | undefined): SubReason | undefined {
  return value !== undefined && SUB_REASONS.has(value) ? (value as SubReason) : undefined;
}

function asBiometryType(value: string | undefined): BiometryType | undefined {
  return value === "touch_id" || value === "windows_hello" || value === "none" ? value : undefined;
}

function asUnavailableReason(value: string): UnavailableReason {
  return UNAVAILABLE_REASONS.has(value) ? (value as UnavailableReason) : "unknown";
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The policy the native call receives. Button titles exist only in the macOS
 * dialog, so other platforms get just `allowDevicePassword` (the client has
 * already refused or warned about it where the OS can't honour it).
 */
export function nativePolicy(options: NormalizedVerifyOptions, platform: string): NativePolicy {
  const policy: NativePolicy = { allowDevicePassword: options.allowDevicePassword };
  if (platform === "darwin") {
    if (options.fallbackTitle !== undefined) policy.fallbackTitle = options.fallbackTitle;
    if (options.cancelTitle !== undefined) policy.cancelTitle = options.cancelTitle;
  }
  return policy;
}
