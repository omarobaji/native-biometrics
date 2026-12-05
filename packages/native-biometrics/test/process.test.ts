// Isolation "process" (PLAN.md Phase 6): start-up watchdog, crash mid-prompt,
// restart rate limit, malformed messages, shutdown; plus a real forked helper.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Client, createBiometrics } from "../src/client.js";
import type { DriverVerify } from "../src/driver.js";
import {
  type HelperChannel,
  MAX_RESTARTS,
  ProcessDriver,
} from "../src/isolation/process-driver.js";
import type { ParentMessage } from "../src/isolation/protocol.js";
import { SafeLogger } from "../src/logger.js";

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
  onSpawnError() {}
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
      expect(result.error.message).toBe(
        "The biometrics helper process did not start within 200 ms.",
      );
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
    await expect(driver.availability()).resolves.toEqual({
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
    const { id, result } = driver.startVerify(null, "x", "restore");
    await new Promise((r) => setTimeout(r, 30));
    driver.cancel(id);
    expect(helpers[0]?.sent.at(-1)).toMatchObject({ type: "cancel", payload: { verifyId: id } });
    await driver.shutdown();
    await expect(result).resolves.toMatchObject({ ok: false } satisfies Partial<DriverVerify>);
  });
});

const helperBuilt = existsSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "helper.cjs"),
);

describe.skipIf(!helperBuilt)("real helper process (child_process.fork of dist/helper.cjs)", () => {
  it("runs the loader in the helper and answers through IPC", async () => {
    const client = createBiometrics({ isolation: "process", helperStartupTimeoutMs: 10_000 });
    const availability = await client.isAvailable();
    if (process.platform !== "win32") {
      expect(availability).toMatchObject({ available: false, reason: "unsupported_platform" });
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
