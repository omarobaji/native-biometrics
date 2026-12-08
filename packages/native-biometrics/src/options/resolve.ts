// Resolution of the option layers (decision 0022, D-M10; feature 0004):
// built-in → createBiometrics({ defaults }) → platforms[platform] → the call.
// A locked option keeps the value of the app's layers (or the built-in one);
// a call that passes a different value throws `invalid_argument`.
import { invalidArgument } from "../make-error.js";
import type {
  AvailabilityOptions,
  ClientOptions,
  LockableOption,
  Reason,
  UnsupportedOption,
} from "./types.js";
import {
  describe,
  type NormalizedConfig,
  type NormalizedVerifyOptions,
  type VerifyLayer,
  validateCallOptions,
} from "./validate.js";

/** Built-in defaults (layer 1). `reason` has none: it is required somewhere. */
const BUILT_IN = {
  allowDevicePassword: true,
  timeoutMs: undefined,
  ifWindowHidden: "restore",
  focusAssist: false,
} as const;

/**
 * Platforms where the OS can restrict the prompt to biometrics
 * (`allowDevicePassword: false`). Windows Hello always offers the PIN.
 * MAC-020 replaces this table with the native report (`biometricsOnlySupported`).
 */
const BIOMETRICS_ONLY_SUPPORTED: Readonly<Record<string, boolean>> = { darwin: true };

/** The empty configuration: built-in defaults only. */
const NO_LAYERS: NormalizedConfig = {
  isolation: "none",
  logger: undefined,
  helperStartupTimeoutMs: 5_000,
};

function platformLayer(config: NormalizedConfig, platform: string): VerifyLayer | undefined {
  switch (platform) {
    case "win32":
      return config.platforms?.win32;
    case "darwin":
      return config.platforms?.darwin;
    case "linux":
      return config.platforms?.linux;
    default:
      return undefined;
  }
}

/** The app's layers for `platform`: `defaults`, then `platforms[platform]` on top. */
export function appLayer(config: NormalizedConfig, platform: string): VerifyLayer {
  return { ...config.defaults, ...platformLayer(config, platform) };
}

/** The reason text for `platform`: its own entry if set, otherwise `default`. */
export function resolveReason(reason: Reason, platform: string): string {
  if (typeof reason === "string") return reason;
  if (platform === "darwin") return reason.macos ?? reason.default;
  if (platform === "win32") return reason.windows ?? reason.default;
  return reason.default;
}

function lockedMessage(name: LockableOption): string {
  return `"${name}" is locked by the app's configuration.`;
}

/** Throws when a call changes a locked option. Passing the same value is allowed. */
function checkLocks(
  config: NormalizedConfig,
  platform: string,
  app: VerifyLayer,
  call: Partial<Record<LockableOption, unknown>>,
): void {
  for (const name of config.lock ?? []) {
    const given = call[name];
    if (given === undefined) continue;
    if (name === "reason") {
      const locked = app.reason;
      if (
        locked === undefined ||
        resolveReason(given as Reason, platform) !== resolveReason(locked, platform)
      ) {
        throw invalidArgument(lockedMessage(name));
      }
      continue;
    }
    const locked = name in app ? app[name] : BUILT_IN[name];
    if (given !== locked) throw invalidArgument(lockedMessage(name));
  }
}

/**
 * Resolves a `verify()` call against the client's layers for `platform`.
 * Throws `invalid_argument` for invalid options, a changed locked option, or no reason at all.
 */
export function resolveVerifyOptions(
  config: NormalizedConfig,
  platform: string,
  options: unknown,
): NormalizedVerifyOptions {
  const call = validateCallOptions(options);
  const app = appLayer(config, platform);
  checkLocks(config, platform, app, call);
  const reason = call.reason ?? app.reason;
  if (reason === undefined) {
    throw invalidArgument(
      `"reason" must be a non-empty string, got ${describe(call.reason)}. Pass it to verify(), or set it once with createBiometrics({ defaults: { reason } }).`,
    );
  }
  return {
    reason: resolveReason(reason, platform),
    window: call.window,
    timeoutMs: call.timeoutMs ?? app.timeoutMs,
    signal: call.signal,
    ifWindowHidden: call.ifWindowHidden ?? app.ifWindowHidden ?? BUILT_IN.ifWindowHidden,
    focusAssist: call.focusAssist ?? app.focusAssist ?? BUILT_IN.focusAssist,
    allowDevicePassword:
      call.allowDevicePassword ?? app.allowDevicePassword ?? BUILT_IN.allowDevicePassword,
    fallbackTitle: call.fallbackTitle ?? app.fallbackTitle,
    cancelTitle: call.cancelTitle ?? app.cancelTitle,
  };
}

/** `verify()` options for a client without layers (built-in defaults only). */
export function normalizeVerifyOptions(options: unknown): NormalizedVerifyOptions {
  return resolveVerifyOptions(NO_LAYERS, process.platform, options);
}

/** Resolves `isAvailable(options)`. Throws `invalid_argument` for invalid or locked values. */
export function resolveAvailabilityOptions(
  config: NormalizedConfig,
  platform: string,
  options: unknown,
): { allowDevicePassword: boolean } {
  const app = appLayer(config, platform);
  if (options !== undefined) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
      throw invalidArgument(
        `isAvailable() takes nothing or { allowDevicePassword }, got ${describe(options)}.`,
      );
    }
    const { allowDevicePassword, ...rest } = options as AvailabilityOptions &
      Record<string, unknown>;
    const unknownKey = Object.keys(rest)[0];
    if (unknownKey !== undefined) {
      throw invalidArgument(`isAvailable() only takes "allowDevicePassword", got "${unknownKey}".`);
    }
    if (allowDevicePassword !== undefined) {
      if (typeof allowDevicePassword !== "boolean") {
        throw invalidArgument(
          `"allowDevicePassword" must be a boolean, got ${describe(allowDevicePassword)}.`,
        );
      }
      checkLocks(config, platform, app, { allowDevicePassword });
      return { allowDevicePassword };
    }
  }
  return { allowDevicePassword: app.allowDevicePassword ?? BUILT_IN.allowDevicePassword };
}

/** Options this platform cannot honour with the resolved values. */
export function unsupportedOptions(
  platform: string,
  resolved: { allowDevicePassword: boolean },
): UnsupportedOption[] {
  if (!resolved.allowDevicePassword && BIOMETRICS_ONLY_SUPPORTED[platform] !== true) {
    return ["allowDevicePassword"];
  }
  return [];
}

/** Throws at createBiometrics() when the layers contradict the locks. */
export function checkConfigConsistency(config: NormalizedConfig): void {
  if (!config.lock?.includes("reason")) return;
  const layers = [config.defaults, ...Object.values(config.platforms ?? {})];
  if (!layers.some((layer) => layer?.reason !== undefined)) {
    throw invalidArgument(
      '"reason" is locked, but no reason is set in "defaults" or "platforms": every verify() would fail. Set defaults.reason, or remove "reason" from "lock".',
    );
  }
}

/** The frozen, resolved view of a client's configuration for `platform` (`client.options`). */
export function clientOptionsView(
  config: NormalizedConfig,
  platform: string,
): Readonly<ClientOptions> {
  const app = appLayer(config, platform);
  const allowDevicePassword = app.allowDevicePassword ?? BUILT_IN.allowDevicePassword;
  return Object.freeze({
    platform,
    reason: app.reason === undefined ? "<missing>" : "<set>",
    allowDevicePassword,
    timeoutMs: app.timeoutMs,
    ifWindowHidden: app.ifWindowHidden ?? BUILT_IN.ifWindowHidden,
    focusAssist: app.focusAssist ?? BUILT_IN.focusAssist,
    fallbackTitle: app.fallbackTitle === undefined ? undefined : "<set>",
    cancelTitle: app.cancelTitle === undefined ? undefined : "<set>",
    lock: Object.freeze([...(config.lock ?? [])]),
    onUnsupportedOption: config.onUnsupportedOption ?? "fail",
    unsupported: Object.freeze(unsupportedOptions(platform, { allowDevicePassword })),
  } as const);
}
