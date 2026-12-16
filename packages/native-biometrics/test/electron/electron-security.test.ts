// EL3: what the main-process handler does with hostile or broken input from the
// renderer side: sender frame, throwing app callbacks, extra fields, channels.
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { registerBiometricsIpc } from "../../src/electron/index.js";
import { createMockBiometrics } from "../../src/testing.js";

function fake() {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isMinimized: () => false,
    isVisible: () => true,
    restore() {},
    show() {},
    getNativeWindowHandle: () => {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(0x10n);
      return b;
    },
  });
  const electron = {
    ipcMain: {
      handle: (c: string, fn: (event: unknown, ...a: unknown[]) => unknown) => handlers.set(c, fn),
      removeHandler: (c: string) => handlers.delete(c),
    },
    BrowserWindow: { fromWebContents: () => win },
    app: Object.assign(new EventEmitter(), {}),
    powerMonitor: Object.assign(new EventEmitter(), {}),
  };
  const sender = Object.assign(new EventEmitter(), { id: 1 });
  const call = (channel: string, event: object, ...args: unknown[]) =>
    handlers.get(`native-biometrics:${channel}`)?.({ sender, ...event }, ...args);
  return { electron, handlers, call, sender };
}

const main = { url: "app://main/index.html", parent: null };
const child = { url: "https://evil.example/", parent: main };

describe("Electron helper security (EL3)", () => {
  it("only registers the three namespaced channels", () => {
    const f = fake();
    registerBiometricsIpc({
      client: createMockBiometrics(),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    expect([...f.handlers.keys()].sort()).toEqual([
      "native-biometrics:cancel",
      "native-biometrics:is-available",
      "native-biometrics:verify",
    ]);
  });

  it("passes the sender frame so the app can refuse sub-frames", async () => {
    const f = fake();
    const client = createMockBiometrics();
    registerBiometricsIpc({
      client,
      isTrustedSender: (_wc, frame) => frame?.parent === null && frame.url.startsWith("app://"),
      electron: f.electron as never,
    });
    await expect(f.call("verify", { senderFrame: child }, { reason: "x" })).resolves.toMatchObject({
      ok: false,
      message: "Request refused.",
    });
    await expect(f.call("verify", { senderFrame: null }, { reason: "x" })).resolves.toMatchObject({
      ok: false,
    });
    expect(client.calls).toHaveLength(0);
    await expect(f.call("verify", { senderFrame: main }, { reason: "x" })).resolves.toEqual({
      ok: true,
    });
  });

  it("refuses all three channels when isTrustedSender throws, without leaking its error", async () => {
    const f = fake();
    const client = createMockBiometrics();
    registerBiometricsIpc({
      client,
      isTrustedSender: () => {
        throw new Error("secret-internal-detail");
      },
      electron: f.electron as never,
    });
    const results = [
      await f.call("is-available", {}),
      await f.call("verify", {}, { reason: "x" }),
      await f.call("cancel", {}),
    ];
    expect(JSON.stringify(results)).not.toContain("secret-internal-detail");
    expect(results[1]).toMatchObject({ ok: false, code: "invalid_argument" });
    expect(client.calls).toHaveLength(0);
  });

  it("a throwing onVerified fails closed and does not echo its error to the renderer", async () => {
    const f = fake();
    registerBiometricsIpc({
      client: createMockBiometrics(),
      isTrustedSender: () => true,
      onVerified: () => {
        throw new Error("token=abc123");
      },
      electron: f.electron as never,
    });
    const result = await f.call("verify", {}, { reason: "x" });
    expect(result).toMatchObject({ ok: false, code: "unknown" });
    expect(JSON.stringify(result)).not.toContain("abc123");
  });

  it.each([
    ["the page navigates away", { isMainFrame: true, isSameDocument: false }, false],
    ["a sub-frame navigates", { isMainFrame: false, isSameDocument: false }, true],
    ["the page only changes its #fragment", { isMainFrame: true, isSameDocument: true }, true],
  ])("while the prompt is open, %s", async (_name, navigation, unlocked) => {
    const f = fake();
    let verified = 0;
    registerBiometricsIpc({
      client: createMockBiometrics({ delayMs: 40 }),
      isTrustedSender: () => true, // looks at the window only, so it cannot notice
      onVerified: () => {
        verified += 1;
      },
      electron: f.electron as never,
    });
    const pending = f.call("verify", { senderFrame: main }, { reason: "x" });
    f.sender.emit("did-start-navigation", navigation);
    await expect(pending).resolves.toMatchObject(
      unlocked ? { ok: true } : { ok: false, code: "aborted" },
    );
    expect(verified).toBe(unlocked ? 1 : 0);
  });

  it("a sender that is no longer trusted when the prompt ends gets no unlock", async () => {
    const f = fake();
    const frame = { ...main };
    const calls: string[] = [];
    registerBiometricsIpc({
      client: createMockBiometrics({ delayMs: 20 }),
      isTrustedSender: (_wc, sender) => sender?.url.startsWith("app://") === true,
      onVerified: () => void calls.push("verified"),
      onFailed: (result) => void calls.push(result.code),
      electron: f.electron as never,
    });
    const pending = f.call("verify", { senderFrame: frame }, { reason: "x" });
    frame.url = "https://evil.example/";
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
    expect(calls).toEqual(["aborted"]);
  });

  it("refuses a misspelled option, which would silently drop a policy", () => {
    const f = fake();
    expect(() =>
      registerBiometricsIpc({
        client: createMockBiometrics(),
        isTrustedSender: () => true,
        resolveOptons: () => ({ allowDevicePassword: false }),
        electron: f.electron as never,
      } as never),
    ).toThrow(/unknown option "resolveOptons"/);
    expect(f.handlers.size).toBe(0);
  });

  it("refuses renderer fields outside the allow-list, such as a window handle, without prompting", async () => {
    const f = fake();
    const client = createMockBiometrics();
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const answer = await f.call("verify", {}, { reason: "x", hwnd: 99, window: 5, signal: "no" });
    expect(answer).toEqual({
      ok: false,
      code: "invalid_argument",
      message: 'Option "hwnd" is not allowed from the renderer.',
    });
    expect(client.calls).toHaveLength(0);
  });
});

// Decision 0022 (D-M10), MAC-034: renderer allow-list, per-window options, locks through IPC.
describe("renderer options and per-window policy (MAC-034)", () => {
  it("refuses a security option from the renderer, even a valid one", async () => {
    const f = fake();
    const client = createMockBiometrics({ platform: "darwin" });
    registerBiometricsIpc({ client, isTrustedSender: () => true, electron: f.electron as never });
    const answer = await f.call("verify", {}, { reason: "x", allowDevicePassword: true });
    expect(answer).toMatchObject({ ok: false, code: "invalid_argument" });
    expect(client.calls).toHaveLength(0);
  });

  it("rendererOptions: [] lets only the main process decide; the reason comes from defaults", async () => {
    const f = fake();
    const client = createMockBiometrics({ defaults: { reason: "Unlock your vault" } });
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      rendererOptions: [],
      electron: f.electron as never,
    });
    expect(await f.call("verify", {}, { reason: "Pay 500 EUR" })).toMatchObject({
      ok: false,
      code: "invalid_argument",
      message: 'Option "reason" is not allowed from the renderer.',
    });
    // What exposeBiometrics() sends when the renderer passes nothing.
    expect(await f.call("verify", {}, { reason: undefined, timeoutMs: undefined })).toEqual({
      ok: true,
    });
    expect(client.calls).toHaveLength(1);
  });

  it("resolveOptions sets options per window, before the renderer's values", async () => {
    const f = fake();
    const client = createMockBiometrics({ platform: "darwin" });
    const seen: unknown[] = [];
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      resolveOptions: (webContents, frame) => {
        seen.push([webContents.id, frame?.url]);
        return { reason: "Open settings", allowDevicePassword: false, timeoutMs: 1_000 };
      },
      electron: f.electron as never,
    });
    expect(await f.call("verify", { senderFrame: main }, { timeoutMs: 60_000 })).toEqual({
      ok: true,
    });
    expect(seen).toEqual([[1, "app://main/index.html"]]);
    expect(client.calls[0]?.reasonLength).toBe("Open settings".length);
  });

  it("the client's locks apply through IPC: answered invalid_argument, never thrown", async () => {
    const f = fake();
    const client = createMockBiometrics({
      platform: "darwin",
      defaults: { reason: "Unlock", timeoutMs: 30_000 },
      lock: ["timeoutMs"],
    });
    registerBiometricsIpc({ client, isTrustedSender: () => true, electron: f.electron as never });
    expect(await f.call("verify", {}, { timeoutMs: 1_000 })).toEqual({
      ok: false,
      code: "invalid_argument",
      message: '"timeoutMs" is locked by the app\'s configuration.',
    });
    expect(client.calls).toHaveLength(0);
  });

  it("a throwing resolveOptions refuses the call (fail closed) and keeps its error text in main", async () => {
    const f = fake();
    const client = createMockBiometrics();
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      resolveOptions: () => {
        throw new Error("db password is hunter2");
      },
      electron: f.electron as never,
    });
    const answer = (await f.call("verify", {}, { reason: "x" })) as { message: string };
    expect(answer).toMatchObject({ ok: false, code: "unknown" });
    expect(answer.message).not.toContain("hunter2");
    expect(client.calls).toHaveLength(0);
    const availability = (await f.call("is-available", {})) as { message: string };
    expect(availability).toMatchObject({ available: false, reason: "unknown" });
    expect(availability.message).not.toContain("hunter2");
  });

  it("isAvailable() through IPC gives the renderer the biometry type for its button label", async () => {
    const f = fake();
    registerBiometricsIpc({
      client: createMockBiometrics({ platform: "darwin" }),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    expect(await f.call("is-available", {})).toEqual({ available: true, biometryType: "touch_id" });
  });

  it("isAvailable() through IPC uses the window's policy", async () => {
    const f = fake();
    const client = createMockBiometrics({ platform: "win32" });
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      resolveOptions: () => ({ allowDevicePassword: false }),
      electron: f.electron as never,
    });
    expect(await f.call("is-available", {})).toMatchObject({
      available: false,
      reason: "unsupported_platform",
    });
  });

  it("rejects an invalid rendererOptions or resolveOptions at registration", () => {
    const f = fake();
    const base = {
      client: createMockBiometrics(),
      isTrustedSender: () => true,
      electron: f.electron as never,
    };
    expect(() =>
      registerBiometricsIpc({ ...base, rendererOptions: ["allowDevicePassword"] as never }),
    ).toThrow(/rendererOptions/);
    expect(() => registerBiometricsIpc({ ...base, resolveOptions: "strict" as never })).toThrow(
      /resolveOptions/,
    );
  });
});
