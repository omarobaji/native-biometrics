// Option layers (decision 0022, D-M1/D-M2/D-M5/D-M9/D-M10; feature 0004, scenarios O1–O6):
// built-in → defaults → platforms[platform] → call, locks, per-platform reason,
// onUnsupportedOption, client.options.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createBiometrics } from "../../src/client.js";
import { BiometricError } from "../../src/errors.js";
import {
  checkConfigConsistency,
  clientOptionsView,
  resolveAvailabilityOptions,
  resolveReason,
  resolveVerifyOptions,
  unsupportedOptions,
} from "../../src/options/resolve.js";
import { type BiometricsConfig, normalizeConfig } from "../../src/options/validate.js";
import { createMockBiometrics } from "../../src/testing.js";

const config = (c: BiometricsConfig) => normalizeConfig(c);

function invalid(fn: () => unknown, message: RegExp | string): void {
  let thrown: unknown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(BiometricError);
  expect((thrown as BiometricError).code).toBe("invalid_argument");
  expect((thrown as BiometricError).message).toMatch(message);
}

describe("resolution order (O1–O3)", () => {
  it("built-in defaults when nothing is set", () => {
    const r = resolveVerifyOptions(config({}), "win32", { reason: "Unlock" });
    expect(r).toMatchObject({
      reason: "Unlock",
      allowDevicePassword: true,
      ifWindowHidden: "restore",
      timeoutMs: undefined,
      fallbackTitle: undefined,
      cancelTitle: undefined,
    });
  });

  it("defaults apply when the call leaves an option out", () => {
    const c = config({ defaults: { reason: "Unlock your vault", timeoutMs: 30_000 } });
    expect(resolveVerifyOptions(c, "win32", {})).toMatchObject({
      reason: "Unlock your vault",
      timeoutMs: 30_000,
    });
  });

  it("the platform layer overrides defaults on that platform only", () => {
    const c = config({
      defaults: { ifWindowHidden: "fail", timeoutMs: 10_000 },
      platforms: { win32: { timeoutMs: 20_000 }, darwin: { ifWindowHidden: "unowned" } },
    });
    expect(resolveVerifyOptions(c, "win32", { reason: "x" })).toMatchObject({
      ifWindowHidden: "fail",
      timeoutMs: 20_000,
    });
    expect(resolveVerifyOptions(c, "darwin", { reason: "x" })).toMatchObject({
      ifWindowHidden: "unowned",
      timeoutMs: 10_000,
    });
    expect(resolveVerifyOptions(c, "linux", { reason: "x" })).toMatchObject({
      ifWindowHidden: "fail",
    });
  });

  it("the call overrides both layers when nothing is locked", () => {
    const c = config({
      defaults: { timeoutMs: 30_000 },
      platforms: { win32: { timeoutMs: 5_000 } },
    });
    expect(resolveVerifyOptions(c, "win32", { reason: "x", timeoutMs: 60_000 }).timeoutMs).toBe(
      60_000,
    );
  });

  it("a higher layer always wins (fast-check)", async () => {
    const value = fc.option(fc.integer({ min: 1, max: 1_000_000 }), { nil: undefined });
    await fc.assert(
      fc.property(value, value, value, (fromDefaults, fromPlatform, fromCall) => {
        const c = config({
          defaults: { timeoutMs: fromDefaults },
          platforms: { win32: { timeoutMs: fromPlatform } },
        });
        const resolved = resolveVerifyOptions(c, "win32", { reason: "x", timeoutMs: fromCall });
        expect(resolved.timeoutMs).toBe(fromCall ?? fromPlatform ?? fromDefaults);
      }),
      { numRuns: 300 },
    );
  });

  it("a missing reason throws with where to set it", () => {
    invalid(() => resolveVerifyOptions(config({}), "win32", {}), /createBiometrics\(\{ defaults/);
  });
});

describe("per-platform reason (D-M5)", () => {
  const reason = { default: "Unlock your vault", macos: "unlock your vault" };

  it("picks the platform's own text, otherwise default", () => {
    expect(resolveReason(reason, "darwin")).toBe("unlock your vault");
    expect(resolveReason(reason, "win32")).toBe("Unlock your vault");
    expect(resolveReason({ default: "d", windows: "w" }, "win32")).toBe("w");
    expect(resolveReason({ default: "d", windows: "w" }, "linux")).toBe("d");
    expect(resolveReason("plain", "darwin")).toBe("plain");
  });

  it("resolves through verify options and defaults", () => {
    const c = config({ defaults: { reason } });
    expect(resolveVerifyOptions(c, "darwin", {}).reason).toBe("unlock your vault");
    expect(
      resolveVerifyOptions(c, "win32", { reason: { default: "Sign the deploy" } }).reason,
    ).toBe("Sign the deploy");
  });

  it("validates every string in the object, and its keys", () => {
    invalid(() => normalizeConfig({ defaults: { reason: { macos: "x" } } }), /"reason.default"/);
    invalid(
      () => normalizeConfig({ defaults: { reason: { default: "x", linux: "y" } } }),
      /"reason" object may only have/,
    );
    invalid(
      () => resolveVerifyOptions(config({}), "win32", { reason: { default: "x", macos: "" } }),
      /"reason.macos" must be a non-empty string/,
    );
    invalid(
      () =>
        resolveVerifyOptions(config({}), "win32", {
          reason: { default: "x", windows: "y".repeat(251) },
        }),
      /"reason.windows" is 251 characters/,
    );
  });
});

describe("locks (O4)", () => {
  const c = config({
    defaults: { allowDevicePassword: false, reason: "Unlock" },
    lock: ["allowDevicePassword", "timeoutMs", "reason"],
  });

  it("a call that changes a locked option throws", () => {
    invalid(
      () => resolveVerifyOptions(c, "darwin", { allowDevicePassword: true }),
      '"allowDevicePassword" is locked by the app\'s configuration.',
    );
    invalid(() => resolveVerifyOptions(c, "darwin", { timeoutMs: 1_000 }), '"timeoutMs" is locked');
    invalid(
      () => resolveVerifyOptions(c, "darwin", { reason: "Something else" }),
      /"reason" is locked/,
    );
  });

  it("passing the locked value itself is allowed", () => {
    expect(
      resolveVerifyOptions(c, "darwin", { allowDevicePassword: false, reason: "Unlock" }),
    ).toMatchObject({ allowDevicePassword: false, reason: "Unlock" });
    expect(resolveVerifyOptions(c, "darwin", { reason: { default: "Unlock" } }).reason).toBe(
      "Unlock",
    );
  });

  it("an unset locked option keeps its built-in value", () => {
    expect(resolveVerifyOptions(c, "darwin", {}).timeoutMs).toBeUndefined();
  });

  it("isAvailable() honours locks too", () => {
    invalid(
      () => resolveAvailabilityOptions(c, "darwin", { allowDevicePassword: true }),
      /"allowDevicePassword" is locked/,
    );
    expect(resolveAvailabilityOptions(c, "darwin", undefined)).toEqual({
      allowDevicePassword: false,
    });
    expect(
      resolveAvailabilityOptions(config({}), "darwin", { allowDevicePassword: false }),
    ).toEqual({ allowDevicePassword: false });
    invalid(() => resolveAvailabilityOptions(c, "darwin", { reason: "x" }), /only takes/);
    invalid(() => resolveAvailabilityOptions(c, "darwin", "yes"), /takes nothing or/);
  });

  it("locking reason without setting one is refused at createBiometrics()", () => {
    invalid(() => createBiometrics({ lock: ["reason"] }), /"reason" is locked, but no reason/);
    expect(() =>
      checkConfigConsistency(config({ lock: ["reason"], platforms: { win32: { reason: "x" } } })),
    ).not.toThrow();
  });
});

describe("config validation", () => {
  it("refuses a misspelled option of the call or the config, which would drop a policy", () => {
    const client = createMockBiometrics({ platform: "darwin" });
    const typo = { reason: "x", allowDevicePasword: false } as never;
    invalid(() => client.verify(typo), /unknown option "allowDevicePasword"/);
    expect(client.calls).toHaveLength(0);
    invalid(() => normalizeConfig({ lcok: ["reason"] }), /unknown option "lcok"/);
  });

  it("refuses unknown keys, platforms and lock names (typos would be ignored otherwise)", () => {
    invalid(() => normalizeConfig({ defaults: { timeout: 5 } }), /unknown option "timeout"/);
    invalid(() => normalizeConfig({ platforms: { windows: {} } }), /unknown platform "windows"/);
    invalid(() => normalizeConfig({ lock: ["window"] }), /"lock" can hold/);
    invalid(() => normalizeConfig({ lock: "reason" }), /must be an array/);
    invalid(() => normalizeConfig({ onUnsupportedOption: "ignore" }), /"fail" or "warn"/);
    invalid(
      () => normalizeConfig({ defaults: { allowDevicePassword: "no" } }),
      /must be a boolean/,
    );
  });

  it("button titles: strings up to 64 characters; an empty fallbackTitle hides the button", () => {
    expect(normalizeConfig({ defaults: { fallbackTitle: "" } }).defaults?.fallbackTitle).toBe("");
    invalid(() => normalizeConfig({ defaults: { cancelTitle: "" } }), /non-empty string/);
    invalid(() => normalizeConfig({ defaults: { cancelTitle: "x".repeat(65) } }), /limit is 64/);
  });
});

describe("unsupported options (D-M2, D-M9)", () => {
  it("Windows cannot enforce biometrics only; macOS can", () => {
    expect(unsupportedOptions("win32", { allowDevicePassword: false })).toEqual([
      "allowDevicePassword",
    ]);
    expect(unsupportedOptions("win32", { allowDevicePassword: true })).toEqual([]);
    expect(unsupportedOptions("darwin", { allowDevicePassword: false })).toEqual([]);
  });

  it('"fail" (default): verify() and isAvailable() answer unsupported_platform without prompting (O6)', async () => {
    const client = createMockBiometrics({
      platform: "win32",
      defaults: { allowDevicePassword: false },
    });
    const result = await client.verify({ reason: "Unlock" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("unsupported_platform");
    expect(result.error.details.unsupportedOption).toBe("allowDevicePassword");
    expect(result.error.message).toMatch(/cannot restrict the prompt to biometrics/);
    expect(client.calls).toHaveLength(0);
    const availability = await client.isAvailable();
    expect(availability).toMatchObject({ available: false, reason: "unsupported_platform" });
  });

  it('"warn": prompts anyway (the PIN is still offered) and logs option.unsupported', async () => {
    const events: { event: string }[] = [];
    const log = (e: { event: string }) => events.push(e);
    const client = createMockBiometrics({
      platform: "win32",
      defaults: { allowDevicePassword: false },
      onUnsupportedOption: "warn",
      logger: { debug: log, info: log, warn: log, error: log },
    });
    expect(await client.verify({ reason: "Unlock" })).toEqual({ ok: true });
    expect(client.calls).toHaveLength(1);
    expect(events.map((e) => e.event)).toContain("option.unsupported");
  });

  it("a per-call biometrics-only request is refused the same way", async () => {
    const client = createMockBiometrics({ platform: "win32" });
    const result = await client.verify({ reason: "Unlock", allowDevicePassword: false });
    expect(result).toMatchObject({ ok: false, code: "unsupported_platform" });
    expect(await client.isAvailable({ allowDevicePassword: false })).toMatchObject({
      available: false,
      reason: "unsupported_platform",
    });
    expect(await client.isAvailable()).toMatchObject({ available: true });
  });

  it("macOS button titles are ignored (and logged at debug) on Windows", async () => {
    const events: { event: string; option?: string }[] = [];
    const log = (e: { event: string }) => events.push(e);
    const client = createMockBiometrics({
      platform: "win32",
      logger: { debug: log, info: log, warn: log, error: log },
    });
    expect(
      await client.verify({ reason: "Unlock", fallbackTitle: "", cancelTitle: "Not now" }),
    ).toEqual({ ok: true });
    expect(events.filter((e) => e.event === "option.ignored").map((e) => e.option)).toEqual([
      "fallbackTitle",
      "cancelTitle",
    ]);
  });
});

describe("client.options (MAC-033)", () => {
  it("is the resolved, frozen view for the platform, without any user-visible text", () => {
    const view = clientOptionsView(
      config({
        defaults: { reason: "Unlock your vault", allowDevicePassword: false },
        platforms: { darwin: { fallbackTitle: "" } },
        lock: ["allowDevicePassword"],
      }),
      "win32",
    );
    expect(view).toEqual({
      platform: "win32",
      reason: "<set>",
      allowDevicePassword: false,
      timeoutMs: undefined,
      ifWindowHidden: "restore",
      fallbackTitle: undefined,
      cancelTitle: undefined,
      lock: ["allowDevicePassword"],
      onUnsupportedOption: "fail",
      unsupported: ["allowDevicePassword"],
    });
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.lock)).toBe(true);
    expect(JSON.stringify(view)).not.toContain("Unlock your vault");
  });

  it("the default client shows the built-in defaults", () => {
    const client = createBiometrics();
    expect(client.options).toMatchObject({
      reason: "<missing>",
      allowDevicePassword: true,
      lock: [],
      onUnsupportedOption: "fail",
    });
  });
});
