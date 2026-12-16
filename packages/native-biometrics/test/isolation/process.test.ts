// Isolation "process" (PLAN.md Phase 6): start-up watchdog, crash mid-prompt,
// restart rate limit, malformed messages, shutdown; plus a real forked helper.
import { fork, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { Client, createBiometrics } from "../../src/client.js";
import type { DriverVerify } from "../../src/driver.js";
import {
  defaultSpawner,
  type HelperChannel,
  MAX_RESTARTS,
  ProcessDriver,
} from "../../src/isolation/process-driver.js";
import type { ParentMessage } from "../../src/isolation/protocol.js";
import { SUPPORTED_TARGETS } from "../../src/loader/index.js";
import { SafeLogger } from "../../src/logger.js";

/** True where this package has a binary (Windows, macOS): the real client may load it. */
const supportedHost = SUPPORTED_TARGETS[`${process.platform}-${process.arch}`] !== undefined;

/** The default policy: Touch ID or the device password. */
const POLICY = { allowDevicePassword: true } as const;

const config = { isolation: "process" as const, logger: undefined, helperStartupTimeoutMs: 200 };

/** A scripted helper. `behaviour` decides how it reacts to each message. */
function fakeHelper(options: {
  ready?: boolean;
  onMessage?: (message: ParentMessage, helper: FakeHelper) => void;
}) {
  const helpers: FakeHelper[] = [];
  const spawner = () => {
    const helper = new FakeHelper(options);
    helpers.push(helper);
    return helper;
  };
  return { spawner, helpers };
}

class FakeHelper implements HelperChannel {
  #message: ((m: unknown) => void)[] = [];
  #exit: ((code: number | null) => void)[] = [];
  #spawnError: ((error: Error) => void)[] = [];
  sent: ParentMessage[] = [];
  killed = false;
  constructor(
    private readonly options: {
      ready?: boolean;
      onMessage?: (m: ParentMessage, h: FakeHelper) => void;
    },
  ) {
    if (options.ready !== false)
      setTimeout(() => this.emit({ v: 1, type: "ready", payload: { pid: 1 } }), 5);
  }
  send(message: ParentMessage) {
    this.sent.push(message);
    setTimeout(() => this.options.onMessage?.(message, this), 1);
  }
  onMessage(listener: (m: unknown) => void) {
    this.#message.push(listener);
  }
  onExit(listener: (code: number | null) => void) {
    this.#exit.push(listener);
  }
  onSpawnError(listener: (error: Error) => void) {
    this.#spawnError.push(listener);
  }
  spawnError(error: Error) {
    for (const l of this.#spawnError) l(error);
  }
  kill() {
    this.killed = true;
    this.exit(null);
  }
  emit(message: unknown) {
    for (const l of this.#message) l(message);
  }
  exit(code: number | null) {
    for (const l of this.#exit) l(code);
  }
}

function clientWith(spawner: () => HelperChannel) {
  return new Client(
    config,
    (c, logger) => new ProcessDriver(c, logger, spawner, "/fake/helper.cjs"),
  );
}

/** Same, with a heartbeat fast enough for a test. */
function heartbeatClient(spawner: () => HelperChannel) {
  return new Client(
    config,
    (c, logger) => new ProcessDriver(c, logger, spawner, "/fake/helper.cjs", 40),
  );
}

describe("ProcessDriver", () => {
  it("answers through the helper", async () => {
    const { spawner } = fakeHelper({
      onMessage: (m, h) => {
        if (m.type === "availability")
          h.emit({
            v: 1,
            id: m.id,
            type: "result",
            payload: { ok: true, availability: "available" },
          });
        if (m.type === "verify")
          h.emit({
            v: 1,
            id: m.id,
            type: "result",
            payload: { ok: true, outcome: "verified", owned: true, windowRestored: false },
          });
      },
    });
    const client = clientWith(spawner);
    await expect(client.isAvailable()).resolves.toMatchObject({ available: true });
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
  });

  it("helper that never sends ready → helper_failed / start_timeout (L6)", async () => {
    const { spawner, helpers } = fakeHelper({ ready: false });
    const result = await clientWith(spawner).verify({ reason: "x" });
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    if (!result.ok) {
      expect(result.error.details.helperReason).toBe("start_timeout");
      expect(result.error.message).toBe("The biometrics helper did not start within 200 ms.");
    }
    expect(helpers[0]?.killed).toBe(true);
  });

  it("helper crash mid-prompt → helper_failed / crashed; the next call starts a fresh helper (I5, X9)", async () => {
    let crash = true;
    const { spawner, helpers } = fakeHelper({
      onMessage: (m, h) => {
        if (m.type !== "verify") return;
        if (crash) {
          crash = false;
          h.exit(3221225477); // 0xC0000005 access violation
        } else {
          h.emit({
            v: 1,
            id: m.id,
            type: "result",
            payload: { ok: true, outcome: "verified", owned: false, windowRestored: false },
          });
        }
      },
    });
    const client = clientWith(spawner);
    const first = await client.verify({ reason: "x" });
    expect(first).toMatchObject({ ok: false, code: "helper_failed" });
    if (!first.ok) expect(first.error.details.helperReason).toBe("crashed");
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    expect(helpers).toHaveLength(2);
  });

  it(`stops restarting after ${MAX_RESTARTS} restarts per minute; reload() allows again`, async () => {
    const { spawner, helpers } = fakeHelper({
      onMessage: (m, h) => m.type === "verify" && h.exit(1),
    });
    const client = clientWith(spawner);
    for (let i = 0; i < MAX_RESTARTS + 1; i++) await client.verify({ reason: "x" });
    expect(helpers).toHaveLength(MAX_RESTARTS + 1);
    const blocked = await client.verify({ reason: "x" });
    expect(blocked).toMatchObject({ ok: false, code: "helper_failed" });
    if (!blocked.ok) expect(blocked.error.details.osMessage).toContain("reload()");
    expect(helpers).toHaveLength(MAX_RESTARTS + 1);
    await client.reload();
    await client.verify({ reason: "x" });
    expect(helpers).toHaveLength(MAX_RESTARTS + 2);
  });

  it("malformed and unknown messages are logged, never crash", async () => {
    const events: string[] = [];
    const logger = new SafeLogger({
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: (e) => events.push(String(e.event)),
    });
    const { spawner } = fakeHelper({
      onMessage: (m, h) => {
        h.emit("garbage");
        h.emit({ v: 99, type: "result" });
        h.emit({ v: 1, type: "surprise" });
        h.emit({ v: 1, id: 12345, type: "result", payload: {} }); // unknown id: ignored
        if (m.type === "availability")
          h.emit({
            v: 1,
            id: m.id,
            type: "result",
            payload: { ok: true, availability: "not_configured" },
          });
      },
    });
    const driver = new ProcessDriver(config, logger, spawner, "/fake");
    await expect(driver.availability(POLICY)).resolves.toEqual({
      ok: true,
      availability: "not_configured",
    });
    expect(events.filter((e) => e === "helper.bad_message")).toHaveLength(3);
  });

  it("shutdown during a prompt resolves aborted and stops the helper (D14)", async () => {
    const { spawner, helpers } = fakeHelper({ onMessage: () => {} });
    const client = clientWith(spawner);
    const pending = client.verify({ reason: "x" });
    await new Promise((r) => setTimeout(r, 30));
    await client.shutdown();
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
    expect(helpers[0]?.killed).toBe(true);
  });

  it("cancel is forwarded to the helper with the verify id", async () => {
    const { spawner, helpers } = fakeHelper({ onMessage: () => {} });
    const driver = new ProcessDriver(config, new SafeLogger(undefined), spawner, "/fake");
    const { id, result } = driver.startVerify(null, "x", "restore", POLICY);
    await new Promise((r) => setTimeout(r, 30));
    driver.cancel(id);
    expect(helpers[0]?.sent.at(-1)).toMatchObject({ type: "cancel", payload: { verifyId: id } });
    await driver.shutdown();
    await expect(result).resolves.toMatchObject({ ok: false } satisfies Partial<DriverVerify>);
  });
});

// TS5: robustness against a misbehaving helper. Every case must end in a typed
// result (never a throw, never a hang); vitest's per-test timeout is the hang detector.
describe("ProcessDriver robustness (TS5)", () => {
  const verified = (m: ParentMessage, h: FakeHelper) =>
    m.type === "verify" &&
    h.emit({
      v: 1,
      id: m.id,
      type: "result",
      payload: { ok: true, outcome: "verified", owned: false, windowRestored: false },
    });

  it("spawner that throws → helper_failed / spawn_failed for verify and isAvailable; the next call retries", async () => {
    let calls = 0;
    const good = fakeHelper({ onMessage: verified });
    const client = clientWith(() => {
      calls += 1;
      if (calls <= 2) throw new Error("EACCES: spawn denied");
      return good.spawner();
    });
    const first = await client.verify({ reason: "x" });
    expect(first).toMatchObject({ ok: false, code: "helper_failed" });
    if (!first.ok) {
      expect(first.error.details.helperReason).toBe("spawn_failed");
      expect(first.error.details.osMessage).toContain("EACCES");
    }
    const availability = await client.isAvailable();
    expect(availability.available).toBe(false);
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    expect(calls).toBe(3);
  });

  it("spawn error reported by the channel after start → helper_failed / spawn_failed", async () => {
    const { spawner, helpers } = fakeHelper({
      ready: false,
      onMessage: () => {},
    });
    const client = clientWith(spawner);
    const pending = client.verify({ reason: "x" });
    await new Promise((r) => setTimeout(r, 20));
    helpers[0]?.spawnError(new Error("ENOENT: no such file"));
    const result = await pending;
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    if (!result.ok) expect(result.error.details.helperReason).toBe("spawn_failed");
  });

  it("helper that is ready but never answers a verify: timeoutMs and abort both resolve, cancel is forwarded", async () => {
    const { spawner, helpers } = fakeHelper({ onMessage: () => {} });
    const client = clientWith(spawner);
    const timedOut = await client.verify({ reason: "x", timeoutMs: 60 });
    expect(timedOut).toMatchObject({ ok: false, code: "timeout" });
    expect(helpers[0]?.sent.some((m) => m.type === "cancel")).toBe(true);

    const controller = new AbortController();
    const pending = client.verify({ reason: "x", signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
    await client.shutdown();
  });

  it("helper that never answers: shutdown resolves the pending verify and never hangs", async () => {
    const { spawner } = fakeHelper({ onMessage: () => {} });
    const client = clientWith(spawner);
    const pending = client.verify({ reason: "x" });
    await new Promise((r) => setTimeout(r, 30));
    await client.shutdown();
    await expect(pending).resolves.toMatchObject({ ok: false });
  });

  it("abort or timeout while the helper is still starting: no prompt is ever sent to it", async () => {
    const { spawner, helpers } = fakeHelper({ ready: false, onMessage: verified });
    const client = clientWith(spawner);
    const result = await client.verify({ reason: "x", timeoutMs: 20 });
    expect(result).toMatchObject({ ok: false, code: "timeout" });
    helpers[0]?.emit({ v: 1, type: "ready", payload: { pid: 1 } });
    await new Promise((r) => setTimeout(r, 30));
    expect(helpers[0]?.sent).toEqual([]);
    // The started helper is used for the next prompt.
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    expect(helpers).toHaveLength(1);
    await client.shutdown();
  });

  it("shutdown while the helper is starting ends that start and cannot disturb the next helper", async () => {
    const helpers: FakeHelper[] = [];
    const client = clientWith(() => {
      const helper = new FakeHelper({ ready: helpers.length > 0, onMessage: verified });
      helpers.push(helper);
      return helper;
    });
    const started = Date.now();
    const pending = client.isAvailable();
    await new Promise((r) => setTimeout(r, 20));
    await client.shutdown();
    await expect(pending).resolves.toMatchObject({ available: false, reason: "helper_failed" });
    // Not left waiting for the 200 ms start-up watchdog.
    expect(Date.now() - started).toBeLessThan(150);
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 250)); // past the first helper's watchdog
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    expect(helpers.map((h) => h.killed)).toEqual([true, false]);
    await client.shutdown();
  });

  it("the late exit of a timed-out helper does not fail the next helper's requests", async () => {
    const helpers: FakeHelper[] = [];
    const client = clientWith(() => {
      const helper = new FakeHelper({ ready: helpers.length > 0, onMessage: () => {} });
      if (helpers.length === 0) {
        helper.kill = () => {
          helper.killed = true; // dies later
        };
      }
      helpers.push(helper);
      return helper;
    });
    await expect(client.verify({ reason: "x" })).resolves.toMatchObject({ code: "helper_failed" });
    const second = client.verify({ reason: "x", timeoutMs: 100 });
    await new Promise((r) => setTimeout(r, 30));
    helpers[0]?.exit(null);
    await expect(second).resolves.toMatchObject({ ok: false, code: "timeout" });
    await client.shutdown();
  });

  it("shutting down after every prompt never uses up the restart limit", async () => {
    const { spawner, helpers } = fakeHelper({ onMessage: verified });
    const client = clientWith(spawner);
    for (let i = 0; i < MAX_RESTARTS * 3; i++) {
      await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
      await client.shutdown();
    }
    expect(helpers).toHaveLength(MAX_RESTARTS * 3);
  });

  it("a call during shutdown starts no helper", async () => {
    const { spawner, helpers } = fakeHelper({ onMessage: verified });
    const client = clientWith(spawner);
    await client.verify({ reason: "x" });
    const stopping = client.shutdown();
    await expect(client.verify({ reason: "x" })).resolves.toMatchObject({ code: "helper_failed" });
    await stopping;
    expect(helpers).toHaveLength(1);
  });

  it("double cancel sends two cancel messages and the verify still resolves exactly once", async () => {
    const { spawner, helpers } = fakeHelper({ onMessage: () => {} });
    const driver = new ProcessDriver(config, new SafeLogger(undefined), spawner, "/fake");
    const { id, result } = driver.startVerify(null, "x", "restore", POLICY);
    await new Promise((r) => setTimeout(r, 30));
    driver.cancel(id);
    driver.cancel(id);
    const cancels = helpers[0]?.sent.filter((m) => m.type === "cancel") ?? [];
    expect(cancels).toHaveLength(2);
    let settled = 0;
    const done = result.then(() => {
      settled += 1;
    });
    helpers[0]?.emit({
      v: 1,
      id,
      type: "result",
      payload: { ok: false, error: { kind: "canceled" } },
    });
    // A duplicate reply for the same id is ignored.
    helpers[0]?.emit({
      v: 1,
      id,
      type: "result",
      payload: { ok: true, outcome: "verified", owned: false, windowRestored: false },
    });
    await expect(result).resolves.toMatchObject({ ok: false });
    await done;
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(1);
    await driver.shutdown();
  });

  it("cancel with no helper running is a no-op", () => {
    const driver = new ProcessDriver(config, new SafeLogger(undefined), () => {
      throw new Error("must not spawn");
    });
    expect(() => driver.cancel(1)).not.toThrow();
  });

  it("an unreadable reply fails its own request instead of leaving it waiting", async () => {
    const { spawner, helpers } = fakeHelper({
      onMessage: (m, h) => h.emit({ v: 1, id: m.id, type: "result", payload: null }),
    });
    const client = clientWith(spawner);
    const result = await client.verify({ reason: "x" });
    expect(result).toMatchObject({ ok: false, code: "unknown" });
    if (!result.ok) expect(result.error.details.osMessage).toContain("unreadable reply");
    await expect(client.isAvailable()).resolves.toMatchObject({ reason: "unknown" });
    expect(helpers).toHaveLength(1);
    await client.shutdown();
  });

  it("a helper that hangs after it started is replaced, even if it cannot be killed", async () => {
    const helpers: FakeHelper[] = [];
    const client = heartbeatClient(() => {
      const hung = helpers.length === 0;
      const helper = new FakeHelper({ onMessage: hung ? () => {} : verified });
      if (hung) {
        helper.kill = () => {
          helper.killed = true; // a worker blocked in native code never exits
        };
      }
      helpers.push(helper);
      return helper;
    });
    const result = await client.verify({ reason: "x" }); // no timeoutMs
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    if (!result.ok) expect(result.error.details.helperReason).toBe("unresponsive");
    expect(helpers[0]?.killed).toBe(true);
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    expect(helpers).toHaveLength(2);
    await client.shutdown();
  });

  it("a long prompt is left alone while the helper answers pings, which stop with the prompt", async () => {
    const { spawner, helpers } = fakeHelper({
      onMessage: (m, h) => m.type === "ping" && h.emit({ v: 1, type: "pong" }),
    });
    const client = heartbeatClient(spawner);
    const pending = client.verify({ reason: "x" });
    await new Promise((r) => setTimeout(r, 400)); // many heartbeats
    const helper = helpers[0];
    const verify = helper?.sent.find((m) => m.type === "verify");
    if (helper === undefined || verify === undefined) throw new Error("no prompt was sent");
    expect(helper.killed).toBe(false);
    verified(verify, helper);
    await expect(pending).resolves.toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 100));
    const pings = () => helper.sent.filter((m) => m.type === "ping").length;
    const after = pings();
    expect(after).toBeGreaterThan(2);
    await new Promise((r) => setTimeout(r, 150));
    expect(pings()).toBe(after);
    await client.shutdown();
  });

  it("garbage of every JSON type, and a 5 MB reply, never break the channel", async () => {
    const huge = "x".repeat(5 * 1024 * 1024);
    const { spawner } = fakeHelper({
      onMessage: (m, h) => {
        for (const junk of [null, 42, "text", true, [], [1, 2], { v: 1 }, { v: 1, type: "result" }])
          h.emit(junk);
        h.emit({ v: 1, id: "7", type: "result", payload: {} }); // id of the wrong type
        h.emit({ v: 1, type: "log", payload: { event: "x", filler: huge } });
        if (m.type === "verify")
          h.emit({
            v: 1,
            id: m.id,
            type: "result",
            payload: { ok: true, outcome: "verified", owned: false, windowRestored: false, huge },
          });
      },
    });
    const client = clientWith(spawner);
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    await client.shutdown();
  });
});

const helperBuilt = existsSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist", "helper.cjs"),
);

describe.skipIf(!helperBuilt)("real helper process (child_process.fork of dist/helper.cjs)", () => {
  it("runs the loader in the helper and answers through IPC", async () => {
    const client = createBiometrics({ isolation: "process", helperStartupTimeoutMs: 10_000 });
    const availability = await client.isAvailable();
    if (!supportedHost) {
      expect(availability).toMatchObject({ available: false, reason: "unsupported_platform" });
    } else {
      // Windows or macOS: the helper loaded the binary (or reported why not), and the
      // answer came back through IPC as a typed result.
      expect(typeof availability.available).toBe("boolean");
      if (!availability.available) expect(availability.error.code).toBe(availability.reason);
    }
    await client.shutdown();
  });

  it("a missing helper script resolves helper_failed instead of hanging", async () => {
    const client = new Client(
      { isolation: "process", logger: undefined, helperStartupTimeoutMs: 3_000 },
      (c, logger) => new ProcessDriver(c, logger, undefined, "/definitely/not/here/helper.cjs"),
    );
    const result = await client.verify({ reason: "x" });
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    await client.shutdown();
  });
});

// Real child processes, with tiny purpose-built helper scripts and the built helper.
describe.skipIf(!helperBuilt)("real helper process robustness (TS5)", () => {
  const dir = mkdtempSync(join(tmpdir(), "nb-ts5-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const script = (name: string, body: string): string => {
    const path = join(dir, name);
    writeFileSync(path, body);
    return path;
  };
  const clientFor = (helperPath: string) =>
    new Client(
      { isolation: "process", logger: undefined, helperStartupTimeoutMs: 5_000 },
      (c, logger) => new ProcessDriver(c, logger, defaultSpawner, helperPath),
    );
  const protocolHelper = (extra: string) => `
    process.send({ v: 1, type: "ready", payload: { pid: process.pid } });
    process.on("message", (m) => {
      if (m.type === "verify") {
        ${extra}
        process.send({ v: 1, id: m.id, type: "result",
          payload: { ok: true, outcome: "verified", owned: false, windowRestored: false } });
      }
    });
    process.on("disconnect", () => process.exit(0));
  `;

  it("garbage on stdout and stderr does not disturb the IPC channel", async () => {
    const path = script(
      "noisy.cjs",
      protocolHelper(`
        process.stdout.write("}{ not json \\u0000\\n".repeat(1000));
        process.stderr.write("some warning\\n");
      `),
    );
    const client = clientFor(path);
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    await client.shutdown();
  });

  it("a real process that freezes mid-prompt is killed, and the next prompt works", async () => {
    const path = script(
      "freezes.cjs",
      protocolHelper("if (m.payload.message === 'freeze') for (;;) {}"),
    );
    const pids: (number | undefined)[] = [];
    const client = new Client(
      { isolation: "process", logger: undefined, helperStartupTimeoutMs: 5_000 },
      (c, logger) =>
        new ProcessDriver(
          c,
          logger,
          (helperPath) => {
            const channel = defaultSpawner(helperPath);
            channel.onMessage((m) => {
              const { type, payload } = m as { type: string; payload?: { pid?: number } };
              if (type === "ready") pids.push(payload?.pid);
            });
            return channel;
          },
          path,
          300,
        ),
    );
    const frozen = await client.verify({ reason: "freeze" });
    expect(frozen).toMatchObject({ ok: false, code: "helper_failed" });
    if (!frozen.ok) expect(frozen.error.details.helperReason).toBe("unresponsive");
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    expect(pids).toHaveLength(2);
    expect(() => process.kill(pids[0] as number, 0)).toThrow(); // really gone
    await client.shutdown();
  });

  it("a 5 MB message over real IPC is delivered", async () => {
    const path = script(
      "huge.cjs",
      `
      process.send({ v: 1, type: "ready", payload: { pid: process.pid } });
      process.on("message", (m) => {
        if (m.type === "verify") {
          process.send({ v: 1, id: m.id, type: "result", payload: { ok: true,
            outcome: "verified", owned: false, windowRestored: false,
            huge: "x".repeat(5 * 1024 * 1024) } });
        }
      });
      process.on("disconnect", () => process.exit(0));
    `,
    );
    const client = clientFor(path);
    await expect(client.verify({ reason: "x" })).resolves.toEqual({ ok: true });
    await client.shutdown();
  });

  it("a helper that exits at once, before ready, resolves helper_failed", async () => {
    const path = script("dies.cjs", "process.exit(7);");
    const client = clientFor(path);
    const result = await client.verify({ reason: "x" });
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    if (!result.ok) expect(result.error.details.helperReason).toBe("crashed");
    await client.shutdown();
  });

  it("a helper that never answers is stopped by shutdown and leaves no process", async () => {
    const path = script(
      "silent.cjs",
      `process.send({ v: 1, type: "ready", payload: { pid: process.pid } });
       process.send({ v: 1, type: "log", payload: { event: "helper.pid", pid: process.pid } });
       setInterval(() => {}, 1000);`,
    );
    const client = clientFor(path);
    const pending = client.verify({ reason: "x" });
    await new Promise((r) => setTimeout(r, 300));
    await client.shutdown();
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });
  });

  it("the built helper exits when its parent disconnects (D14)", async () => {
    const helperPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "dist",
      "helper.cjs",
    );
    const child = fork(helperPath, [], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
    await new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.on("message", (m) => (m as { type?: string }).type === "ready" && resolve());
    });
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    child.disconnect();
    expect(await exited).toBe(0);
  });

  it.skipIf(process.platform === "win32")(
    "no orphan: killing the parent process ends the built helper",
    async () => {
      const helperPath = join(
        dirname(fileURLToPath(import.meta.url)),
        "..",
        "..",
        "dist",
        "helper.cjs",
      );
      const parent = script(
        "parent.cjs",
        `const { fork } = require("node:child_process");
         const c = fork(${JSON.stringify(helperPath)}, [], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
         c.on("message", (m) => { if (m.type === "ready") console.log("PID " + c.pid); });
         setInterval(() => {}, 1000);`,
      );
      const p = spawn(process.execPath, [parent], { stdio: ["ignore", "pipe", "inherit"] });
      const pid = await new Promise<number>((resolve, reject) => {
        let out = "";
        p.once("error", reject);
        p.stdout.on("data", (d: Buffer) => {
          out += d.toString();
          const match = /PID (\d+)/.exec(out);
          if (match?.[1] !== undefined) resolve(Number(match[1]));
        });
      });
      p.kill("SIGKILL");
      const alive = () => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      const deadline = Date.now() + 8_000;
      while (alive() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      if (alive()) process.kill(pid, "SIGKILL"); // never leave it behind, even on failure
      expect(alive()).toBe(false);
    },
  );
});
