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
  return { electron, handlers, call };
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

  it("ignores extra renderer fields such as a window handle", async () => {
    const f = fake();
    const client = createMockBiometrics();
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    await f.call("verify", {}, { reason: "x", hwnd: 99, window: 5, signal: "no" });
    expect(client.calls[0]?.owned).toBe(true);
    expect(Object.keys(client.calls[0] ?? {})).not.toContain("hwnd");
  });
});
