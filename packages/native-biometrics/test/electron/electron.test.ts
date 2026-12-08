// Electron helpers with a fake Electron (PLAN.md Phase 5). The real-Electron
// e2e run (Playwright) needs Windows and lands with the device tests.
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { registerBiometricsIpc } from "../../src/electron/index.js";
import { exposeBiometrics } from "../../src/electron/preload.js";
import { createMockBiometrics } from "../../src/testing.js";

function fakeElectron() {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const app = new EventEmitter();
  const powerMonitor = new EventEmitter();
  const window = Object.assign(new EventEmitter(), {
    minimized: true,
    visible: true,
    restored: 0,
    isDestroyed: () => false,
    isMinimized() {
      return this.minimized;
    },
    isVisible() {
      return this.visible;
    },
    restore() {
      this.minimized = false;
      this.restored += 1;
    },
    show() {},
    getNativeWindowHandle: () => {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(0x10n);
      return b;
    },
  });
  const electron = {
    ipcMain: {
      handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) =>
        handlers.set(channel, fn),
      removeHandler: (channel: string) => handlers.delete(channel),
    },
    BrowserWindow: { fromWebContents: () => window },
    app,
    powerMonitor,
  };
  const sender = Object.assign(new EventEmitter(), { id: 7 });
  const invoke = (channel: string, ...args: unknown[]) =>
    handlers.get(`native-biometrics:${channel}`)?.({ sender }, ...args);
  return { electron, handlers, app, powerMonitor, window, sender, invoke };
}

describe("registerBiometricsIpc", () => {
  it("verifies for a trusted sender, restores the minimized window, runs onVerified", async () => {
    const f = fakeElectron();
    const client = createMockBiometrics();
    let verified = 0;
    registerBiometricsIpc({
      client,
      isTrustedSender: (wc) => wc === f.sender,
      onVerified: () => {
        verified += 1;
      },
      electron: f.electron as never,
    });
    await expect(f.invoke("verify", { reason: "Unlock" })).resolves.toEqual({ ok: true });
    expect(f.window.restored).toBe(1);
    expect(verified).toBe(1);
    expect(client.calls[0]?.owned).toBe(true);
  });

  it("refuses untrusted senders without details", async () => {
    const f = fakeElectron();
    registerBiometricsIpc({
      client: createMockBiometrics(),
      isTrustedSender: () => false,
      electron: f.electron as never,
    });
    await expect(f.invoke("verify", { reason: "Unlock" })).resolves.toEqual({
      ok: false,
      code: "invalid_argument",
      message: "Request refused.",
    });
    await expect(f.invoke("is-available")).resolves.toMatchObject({
      available: false,
      message: "Request refused.",
    });
  });

  it("validates renderer input instead of throwing", async () => {
    const f = fakeElectron();
    registerBiometricsIpc({
      client: createMockBiometrics(),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    await expect(f.invoke("verify", { reason: "" })).resolves.toMatchObject({
      code: "invalid_argument",
    });
    await expect(f.invoke("verify", "not an object")).resolves.toMatchObject({
      code: "invalid_argument",
    });
    await expect(f.invoke("verify", { reason: "x", timeoutMs: -5 })).resolves.toMatchObject({
      code: "invalid_argument",
    });
    // Same cap as verify() (decision 0019), answered instead of thrown.
    await expect(f.invoke("verify", { reason: "x".repeat(251) })).resolves.toMatchObject({
      code: "invalid_argument",
      message: expect.stringMatching(/the limit is 250/),
    });
  });

  it("the renderer gets code + message only; onFailed gets the full error", async () => {
    const f = fakeElectron();
    let failedWith: unknown;
    registerBiometricsIpc({
      client: createMockBiometrics({ next: "retries_exhausted" }),
      isTrustedSender: () => true,
      onFailed: (result) => {
        failedWith = result.error.toJSON();
      },
      electron: f.electron as never,
    });
    const answer = await f.invoke("verify", { reason: "Unlock" });
    expect(answer).toEqual({
      ok: false,
      code: "retries_exhausted",
      message: "Too many failed attempts; biometrics are temporarily locked.",
    });
    expect(failedWith).toMatchObject({
      code: "retries_exhausted",
      details: { platform: process.platform },
    });
  });

  it.each([
    ["window closed", (f: ReturnType<typeof fakeElectron>) => f.window.emit("closed")],
    ["app quitting", (f: ReturnType<typeof fakeElectron>) => f.app.emit("before-quit")],
    ["system suspend", (f: ReturnType<typeof fakeElectron>) => f.powerMonitor.emit("suspend")],
    ["screen locked", (f: ReturnType<typeof fakeElectron>) => f.powerMonitor.emit("lock-screen")],
    ["renderer cancel()", (f: ReturnType<typeof fakeElectron>) => void f.invoke("cancel")],
  ])("aborts an open prompt when: %s (W8, W9)", async (_name, trigger) => {
    const f = fakeElectron();
    registerBiometricsIpc({
      client: createMockBiometrics({ delayMs: 5_000 }),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const pending = f.invoke("verify", { reason: "Unlock" });
    await new Promise((r) => setTimeout(r, 10));
    trigger(f);
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
  });

  it("app quit shuts the client down: ends prompts the main process started itself", async () => {
    const f = fakeElectron();
    const client = createMockBiometrics({ delayMs: 5_000 });
    registerBiometricsIpc({ client, isTrustedSender: () => true, electron: f.electron as never });
    // An auto-lock timer in main, not through IPC.
    const fromMain = client.verify({ reason: "Unlock" });
    await new Promise((r) => setTimeout(r, 10));
    f.app.emit("will-quit");
    await expect(fromMain).resolves.toMatchObject({ ok: false, code: "aborted" });
  });

  it("a second request from the same window answers already_in_progress", async () => {
    const f = fakeElectron();
    registerBiometricsIpc({
      client: createMockBiometrics({ delayMs: 50 }),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const first = f.invoke("verify", { reason: "Unlock" });
    await expect(f.invoke("verify", { reason: "Unlock" })).resolves.toMatchObject({
      code: "already_in_progress",
    });
    await expect(first).resolves.toEqual({ ok: true });
  });

  it("dispose removes the handlers and listeners", () => {
    const f = fakeElectron();
    const dispose = registerBiometricsIpc({
      client: createMockBiometrics(),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    dispose();
    expect(f.handlers.size).toBe(0);
    expect(f.app.listenerCount("before-quit")).toBe(0);
    expect(f.app.listenerCount("will-quit")).toBe(0);
  });
});

describe("exposeBiometrics", () => {
  it("exposes isAvailable/verify/cancel that only forward reason and timeoutMs", async () => {
    const calls: unknown[][] = [];
    let exposed: unknown;
    exposeBiometrics({
      key: "bio",
      electron: {
        contextBridge: {
          exposeInMainWorld: (key, api) => {
            exposed = { key, api };
          },
        },
        ipcRenderer: {
          invoke: async (...args) => {
            calls.push(args);
            return { ok: true };
          },
        },
      },
    });
    const { key, api } = exposed as { key: string; api: { verify(o: unknown): Promise<unknown> } };
    expect(key).toBe("bio");
    await api.verify({ reason: "Unlock", timeoutMs: 1000, window: 123n, extra: "dropped" });
    expect(calls[0]).toEqual(["native-biometrics:verify", { reason: "Unlock", timeoutMs: 1000 }]);
  });
});
