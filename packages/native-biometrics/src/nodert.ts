/**
 * native-biometrics/nodert: the Windows Hello part of NodeRT's
 * `windows.security.credentials.ui` (`UserConsentVerifier` and its two enums)
 * on top of native-biometrics. Prebuilt, no node-gyp, works in Electron.
 *
 * ```js
 * const { UserConsentVerifier, UserConsentVerificationResult } =
 *   require("native-biometrics/nodert"); // was: @nodert-win10-20h1/windows.security.credentials.ui
 * UserConsentVerifier.requestVerificationAsync("Unlock", (err, result) => { ... });
 * ```
 *
 * Numeric values are Microsoft's (and NodeRT's): the enums of
 * `Windows.Security.Credentials.UI`. Only what native-biometrics can answer is
 * mapped; every other outcome reaches the callback as an `Error` (a
 * `BiometricError` with `code`, `why`, `fix`), never as an invented value.
 * See docs/MIGRATING-FROM-NODERT.md.
 */
import { type BiometricsClient, biometrics, type WindowLike } from "./index.js";

/** NodeRT's `UserConsentVerificationResult`, with the same names and numbers. */
export const UserConsentVerificationResult = {
  verified: 0,
  deviceNotPresent: 1,
  notConfiguredForUser: 2,
  disabledByPolicy: 3,
  deviceBusy: 4,
  retriesExhausted: 5,
  canceled: 6,
} as const;
export type UserConsentVerificationResult =
  (typeof UserConsentVerificationResult)[keyof typeof UserConsentVerificationResult];

/** NodeRT's `UserConsentVerifierAvailability`, with the same names and numbers. */
export const UserConsentVerifierAvailability = {
  available: 0,
  deviceNotPresent: 1,
  notConfiguredForUser: 2,
  disabledByPolicy: 3,
  deviceBusy: 4,
} as const;
export type UserConsentVerifierAvailability =
  (typeof UserConsentVerifierAvailability)[keyof typeof UserConsentVerifierAvailability];

/** Codes that have a NodeRT value, for both `verify()` and `isAvailable()`. */
const SHARED = {
  device_not_present: 1,
  not_configured: 2,
  disabled_by_policy: 3,
  device_busy: 4,
} as const;

const VERIFY_VALUES: Readonly<Record<string, UserConsentVerificationResult>> = {
  ...SHARED,
  retries_exhausted: UserConsentVerificationResult.retriesExhausted,
  canceled: UserConsentVerificationResult.canceled,
};

/** Node-style callback, as NodeRT's `*Async` methods take. */
export type Callback<T> = (error: Error | null, result?: T) => void;

/** Same shape as NodeRT's `UserConsentVerifier` (static methods only). */
export interface UserConsentVerifierApi {
  /** NodeRT: `checkAvailabilityAsync(callback)`. */
  checkAvailabilityAsync(callback: Callback<UserConsentVerifierAvailability>): void;
  /** NodeRT: `requestVerificationAsync(message, callback)`. */
  requestVerificationAsync(
    message: string,
    callback: Callback<UserConsentVerificationResult>,
  ): void;
}

export interface CompatOptions {
  /** The client to use. Default: the native-biometrics default client. */
  client?: Pick<BiometricsClient, "isAvailable" | "verify">;
  /**
   * The window that should own the prompt. NodeRT could not do this; without
   * it the prompt is not owned by your app and can open behind it.
   */
  window?: WindowLike;
}

function requireCallback(callback: unknown): asserts callback is (...args: never[]) => void {
  if (typeof callback !== "function") throw new TypeError("callback must be a function");
}

/** Calls `callback` outside the promise chain, so a throwing callback is not swallowed. */
function deliver(run: () => void): void {
  process.nextTick(run);
}

/** A client that rejects (the contract says it never does) still reaches the callback. */
function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Builds a `UserConsentVerifier` over a given client (or window). The default
 * export {@link UserConsentVerifier} is `createUserConsentVerifier()`.
 */
export function createUserConsentVerifier(options: CompatOptions = {}): UserConsentVerifierApi {
  const client = options.client ?? biometrics;
  return {
    checkAvailabilityAsync(callback: Callback<UserConsentVerifierAvailability>): void {
      requireCallback(callback);
      void client.isAvailable().then(
        (availability) => {
          if (availability.available) {
            deliver(() => callback(null, UserConsentVerifierAvailability.available));
            return;
          }
          const value = (SHARED as Record<string, UserConsentVerifierAvailability>)[
            availability.reason
          ];
          // Reasons without a NodeRT value (retries_exhausted, timeout, load failures, ...) are errors.
          deliver(() =>
            value === undefined ? callback(availability.error) : callback(null, value),
          );
        },
        (error: unknown) => deliver(() => callback(toError(error))),
      );
    },
    requestVerificationAsync(
      message: string,
      callback: Callback<UserConsentVerificationResult>,
    ): void {
      requireCallback(callback);
      // An invalid message throws `invalid_argument` here, synchronously, like NodeRT's argument check.
      const pending =
        options.window === undefined
          ? client.verify({ reason: message })
          : client.verify({ reason: message, window: options.window });
      void pending.then(
        (result) => {
          if (result.ok) {
            deliver(() => callback(null, UserConsentVerificationResult.verified));
            return;
          }
          const value = VERIFY_VALUES[result.code];
          // aborted, timeout, already_in_progress, prompt_still_open, window_unavailable, unknown, ...: errors.
          deliver(() => (value === undefined ? callback(result.error) : callback(null, value)));
        },
        (error: unknown) => deliver(() => callback(toError(error))),
      );
    },
  };
}

/** NodeRT's `UserConsentVerifier`, over the default native-biometrics client. Creating it loads nothing. */
export const UserConsentVerifier: UserConsentVerifierApi = createUserConsentVerifier();
