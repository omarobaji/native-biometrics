// The helper process logic, in-process with fakes: the same code the real helper
// runs, minus the spawn (scenarios L6, I5, D14, D16, X9). `process.test.ts`
// covers the real spawned helper end to end.
import { describe, expect, it } from "vitest";
import type { DriverVerify } from "../../src/driver.js";
import {
  type HelperEnvironment,
  type HelperProcess,
  startHelper,
} from "../../src/isolation/helper-core.js";

type Sent = Record<string, unknown>;

function fakes(options: { usePort?: boolean } = {}) {
  const sent: Sent[] = [];
  const handlers: { message?: (m: unknown) => void; disconnect?: () => void } = {};
  let portListener: ((event: { data: unknown }) => void) | undefined;
  const exits: number[] = [];
  const cancels: number[] = [];
  const driverCalls: string[] = [];
  const policies: unknown[] = [];
  let resolveVerify: ((a: DriverVerify) => void) | undefined;

  const proc: HelperProcess = {
    pid: 4242,
    send: (m) => void sent.push(m as Sent),
    on: ((event: string, listener: never) => {
      if (event === "message") handlers.message = listener;
      else handlers.disconnect = listener;
    }) as HelperProcess["on"],
    exit: (code) => void exits.push(code ?? 0),
  };
  const driver = {
    load: () => void driverCalls.push("load"),
    availability: async (policy: unknown) => {
      policies.push(policy);
      return { ok: true as const, availability: "available" };
    },
    startVerify: (_owner: unknown, _message: unknown, _ifHidden: unknown, policy: unknown) => {
      policies.push(policy);
      return {
        id: 9,
        result: new Promise<DriverVerify>((resolve) => {
          resolveVerify = resolve;
        }),
      };
    },
    cancel: (id: number) => void cancels.push(id),
    info: async () => ({ loaded: true }),
  } as unknown as HelperEnvironment["driver"];

  const env: HelperEnvironment = {
    process: proc,
    driver,
    ...(options.usePort
      ? {
          parentPort: {
            postMessage: (m: unknown) => void sent.push(m as Sent),
            on: (_e: "message", l: (event: { data: unknown }) => void) => {
              portListener = l;
            },
          },
        }
      : {}),
  };
  return {
    env,
    sent,
    handlers,
    exits,
    cancels,
    driverCalls,
    policies,
    answerVerify: (a: DriverVerify) => resolveVerify?.(a),
    portListener: () => portListener,
  };
}

/** The default policy: Touch ID or the device password. */
const POLICY = { allowDevicePassword: true };

describe("startHelper", () => {
  it("loads the binary, then reports ready with its pid", () => {
    const f = fakes();
    startHelper(f.env);
    expect(f.driverCalls).toEqual(["load"]);
    expect(f.sent).toEqual([{ v: 1, type: "ready", payload: { pid: 4242 } }]);
  });

  it("answers availability and info with the request id", async () => {
    const f = fakes();
    const helper = startHelper(f.env);
    await helper.handle({ v: 1, id: 1, type: "availability", payload: { policy: POLICY } });
    await helper.handle({ v: 1, id: 2, type: "info" });
    expect(f.sent.slice(1)).toEqual([
      { v: 1, id: 1, type: "result", payload: { ok: true, availability: "available" } },
      { v: 1, id: 2, type: "result", payload: { loaded: true } },
    ]);
  });

  it("verify: replies with the native answer once it arrives", async () => {
    const f = fakes();
    const helper = startHelper(f.env);
    const done = helper.handle({
      v: 1,
      id: 5,
      type: "verify",
      payload: { owner: null, message: "Unlock", ifHidden: "restore", policy: POLICY },
    });
    f.answerVerify({ ok: true, outcome: "verified" });
    await done;
    expect(f.sent.at(-1)).toEqual({
      v: 1,
      id: 5,
      type: "result",
      payload: { ok: true, outcome: "verified" },
    });
  });

  it("passes the policy from the parent to the driver", async () => {
    const f = fakes();
    const helper = startHelper(f.env);
    const vault = { allowDevicePassword: false, fallbackTitle: "", cancelTitle: "Not now" };
    await helper.handle({
      v: 1,
      id: 1,
      type: "availability",
      payload: { policy: { allowDevicePassword: false } },
    });
    const done = helper.handle({
      v: 1,
      id: 2,
      type: "verify",
      payload: { owner: null, message: "unlock your vault", ifHidden: "restore", policy: vault },
    });
    f.answerVerify({ ok: true, outcome: "verified" });
    await done;
    expect(f.policies).toEqual([{ allowDevicePassword: false }, vault]);
  });

  it("cancel maps the parent's verify id to the native id; unknown ids are ignored", async () => {
    const f = fakes();
    const helper = startHelper(f.env);
    const done = helper.handle({
      v: 1,
      id: 5,
      type: "verify",
      payload: { owner: "7", message: "x", ifHidden: "fail", policy: POLICY },
    });
    await helper.handle({ v: 1, id: 6, type: "cancel", payload: { verifyId: 5 } });
    await helper.handle({ v: 1, id: 7, type: "cancel", payload: { verifyId: 99 } });
    expect(f.cancels).toEqual([9]);
    f.answerVerify({ ok: false, error: { kind: "canceled" } });
    await done;
    // Once answered, the id is forgotten.
    await helper.handle({ v: 1, id: 8, type: "cancel", payload: { verifyId: 5 } });
    expect(f.cancels).toEqual([9]);
  });

  it("a malformed message is logged, never fatal", async () => {
    const f = fakes();
    const helper = startHelper(f.env);
    await helper.handle({ v: 99, nonsense: true });
    await helper.handle("garbage");
    expect(f.sent.slice(1)).toEqual([
      { v: 1, type: "log", payload: { event: "helper.bad_message" } },
      { v: 1, type: "log", payload: { event: "helper.bad_message" } },
    ]);
  });

  it("a malformed request with an id is refused, so its caller does not wait forever", async () => {
    const f = fakes();
    const helper = startHelper(f.env);
    await helper.handle({ v: 1, id: 3, type: "verify", payload: { owner: 5 } });
    expect(f.sent[1]).toMatchObject({
      id: 3,
      type: "result",
      payload: { ok: false, failure: { code: "unknown" } },
    });
  });

  it("answers a ping at once, also while a prompt is open", async () => {
    const f = fakes();
    const helper = startHelper(f.env);
    const open = helper.handle({
      v: 1,
      id: 5,
      type: "verify",
      payload: { owner: null, message: "x", ifHidden: "restore", policy: POLICY },
    });
    await helper.handle({ v: 1, id: 6, type: "ping" });
    expect(f.sent.at(-1)).toEqual({ v: 1, type: "pong" });
    f.answerVerify({ ok: true, outcome: "verified" });
    await open;
  });

  it("onMessage answers for a throwing driver and logs it instead of rejecting", async () => {
    const f = fakes();
    f.env.driver.availability = async () => {
      throw new Error("driver exploded");
    };
    const helper = startHelper(f.env);
    helper.onMessage({ v: 1, id: 1, type: "availability", payload: { policy: POLICY } });
    await new Promise((r) => setTimeout(r, 0));
    expect(f.sent.at(-2)).toMatchObject({
      id: 1,
      type: "result",
      payload: { ok: false, failure: { code: "unknown" } },
    });
    expect(f.sent.at(-1)).toEqual({
      v: 1,
      type: "log",
      payload: { event: "helper.error", message: "Error: driver exploded" },
    });
  });

  it("fork mode: listens on process messages and exits when the parent disconnects (D14)", async () => {
    const f = fakes();
    startHelper(f.env);
    f.handlers.message?.({ v: 1, id: 3, type: "info" });
    await new Promise((r) => setTimeout(r, 0));
    expect(f.sent.at(-1)).toMatchObject({ id: 3, type: "result" });
    f.handlers.disconnect?.();
    expect(f.exits).toEqual([0]);
  });

  it("utilityProcess mode: uses parentPort, and does not exit on its own", async () => {
    const f = fakes({ usePort: true });
    startHelper(f.env);
    expect(f.sent[0]).toMatchObject({ type: "ready" });
    f.portListener()?.({ data: { v: 1, id: 4, type: "info" } });
    await new Promise((r) => setTimeout(r, 0));
    expect(f.sent.at(-1)).toMatchObject({ id: 4, type: "result" });
    expect(f.handlers.message).toBeUndefined();
    expect(f.exits).toEqual([]);
  });

  it("a send failure (parent gone) is swallowed", async () => {
    const f = fakes();
    f.env.process.send = () => {
      throw new Error("channel closed");
    };
    expect(() => startHelper(f.env)).not.toThrow();
  });
});
