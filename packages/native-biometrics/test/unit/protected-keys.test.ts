// Key-bound mode (native-biometrics/experimental) against a fake binding.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InProcessDriver } from "../../src/driver.js";
import type { LoaderEnvironment } from "../../src/loader/index.js";
import type { NativeKeyResult } from "../../src/native.js";
import type { BiometricsLogEvent } from "../../src/options/validate.js";
import { createProtectedKeysWith } from "../../src/protected-keys.js";

const PROMPT = { reason: "Unlock your vault" };
type Native = Partial<NativeKeyResult>;

function setup(answer: object | Promise<Native> | Error, overrides: object = {}) {
  const started: unknown[][] = [];
  const canceled: number[] = [];
  const events: BiometricsLogEvent[] = [];
  const log = (event: BiometricsLogEvent) => void events.push(event);
  const environment: LoaderEnvironment = {
    platform: "win32",
    arch: "x64",
    resolve: () => "C:\\app\\x.node",
    resolvePaths: () => [],
    load: () => ({
      availability: async () => ({ ok: true }),
      startVerify: () => ({ id: 1, result: Promise.resolve({ ok: true }) }),
      cancel: (id: number) => canceled.push(id),
      nativeInfo: () => ({}),
      startKeyOperation: (...args: unknown[]) => {
        started.push(args);
        if (answer instanceof Error) throw answer;
        return { id: 9, result: Promise.resolve(answer) };
      },
      ...overrides,
    }),
    exists: () => false,
    packageDir: "C:\\app",
  };
  const keys = createProtectedKeysWith(
    { namespace: "com.example", logger: { debug: log, info: log, warn: log, error: log } },
    new InProcessDriver(environment),
  );
  return { keys, started, canceled, events };
}

const unlocked = () => ({ ok: true, outcome: "unlocked", key: Buffer.alloc(32, 0xab) });

describe("unlock", () => {
  it("returns the key, and wipes the binding's copy", async () => {
    const native = unlocked();
    const { keys, started } = setup(native);
    const result = await keys.unlock("vault", { ...PROMPT, window: 42n });
    expect(result).toEqual({ ok: true, key: new Uint8Array(32).fill(0xab) });
    expect(native.key.every((byte) => byte === 0)).toBe(true);
    expect(started).toEqual([["unlock", "com.example", "vault", "42", "restore"]]);
  });

  it("never logs the key, the id or the reason", async () => {
    const { keys, events } = setup(unlocked());
    await keys.unlock("vault-id", PROMPT);
    const logged = JSON.stringify(events);
    expect(events.map((e) => e.event)).toEqual(["key.start", "key.end"]);
    for (const secret of ["vault-id", PROMPT.reason, "171", "abab", "q6ur"])
      expect(logged).not.toContain(secret);
  });

  it.each([
    ["key_not_found", "key_not_found", {}],
    ["canceled", "canceled", {}],
    ["user_prefers_password", "canceled", { userFallback: true }],
    ["locked", "retries_exhausted", { lockedOut: true }],
    ["not_configured", "not_configured", {}],
    ["prompt_still_open", "prompt_still_open", {}],
  ])("native %s answers %s", async (outcome, code, details) => {
    const result = await setup({ ok: true, outcome }).keys.unlock("a", PROMPT);
    expect(result).toMatchObject({ ok: false, code, error: { code, details } });
  });

  it.each([
    ["no key", { ok: true, outcome: "unlocked" }],
    ["a short key", { ok: true, outcome: "unlocked", key: Buffer.alloc(31) }],
    ["another outcome", { ok: true, outcome: "done", key: Buffer.alloc(32) }],
    ["an unknown outcome", { ok: true, outcome: "surprise" }],
    ["nothing", { ok: false }],
  ])("%s is never a success", async (_, native) => {
    const result = await setup(native).keys.unlock("a", PROMPT);
    expect(result).toMatchObject({ ok: false, code: "unknown" });
  });

  it.each([
    [{ kind: "unsupported" }, "unsupported_platform"],
    [{ kind: "window_unavailable", windowProblem: "minimized" }, "window_unavailable"],
    [{ kind: "os", hresult: -2147024891, osMessage: "Access is denied." }, "unknown"],
    [{ kind: "canceled" }, "aborted"],
  ])("native error %o answers %s", async (error, code) => {
    const result = await setup({ ok: false, error }).keys.unlock("a", PROMPT);
    expect(result).toMatchObject({ ok: false, code });
  });

  it("a native throw or rejection resolves unknown", async () => {
    for (const answer of [new Error("boom"), Promise.reject(new Error("boom"))]) {
      const result = await setup(answer).keys.unlock("a", PROMPT);
      expect(result).toMatchObject({ ok: false, code: "unknown" });
    }
  });
});

describe("giving up", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const never = () => new Promise<Native>(() => {});

  it("timeout: cancels, and wipes a key that arrives late", async () => {
    let reply: (native: Native) => void = () => {};
    const answer = new Promise<Native>((resolve) => {
      reply = resolve;
    });
    const { keys, canceled } = setup(answer);
    const pending = keys.unlock("a", { ...PROMPT, timeoutMs: 500 });
    await vi.advanceTimersByTimeAsync(500);
    const result = await pending;
    expect(result).toMatchObject({ ok: false, code: "timeout" });
    expect(!result.ok && result.error.message).toContain("500 ms");
    expect(canceled).toEqual([9]);
    const late = unlocked();
    reply(late);
    await vi.advanceTimersByTimeAsync(0);
    expect(late.key.every((byte) => byte === 0)).toBe(true);
  });

  it("timeout: a key created as the app gave up is deleted, not left behind", async () => {
    let reply: (native: Native) => void = () => {};
    const answer = new Promise<Native>((resolve) => {
      reply = resolve;
    });
    const { keys, started } = setup(answer);
    const pending = keys.create("a", { ...PROMPT, timeoutMs: 500 });
    await vi.advanceTimersByTimeAsync(500);
    expect(await pending).toMatchObject({ ok: false, code: "timeout" });
    reply({ ok: true, outcome: "done" });
    await vi.advanceTimersByTimeAsync(0);
    expect(started.map((args) => args.slice(0, 3))).toEqual([
      ["create", "com.example", "a"],
      ["delete", "com.example", "a"],
    ]);
  });

  it("timeout: a late refusal of create deletes nothing", async () => {
    let reply: (native: Native) => void = () => {};
    const answer = new Promise<Native>((resolve) => {
      reply = resolve;
    });
    const { keys, started } = setup(answer);
    const pending = keys.create("a", { ...PROMPT, timeoutMs: 500 });
    await vi.advanceTimersByTimeAsync(500);
    await pending;
    // key_already_exists: the key is someone else's, so it must survive.
    reply({ ok: true, outcome: "key_already_exists" });
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveLength(1);
  });

  it("abort: before the prompt it starts nothing; during it, it cancels", async () => {
    const { keys, started, canceled } = setup(never());
    const signal = AbortSignal.abort();
    expect(await keys.unlock("a", { ...PROMPT, signal })).toMatchObject({ code: "aborted" });
    expect(started).toEqual([]);
    const controller = new AbortController();
    const pending = keys.unlock("a", { ...PROMPT, signal: controller.signal });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    expect(await pending).toMatchObject({ code: "aborted" });
    expect(canceled).toEqual([9]);
  });

  it("one prompt at a time, and the next one works after it", async () => {
    const { keys } = setup(never());
    const first = keys.unlock("a", { ...PROMPT, timeoutMs: 10 });
    expect(await keys.create("b", PROMPT)).toMatchObject({ code: "already_in_progress" });
    await vi.advanceTimersByTimeAsync(10);
    await first;
    const second = keys.unlock("a", { ...PROMPT, timeoutMs: 10 });
    await vi.advanceTimersByTimeAsync(10);
    expect(await second).toMatchObject({ code: "timeout" });
  });

  it("a silent call that hangs answers timeout", async () => {
    const pending = setup(never()).keys.exists("a");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toMatchObject({ ok: false, code: "timeout" });
  });
});

describe("the other calls", () => {
  it("create, delete, exists and isAvailable succeed", async () => {
    const { keys } = setup({ ok: true, outcome: "done" });
    expect(await keys.create("a", PROMPT)).toEqual({ ok: true });
    expect(await keys.delete("a")).toEqual({ ok: true });
    expect(await keys.isAvailable()).toEqual({ available: true });
    for (const [outcome, exists] of [
      ["exists", true],
      ["missing", false],
    ] as const) {
      expect(await setup({ ok: true, outcome }).keys.exists("a")).toEqual({ ok: true, exists });
    }
  });

  it("create never replaces a key", async () => {
    const { keys } = setup({ ok: true, outcome: "key_already_exists" });
    expect(await keys.create("a", PROMPT)).toMatchObject({ code: "key_already_exists" });
  });

  it("isAvailable gives the reason", async () => {
    const { keys } = setup({ ok: true, outcome: "not_configured" });
    expect(await keys.isAvailable()).toMatchObject({
      available: false,
      reason: "not_configured",
    });
  });

  it("an older binary answers native_load_failed", async () => {
    const { keys } = setup({ ok: true }, { startKeyOperation: undefined });
    expect(await keys.unlock("a", PROMPT)).toMatchObject({ code: "native_load_failed" });
    expect(await keys.isAvailable()).toMatchObject({ reason: "native_load_failed" });
  });
});

describe("invalid arguments throw at once", () => {
  const { keys } = setup({ ok: true, outcome: "done" });
  const throws = (call: () => unknown) =>
    expect(call).toThrow(expect.objectContaining({ code: "invalid_argument" }));

  it.each(["", "a/b", "a b", "é", "a\n", "x".repeat(65), undefined, 7])("name %o", (name) => {
    const bad = name as string;
    throws(() => createProtectedKeysWith({ namespace: bad }, new InProcessDriver()));
    throws(() => keys.create(bad, PROMPT));
    throws(() => keys.unlock(bad, PROMPT));
    throws(() => keys.exists(bad));
    throws(() => keys.delete(bad));
  });

  it.each([
    undefined,
    {},
    { reason: "" },
    { ...PROMPT, timeoutMs: 0 },
    { ...PROMPT, window: "x" },
    { ...PROMPT, allowDevicePassword: false },
  ])("options %o", (options) => {
    throws(() => keys.unlock("a", options as never));
    throws(() => keys.create("a", options as never));
  });

  it("no config, or a bad logger", () => {
    throws(() => createProtectedKeysWith(undefined as never, new InProcessDriver()));
    throws(() =>
      createProtectedKeysWith({ namespace: "a", logger: {} as never }, new InProcessDriver()),
    );
  });
});
