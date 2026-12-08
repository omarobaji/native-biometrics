import type { BiometricsLogEvent, BiometricsLogger } from "./options/validate.js";

type Level = "debug" | "info" | "warn" | "error";

/**
 * Wraps the app's logger so a throwing logger can never break a verification,
 * and adds a debug sink when NATIVE_BIOMETRICS_DEBUG=1 and no logger is given (X13).
 * The `reason` text is never passed here (X12).
 */
export class SafeLogger {
  readonly #target: BiometricsLogger | undefined;
  readonly #debugToStderr: boolean;

  constructor(target: BiometricsLogger | undefined) {
    this.#target = target;
    this.#debugToStderr = target === undefined && process.env["NATIVE_BIOMETRICS_DEBUG"] === "1";
  }

  log(level: Level, event: BiometricsLogEvent): void {
    if (this.#target !== undefined) {
      try {
        this.#target[level](event);
      } catch {
        // The app's logger failed; logging is best effort.
      }
      return;
    }
    if (this.#debugToStderr) {
      try {
        process.stderr.write(`[native-biometrics] ${level} ${JSON.stringify(event)}\n`);
      } catch {
        // stderr closed; ignore.
      }
    }
  }

  debug(event: BiometricsLogEvent): void {
    this.log("debug", event);
  }
  info(event: BiometricsLogEvent): void {
    this.log("info", event);
  }
  warn(event: BiometricsLogEvent): void {
    this.log("warn", event);
  }
  error(event: BiometricsLogEvent): void {
    this.log("error", event);
  }
}
