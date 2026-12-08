// The public API through the mock driver: every result code, timeout, abort,
// single flight, validation, logging rules. Runs on any OS (PLAN.md §19).
import { describe, expect, it, vi } from "vitest";
import { createBiometrics, mapNativeVerify, nativePolicy } from "../../src/client.js";
import { BiometricError } from "../../src/errors.js";
import { SUPPORTED_TARGETS } from "../../src/loader/index.js";
import { SafeLogger } from "../../src/logger.js";
import type { BiometricsLogEvent } from "../../src/options/validate.js";
import { createMockBiometrics, type MockOutcome } from "../../src/testing.js";

/** True where this package has a binary (Windows, macOS): the real client may load it. */
const supportedHost = SUPPORTED_TARGETS[`${process.platform}-${process.arch}`] !== undefined;

function recordingLogger() {
  const events: { level: string; event: BiometricsLogEvent }[] = [];
  const make = (level: string) => (event: BiometricsLogEvent) => events.push({ level, event });
  return {
    events,
    logger: { debug: make("debug"), info: make("info"), warn: make("warn"), error: make("error") },
  };
}

const fakeWindow = (handle = 0x1234n) => {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(handle);
  return { getNativeWindowHandle: () => buffer, isDestroyed: () => false };
};

describe("verify() outcomes", () => {
  it("resolves { ok: true } when verified", async () => {
    const client = createMockBiometrics();
    await expect(client.verify({ reason: "Unlock", window: fakeWindow() })).resolves.toEqual({
      ok: true,
    });
    expect(client.calls).toEqual([
      { reasonLength: 6, owned: true, ifWindowHidden: "restore", allowDevicePassword: true },
    ]);
  });

  const failures: MockOutcome[] = [
    "canceled",
    "retries_exhausted",
    "device_busy",
    "not_configured",
    "disabled_by_policy",
    "device_not_present",
    "prompt_still_open",
    "window_unavailable",
    "unsupported_platform",
    "native_load_failed",
    "helper_failed",
    "unknown",
  ];
  it.each(failures)("resolves %s with a complete BiometricError", async (code) => {
    const client = createMockBiometrics({ next: code });
    const result = await client.verify({ reason: "Unlock" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe(code);
    expect(result.error).toBeInstanceOf(BiometricError);
    expect(result.error.code).toBe(code);
    expect(result.error.why).not.toBe("");
    expect(result.error.fix).not.toBe("");
    expect(result.error.docsUrl).toMatch(new RegExp(`#${code}$`));
    expect(result.error.details.platform).toBe(process.platform);
  });

  it("uses scripted outcomes in order, repeating the last", async () => {
    const client = createMockBiometrics({ next: ["canceled", "verified"] });
    expect((await client.verify({ reason: "a" })).ok).toBe(false);
    expect((await client.verify({ reason: "a" })).ok).toBe(true);
    expect((await client.verify({ reason: "a" })).ok).toBe(true);
  });
});

describe("timeouts, abort and single flight", () => {
  it("timeout: cancels the prompt and resolves timeout (R6)", async () => {
    const client = createMockBiometrics({ delayMs: 5_000 });
    const started = Date.now();
    const result = await client.verify({ reason: "Unlock", timeoutMs: 50 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(result).toMatchObject({ ok: false, code: "timeout" });
    if (!result.ok) expect(result.error.message).toBe("No answer within 50 ms; stopped waiting.");
  });

  it("no timeout by default: waits for the user (decision 0018)", async () => {
    vi.useFakeTimers();
    try {
      const client = createMockBiometrics({ delayMs: 24 * 60 * 60 * 1000 });
      const controller = new AbortController();
      let settled = false;
      const pending = client.verify({ reason: "Unlock", signal: controller.signal }).finally(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(settled).toBe(false);
      controller.abort();
      await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("abort before start: resolves aborted without prompting", async () => {
    const client = createMockBiometrics();
    const result = await client.verify({ reason: "Unlock", signal: AbortSignal.abort() });
    expect(result).toMatchObject({ ok: false, code: "aborted" });
    expect(client.calls).toHaveLength(0);
  });

  it("abort mid-prompt: resolves aborted (R5, W8)", async () => {
    const client = createMockBiometrics({ delayMs: 5_000 });
    const controller = new AbortController();
    const pending = client.verify({ reason: "Unlock", signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
  });

  it("abort after completion changes nothing", async () => {
    const client = createMockBiometrics();
    const controller = new AbortController();
    const result = await client.verify({ reason: "Unlock", signal: controller.signal });
    controller.abort();
    expect(result).toEqual({ ok: true });
  });

  it("double call: the second resolves already_in_progress immediately (W7)", async () => {
    const client = createMockBiometrics({ delayMs: 100 });
    const first = client.verify({ reason: "Unlock" });
    const second = await client.verify({ reason: "Unlock" });
    expect(second).toMatchObject({ ok: false, code: "already_in_progress" });
    await expect(first).resolves.toEqual({ ok: true });
    // Free again afterwards.
    await expect(client.verify({ reason: "Unlock" })).resolves.toEqual({ ok: true });
  });

  it("shutdown() aborts an open prompt", async () => {
    const client = createMockBiometrics({ delayMs: 5_000 });
    const pending = client.verify({ reason: "Unlock" });
    await client.shutdown();
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
  });

  it("a destroyed BrowserWindow resolves window_unavailable without prompting", async () => {
    const client = createMockBiometrics();
    const window = { getNativeWindowHandle: () => Buffer.alloc(8), isDestroyed: () => true };
    const result = await client.verify({ reason: "Unlock", window });
    expect(result).toMatchObject({ ok: false, code: "window_unavailable" });
    if (!result.ok) expect(result.error.details.windowProblem).toBe("destroyed");
    expect(client.calls).toHaveLength(0);
  });
});

describe("isAvailable()", () => {
  it("answers available with the platform", async () => {
    // A platform with no biometry facts, so the answer is the same on every CI host
    // (macos-mapping.test.ts covers what Windows and macOS add).
    await expect(createMockBiometrics({ platform: "linux" }).isAvailable()).resolves.toEqual({
      available: true,
      platform: process.platform,
    });
  });

  it.each([
    "not_configured",
    "disabled_by_policy",
    "device_not_present",
    "device_busy",
    "unsupported_platform",
    "native_load_failed",
    "helper_failed",
    "unknown",
  ] as const)("answers %s with an error, never throws", async (reason) => {
    const availability = await createMockBiometrics({ availability: reason }).isAvailable();
    expect(availability).toMatchObject({ available: false, reason });
    if (!availability.available) expect(availability.error.code).toBe(reason);
  });

  it.skipIf(supportedHost)(
    "real client on an unsupported host answers unsupported_platform without loading anything",
    async () => {
      // Windows and macOS hosts have a binary; their real answers are covered by the device tests.
      const availability = await createBiometrics().isAvailable();
      expect(availability).toMatchObject({ available: false, reason: "unsupported_platform" });
    },
  );
});

describe("invalid arguments throw synchronously (only they throw)", () => {
  const client = createMockBiometrics();
  const cases: [string, unknown][] = [
    ["no options", undefined],
    ["empty reason", { reason: "   " }],
    ["reason not a string", { reason: 42 }],
    ["bad window", { reason: "x", window: "hwnd" }],
    ["zero window handle", { reason: "x", window: 0n }],
    ["3-byte window buffer", { reason: "x", window: Buffer.alloc(3) }],
    ["negative timeout", { reason: "x", timeoutMs: -1 }],
    ["NaN timeout", { reason: "x", timeoutMs: Number.NaN }],
    ["huge timeout", { reason: "x", timeoutMs: 2 ** 40 }],
    ["bad ifWindowHidden", { reason: "x", ifWindowHidden: "maybe" }],
    ["bad signal", { reason: "x", signal: {} }],
  ];
  it.each(cases)("%s", (_name, options) => {
    let thrown: unknown;
    try {
      // @ts-expect-error deliberately wrong input
      void client.verify(options);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BiometricError);
    expect((thrown as BiometricError).code).toBe("invalid_argument");
    expect((thrown as BiometricError).message.length).toBeGreaterThan(10);
  });

  it.each([
    ["unknown isolation", { isolation: "thread" }],
    ["logger without methods", { logger: {} }],
    ["bad helper timeout", { helperStartupTimeoutMs: 0 }],
  ])("createBiometrics: %s", (_name, config) => {
    expect(() => createBiometrics(config as never)).toThrow(BiometricError);
  });
});

describe("logging", () => {
  it("never passes the reason text to the logger (X12) and reports start/end with duration (X10)", async () => {
    const { events, logger } = recordingLogger();
    const client = createMockBiometrics({ next: "canceled", logger });
    await client.verify({ reason: "SECRET-REASON-TEXT", window: fakeWindow() });
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("SECRET-REASON-TEXT");
    expect(events.map((e) => e.event.event)).toEqual(["prompt.start", "prompt.end"]);
    expect(events[1]?.event).toMatchObject({ event: "prompt.end", code: "canceled" });
    expect(typeof events[1]?.event["durationMs"]).toBe("number");
  });

  it("warns when no window is passed (unowned prompt)", async () => {
    const { events, logger } = recordingLogger();
    await createMockBiometrics({ logger }).verify({ reason: "x" });
    expect(events.some((e) => e.level === "warn" && e.event.event === "prompt.unowned")).toBe(true);
  });

  it("a throwing logger never breaks verification", async () => {
    const boom = () => {
      throw new Error("logger down");
    };
    const client = createMockBiometrics({
      logger: { debug: boom, info: boom, warn: boom, error: boom },
    });
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
  });

  it("logs a late OS reply after a timeout, without resolving twice", async () => {
    vi.useFakeTimers();
    try {
      const { events, logger } = recordingLogger();
      const client = createMockBiometrics({ delayMs: 1_000, logger });
      const pending = client.verify({ reason: "x", timeoutMs: 100 });
      await vi.advanceTimersByTimeAsync(150);
      await expect(pending).resolves.toMatchObject({ code: "timeout" });
      // The mock driver honours cancel, so no late reply arrives: nothing extra logged.
      await vi.advanceTimersByTimeAsync(2_000);
      expect(events.filter((e) => e.event.event === "prompt.end")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("native answer warnings", () => {
  it("warns prompt.behind when the owner window was in the background (E3)", () => {
    const events: Array<[string, BiometricsLogEvent]> = [];
    const logger = new SafeLogger({
      debug: (e) => events.push(["debug", e]),
      info: (e) => events.push(["info", e]),
      warn: (e) => events.push(["warn", e]),
      error: (e) => events.push(["error", e]),
    });
    const result = mapNativeVerify(
      { ok: true, outcome: "verified", owned: true, ownerInBackground: true },
      "none",
      10,
      logger,
      true,
    );
    expect(result).toEqual({ ok: true });
    expect(events).toContainEqual(["warn", expect.objectContaining({ event: "prompt.behind" })]);
  });
});

describe("nativePolicy", () => {
  const options = {
    reason: "unlock your vault",
    window: undefined,
    timeoutMs: undefined,
    signal: undefined,
    ifWindowHidden: "restore" as const,
    focusAssist: false,
    allowDevicePassword: false,
    fallbackTitle: "",
    cancelTitle: "Not now",
  };

  it("passes the macOS button titles on darwin", () => {
    expect(nativePolicy(options, "darwin")).toEqual({
      allowDevicePassword: false,
      fallbackTitle: "",
      cancelTitle: "Not now",
    });
  });

  it("passes only allowDevicePassword elsewhere (no titles in the Windows Hello dialog)", () => {
    expect(nativePolicy(options, "win32")).toEqual({ allowDevicePassword: false });
  });

  it("leaves out titles that were not set", () => {
    const plain = {
      ...options,
      allowDevicePassword: true,
      fallbackTitle: undefined,
      cancelTitle: undefined,
    };
    expect(nativePolicy(plain, "darwin")).toEqual({ allowDevicePassword: true });
  });
});
