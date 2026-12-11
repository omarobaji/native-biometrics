import { release } from "node:os";
import { type BiometricsClient, Client, createBiometrics } from "./client.js";
import type { Isolation } from "./codes.js";
import type { BiometricErrorJSON } from "./errors.js";
import type { NativeBinarySignature, NativeInfo } from "./native.js";
import type { ClientOptions } from "./options/types.js";

declare const __PACKAGE_VERSION__: string;

/** Diagnostic report for support tickets and packaged builds (X4, D15). Contains no personal data. */
export interface SelfCheckReport {
  package: { name: "native-biometrics"; version: string };
  runtime: {
    platform: string;
    arch: string;
    node: string;
    /** OS version, e.g. "macOS 27 (Darwin 26.0.0)" or "Windows 10.0.26300". */
    osVersion: string;
    electron?: string;
    processType?: string;
  };
  isolation: Isolation;
  /** The client's resolved policy (`client.options`); user-visible text shows only as `"<set>"`. */
  options: ClientOptions;
  binary: {
    loaded: boolean;
    path?: string;
    native?: NativeInfo;
    /**
     * Authenticode signature of the loaded `.node` file (Windows). `signed` only when Windows
     * verifies the signature and chain offline; `unsigned` and `invalid` often explain antivirus
     * blocks. Today every published binary reports `unsigned`.
     */
    binarySignature?: NativeBinarySignature;
    error?: BiometricErrorJSON;
  };
  availability: {
    available: boolean;
    /** When available: the biometric method the OS would offer (`"none"`: only the device password right now). */
    biometryType?: string;
    reason?: string;
    error?: BiometricErrorJSON;
  };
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
    osVersion: osVersion(process.platform, release()),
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
      if (info.binarySignature !== undefined) binary.binarySignature = info.binarySignature;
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
  if (answer.available && answer.biometryType !== undefined)
    availability.biometryType = answer.biometryType;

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

/**
 * A readable OS version. Node reports the kernel version; on macOS that is the
 * Darwin version: Darwin 20 to 24 are macOS 11 to 15, and from Darwin 25 Apple
 * numbers macOS one above the kernel (Darwin 25 = macOS 26).
 */
export function osVersion(platform: string, kernel: string): string {
  if (platform === "darwin") {
    const darwin = Number.parseInt(kernel, 10);
    if (Number.isInteger(darwin) && darwin >= 20) {
      const macos = darwin >= 25 ? darwin + 1 : darwin - 9;
      return `macOS ${macos} (Darwin ${kernel})`;
    }
    return `Darwin ${kernel}`;
  }
  if (platform === "win32") return `Windows ${kernel}`;
  return `${platform} ${kernel}`;
}
