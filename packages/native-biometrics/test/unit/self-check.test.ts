// selfCheck(): the support-ticket report. Never throws, contains no personal data (X4, D15).
import { describe, expect, it } from "vitest";
import { Client } from "../../src/client.js";
import type { Driver } from "../../src/driver.js";
import { biometrics, PACKAGE_NAME } from "../../src/index.js";
import { SUPPORTED_TARGETS } from "../../src/loader/index.js";
import { normalizeConfig } from "../../src/options/validate.js";
import { osVersion, selfCheck } from "../../src/self-check.js";
import { createMockBiometrics } from "../../src/testing.js";

/** True where this package has a binary (Windows, macOS): the real client may load it. */
const supportedHost = SUPPORTED_TARGETS[`${process.platform}-${process.arch}`] !== undefined;

describe("selfCheck", () => {
  it("reports runtime, isolation and availability for an available client", async () => {
    // Acting as a platform with no biometry facts keeps the report identical on every CI host.
    const report = await selfCheck({ client: createMockBiometrics({ platform: "linux" }) });
    expect(report.package.name).toBe("native-biometrics");
    expect(typeof report.package.version).toBe("string");
    expect(report.runtime).toMatchObject({
      platform: process.platform,
      arch: process.arch,
      node: process.versions.node,
    });
    expect(report.isolation).toBe("none");
    expect(report.options).toMatchObject({
      allowDevicePassword: true,
      onUnsupportedOption: "fail",
    });
    expect(report.binary).toMatchObject({ loaded: true, path: "(mock)" });
    expect(report.availability).toEqual({ available: true });
    expect(Number.isNaN(Date.parse(report.createdAt))).toBe(false);
  });

  it("reports the reason and a full error when biometrics are unavailable", async () => {
    const report = await selfCheck({
      client: createMockBiometrics({ availability: "not_configured" }),
    });
    expect(report.availability.available).toBe(false);
    expect(report.availability.reason).toBe("not_configured");
    expect(report.availability.error?.code).toBe("not_configured");
  });

  it("reports unavailable with the load failure when the binary cannot load", async () => {
    const report = await selfCheck({
      client: createMockBiometrics({ availability: "native_load_failed" }),
    });
    expect(report.availability.available).toBe(false);
    expect(report.availability.reason).toBe("native_load_failed");
    expect(report.availability.error?.code).toBe("native_load_failed");
  });

  it("uses a fresh default client when none is given, and never throws on this platform", async () => {
    const report = await selfCheck();
    expect(report.isolation).toBe("none");
    expect(typeof report.availability.available).toBe("boolean");
    if (!supportedHost) {
      // No binary exists for this host: the report says so instead of throwing.
      expect(report.availability.available).toBe(false);
      expect(report.binary.loaded).toBe(false);
      expect(report.binary.error).toBeDefined();
    }
  });

  it("adds the Electron fields only when running under Electron", async () => {
    const electron = process.versions as Record<string, string | undefined>;
    const proc = process as { type?: string };
    electron["electron"] = "99.0.0";
    proc.type = "browser";
    try {
      const report = await selfCheck({ client: createMockBiometrics() });
      expect(report.runtime.electron).toBe("99.0.0");
      expect(report.runtime.processType).toBe("browser");
    } finally {
      delete electron["electron"];
      delete proc.type;
    }
  });

  it("survives a driver whose info() throws", async () => {
    const driver = {
      info: async (): Promise<never> => {
        throw new Error("info exploded");
      },
    } as unknown as Driver;
    const client = new Client(normalizeConfig({ isolation: "none" }), () => driver);
    const report = await selfCheck({ client });
    expect(report.binary.loaded).toBe(false);
    expect(report.binary.error?.message).toContain("info exploded");
  });

  it("works with a client that is not a Client instance (no binary details)", async () => {
    const base = createMockBiometrics();
    const foreign = {
      isolation: "none" as const,
      isAvailable: () => base.isAvailable(),
    };
    const report = await selfCheck({ client: foreign as never });
    expect(report.binary).toEqual({ loaded: false });
  });
});

describe("osVersion", () => {
  it.each([
    ["darwin", "26.0.0", "macOS 27 (Darwin 26.0.0)"], // the spike Mac, macOS 27.0.1
    ["darwin", "25.1.0", "macOS 26 (Darwin 25.1.0)"],
    ["darwin", "24.6.0", "macOS 15 (Darwin 24.6.0)"],
    ["darwin", "20.6.0", "macOS 11 (Darwin 20.6.0)"],
    ["darwin", "19.6.0", "Darwin 19.6.0"], // older than the minimum (macOS 11)
    ["win32", "10.0.26300", "Windows 10.0.26300"],
    ["linux", "6.8.0", "linux 6.8.0"],
  ])("%s %s → %s", (platform, kernel, expected) => {
    expect(osVersion(platform, kernel)).toBe(expected);
  });
});

describe("package entry", () => {
  it("exports the default client and the package name", () => {
    expect(PACKAGE_NAME).toBe("native-biometrics");
    expect(biometrics.isolation).toBe("none");
  });
});
