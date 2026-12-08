// Entry point of the helper (isolation "process" or "worker"). Runs as an
// Electron utilityProcess (process.parentPort), a child_process.fork
// (process.send) or a worker_thread (worker_threads.parentPort). All logic
// lives in helper-core.ts, which is tested in-process; this file only wires in
// the real objects and is deliberately tiny.
import { isMainThread, parentPort as workerPort } from "node:worker_threads";
import { InProcessDriver } from "../driver.js";
import { type HelperProcess, type ParentPort, startHelper } from "./helper-core.js";

/** A worker's parentPort delivers raw messages; helper-core expects `{ data }` events. */
function fromWorkerPort(): ParentPort | undefined {
  if (isMainThread || workerPort === null) return undefined;
  const port = workerPort;
  return {
    postMessage: (message) => port.postMessage(message),
    on: (_event, listener) => {
      port.on("message", (data: unknown) => listener({ data }));
    },
  };
}

startHelper({
  parentPort: fromWorkerPort() ?? (process as unknown as { parentPort?: ParentPort }).parentPort,
  process: process as unknown as HelperProcess,
  driver: new InProcessDriver(),
});
