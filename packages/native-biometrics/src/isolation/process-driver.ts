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
import { helperError, osError } from "../make-error.js";
import type { NormalizedConfig } from "../options/validate.js";
import {
  type HelperMessage,
  messageId,
  type ParentMessage,
  PROTOCOL_VERSION,
  parseHelperMessage,
} from "./protocol.js";

/** At most this many helper restarts per window, then stay failed until `reload()`. */
export const MAX_RESTARTS = 3;
export const RESTART_WINDOW_MS = 60_000;

/** How often a helper with open requests is asked whether it still runs. */
export const HEARTBEAT_MS = 3_000;
/**
 * Unanswered pings before the helper counts as hung. Two, not one: after the
 * computer sleeps, our timer can fire before the answer to the first is read.
 */
export const MAX_UNANSWERED_PINGS = 2;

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
  // must not exit mid-prompt. client.shutdown() terminates it, unless it is
  // blocked in native code: Node.js cannot interrupt that, and process.exit()
  // then waits for the thread (ARCHITECTURE.md §7). "process" has no such limit.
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

/** One helper, from spawn to exit. */
interface RunningHelper {
  channel: HelperChannel;
  /** `shutdown()` is ending it: its exit is expected, not a crash. */
  stopping: boolean;
  /** Ends a start that is still waiting for "ready". Does nothing once started. */
  abandonStart: (failure: DriverFailure) => void;
  /** Runs while requests are open. */
  heartbeat: ReturnType<typeof setInterval> | undefined;
  /** Pings sent since the helper's last message. */
  unansweredPings: number;
}

interface Pending {
  /** The helper the request was sent to: another helper's exit must not fail it. */
  helper: RunningHelper;
  resolve: (value: DriverAvailability | DriverVerify | DriverInfo) => void;
}

export class ProcessDriver implements Driver {
  readonly #config: NormalizedConfig;
  readonly #logger: SafeLogger;
  readonly #spawner: HelperSpawner;
  readonly #helperPath: string;
  readonly #heartbeatMs: number;
  #helper: RunningHelper | undefined;
  #ready: Promise<DriverFailure | undefined> | undefined;
  #pending = new Map<number, Pending>();
  /** Verifies waiting for the helper to start, not sent yet. */
  #waiting = new Map<number, { canceled: boolean }>();
  #nextId = 1;
  #restarts: number[] = [];
  #shutdown: Promise<void> | undefined;

  constructor(
    config: NormalizedConfig,
    logger: SafeLogger,
    spawner: HelperSpawner = defaultSpawner,
    helperPath: string = helperScriptPath(),
    heartbeatMs: number = HEARTBEAT_MS,
  ) {
    this.#config = config;
    this.#logger = logger;
    this.#spawner = spawner;
    this.#helperPath = helperPath;
    this.#heartbeatMs = heartbeatMs;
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
    const waiting = { canceled: false };
    this.#waiting.set(id, waiting);
    const result = (async (): Promise<DriverVerify> => {
      const failure = await this.#ensureHelper();
      this.#waiting.delete(id);
      if (failure) return failure;
      // Timed out or aborted while the helper was starting: never show the dialog.
      if (waiting.canceled) return { ok: false, error: { kind: "canceled" } };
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
    const waiting = this.#waiting.get(id);
    if (waiting !== undefined) {
      // Not sent yet. A cancel sent now would reach the helper before the verify
      // it is for, be ignored, and the dialog would open after all.
      waiting.canceled = true;
      return;
    }
    this.#helper?.channel.send({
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

  shutdown(): Promise<void> {
    this.#shutdown ??= this.#stopHelper().finally(() => {
      this.#shutdown = undefined;
    });
    return this.#shutdown;
  }

  async #stopHelper(): Promise<void> {
    const helper = this.#helper;
    if (helper === undefined) return;
    helper.stopping = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const exited = new Promise<void>((resolve) => {
      helper.channel.onExit(() => resolve());
      timer = setTimeout(resolve, 2_000); // never hang shutdown (auto-update path, D14)
    });
    helper.channel.kill();
    await exited;
    clearTimeout(timer);
    const failure = this.#helperError("crashed").toJSON();
    helper.abandonStart({ ok: false, failure });
    this.#failAll(helper, failure);
    this.#forget(helper);
    // A start the app ended itself says nothing about stability: it must not
    // use up the restart limit.
    this.#restarts.pop();
  }

  // -------------------------------------------------------------------------

  #id(): number {
    const id = this.#nextId;
    this.#nextId += 1;
    return id;
  }

  #request(message: ParentMessage): Promise<DriverAvailability | DriverVerify | DriverInfo> {
    const helper = this.#helper;
    if (helper === undefined) {
      // The helper ended between becoming ready and this request.
      return Promise.resolve({ ok: false, failure: this.#helperError("crashed").toJSON() });
    }
    return new Promise((resolve) => {
      this.#pending.set(message.id, { helper, resolve });
      this.#startHeartbeat(helper);
      try {
        helper.channel.send(message);
      } catch {
        this.#pending.delete(message.id);
        resolve({ ok: false, failure: this.#helperError("crashed").toJSON() });
      }
    });
  }

  /**
   * Pings `helper` while it has open requests. The start-up watchdog covers only
   * the start; without this, a helper that hangs later would keep every call
   * waiting. An open prompt does not block the helper: it still answers.
   */
  #startHeartbeat(helper: RunningHelper): void {
    if (helper.heartbeat !== undefined) return;
    helper.unansweredPings = 0;
    helper.heartbeat = setInterval(() => {
      if (![...this.#pending.values()].some((pending) => pending.helper === helper)) {
        this.#stopHeartbeat(helper);
      } else if (helper.unansweredPings >= MAX_UNANSWERED_PINGS) {
        this.#replaceHung(helper);
      } else {
        helper.unansweredPings += 1;
        try {
          helper.channel.send({ v: PROTOCOL_VERSION, id: this.#id(), type: "ping" });
        } catch {
          // The channel is closed: the exit event fails the open requests.
        }
      }
    }, this.#heartbeatMs);
    // The helper, not this timer, decides whether the process stays alive.
    helper.heartbeat.unref();
  }

  #stopHeartbeat(helper: RunningHelper): void {
    clearInterval(helper.heartbeat);
    helper.heartbeat = undefined;
  }

  /**
   * Gives up on a helper that no longer answers. Does not wait for its exit: a
   * worker blocked in native code cannot be stopped.
   */
  #replaceHung(helper: RunningHelper): void {
    this.#stopHeartbeat(helper);
    this.#logger.error({ event: "helper.unresponsive" });
    this.#forget(helper);
    this.#failAll(helper, this.#helperError("unresponsive").toJSON());
    helper.channel.kill();
  }

  /** Starts the helper if needed. Resolves a failure if it cannot run. */
  #ensureHelper(): Promise<DriverFailure | undefined> {
    if (this.#shutdown !== undefined) {
      // No new helper while one is being stopped: it would hold the binary open
      // just when the app wants to replace it (auto-update, D14).
      return Promise.resolve({ ok: false, failure: this.#helperError("crashed").toJSON() });
    }
    if (this.#ready !== undefined) return this.#ready;
    const ready = this.#start();
    this.#ready = ready;
    // A failed start must not be cached: the next call may try again (rate-limited).
    // Only this start's own promise is cleared, never a newer helper's.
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
      const helper: RunningHelper = {
        channel,
        stopping: false,
        abandonStart: finishStart,
        heartbeat: undefined,
        unansweredPings: 0,
      };
      this.#helper = helper;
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
        this.#failAll(helper, failure);
      });

      channel.onMessage((raw) => {
        helper.unansweredPings = 0;
        const message = parseHelperMessage(raw);
        if ("invalid" in message) {
          this.#logger.error({ event: "helper.bad_message", problem: message.invalid });
          this.#failUnreadable(raw, message.invalid);
          return;
        }
        this.#onMessage(message, () => {
          this.#logger.info({ event: "helper.ready", durationMs: Date.now() - startedAt });
          finishStart(undefined);
        });
      });

      channel.onExit((code) => {
        if (helper.stopping) return; // shutdown() cleans up
        this.#forget(helper);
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
        this.#failAll(helper, failure);
      });
    });
  }

  /** Forgets `helper` unless a newer one has taken its place. */
  #forget(helper: RunningHelper): void {
    if (this.#helper !== helper) return;
    this.#helper = undefined;
    this.#ready = undefined;
  }

  /** A reply that cannot be read is still the only reply its request will get. */
  #failUnreadable(raw: unknown, problem: string): void {
    const id = messageId(raw);
    const pending = id === undefined ? undefined : this.#pending.get(id);
    if (id === undefined || pending === undefined) return;
    this.#pending.delete(id);
    const detail = `the helper sent an unreadable reply: ${problem}`;
    const failure = osError(undefined, detail, this.#config.isolation).toJSON();
    pending.resolve({ ok: false, failure });
  }

  #onMessage(message: HelperMessage, onReady: () => void): void {
    switch (message.type) {
      case "pong":
        return; // any message resets the heartbeat
      case "ready":
        onReady();
        return;
      case "log":
        this.#logger.debug({ ...message.payload, isolation: this.#config.isolation });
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

  /** Answers every request sent to `helper` with `failure`. */
  #failAll(helper: RunningHelper, failure: DriverFailure["failure"]): void {
    for (const [id, pending] of this.#pending) {
      if (pending.helper !== helper) continue;
      this.#pending.delete(id);
      pending.resolve({ ok: false, failure });
    }
  }
}
