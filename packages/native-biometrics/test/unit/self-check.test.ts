// selfCheck(): the support-ticket report. Never throws, contains no personal data (X4, D15).
import { describe, expect, it } from "vitest";
import { Client } from "../../src/client.js";
import type { Driver } from "../../src/driver.js";
import { biometrics, PACKAGE_NAME } from "../../src/index.js";
import { normalizeConfig } from "../../src/options/validate.js";
import { selfCheck } from "../../src/self-check.js";
import { createMockBiometrics } from "../../src/testing.js";

describe("selfCheck", () => {
  it("reports runtime, isolation and availability for an available client", async () => {
    const report = await selfCheck({ client: createMockBiometrics() });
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
    if (process.platform !== "win32") {
      // No binary exists off Windows: the report says so instead of throwing.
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

describe("package entry", () => {
  it("exports the default client and the package name", () => {
    expect(PACKAGE_NAME).toBe("native-biometrics");
    expect(biometrics.isolation).toBe("none");
  });
});
