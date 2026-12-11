/**
 * native-biometrics/experimental: key-bound mode. May change in any release.
 *
 * A protected key is a 32-byte secret the OS releases only after its prompt
 * succeeds, so an app can encrypt data with it instead of trusting a yes/no
 * answer. Windows only for now; elsewhere calls answer `unsupported_platform`.
 *
 * The key can be lost for good (Windows Hello reset, TPM cleared, new PC): never
 * make it the only way to the user's data. See docs/rfcs/key-bound-mode.md.
 */
import { InProcessDriver } from "./driver.js";
import {
  createProtectedKeysWith,
  type ProtectedKeys,
  type ProtectedKeysConfig,
} from "./protected-keys.js";

export type { KeyFailureCode } from "./codes.js";
export type { IfWindowHidden } from "./driver.js";
export type { BiometricError } from "./errors.js";
export type { Reason } from "./options/types.js";
export type { BiometricsLogEvent, BiometricsLogger, WindowLike } from "./options/validate.js";
export type {
  KeyFailure,
  ProtectedKeyPromptOptions,
  ProtectedKeys,
  ProtectedKeysConfig,
} from "./protected-keys.js";

/** Creates a protected-key client. Loads nothing. Throws only for invalid config. */
export function createProtectedKeys(config: ProtectedKeysConfig): ProtectedKeys {
  return createProtectedKeysWith(config, new InProcessDriver());
}
