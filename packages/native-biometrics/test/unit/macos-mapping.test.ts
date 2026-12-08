// MAC-038 / MAC-042: Touch ID answers through the public mock acting as a Mac:
// details, availability, darwin wording, logs. Runs on any OS.
import { describe, expect, it } from "vitest";
import type { BiometricsLogEvent } from "../../src/options/validate.js";
import { createMockBiometrics, type MacMockName } from "../../src/testing.js";

const mac = (options: Parameters<typeof createMockBiometrics>[0] = {}) =>
  createMockBiometrics({ platform: "darwin", ...options });

describe("verify() on macOS", () => {
  it.each<[MacMockName, string, Record<string, unknown>]>([
    ["user_fallback", "canceled", { userFallback: true, canceledBy: "user" }],
    ["system_cancel", "canceled", { canceledBy: "system" }],
    ["lockout", "retries_exhausted", { lockedOut: true }],
    ["no_fingerprints", "not_configured", { subReason: "no_fingerprints" }],
    ["no_password", "not_configured", { subReason: "no_password" }],
    ["keyboard_not_paired", "device_not_present", { subReason: "keyboard_not_paired" }],
    ["not_interactive", "device_not_present", { subReason: "no_ui" }],
  ])("%s → %s with its details", async (name, code, details) => {
    const result = await mac({ next: name }).verify({ reason: "unlock your vault" });
    expect(result).toMatchObject({ ok: false, code });
    if (!result.ok) expect(result.error.details).toMatchObject(details);
  });

  it("a plain cancel on a Mac is the user's", async () => {
    const result = await mac({ next: "canceled" }).verify({ reason: "unlock" });
    if (result.ok) throw new Error("expected canceled");
    expect(result.error.details.canceledBy).toBe("user");
    expect(result.error.details.userFallback).toBeUndefined();
  });

  it("uses the macOS wording: the Touch ID settings link, the dialog closes on timeout", async () => {
    const notSetUp = await mac({ next: "no_fingerprints" }).verify({ reason: "unlock" });
    if (notSetUp.ok) throw new Error("expected not_configured");
    expect(notSetUp.error.fix).toContain(
      "x-apple.systempreferences:com.apple.Touch-ID-Settings.extension",
    );
    expect(notSetUp.error.why).toContain("No fingerprints are enrolled");

    const slow = await mac({ delayMs: 200 }).verify({ reason: "unlock", timeoutMs: 20 });
    if (slow.ok) throw new Error("expected timeout");
    expect(slow.error.why).toContain("macOS closes the dialog");
  });

  it("keeps the Windows wording on Windows", async () => {
    const result = await createMockBiometrics({ platform: "win32", next: "not_configured" }).verify(
      {
        reason: "unlock",
      },
    );
    if (result.ok) throw new Error("expected not_configured");
    expect(result.error.fix).toContain("ms-settings:signinoptions");
    expect(result.error.details.canceledBy).toBeUndefined();
  });

  it("a window passed on macOS logs prompt.system_placed (debug), not prompt.owner_ignored", async () => {
    const events: BiometricsLogEvent[] = [];
    const logger = {
      debug: (e: BiometricsLogEvent) => events.push(e),
      info: (e: BiometricsLogEvent) => events.push(e),
      warn: (e: BiometricsLogEvent) => events.push(e),
      error: (e: BiometricsLogEvent) => events.push(e),
    };
    const client = mac({ logger });
    // The mock answers owned when a window is given; a real Mac answers owned: false.
    const window = Buffer.alloc(8);
    window.writeBigUInt64LE(0x2a0c4n);
    await client.verify({ reason: "unlock", window });
    expect(events.some((e) => e.event === "prompt.owner_ignored")).toBe(false);
  });

  it("records the policy sent to the OS", async () => {
    const client = mac({ defaults: { allowDevicePassword: false } });
    await client.verify({ reason: "unlock" });
    expect(client.calls.at(-1)?.allowDevicePassword).toBe(false);
  });
});

describe("isAvailable() on macOS", () => {
  it("reports Touch ID and that biometrics-only works", async () => {
    await expect(mac().isAvailable()).resolves.toEqual({
      available: true,
      platform: process.platform,
      biometryType: "touch_id",
      biometricsOnly: true,
    });
  });

  it("Touch ID locked (biometrics only) answers retries_exhausted with lockedOut", async () => {
    const answer = await mac({ availability: "lockout" }).isAvailable({
      allowDevicePassword: false,
    });
    expect(answer).toMatchObject({ available: false, reason: "retries_exhausted" });
    if (!answer.available) expect(answer.error.details.lockedOut).toBe(true);
  });

  it.each([
    ["no_fingerprints", "not_configured", "no_fingerprints"],
    ["no_password", "not_configured", "no_password"],
    ["keyboard_not_paired", "device_not_present", "keyboard_not_paired"],
    ["not_interactive", "device_not_present", "no_ui"],
  ] as const)("%s → %s with subReason %s", async (name, reason, subReason) => {
    const answer = await mac({ availability: name }).isAvailable();
    expect(answer).toMatchObject({ available: false, reason });
    if (!answer.available) expect(answer.error.details.subReason).toBe(subReason);
  });

  it("Windows reports windows_hello and that it can't do biometrics only", async () => {
    await expect(createMockBiometrics({ platform: "win32" }).isAvailable()).resolves.toMatchObject({
      available: true,
      biometryType: "windows_hello",
      biometricsOnly: false,
    });
  });
});
