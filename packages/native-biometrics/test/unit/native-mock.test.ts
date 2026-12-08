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
  nativeInfo(): { mock: boolean };
};

function clientWithMockBinding(): { client: Client; binding: MockBinding } {
  const binding = require(bindingPath) as MockBinding;
  const env: LoaderEnvironment = {
    platform: "win32",
    arch: "x64",
    resolve: () => bindingPath,
    resolvePaths: () => [],
    load: (p) => require(p) as unknown,
    exists: existsSync,
    packageDir: join(here, "..", ".."),
  };
  const client = new Client(
    { isolation: "none", logger: undefined, helperStartupTimeoutMs: 5000 },
    () => new InProcessDriver(env),
  );
  return { client, binding };
}

const window = () => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(0x2a0c4n);
  return b;
};

describe.skipIf(!built)("real binding, mock authenticator", () => {
  it("is the mock build", () => {
    expect(clientWithMockBinding().binding.nativeInfo().mock).toBe(true);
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
