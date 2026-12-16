/**
 * Unlock sessions (GR3, **experimental**: the shape may change in a minor release).
 *
 * A session remembers that the user proved presence a moment ago, so an app does
 * not prompt on every click, and forgets it when the grace period ends or the
 * machine locks, suspends or sits idle. It sits on top of a client; it adds no
 * native code.
 *
 * Re-lock signals come from an injectable event source ({@link PowerEvents}).
 * The Electron entry point has a default built on `powerMonitor`; plain Node
 * must pass its own, otherwise only the grace period and `lock()` re-lock.
 * Nothing here is ever cached across a lock event.
 */
import type { BiometricsClient, VerifyResult } from "./client.js";
import { errorFor, invalidArgument } from "./make-error.js";
import { refuseUnknownKeys, type VerifyOptions } from "./options/validate.js";

/** Stops a subscription. Calling it twice is harmless. */
export type Unsubscribe = () => void;

/** Why a session went from unlocked to locked. */
export type LockReason = "manual" | "grace_expired" | "lock_screen" | "suspend" | "idle";

/**
 * Where re-lock signals come from. Every member is optional: leave out what the
 * host cannot tell you. Each method returns a function that stops the subscription.
 */
export interface PowerEvents {
  /** The user locked the screen or session. */
  onLock?(callback: () => void): Unsubscribe;
  /** The machine is going to sleep. */
  onSuspend?(callback: () => void): Unsubscribe;
  /** The user has been idle for at least `idleMs` milliseconds. */
  onIdle?(idleMs: number, callback: () => void): Unsubscribe;
}

export interface UnlockSessionOptions {
  /** The client that shows the prompt. */
  client: BiometricsClient;
  /**
   * How long an unlock stays valid, in ms (1 to 2 147 483 647), or `Infinity` to
   * stay unlocked until a re-lock signal or `lock()`.
   */
  graceMs: number;
  /** Re-lock when `powerEvents.onLock` fires. Default `true`. */
  relockOnLock?: boolean;
  /** Re-lock when `powerEvents.onSuspend` fires. Default `true`. */
  relockOnSuspend?: boolean;
  /** Re-lock after this many ms of user idle time. Needs `powerEvents.onIdle`. Default: off. */
  relockOnIdleMs?: number;
  /** Source of lock, suspend and idle signals. Without it only `graceMs` and `lock()` re-lock. */
  powerEvents?: PowerEvents;
  /** Verify options used for every prompt (a call's own options win). */
  verifyOptions?: VerifyOptions;
}

export interface UnlockSession {
  /**
   * Resolves `{ ok: true }` at once while unlocked. While locked it prompts through the
   * client; calls made while a prompt is open share that one prompt (and its result).
   * A failed prompt leaves the session locked. Throws `invalid_argument` synchronously
   * for invalid options, like `verify()`.
   *
   * `options` only shape a prompt that this call actually opens. While the session is
   * unlocked, or when the call joins a prompt that is already open, they are ignored: an
   * unlock obtained with a PIN also answers `unlock({ allowDevicePassword: false })`. For a
   * stricter check on a sensitive action, call `lock()` first or use `client.verify()`.
   * A call made after a lock, while the cancelled prompt is still settling, opens a new prompt.
   */
  unlock(options?: VerifyOptions): Promise<VerifyResult>;
  /** `true` while the last successful unlock is still inside the grace period and no re-lock signal came. */
  isUnlocked(): boolean;
  /** Locks now and cancels a prompt that is open. Idempotent. */
  lock(): void;
  /** Calls `callback` each time the session goes from unlocked to locked. Listener errors are ignored. */
  onLock(callback: (reason: LockReason) => void): Unsubscribe;
  /** Locks, unsubscribes from `powerEvents` and drops listeners. The session stays usable but no longer re-locks on signals. */
  dispose(): void;
}

const MAX_TIMER_MS = 2_147_483_647;
const SESSION_KEYS = [
  "client",
  "graceMs",
  "relockOnLock",
  "relockOnSuspend",
  "relockOnIdleMs",
  "powerEvents",
  "verifyOptions",
] as const;

function fail(message: string): never {
  throw invalidArgument(message);
}

function checkOptions(options: UnlockSessionOptions): void {
  if (typeof options !== "object" || options === null)
    fail("createUnlockSession() needs an options object.");
  refuseUnknownKeys("createUnlockSession()", options, SESSION_KEYS);
  if (typeof options.client?.verify !== "function")
    fail('"client" must be a native-biometrics client.');
  const { graceMs } = options;
  if (
    typeof graceMs !== "number" ||
    Number.isNaN(graceMs) ||
    graceMs < 1 ||
    (graceMs > MAX_TIMER_MS && graceMs !== Number.POSITIVE_INFINITY)
  ) {
    fail(
      `"graceMs" must be a number from 1 to ${MAX_TIMER_MS}, or Infinity, got ${String(graceMs)}.`,
    );
  }
  for (const name of ["relockOnLock", "relockOnSuspend"] as const) {
    if (options[name] !== undefined && typeof options[name] !== "boolean")
      fail(`"${name}" must be a boolean.`);
  }
  const idle = options.relockOnIdleMs;
  if (idle !== undefined && (typeof idle !== "number" || !Number.isFinite(idle) || idle < 1))
    fail(`"relockOnIdleMs" must be a positive finite number, got ${String(idle)}.`);
  const events = options.powerEvents;
  if (events !== undefined) {
    if (typeof events !== "object" || events === null) fail('"powerEvents" must be an object.');
    for (const name of ["onLock", "onSuspend", "onIdle"] as const) {
      if (events[name] !== undefined && typeof events[name] !== "function")
        fail(`"powerEvents.${name}" must be a function.`);
    }
  }
  // A re-lock the app asked for must never be dropped silently: the session
  // would stay unlocked where the app expects it to lock.
  const asked = [
    ["relockOnLock", options.relockOnLock === true, "onLock"],
    ["relockOnSuspend", options.relockOnSuspend === true, "onSuspend"],
    ["relockOnIdleMs", idle !== undefined, "onIdle"],
  ] as const;
  for (const [option, wanted, source] of asked) {
    if (wanted && events?.[source] === undefined)
      fail(`"${option}" needs "powerEvents.${source}", or the session would never lock on it.`);
  }
}

/**
 * Creates an unlock session. **Experimental.** Throws `invalid_argument` for bad
 * options, and when a re-lock signal cannot be set up: a session that misses its
 * lock signals would stay unlocked.
 */
export function createUnlockSession(options: UnlockSessionOptions): UnlockSession {
  checkOptions(options);
  const { client, graceMs, verifyOptions } = options;
  const events = options.powerEvents;

  let expiresAt: number | undefined; // set while unlocked
  let timer: NodeJS.Timeout | undefined;
  // Bumped on every lock: a prompt that finishes after a lock must not unlock.
  let generation = 0;
  let pending:
    | { promise: Promise<VerifyResult>; abort: AbortController; ticket: number }
    | undefined;
  const listeners = new Set<(reason: LockReason) => void>();
  const stops: Unsubscribe[] = [];

  const clearTimer = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const relock = (reason: LockReason): void => {
    generation += 1;
    pending?.abort.abort();
    const wasUnlocked = expiresAt !== undefined;
    expiresAt = undefined;
    clearTimer();
    if (!wasUnlocked) return;
    for (const listener of [...listeners]) {
      try {
        listener(reason);
      } catch {
        // A throwing listener must not stop the others or the lock.
      }
    }
  };

  const isUnlocked = (): boolean => {
    if (expiresAt === undefined) return false;
    // Timers can lag across sleep; the clock is the check.
    if (Date.now() >= expiresAt) {
      relock("grace_expired");
      return false;
    }
    return true;
  };

  const markUnlocked = (): void => {
    clearTimer();
    if (graceMs === Number.POSITIVE_INFINITY) {
      expiresAt = Number.POSITIVE_INFINITY;
      return;
    }
    expiresAt = Date.now() + graceMs;
    timer = setTimeout(() => relock("grace_expired"), graceMs);
    timer.unref();
  };

  const unsubscribeAll = (): void => {
    for (const stop of stops.splice(0)) {
      try {
        stop();
      } catch {
        // Nothing to do: the subscription is being dropped.
      }
    }
  };
  const subscribe = (name: string, start: () => Unsubscribe | undefined): void => {
    try {
      const stop = start();
      if (typeof stop === "function") stops.push(stop);
    } catch (error) {
      unsubscribeAll();
      const detail = error instanceof Error ? error.message : String(error);
      fail(
        `"powerEvents.${name}" failed, so the session would not lock on that signal: ${detail} In Electron, create the session after the app is ready.`,
      );
    }
  };
  if (events !== undefined) {
    if (options.relockOnLock !== false && events.onLock !== undefined) {
      const onLock = events.onLock.bind(events);
      subscribe("onLock", () => onLock(() => relock("lock_screen")));
    }
    if (options.relockOnSuspend !== false && events.onSuspend !== undefined) {
      const onSuspend = events.onSuspend.bind(events);
      subscribe("onSuspend", () => onSuspend(() => relock("suspend")));
    }
    if (options.relockOnIdleMs !== undefined && events.onIdle !== undefined) {
      const onIdle = events.onIdle.bind(events);
      const idleMs = options.relockOnIdleMs;
      subscribe("onIdle", () => onIdle(idleMs, () => relock("idle")));
    }
  }

  const session: UnlockSession = {
    unlock(callOptions?: VerifyOptions): Promise<VerifyResult> {
      if (isUnlocked()) return Promise.resolve({ ok: true });
      if (pending !== undefined) {
        if (pending.ticket === generation) return pending.promise;
        // The open prompt predates a lock and is being cancelled. Do not hand its (aborted)
        // result to this caller: open a new prompt once the old one has settled.
        const again = (): Promise<VerifyResult> => session.unlock(callOptions);
        return pending.promise.then(again, again);
      }
      const abort = new AbortController();
      const merged: VerifyOptions = { ...verifyOptions, ...callOptions };
      const outside = merged.signal;
      merged.signal =
        outside === undefined ? abort.signal : AbortSignal.any([abort.signal, outside]);
      // verify() throws invalid_argument synchronously; let that reach the caller.
      const started = client.verify(merged);
      const ticket = generation;
      const promise: Promise<VerifyResult> = started
        .then((result): VerifyResult => {
          if (ticket !== generation) {
            // A lock event happened while the prompt was open: whatever it answered, stay locked.
            return result.ok
              ? {
                  ok: false,
                  code: "aborted",
                  error: errorFor("aborted", { isolation: client.isolation }),
                }
              : result;
          }
          if (result.ok) markUnlocked();
          return result;
        })
        .finally(() => {
          // Also on a rejection from a custom client, so the session cannot stay stuck.
          if (pending?.promise === promise) pending = undefined;
        });
      pending = { promise, abort, ticket };
      return promise;
    },
    isUnlocked,
    lock(): void {
      relock("manual");
    },
    onLock(callback: (reason: LockReason) => void): Unsubscribe {
      if (typeof callback !== "function") fail('"onLock" needs a function.');
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    dispose(): void {
      relock("manual");
      unsubscribeAll();
      listeners.clear();
    },
  };
  return session;
}
