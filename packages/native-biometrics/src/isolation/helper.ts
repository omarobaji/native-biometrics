// Entry point of the helper process (isolation "process"). Runs as an Electron
// utilityProcess (process.parentPort) or a child_process.fork (process.send).
// All logic lives in helper-core.ts, which is tested in-process; this file only
// wires in the real process objects and is deliberately tiny.
import { InProcessDriver } from "../driver.js";
import { type HelperProcess, type ParentPort, startHelper } from "./helper-core.js";

startHelper({
  parentPort: (process as unknown as { parentPort?: ParentPort }).parentPort,
  process: process as unknown as HelperProcess,
  driver: new InProcessDriver(),
});
