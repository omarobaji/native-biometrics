// The helper process (isolation "process"). Loads the binary with the same
// loader, answers requests, and dies with its parent. A crash or hang here
// ends only this process; the app gets `helper_failed` and keeps running.
//
// Runs as an Electron utilityProcess (process.parentPort) or a child_process.fork (process.send).
import { type DriverInfo, InProcessDriver } from "../driver.js";
import { type HelperMessage, PROTOCOL_VERSION, parseParentMessage } from "./protocol.js";

interface ParentPort {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { data: unknown }) => void): void;
}

const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort;

function send(message: HelperMessage): void {
  try {
    if (parentPort !== undefined) parentPort.postMessage(message);
    else process.send?.(message);
  } catch {
    // Parent gone; we exit on disconnect.
  }
}

const driver = new InProcessDriver();
// Pending native verify ids, by the parent's id for that verify.
const verifyIds = new Map<number, number>();

async function handle(raw: unknown): Promise<void> {
  const message = parseParentMessage(raw);
  if (message === undefined) {
    send({ v: PROTOCOL_VERSION, type: "log", payload: { event: "helper.bad_message" } });
    return;
  }
  switch (message.type) {
    case "availability":
      send({
        v: PROTOCOL_VERSION,
        id: message.id,
        type: "result",
        payload: await driver.availability(),
      });
      return;
    case "verify": {
      const { owner, message: text, ifHidden } = message.payload;
      const { id: nativeId, result } = driver.startVerify(owner, text, ifHidden);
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
  process.on("message", onMessage);
  // Exit when the parent goes away, so no orphan holds the .node file (D14).
  process.on("disconnect", () => process.exit(0));
}

// Load the binary before reporting ready, so a load that hangs is caught by the
// parent's start-up watchdog (scenario L6). A load *failure* is not a helper
// failure: it is reported per call as native_load_failed.
driver.load();
send({ v: PROTOCOL_VERSION, type: "ready", payload: { pid: process.pid } });
