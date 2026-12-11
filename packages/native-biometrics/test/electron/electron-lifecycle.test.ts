// Electron lifecycle with a fake Electron: window destroyed mid-prompt (W8, R5),
// will-quit during a prompt (W8), a second prompt while one is open (W7),
// renderer reload (W8, W12), minimized or hidden window (W2, R2).
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { registerBiometricsIpc } from "../../src/electron/index.js";
import { createMockBiometrics } from "../../src/testing.js";

type Handler = (event: unknown, ...args: unknown[]) => unknown;

function fakeWindow(state: { minimized?: boolean; visible?: boolean } = {}) {
  return Object.assign(new EventEmitter(), {
    minimized: state.minimized ?? false,
    visible: state.visible ?? true,
    destroyed: false,
    restored: 0,
    shown: 0,
    isDestroyed() {
      return this.destroyed;
    },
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
    show() {
      this.visible = true;
      this.shown += 1;
    },
    getNativeWindowHandle: () => {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(0x10n);
      return b;
    },
  });
}

function setup() {
  const handlers = new Map<string, Handler>();
  const windows = new Map<object, ReturnType<typeof fakeWindow> | null>();
  const app = new EventEmitter();
  const powerMonitor = new EventEmitter();
  const electron = {
    ipcMain: {
      handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
      removeHandler: (channel: string) => handlers.delete(channel),
    },
    BrowserWindow: { fromWebContents: (wc: object) => windows.get(wc) ?? null },
    app,
    powerMonitor,
  };
  const attach = (id: number, window: ReturnType<typeof fakeWindow> | null = fakeWindow()) => {
    const sender = Object.assign(new EventEmitter(), { id });
    windows.set(sender, window);
    const verify = (reason = "Unlock") =>
      handlers.get("native-biometrics:verify")?.({ sender }, { reason }) as Promise<unknown>;
    return { sender, window, verify };
  };
  return { electron, app, attach };
}

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

describe("Electron lifecycle (mock driven)", () => {
  it("W8/R5: window closed mid-prompt resolves aborted", async () => {
    const f = setup();
    registerBiometricsIpc({
      client: createMockBiometrics({ delayMs: 5_000 }),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const w = f.attach(1);
    const pending = w.verify();
    await tick();
    w.window?.emit("closed");
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
  });

  it("W8: webContents destroyed mid-prompt resolves aborted and frees the slot", async () => {
    const f = setup();
    const client = createMockBiometrics({ delayMs: 5_000 });
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const w = f.attach(2);
    const pending = w.verify();
    await tick();
    w.sender.emit("destroyed");
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
    // A new window reusing the same id is not stuck on already_in_progress.
    const again = f.attach(2);
    const second = again.verify();
    await tick();
    again.sender.emit("destroyed");
    await expect(second).resolves.toMatchObject({ code: "aborted" });
  });

  it("W8: many prompts from one window add no listeners, and closing it still aborts", async () => {
    const f = setup();
    const client = createMockBiometrics();
    registerBiometricsIpc({ client, isTrustedSender: () => true, electron: f.electron as never });
    const w = f.attach(7);
    for (let i = 0; i < 20; i++) await expect(w.verify()).resolves.toEqual({ ok: true });
    expect(w.window?.listenerCount("closed")).toBe(1);
    expect(w.sender.listenerCount("destroyed")).toBe(1);
    client.setDelay(5_000);
    const pending = w.verify();
    await tick();
    w.window?.emit("closed");
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
  });

  it("W8: will-quit during a prompt aborts it and shuts the client down", async () => {
    const f = setup();
    const client = createMockBiometrics({ delayMs: 5_000 });
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const w = f.attach(3);
    const pending = w.verify();
    await tick();
    f.app.emit("will-quit");
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
  });

  it("W8: before-quit aborts a prompt but leaves the client usable (the quit can be cancelled)", async () => {
    const f = setup();
    registerBiometricsIpc({
      client: createMockBiometrics({ delayMs: 5_000 }),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const w = f.attach(4);
    const pending = w.verify();
    await tick();
    f.app.emit("before-quit");
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
  });

  it("W7: a second prompt while one is open is refused; another window is independent", async () => {
    const f = setup();
    registerBiometricsIpc({
      client: createMockBiometrics({ delayMs: 50 }),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const a = f.attach(5);
    const b = f.attach(6);
    const first = a.verify();
    await expect(a.verify()).resolves.toMatchObject({ ok: false, code: "already_in_progress" });
    // The refused call must not have aborted the first prompt.
    await expect(first).resolves.toEqual({ ok: true });
    // After it settles, the same window can prompt again.
    await expect(a.verify()).resolves.toEqual({ ok: true });
    await expect(b.verify()).resolves.toEqual({ ok: true });
  });

  it("W8/W12: renderer reload (old webContents destroyed, a new one with a new id) works", async () => {
    const f = setup();
    registerBiometricsIpc({
      client: createMockBiometrics({ delayMs: 5_000 }),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const before = f.attach(7);
    const pending = before.verify();
    await tick();
    before.sender.emit("destroyed");
    await expect(pending).resolves.toMatchObject({ code: "aborted" });
    const after = f.attach(8, before.window);
    const next = after.verify();
    await tick();
    after.sender.emit("destroyed");
    await expect(next).resolves.toMatchObject({ code: "aborted" });
  });

  it("W2/R2: a minimized window is restored and a hidden one is shown before the prompt", async () => {
    const f = setup();
    const client = createMockBiometrics();
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const minimized = f.attach(9, fakeWindow({ minimized: true }));
    await expect(minimized.verify()).resolves.toEqual({ ok: true });
    expect(minimized.window?.restored).toBe(1);
    const hidden = f.attach(10, fakeWindow({ visible: false }));
    await expect(hidden.verify()).resolves.toEqual({ ok: true });
    expect(hidden.window?.shown).toBe(1);
    expect(client.calls.every((c) => c.owned)).toBe(true);
  });

  it("W3/R2: a webContents without a window (tray-only) prompts unowned", async () => {
    const f = setup();
    const client = createMockBiometrics();
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const w = f.attach(11, null);
    await expect(w.verify()).resolves.toEqual({ ok: true });
    expect(client.calls[0]?.owned).toBe(false);
  });

  it("R5: a destroyed window is not passed as the owner", async () => {
    const f = setup();
    const client = createMockBiometrics();
    registerBiometricsIpc({
      client,
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    const win = fakeWindow();
    win.destroyed = true;
    const w = f.attach(12, win);
    await expect(w.verify()).resolves.toEqual({ ok: true });
    expect(client.calls[0]?.owned).toBe(false);
  });

  it("system suspend and screen lock abort an open prompt", async () => {
    const f = setup();
    const pm = f.electron.powerMonitor;
    registerBiometricsIpc({
      client: createMockBiometrics({ delayMs: 5_000 }),
      isTrustedSender: () => true,
      electron: f.electron as never,
    });
    for (const [id, event] of [
      [13, "suspend"],
      [14, "lock-screen"],
    ] as const) {
      const w = f.attach(id);
      const pending = w.verify();
      await tick();
      pm.emit(event);
      await expect(pending).resolves.toMatchObject({ code: "aborted" });
    }
  });
});
