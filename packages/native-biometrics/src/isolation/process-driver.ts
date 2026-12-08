// Isolation "process": native code runs in a helper (Electron utilityProcess, or
// child_process.fork in plain Node), so a native crash or hang ends only the
// helper, never the app (scenarios L6, I5, D16, X9).
import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type {
  Driver,
  DriverAvailability,
  DriverFailure,
  DriverInfo,
  DriverVerify,
  IfWindowHidden,
  NativePolicy,
} from "../driver.js";
import type { SafeLogger } from "../logger.js";
import { helperError } from "../make-error.js";
import type { NormalizedConfig } from "../options/validate.js";
import {
  type HelperMessage,
  type ParentMessage,
  PROTOCOL_VERSION,
  parseHelperMessage,
} from "./protocol.js";

/** At most this many helper restarts per window, then stay failed until `reload()`. */
export const MAX_RESTARTS = 3;
export const RESTART_WINDOW_MS = 60_000;

/** A running helper, whatever spawned it. */
export interface HelperChannel {
  send(message: ParentMessage): void;
  onMessage(listener: (message: unknown) => void): void;
  /** `code` is the exit code, or null when killed by a signal. */
  onExit(listener: (code: number | null) => void): void;
  onSpawnError(listener: (error: Error) => void): void;
  kill(): void;
}

export type HelperSpawner = (helperPath: string) => HelperChannel;

export function helperScriptPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const bundled = join(here, "helper.cjs");
  // Running from source (tests in this repo): use the built helper in dist/.
  const fromSource = join(here, "..", "..", "dist", "helper.cjs");
  return existsSync(bundled) || !existsSync(fromSource) ? bundled : fromSource;
}

interface ElectronUtility {
  utilityProcess?: {
    fork(
      modulePath: string,
      args: string[],
      options: { serviceName: string; stdio: "inherit" },
    ): {
      postMessage(message: unknown): void;
      on(event: "message", listener: (message: unknown) => void): void;
      on(event: "exit", listener: (code: number) => void): void;
      on(event: "error", listener: (...args: unknown[]) => void): void;
      kill(): boolean;
    };
  };
}

/** Electron main process → utilityProcess; anything else → child_process.fork. */
export const defaultSpawner: HelperSpawner = (helperPath) => {
  const isElectronMain =
    typeof process.versions["electron"] === "string" &&
    (process as { type?: string }).type === "browser";
  if (isElectronMain) {
    const electron = createRequire(import.meta.url)("electron") as ElectronUtility;
    if (electron.utilityProcess !== undefined) {
      const child = electron.utilityProcess.fork(helperPath, [], {
        serviceName: "native-biometrics",
        stdio: "inherit",
      });
      return {
        send: (message) => child.postMessage(message),
        onMessage: (listener) => child.on("message", listener),
        onExit: (listener) => child.on("exit", (code) => listener(code)),
        onSpawnError: (listener) =>
          child.on("error", (...args) => listener(new Error(args.map(String).join(" ")))),
        kill: () => {
          child.kill();
        },
      };
    }
  }
  const child = fork(helperPath, [], {
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    serialization: "json",
  });
  return {
    send: (message) => {
      if (child.connected) child.send(message);
    },
    onMessage: (listener) => child.on("message", listener),
    onExit: (listener) => child.on("exit", (code) => listener(code)),
    onSpawnError: (listener) => child.on("error", listener),
    kill: () => {
      child.kill();
    },
  };
};

/**
 * Isolation "worker": the helper runs in a `worker_thread` of this process
 * (decision 0007, feature 0006). Same protocol and watchdog as a process; a
 * native crash still ends the whole process.
 */
export const workerSpawner: HelperSpawner = (helperPath) => {
  // Kept referenced, like the process helper: a script awaiting verify()
  // must not exit mid-prompt. client.shutdown() terminates it.
  const worker = new Worker(helperPath);
  return {
    send: (message) => worker.postMessage(message),
    onMessage: (listener) => worker.on("message", listener),
    onExit: (listener) => worker.on("exit", (code) => listener(code)),
    // An uncaught error in the worker ends it: "exit" follows and reports
    // `crashed`. A failure to start the worker at all arrives here too.
    onSpawnError: (listener) => worker.on("error", listener),
    kill: () => {
      void worker.terminate();
    },
  };
};

type Pending = { resolve: (value: DriverAvailability | DriverVerify | DriverInfo) => void };

export class ProcessDriver implements Driver {
  readonly #config: NormalizedConfig;
  readonly #logger: SafeLogger;
  readonly #spawner: HelperSpawner;
  readonly #helperPath: string;
  #channel: HelperChannel | undefined;
  #ready: Promise<DriverFailure | undefined> | undefined;
  #pending = new Map<number, Pending>();
  #nextId = 1;
  #restarts: number[] = [];
  #stopping = false;

  constructor(
    config: NormalizedConfig,
    logger: SafeLogger,
    spawner: HelperSpawner = defaultSpawner,
    helperPath: string = helperScriptPath(),
  ) {
    this.#config = config;
    this.#logger = logger;
    this.#spawner = spawner;
    this.#helperPath = helperPath;
  }

  /** `helper_failed` for this driver's isolation mode ("process" or "worker"). */
  #helperError(
    reason: Parameters<typeof helperError>[0],
    options: Omit<NonNullable<Parameters<typeof helperError>[1]>, "isolation"> = {},
  ) {
    const isolation = this.#config.isolation === "worker" ? "worker" : "process";
    return helperError(reason, { ...options, isolation });
  }

  async availability(policy: NativePolicy): Promise<DriverAvailability> {
    const failure = await this.#ensureHelper();
    if (failure) return failure;
    return (await this.#request({
      v: PROTOCOL_VERSION,
      id: this.#id(),
      type: "availability",
      payload: { policy },
    })) as DriverAvailability;
  }

  startVerify(
    owner: string | null,
    message: string,
    ifHidden: IfWindowHidden,
    policy: NativePolicy,
  ): { id: number; result: Promise<DriverVerify> } {
    const id = this.#id();
    const result = (async (): Promise<DriverVerify> => {
      const failure = await this.#ensureHelper();
      if (failure) return failure;
      return (await this.#request({
        v: PROTOCOL_VERSION,
        id,
        type: "verify",
        payload: { owner, message, ifHidden, policy },
      })) as DriverVerify;
    })();
    return { id, result };
  }

  cancel(id: number): void {
    this.#channel?.send({
      v: PROTOCOL_VERSION,
      id: this.#id(),
      type: "cancel",
      payload: { verifyId: id },
    });
  }

  async info(): Promise<DriverInfo> {
    const failure = await this.#ensureHelper();
    if (failure) return { loaded: false, failure: failure.failure };
    return (await this.#request({
      v: PROTOCOL_VERSION,
      id: this.#id(),
      type: "info",
    })) as DriverInfo;
  }

  async shutdown(): Promise<void> {
    const channel = this.#channel;
    if (channel === undefined) return;
    this.#stopping = true;
    const exited = new Promise<void>((resolve) => {
      channel.onExit(() => resolve());
      setTimeout(resolve, 2_000); // never hang shutdown (auto-update path, D14)
    });
    channel.kill();
    await exited;
    this.#failAll(this.#helperError("crashed").toJSON());
    this.#channel = undefined;
    this.#ready = undefined;
    this.#stopping = false;
  }

  // -------------------------------------------------------------------------

  #id(): number {
    const id = this.#nextId;
    this.#nextId += 1;
    return id;
  }

  #request(message: ParentMessage): Promise<DriverAvailability | DriverVerify | DriverInfo> {
    return new Promise((resolve) => {
      this.#pending.set(message.id, { resolve });
      try {
        this.#channel?.send(message);
      } catch {
        this.#pending.delete(message.id);
        resolve({ ok: false, failure: this.#helperError("crashed").toJSON() });
      }
    });
  }

  /** Starts the helper if needed. Resolves a failure if it cannot run. */
  #ensureHelper(): Promise<DriverFailure | undefined> {
    if (this.#ready !== undefined) return this.#ready;
    const ready = this.#start();
    this.#ready = ready;
    // A failed start must not be cached: a spawner that throws synchronously fails
    // before `#ready` is assigned above, so clear it here as well as in `#start`.
    void ready.then((failure) => {
      if (failure !== undefined && this.#ready === ready) this.#ready = undefined;
    });
    return ready;
  }

  #start(): Promise<DriverFailure | undefined> {
    const now = Date.now();
    this.#restarts = this.#restarts.filter((t) => now - t < RESTART_WINDOW_MS);
    if (this.#restarts.length > MAX_RESTARTS) {
      // Crash loop: stay failed until reload() creates a new driver.
      return Promise.resolve({
        ok: false,
        failure: this.#helperError("crashed", {
          details: {
            osMessage: `helper restarted ${MAX_RESTARTS} times within ${RESTART_WINDOW_MS / 1000} s; call reload() to try again`,
          },
        }).toJSON(),
      });
    }
    this.#restarts.push(now);

    return new Promise((resolve) => {
      let started = false;
      // Declared before `finishStart`: a spawner that throws calls it before the timer exists.
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const finishStart = (failure: DriverFailure | undefined) => {
        if (started) return;
        started = true;
        clearTimeout(watchdog);
        if (failure !== undefined) {
          this.#ready = undefined; // next call may try again (rate-limited)
        }
        resolve(failure);
      };

      let channel: HelperChannel;
      try {
        channel = this.#spawner(this.#helperPath);
      } catch (error) {
        this.#logger.error({ event: "helper.spawn_failed", message: String(error) });
        finishStart({
          ok: false,
          failure: this.#helperError("spawn_failed", {
            details: { osMessage: String(error) },
          }).toJSON(),
        });
        return;
      }
      this.#channel = channel;
      const startedAt = Date.now();

      watchdog = setTimeout(() => {
        this.#logger.error({
          event: "helper.start_timeout",
          timeoutMs: this.#config.helperStartupTimeoutMs,
        });
        // Record the reason before killing: kill() fires the exit handler ("crashed").
        finishStart({
          ok: false,
          failure: this.#helperError("start_timeout", {
            values: { helperStartupTimeoutMs: this.#config.helperStartupTimeoutMs },
            details: { durationMs: Date.now() - startedAt },
          }).toJSON(),
        });
        channel.kill();
      }, this.#config.helperStartupTimeoutMs);

      channel.onSpawnError((error) => {
        this.#logger.error({ event: "helper.spawn_failed", message: error.message });
        const failure = this.#helperError("spawn_failed", {
          details: { osMessage: error.message },
        }).toJSON();
        finishStart({ ok: false, failure });
        this.#failAll(failure);
      });

      channel.onMessage((raw) => {
        const message = parseHelperMessage(raw);
        if ("invalid" in message) {
          this.#logger.error({ event: "helper.bad_message", problem: message.invalid });
          return;
        }
        this.#onMessage(message, () => {
          this.#logger.info({ event: "helper.ready", durationMs: Date.now() - startedAt });
          finishStart(undefined);
        });
      });

      channel.onExit((code) => {
        if (this.#channel === channel) {
          this.#channel = undefined;
          this.#ready = undefined;
        }
        if (this.#stopping) return;
        // Exit code 0 is a clean exit we did not ask for (typically the app is
        // quitting); open calls still fail below, but it is not a crash.
        if (code === 0) this.#logger.warn({ event: "helper.exit", code });
        else this.#logger.error({ event: "helper.exit", code });
        const failure = this.#helperError("crashed", {
          details: {
            osMessage: `helper exited with code ${code === null ? "null (killed)" : String(code)}`,
          },
        }).toJSON();
        finishStart({ ok: false, failure });
        this.#failAll(failure);
      });
    });
  }

  #onMessage(message: HelperMessage, onReady: () => void): void {
    switch (message.type) {
      case "ready":
        onReady();
        return;
      case "log":
        this.#logger.debug({ ...message.payload, isolation: "process" });
        return;
      case "result": {
        const pending = this.#pending.get(message.id);
        if (pending === undefined) return; // late reply for a request we already answered
        this.#pending.delete(message.id);
        pending.resolve(message.payload);
        return;
      }
    }
  }

  #failAll(failure: DriverFailure["failure"]): void {
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const p of pending) p.resolve({ ok: false, failure });
  }
}
