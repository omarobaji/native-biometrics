// Isolation "worker" (feature 0006): the built helper in a real worker_thread.
// The fake-channel cases (restart limit, malformed messages, cancel) are shared
// with "process" and live in process.test.ts; these prove the worker transport.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, describe, expect, it } from "vitest";
import { Client, createBiometrics } from "../../src/client.js";
import { ProcessDriver, workerSpawner } from "../../src/isolation/process-driver.js";

const here = dirname(fileURLToPath(import.meta.url));
const helperPath = join(here, "..", "..", "dist", "helper.cjs");
const helperBuilt = existsSync(helperPath);
const mockBindingPath = join(here, "..", ".native", "native-biometrics.node");
const mockBuilt = existsSync(mockBindingPath);

const dir = mkdtempSync(join(tmpdir(), "nb-worker-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function script(name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, body);
  return path;
}

function workerClient(path: string, helperStartupTimeoutMs = 3_000): Client {
  return new Client(
    { isolation: "worker", logger: undefined, helperStartupTimeoutMs },
    (config, logger) => new ProcessDriver(config, logger, workerSpawner, path),
  );
}

describe.skipIf(!helperBuilt)("isolation: worker (real worker_thread)", () => {
  it("is accepted by createBiometrics and answers through the worker", async () => {
    const client = createBiometrics({ isolation: "worker", helperStartupTimeoutMs: 10_000 });
    expect(client.isolation).toBe("worker");
    const availability = await client.isAvailable();
    if (process.platform === "linux") {
      // The loader ran inside the worker and answered like in-process.
      expect(availability).toMatchObject({ available: false, reason: "unsupported_platform" });
    }
    await client.shutdown();
  });

  it("a load that hangs forever is caught by the watchdog; the main thread keeps running", async () => {
    // Stands in for a .node load blocked by a slow antivirus scan.
    const hang = script("hang.cjs", "for (;;) {}");
    const client = workerClient(hang, 300);
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 10);
    const result = await client.verify({ reason: "x" });
    clearInterval(timer);
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    if (!result.ok) {
      expect(result.error.details.helperReason).toBe("start_timeout");
      expect(result.error.details.isolation).toBe("worker");
    }
    expect(ticks).toBeGreaterThan(5);
    await client.shutdown();
  });

  it("a worker that exits before ready resolves helper_failed / crashed", async () => {
    const dies = script("dies.cjs", "process.exit(7);");
    const client = workerClient(dies);
    const result = await client.verify({ reason: "x" });
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    if (!result.ok) {
      expect(result.error.details.helperReason).toBe("crashed");
      expect(result.error.details.osMessage).toContain("7");
    }
    await client.shutdown();
  });

  it("a worker that throws while loading resolves helper_failed, never an uncaught error", async () => {
    const throws = script("throws.cjs", 'throw new Error("load exploded");');
    const client = workerClient(throws);
    const result = await client.verify({ reason: "x" });
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    await client.shutdown();
  });

  it("a missing helper script resolves helper_failed instead of hanging", async () => {
    const client = workerClient(join(dir, "not-here.cjs"));
    const result = await client.verify({ reason: "x" });
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    if (!result.ok) expect(result.error.details.isolation).toBe("worker");
    await client.shutdown();
  });

  it("shutdown ends the worker: nothing left running", async () => {
    const client = createBiometrics({ isolation: "worker", helperStartupTimeoutMs: 10_000 });
    await client.isAvailable();
    await client.shutdown();
    // A second shutdown is harmless.
    await expect(client.shutdown()).resolves.toBeUndefined();
  });
});

describe.skipIf(!mockBuilt)("worker exit with a prompt open (Node-API environment cleanup)", () => {
  it("terminating the worker mid-prompt cancels it; the process and the binding keep working", async () => {
    // The binding's cleanup hook cancels the worker's pending prompt, so no
    // result is ever delivered into the dead environment (ARCHITECTURE §6).
    const body = `
      const { parentPort } = require("node:worker_threads");
      const binding = require(${JSON.stringify(mockBindingPath)});
      binding.mockConfigure("available", "verified", 5000);
      binding.startVerify(null, "x", "restore", { allowDevicePassword: true });
      parentPort.postMessage("started");
    `;
    const path = script("prompt-open.cjs", body);
    const worker = new Worker(path);
    await new Promise<void>((resolve, reject) => {
      worker.once("message", () => resolve());
      worker.once("error", reject);
    });
    await worker.terminate();
    await new Promise((r) => setTimeout(r, 100));

    // A fresh worker loads the same binding and gets an answer.
    const again = new Worker(
      script(
        "again.cjs",
        `
        const { parentPort } = require("node:worker_threads");
        const binding = require(${JSON.stringify(mockBindingPath)});
        binding.mockConfigure("available", "verified", 0);
        binding.startVerify(null, "x", "restore", { allowDevicePassword: true })
          .result.then((answer) => parentPort.postMessage(answer));
      `,
      ),
    );
    const answer = await new Promise((resolve, reject) => {
      again.once("message", resolve);
      again.once("error", reject);
    });
    expect(answer).toMatchObject({ ok: true, outcome: "verified" });
    await again.terminate();
  });
});
