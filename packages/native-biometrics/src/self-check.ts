import { type BiometricsClient, Client, createBiometrics } from "./client.js";
import type { Isolation } from "./codes.js";
import type { BiometricErrorJSON } from "./errors.js";
import type { NativeInfo } from "./native.js";
import type { ClientOptions } from "./options/types.js";

declare const __PACKAGE_VERSION__: string;

/** Diagnostic report for support tickets and packaged builds (X4, D15). Contains no personal data. */
export interface SelfCheckReport {
  package: { name: "native-biometrics"; version: string };
  runtime: {
    platform: string;
    arch: string;
    node: string;
    electron?: string;
    processType?: string;
  };
  isolation: Isolation;
  /** The client's resolved policy (`client.options`); user-visible text shows only as `"<set>"`. */
  options: ClientOptions;
  binary: { loaded: boolean; path?: string; native?: NativeInfo; error?: BiometricErrorJSON };
  availability: { available: boolean; reason?: string; error?: BiometricErrorJSON };
  createdAt: string;
}

/** Loads the binary (through `client`, default: a fresh in-process client) and reports what happened. Never throws. */
export async function selfCheck(
  options: { client?: BiometricsClient } = {},
): Promise<SelfCheckReport> {
  const client = options.client ?? createBiometrics();
  const runtime: SelfCheckReport["runtime"] = {
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node,
  };
  if (process.versions["electron"] !== undefined) runtime.electron = process.versions["electron"];
  const processType = (process as { type?: string }).type;
  if (processType !== undefined) runtime.processType = processType;

  let binary: SelfCheckReport["binary"] = { loaded: false };
  if (client instanceof Client) {
    try {
      const info = await client.driver().info();
      binary = { loaded: info.loaded };
      if (info.binaryPath !== undefined) binary.path = info.binaryPath;
      if (info.native !== undefined) binary.native = info.native;
      if (info.failure !== undefined) binary.error = info.failure;
    } catch (error) {
      binary = {
        loaded: false,
        error: {
          name: "BiometricError",
          code: "unknown",
          message: String(error),
          why: "",
          fix: "",
          docsUrl: "",
          details: { platform: process.platform, arch: process.arch },
        },
      };
    }
  }

  const answer = await client.isAvailable();
  const availability: SelfCheckReport["availability"] = answer.available
    ? { available: true }
    : { available: false, reason: answer.reason, error: answer.error.toJSON() };

  return {
    package: {
      name: "native-biometrics",
      version: typeof __PACKAGE_VERSION__ === "string" ? __PACKAGE_VERSION__ : "unknown",
    },
    runtime,
    isolation: client.isolation,
    options: client.options,
    binary,
    availability,
    createdAt: new Date().toISOString(),
  };
}
