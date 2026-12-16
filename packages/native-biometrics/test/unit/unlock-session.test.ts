// GR3 (experimental): unlock sessions over the mock client and scripted power events.
// Scenarios S1–S8 in design/SCENARIOS.md.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { electronPowerEvents, type PowerMonitorLike } from "../../src/electron/index.js";
import { BiometricError } from "../../src/errors.js";
import { createUnlockSession, type LockReason, type UnlockSession } from "../../src/session.js";
import { createMockBiometrics, createMockPowerEvents } from "../../src/testing.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const REASON = { defaults: { reason: "Unlock" } };

/** Starts an unlock and lets the mock's zero-delay timer run under fake timers. */
const go = (session: UnlockSession, options?: Parameters<UnlockSession["unlock"]>[0]) => {
  const result = session.unlock(options);
  return vi.advanceTimersByTimeAsync(0).then(() => result);
};

const setup = (next: Parameters<typeof createMockBiometrics>[0] = {}, extra = {}) => {
  const client = createMockBiometrics({ ...REASON, ...next });
  const power = createMockPowerEvents();
  const session = createUnlockSession({
    client,
    graceMs: 60_000,
    relockOnIdleMs: 300_000,
    powerEvents: power,
    ...extra,
  });
  return { client, power, session };
};

describe("S1 unlock only prompts while locked", () => {
  it("starts locked, prompts once, then answers from the session", async () => {
    const { client, session } = setup();
    expect(session.isUnlocked()).toBe(false);
    expect(await go(session, { reason: "Open vault" })).toEqual({ ok: true });
    expect(session.isUnlocked()).toBe(true);
    expect(await go(session)).toEqual({ ok: true });
    expect(client.calls).toHaveLength(1);
  });
});

describe("S2 grace period", () => {
  it("expires after graceMs and prompts again", async () => {
    const { client, session } = setup();
    const reasons: LockReason[] = [];
    session.onLock((r) => reasons.push(r));
    await go(session);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(session.isUnlocked()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(session.isUnlocked()).toBe(false);
    expect(reasons).toEqual(["grace_expired"]);
    await go(session);
    expect(client.calls).toHaveLength(2);
  });

  it("trusts the clock when timers lag (sleep)", async () => {
    const { session } = setup();
    await go(session);
    vi.setSystemTime(Date.now() + 61_000); // timers do not fire, the clock jumps
    expect(session.isUnlocked()).toBe(false);
  });

  it("Infinity stays unlocked until a signal or lock()", async () => {
    const { session } = setup({}, { graceMs: Number.POSITIVE_INFINITY });
    await go(session);
    await vi.advanceTimersByTimeAsync(10 * 24 * 3600 * 1000);
    expect(session.isUnlocked()).toBe(true);
    session.lock();
    expect(session.isUnlocked()).toBe(false);
  });
});

describe("S3 re-lock on lock screen, suspend and idle", () => {
  it.each([
    ["lock_screen", (p: ReturnType<typeof createMockPowerEvents>) => p.emitLock()],
    ["suspend", (p: ReturnType<typeof createMockPowerEvents>) => p.emitSuspend()],
    ["idle", (p: ReturnType<typeof createMockPowerEvents>) => p.emitIdle(300_000)],
  ] as const)("%s locks the session and the next unlock prompts", async (reason, emit) => {
    const { client, power, session } = setup();
    const seen: LockReason[] = [];
    session.onLock((r) => seen.push(r));
    await go(session);
    emit(power);
    expect(session.isUnlocked()).toBe(false);
    expect(seen).toEqual([reason]);
    await go(session);
    expect(client.calls).toHaveLength(2);
  });

  it("honours relockOnLock/relockOnSuspend: false and subscribes to nothing it does not need", async () => {
    const { power, session } = setup({}, { relockOnLock: false, relockOnSuspend: false });
    expect(power.subscribers).toEqual({ lock: 0, suspend: 0, idle: 1 });
    await go(session);
    power.emitLock();
    power.emitSuspend();
    expect(session.isUnlocked()).toBe(true);
  });

  it("idle shorter than the threshold does nothing", async () => {
    const { power, session } = setup();
    await go(session);
    power.emitIdle(299_999);
    expect(session.isUnlocked()).toBe(true);
  });

  it("without powerEvents only the grace period and lock() apply", async () => {
    const { session } = setup({}, { powerEvents: undefined, relockOnIdleMs: undefined });
    await go(session);
    expect(session.isUnlocked()).toBe(true);
  });

  it("a signal that cannot be set up throws, and drops the ones already set up", () => {
    let lockListeners = 0;
    const create = () =>
      setup(
        {},
        {
          relockOnIdleMs: undefined,
          powerEvents: {
            onLock() {
              lockListeners += 1;
              return () => {
                lockListeners -= 1;
              };
            },
            onSuspend() {
              throw new Error("no powerMonitor");
            },
          },
        },
      );
    expect(create).toThrow(/"powerEvents.onSuspend" failed.*no powerMonitor/);
    expect(lockListeners).toBe(0);
  });

  it.each([
    ["relockOnLock", { relockOnLock: true }],
    ["relockOnSuspend", { relockOnSuspend: true }],
    ["relockOnIdleMs", { relockOnIdleMs: 1000 }],
  ])("%s without its signal is refused instead of ignored", (name, options) => {
    const client = createMockBiometrics(REASON);
    for (const powerEvents of [undefined, {}]) {
      expect(() =>
        createUnlockSession({ client, graceMs: Infinity, ...options, powerEvents } as never),
      ).toThrow(new RegExp(`"${name}" needs "powerEvents\\.`));
    }
  });
});

describe("S4 concurrent unlock() shares one prompt", () => {
  it("two callers, one prompt, same result", async () => {
    const { client, session } = setup({ delayMs: 1000 });
    const a = session.unlock();
    const b = session.unlock();
    expect(b).toBe(a);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await a).toEqual({ ok: true });
    expect(client.calls).toHaveLength(1);
  });
});

describe("S5 a failed prompt leaves the session locked", () => {
  it.each(["canceled", "retries_exhausted", "not_configured"] as const)("%s", async (outcome) => {
    const { client, session } = setup({ next: [outcome, "verified"] });
    const first = await go(session);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.code).toBe(outcome);
    expect(session.isUnlocked()).toBe(false);
    expect(await go(session)).toEqual({ ok: true });
    expect(client.calls).toHaveLength(2);
  });
});

describe("S6 nothing is cached across a lock event", () => {
  it("a lock while the prompt is open cancels it and the session stays locked", async () => {
    const { power, session } = setup({ delayMs: 5000 });
    const pending = session.unlock();
    power.emitLock();
    await vi.advanceTimersByTimeAsync(5000);
    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("aborted");
    expect(session.isUnlocked()).toBe(false);
  });

  it("lock() while a prompt is open also cancels it", async () => {
    const { session } = setup({ delayMs: 5000 });
    const pending = session.unlock();
    session.lock();
    await vi.advanceTimersByTimeAsync(5000);
    expect((await pending).ok).toBe(false);
    expect(session.isUnlocked()).toBe(false);
  });

  it("a success after the lock is reported as aborted, never as unlocked", async () => {
    // A client that ignores the abort and still answers ok.
    const client = createMockBiometrics(REASON);
    let release: (() => void) | undefined;
    const slow = {
      ...client,
      isolation: client.isolation,
      verify: () =>
        new Promise<{ ok: true }>((resolve) => {
          release = () => resolve({ ok: true });
        }),
    };
    const session = createUnlockSession({ client: slow as never, graceMs: 1000 });
    const pending = session.unlock();
    session.lock();
    release?.();
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(session.isUnlocked()).toBe(false);
  });
  it("an unlock() right after a lock opens a new prompt instead of reusing the cancelled one", async () => {
    const { client, session } = setup({ delayMs: 5000 });
    const first = session.unlock();
    session.lock();
    const second = session.unlock();
    await vi.advanceTimersByTimeAsync(5000);
    expect((await first).ok).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await second).toEqual({ ok: true });
    expect(session.isUnlocked()).toBe(true);
    expect(client.calls).toHaveLength(2);
  });

  it("a client that rejects does not leave the session stuck", async () => {
    const client = createMockBiometrics(REASON);
    let fail = true;
    const flaky = {
      ...client,
      isolation: client.isolation,
      verify: (o?: never) => (fail ? Promise.reject(new Error("boom")) : client.verify(o)),
    };
    const session = createUnlockSession({ client: flaky as never, graceMs: 1000 });
    await expect(session.unlock()).rejects.toThrow("boom");
    fail = false;
    expect(await go(session)).toEqual({ ok: true });
  });
});

describe("S7 lock(), onLock and dispose", () => {
  it("lock() is idempotent and notifies only on a real unlocked → locked change", async () => {
    const { session } = setup();
    const seen: LockReason[] = [];
    const stop = session.onLock((r) => seen.push(r));
    session.lock();
    expect(seen).toEqual([]);
    await go(session);
    session.lock();
    session.lock();
    expect(seen).toEqual(["manual"]);
    stop();
    await go(session);
    session.lock();
    expect(seen).toEqual(["manual"]);
  });

  it("a throwing listener does not stop the others", async () => {
    const { session } = setup();
    const seen: string[] = [];
    session.onLock(() => {
      throw new Error("boom");
    });
    session.onLock(() => seen.push("second"));
    await go(session);
    session.lock();
    expect(seen).toEqual(["second"]);
  });

  it("dispose() locks and stops listening to power events", async () => {
    const { power, session } = setup();
    await go(session);
    session.dispose();
    expect(session.isUnlocked()).toBe(false);
    expect(power.subscribers).toEqual({ lock: 0, suspend: 0, idle: 0 });
  });
});

describe("S8 arguments", () => {
  const client = createMockBiometrics(REASON);
  it.each([
    [{ client, graceMs: 0 }],
    [{ client, graceMs: -1 }],
    [{ client, graceMs: Number.NaN }],
    [{ client, graceMs: 2_147_483_648 }],
    [{ client, graceMs: "10" }],
    [{ graceMs: 10 }],
    [{ client, graceMs: 10, relockOnLock: "yes" }],
    [{ client, graceMs: 10, relockOnIdleMs: 0 }],
    [{ client, graceMs: 10, relockOnIdelMs: 1000 }], // misspelled
    [{ client, graceMs: 10, powerEvents: { onLock: 1 } }],
    [null],
  ])("rejects %j with invalid_argument", (options) => {
    try {
      createUnlockSession(options as never);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BiometricError);
      expect((error as BiometricError).code).toBe("invalid_argument");
    }
  });

  it("invalid verify options throw from unlock() synchronously", () => {
    const { session } = setup();
    expect(() => session.unlock({ timeoutMs: 0 })).toThrow(/timeoutMs/);
  });

  it("onLock needs a function", () => {
    const { session } = setup();
    expect(() => session.onLock(1 as never)).toThrow(BiometricError);
  });

  it("passes the session's verifyOptions and lets a call override them", async () => {
    const { client, session } = setup({}, { verifyOptions: { reason: "A" } });
    await go(session, { reason: "BB" });
    expect(client.calls[0]?.reasonLength).toBe(2);
  });
});

describe("electronPowerEvents", () => {
  const monitor = () => {
    const listeners = new Map<string, Set<() => void>>();
    let idleSeconds = 0;
    const m: PowerMonitorLike = {
      on: (e, l) => void (listeners.get(e) ?? listeners.set(e, new Set()).get(e))?.add(l),
      removeListener: (e, l) => void listeners.get(e)?.delete(l),
      getSystemIdleTime: () => idleSeconds,
    };
    return {
      m,
      emit: (e: string) => {
        for (const l of [...(listeners.get(e) ?? [])]) l();
      },
      count: (e: string) => listeners.get(e)?.size ?? 0,
      setIdle: (s: number) => {
        idleSeconds = s;
      },
    };
  };

  it("maps lock-screen and suspend, and unsubscribes", async () => {
    const mon = monitor();
    const session = createUnlockSession({
      client: createMockBiometrics(REASON),
      graceMs: 60_000,
      powerEvents: electronPowerEvents({ powerMonitor: mon.m }),
    });
    await go(session);
    mon.emit("lock-screen");
    expect(session.isUnlocked()).toBe(false);
    await go(session);
    mon.emit("suspend");
    expect(session.isUnlocked()).toBe(false);
    session.dispose();
    expect(mon.count("lock-screen")).toBe(0);
    expect(mon.count("suspend")).toBe(0);
  });

  it("polls idle time and fires once per idle stretch", async () => {
    const mon = monitor();
    const events = electronPowerEvents({ powerMonitor: mon.m, pollMs: 1000 });
    const cb = vi.fn();
    const stop = events.onIdle?.(10_000, cb);
    mon.setIdle(5);
    await vi.advanceTimersByTimeAsync(2000);
    expect(cb).not.toHaveBeenCalled();
    mon.setIdle(10);
    await vi.advanceTimersByTimeAsync(3000);
    expect(cb).toHaveBeenCalledTimes(1);
    mon.setIdle(0);
    await vi.advanceTimersByTimeAsync(1000);
    mon.setIdle(11);
    await vi.advanceTimersByTimeAsync(1000);
    expect(cb).toHaveBeenCalledTimes(2);
    stop?.();
    mon.setIdle(0);
    await vi.advanceTimersByTimeAsync(1000);
    mon.setIdle(30);
    await vi.advanceTimersByTimeAsync(5000);
    expect(cb).toHaveBeenCalledTimes(2);
  });
});
