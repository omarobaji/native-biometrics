// End to end through the REAL native binding built with the `mock` feature
// (`npm run build:mock-native`): napi promises, cancel, threads, error objects.
// Skipped when the mock binding has not been built (e.g. CI jobs without Rust).
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Client } from "../../src/client.js";
import { InProcessDriver } from "../../src/driver.js";
import type { LoaderEnvironment } from "../../src/loader/index.js";
import { createProtectedKeysWith } from "../../src/protected-keys.js";

const here = dirname(fileURLToPath(import.meta.url));
const bindingPath = join(here, "..", ".native", "native-biometrics.node");
const built = existsSync(bindingPath);
const require = createRequire(import.meta.url);

type MockBinding = {
  mockConfigure(
    availability: string,
    outcome: string,
    delayMs: number,
    hresult?: number,
    osMessage?: string,
  ): void;
  mockPendingCount(): number;
  nativeInfo(): { mock: boolean; packageIdentity: string };
  binarySignature(): { status: string; signer?: string; reason?: string };
  availability(policy: { allowDevicePassword: boolean }): Promise<Record<string, unknown>>;
  startVerify(
    owner: string | null,
    message: string,
    ifHidden: string,
    policy: { allowDevicePassword: boolean },
  ): { id: number; result: Promise<Record<string, unknown>> };
};

function mockEnvironment(): LoaderEnvironment {
  return {
    platform: "win32",
    arch: "x64",
    resolve: () => bindingPath,
    resolvePaths: () => [],
    load: (p) => require(p) as unknown,
    exists: existsSync,
    packageDir: join(here, "..", ".."),
  };
}

function clientWithMockBinding(): { client: Client; binding: MockBinding } {
  const binding = require(bindingPath) as MockBinding;
  const client = new Client(
    { isolation: "none", logger: undefined, helperStartupTimeoutMs: 5000 },
    () => new InProcessDriver(mockEnvironment()),
  );
  return { client, binding };
}

const window = () => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(0x2a0c4n);
  return b;
};

describe.skipIf(!built)("real binding, mock key store", () => {
  it("creates, unlocks and deletes a protected key", async () => {
    const driver = new InProcessDriver(mockEnvironment());
    const keys = createProtectedKeysWith({ namespace: "native-mock" }, driver);
    const prompt = { reason: "Unlock" };
    expect(await keys.isAvailable()).toEqual({ available: true });
    expect(await keys.unlock("a", prompt)).toMatchObject({ code: "key_not_found" });
    expect(await keys.create("a", prompt)).toEqual({ ok: true });
    expect(await keys.create("a", prompt)).toMatchObject({ code: "key_already_exists" });
    expect(await keys.exists("a")).toEqual({ ok: true, exists: true });
    expect(await keys.unlock("a", prompt)).toEqual({ ok: true, key: new Uint8Array(32).fill(7) });
    expect(await keys.delete("a")).toEqual({ ok: true });
    expect(await keys.exists("a")).toEqual({ ok: true, exists: false });
  });

  it("an operation that answers at once leaves nothing pending", async () => {
    const binding = require(bindingPath) as MockBinding;
    const keys = createProtectedKeysWith(
      { namespace: "native-mock-pending" },
      new InProcessDriver(mockEnvironment()),
    );
    // The mock store answers before startKeyOperation returns, like an OS without support.
    for (let i = 0; i < 20; i++) await keys.isAvailable();
    expect(binding.mockPendingCount()).toBe(0);
  });

  it("refuses what the TypeScript layer would never send", () => {
    const load = new InProcessDriver(mockEnvironment()).load();
    const start = load.ok ? load.binding.startKeyOperation : undefined;
    expect(() => start?.("steal", "ns", "a", null, "restore")).toThrow(/unknown protected-key/);
    expect(() => start?.("unlock", "ns", "a/b", null, "restore")).toThrow(/namespace or id/);
  });
});

describe.skipIf(!built)("real binding, mock authenticator", () => {
  it("is the mock build", () => {
    expect(clientWithMockBinding().binding.nativeInfo().mock).toBe(true);
  });

  it("reports package identity: unpackaged on Windows (plain Node), not applicable elsewhere", () => {
    const { packageIdentity } = clientWithMockBinding().binding.nativeInfo();
    expect(packageIdentity).toBe(process.platform === "win32" ? "unpackaged" : "not applicable");
  });

  it("reports a binary signature: unsigned on Windows (unsigned build), unknown elsewhere", () => {
    const signature = clientWithMockBinding().binding.binarySignature();
    if (process.platform === "win32") {
      // A release build may be signed once signing is on (SG1); a dev build is not.
      expect(["unsigned", "signed"]).toContain(signature.status);
    } else {
      expect(signature).toEqual({ status: "unknown", reason: "not applicable on this OS" });
    }
  });

  it("verified, owned by the window", async () => {
    const { client, binding } = clientWithMockBinding();
    binding.mockConfigure("available", "verified", 10);
    await expect(client.isAvailable()).resolves.toMatchObject({ available: true });
    await expect(client.verify({ reason: "Unlock", window: window() })).resolves.toEqual({
      ok: true,
    });
  });

  it.each([
    "canceled",
    "retries_exhausted",
    "device_busy",
    "not_configured",
    "disabled_by_policy",
    "device_not_present",
    "prompt_still_open",
  ])("OS outcome %s maps to the same code", async (outcome) => {
    const { client, binding } = clientWithMockBinding();
    binding.mockConfigure("available", outcome, 0);
    await expect(client.verify({ reason: "Unlock" })).resolves.toMatchObject({
      ok: false,
      code: outcome,
    });
  });

  it("an OS error keeps its HRESULT and message as unknown", async () => {
    const { client, binding } = clientWithMockBinding();
    binding.mockConfigure("available", "os_error", 0, -2147024891, "Access is denied.");
    const result = await client.verify({ reason: "Unlock" });
    expect(result).toMatchObject({ ok: false, code: "unknown" });
    if (!result.ok) {
      expect(result.error.details.hresult).toBe("0x80070005");
      expect(result.error.details.osMessage).toBe("Access is denied.");
    }
  });

  // RC5 / panic boundary: a Rust panic inside the binding must reach JS as a
  // structured result, never crash the process (CONTRIBUTING rule 2).
  it("a panic inside startVerify resolves as a structured error and the binding keeps working", async () => {
    const { client, binding } = clientWithMockBinding();
    binding.mockConfigure("available", "panic", 0);
    const result = await client.verify({ reason: "Unlock" });
    expect(result).toMatchObject({ ok: false, code: "unknown" });
    if (!result.ok) {
      expect(result.error).toMatchObject({ name: "BiometricError", code: "unknown" });
      expect(result.error.why).not.toBe("");
      expect(result.error.fix).not.toBe("");
      expect(result.error.docsUrl).toMatch(/#unknown$/);
    }
    // The hook is one-shot: the next call behaves normally, so nothing is left poisoned.
    binding.mockConfigure("available", "verified", 0);
    await expect(client.verify({ reason: "Unlock" })).resolves.toEqual({ ok: true });
  });

  it("a panic inside availability resolves as a structured answer, never a rejection", async () => {
    const { client, binding } = clientWithMockBinding();
    binding.mockConfigure("panic", "verified", 0);
    const answer = await client.isAvailable();
    expect(answer.available).toBe(false);
    if (!answer.available) {
      expect(answer.error).toMatchObject({ name: "BiometricError" });
      expect(answer.error.code).not.toBe("");
    }
    binding.mockConfigure("available", "verified", 0);
    await expect(client.isAvailable()).resolves.toMatchObject({ available: true });
  });

  it("window problems from the core become window_unavailable with the reason", async () => {
    const { client, binding } = clientWithMockBinding();
    binding.mockConfigure("available", "window_minimized", 0);
    const result = await client.verify({
      reason: "Unlock",
      window: window(),
      ifWindowHidden: "fail",
    });
    expect(result).toMatchObject({ ok: false, code: "window_unavailable" });
    if (!result.ok) expect(result.error.details.windowProblem).toBe("minimized");
  });

  it("timeout cancels the native prompt; the late native result is ignored", async () => {
    const { client, binding } = clientWithMockBinding();
    binding.mockConfigure("available", "verified", 2_000);
    const started = Date.now();
    await expect(client.verify({ reason: "Unlock", timeoutMs: 50 })).resolves.toMatchObject({
      code: "timeout",
    });
    expect(Date.now() - started).toBeLessThan(1_000);
    // A new prompt works right away: the native cancel released the slot.
    binding.mockConfigure("available", "verified", 0);
    await expect(client.verify({ reason: "Unlock" })).resolves.toEqual({ ok: true });
  });

  it("availability errors resolve as unknown, never throw", async () => {
    const { client, binding } = clientWithMockBinding();
    binding.mockConfigure("os_error", "verified", 0, -2147467259, "Unspecified error");
    await expect(client.isAvailable()).resolves.toMatchObject({
      available: false,
      reason: "unknown",
    });
  });
});

// MAC-021: the macOS mock names, straight through the binding (the client maps
// these fields from MAC-038 on).
describe.skipIf(!built)("real binding, macOS mock names", () => {
  const policy = { allowDevicePassword: true };
  const binding = () => require(bindingPath) as MockBinding;

  it.each([
    ["lockout", { availability: "device_not_present", lockedOut: true }],
    ["no_fingerprints", { availability: "not_configured", subReason: "no_fingerprints" }],
    ["no_password", { availability: "not_configured", subReason: "no_password" }],
    [
      "keyboard_not_paired",
      { availability: "device_not_present", subReason: "keyboard_not_paired" },
    ],
    ["not_interactive", { availability: "device_not_present", subReason: "no_ui" }],
  ])("availability %s", async (name, expected) => {
    binding().mockConfigure(name, "verified", 0);
    await expect(binding().availability(policy)).resolves.toMatchObject({
      ok: true,
      biometricsOnlySupported: true,
      ...expected,
    });
  });

  it("a Windows-style availability answer reports no macOS details", async () => {
    binding().mockConfigure("available", "verified", 0);
    const answer = await binding().availability(policy);
    expect(answer).toMatchObject({ ok: true, availability: "available", lockedOut: false });
    expect(answer["subReason"]).toBeUndefined();
  });

  it.each([
    ["user_fallback", { outcome: "canceled", userFallback: true }],
    ["system_cancel", { outcome: "canceled", canceledBySystem: true }],
    ["lockout", { outcome: "retries_exhausted", lockedOut: true }],
    ["not_interactive", { outcome: "device_not_present", subReason: "no_ui" }],
    ["no_fingerprints", { outcome: "not_configured", subReason: "no_fingerprints" }],
    ["no_password", { outcome: "not_configured", subReason: "no_password" }],
    ["keyboard_not_paired", { outcome: "device_not_present", subReason: "keyboard_not_paired" }],
  ])("verify %s", async (name, expected) => {
    binding().mockConfigure("available", name, 0);
    const { result } = binding().startVerify(null, "Unlock", "restore", policy);
    await expect(result).resolves.toMatchObject({ ok: true, ...expected });
  });

  it("a plain cancel carries no macOS flags", async () => {
    binding().mockConfigure("available", "canceled", 0);
    const answer = await binding().startVerify(null, "Unlock", "restore", policy).result;
    expect(answer).toMatchObject({ ok: true, outcome: "canceled" });
    expect(answer["userFallback"]).toBeUndefined();
    expect(answer["canceledBySystem"]).toBeUndefined();
  });

  it("an OS error reports osCode, and hresult on Windows (no domain)", async () => {
    binding().mockConfigure("available", "os_error", 0, -2147024891, "Access is denied.");
    const answer = await binding().startVerify(null, "Unlock", "restore", policy).result;
    expect(answer).toMatchObject({
      ok: false,
      error: {
        kind: "os",
        hresult: -2147024891,
        osCode: -2147024891,
        osMessage: "Access is denied.",
      },
    });
    expect((answer["error"] as Record<string, unknown>)["osDomain"]).toBeUndefined();
  });

  it("an unknown macOS name is refused", () => {
    expect(() => binding().mockConfigure("touch_id_broken", "verified", 0)).toThrow(
      /unknown mock availability/,
    );
  });
});
