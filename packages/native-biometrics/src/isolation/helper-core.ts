// The helper process logic (isolation "process"), separated from `helper.ts` so
// it can be tested in-process with fakes. `helper.ts` only wires the real
// process objects in. A crash or hang in the helper ends only the helper; the
// app gets `helper_failed` and keeps running.
import type { DriverInfo, InProcessDriver } from "../driver.js";
import { osError } from "../make-error.js";
import { type HelperMessage, messageId, PROTOCOL_VERSION, parseParentMessage } from "./protocol.js";

/** Electron utilityProcess: `process.parentPort`. */
export interface ParentPort {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { data: unknown }) => void): void;
}

/** The slice of `process` the helper uses (child_process.fork: `process.send`). */
export interface HelperProcess {
  pid: number;
  send?(message: unknown): unknown;
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "disconnect", listener: () => void): unknown;
  exit(code?: number): unknown;
}

export interface HelperEnvironment {
  parentPort?: ParentPort | undefined;
  process: HelperProcess;
  driver: Pick<InProcessDriver, "availability" | "startVerify" | "cancel" | "info" | "load">;
}

export interface Helper {
  /** Handles one raw message from the parent; never throws or rejects. */
  onMessage(raw: unknown): void;
  /** Same, resolving when the message has been fully handled (for tests). */
  handle(raw: unknown): Promise<void>;
}

/** Starts the helper: subscribes to the parent, loads the binary, then reports ready. */
export function startHelper(env: HelperEnvironment): Helper {
  const { parentPort, process: proc, driver } = env;

  const send = (message: HelperMessage): void => {
    try {
      if (parentPort !== undefined) parentPort.postMessage(message);
      else proc.send?.(message);
    } catch {
      // Parent gone; we exit on disconnect.
    }
  };

  /** Answers a request that could not be handled, so that its caller never waits forever. */
  const refuse = (raw: unknown, detail: string): void => {
    const id = messageId(raw);
    if (id === undefined) return;
    const failure = osError(undefined, detail, undefined).toJSON();
    send({ v: PROTOCOL_VERSION, id, type: "result", payload: { ok: false, failure } });
  };

  // Pending native verify ids, by the parent's id for that verify.
  const verifyIds = new Map<number, number>();

  async function handle(raw: unknown): Promise<void> {
    const message = parseParentMessage(raw);
    if (message === undefined) {
      refuse(raw, "the helper could not read the request");
      send({ v: PROTOCOL_VERSION, type: "log", payload: { event: "helper.bad_message" } });
      return;
    }
    switch (message.type) {
      case "ping":
        send({ v: PROTOCOL_VERSION, type: "pong" });
        return;
      case "availability":
        send({
          v: PROTOCOL_VERSION,
          id: message.id,
          type: "result",
          payload: await driver.availability(message.payload.policy),
        });
        return;
      case "verify": {
        const { owner, message: text, ifHidden, policy } = message.payload;
        const { id: nativeId, result } = driver.startVerify(owner, text, ifHidden, policy);
        verifyIds.set(message.id, nativeId);
        const answer = await result;
        verifyIds.delete(message.id);
        send({ v: PROTOCOL_VERSION, id: message.id, type: "result", payload: answer });
        return;
      }
      case "cancel": {
        const nativeId = verifyIds.get(message.payload.verifyId);
        if (nativeId !== undefined) driver.cancel(nativeId);
        return;
      }
      case "info": {
        const info: DriverInfo = await driver.info();
        send({ v: PROTOCOL_VERSION, id: message.id, type: "result", payload: info });
        return;
      }
    }
  }

  function onMessage(raw: unknown): void {
    handle(raw).catch((error: unknown) => {
      refuse(raw, String(error));
      send({
        v: PROTOCOL_VERSION,
        type: "log",
        payload: { event: "helper.error", message: String(error) },
      });
    });
  }

  if (parentPort !== undefined) {
    parentPort.on("message", (event) => onMessage(event.data));
  } else {
    proc.on("message", onMessage);
    // Exit when the parent goes away, so no orphan holds the .node file (D14).
    proc.on("disconnect", () => proc.exit(0));
  }

  // Load the binary before reporting ready, so a load that hangs is caught by the
  // parent's start-up watchdog (scenario L6). A load *failure* is not a helper
  // failure: it is reported per call as native_load_failed.
  driver.load();
  send({ v: PROTOCOL_VERSION, type: "ready", payload: { pid: proc.pid } });

  return { onMessage, handle };
}
