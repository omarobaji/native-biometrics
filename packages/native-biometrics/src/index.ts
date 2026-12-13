/**
 * native-biometrics: Windows Hello (and later Touch ID) for Node.js and Electron.
 *
 * Importing this module never throws and never loads the native binary (P1):
 * the binary loads on the first `isAvailable()` / `verify()` call.
 */
import { type BiometricsClient, createBiometrics } from "./client.js";

export type { Availability, BiometricsClient, BiometryType, VerifyResult } from "./client.js";
export { createBiometrics } from "./client.js";
export type {
  FailureCode,
  HelperReason,
  Isolation,
  LoadReason,
  ResultCode,
  UnavailableReason,
} from "./codes.js";
export { RESULT_CODES } from "./codes.js";
export type { IfWindowHidden } from "./driver.js";
export type {
  BiometricErrorDetails,
  BiometricErrorInit,
  BiometricErrorJSON,
  SubReason,
} from "./errors.js";
export { BiometricError } from "./errors.js";
export type { NativeBinarySignature, NativeInfo } from "./native.js";
export type {
  AvailabilityOptions,
  ClientOptions,
  LockableOption,
  PlatformDefaults,
  Reason,
  UnsupportedOption,
  UnsupportedOptionPolicy,
  VerifyDefaults,
} from "./options/types.js";
export type {
  BiometricsConfig,
  BiometricsLogEvent,
  BiometricsLogger,
  VerifyOptions,
  WindowLike,
} from "./options/validate.js";
export { MAX_REASON_LENGTH } from "./options/validate.js";
export type { SelfCheckReport } from "./self-check.js";
export { selfCheck } from "./self-check.js";
export type {
  LockReason,
  PowerEvents,
  UnlockSession,
  UnlockSessionOptions,
  Unsubscribe,
} from "./session.js";
export { createUnlockSession } from "./session.js";

/** Package name, used in every log line and error message prefix. */
export const PACKAGE_NAME = "native-biometrics" as const;

/** The default client: isolation `"none"`, no logger. Creating it loads nothing. */
export const biometrics: BiometricsClient = createBiometrics();
