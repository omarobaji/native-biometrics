// Key-bound mode: the client behind native-biometrics/experimental. Always in
// this process, whatever the app's isolation: the key must not cross a pipe.
import { AVAILABILITY_TIMEOUT_MS, mapNativeVerify } from "./client.js";
import type { KeyFailureCode } from "./codes.js";
import type { IfWindowHidden, InProcessDriver } from "./driver.js";
import type { BiometricError, BiometricErrorDetails } from "./errors.js";
import type { NativeBinding } from "./loader/index.js";
import { SafeLogger } from "./logger.js";
import { errorFor, errorFromJSON, invalidArgument, loadError, osError } from "./make-error.js";
import type { NativeKeyResult } from "./native.js";
import type { Reason } from "./options/types.js";
import {
  type BiometricsLogger,
  describe,
  normalizeConfig,
  toOwnerHandle,
  validateCallOptions,
  type WindowLike,
} from "./options/validate.js";

/** A protected-key call that did not succeed. */
export interface KeyFailure {
  ok: false;
  code: KeyFailureCode;
  error: BiometricError;
}

/** Options of the calls that prompt. */
export interface ProtectedKeyPromptOptions {
  /** Why the app asks. Required, although Windows' key prompt does not show it. */
  reason: Reason;
  /** Brought to the front before the prompt; Windows' key prompt cannot be owned by it. */
  window?: WindowLike | undefined;
  /** Stop waiting after this many ms and resolve `timeout`. Default: no timeout. */
  timeoutMs?: number | undefined;
  /** Aborting resolves `aborted` at once. Windows may keep its dialog open. */
  signal?: AbortSignal | undefined;
  /** What to do when the window is minimized or hidden. Default `"restore"`. */
  ifWindowHidden?: IfWindowHidden | undefined;
}

export interface ProtectedKeysConfig {
  /**
   * Your app's id, for example `"com.example.vault"`. Apps of one user can share
   * one key space; this keeps yours apart. Never change it: the keys would be lost.
   * 1 to 64 characters: letters, digits, `.`, `_`, `-`.
   */
  namespace: string;
  /** Receives structured events. Never receives a key or the `reason` text. */
  logger?: BiometricsLogger | undefined;
}

/**
 * Protected keys of one app. Every `id` is 1 to 64 characters: letters, digits,
 * `.`, `_`, `-`. Invalid arguments throw synchronously; everything else resolves.
 */
export interface ProtectedKeys {
  /** Can this machine hold protected keys? Never prompts. */
  isAvailable(): Promise<
    { available: true } | { available: false; reason: KeyFailureCode; error: BiometricError }
  >;
  /** Creates a key. Prompts. Answers `key_already_exists` rather than replace one. */
  create(id: string, options: ProtectedKeyPromptOptions): Promise<{ ok: true } | KeyFailure>;
  /** Prompts, then releases the 32-byte key. Call `key.fill(0)` once you have used it. */
  unlock(
    id: string,
    options: ProtectedKeyPromptOptions,
  ): Promise<{ ok: true; key: Uint8Array } | KeyFailure>;
  /** Whether the key exists. Never prompts. */
  exists(id: string): Promise<{ ok: true; exists: boolean } | KeyFailure>;
  /** Deletes the key for good. Never prompts; deleting a missing key succeeds. */
  delete(id: string): Promise<{ ok: true } | KeyFailure>;
}

type Operation = "check" | "exists" | "create" | "unlock" | "delete";
type SimpleFailureCode = Exclude<KeyFailureCode, "native_load_failed">;
type Success = { ok: true; outcome: string | undefined; key?: Uint8Array };
type Answer = Success | KeyFailure;

interface Call {
  owner: string | null;
  ifWindowHidden: IfWindowHidden;
  timeoutMs: number | undefined;
  signal: AbortSignal | undefined;
}

/** Calls that never prompt answer at once, so waiting longer means Windows is stuck. */
const SILENT: Call = {
  owner: null,
  ifWindowHidden: "restore",
  timeoutMs: AVAILABILITY_TIMEOUT_MS,
  signal: undefined,
};

const NAME = /^[A-Za-z0-9._-]{1,64}$/;

type Refusal = [SimpleFailureCode, Partial<BiometricErrorDetails>];

/** The OS's refusals, by native outcome. */
const REFUSALS: ReadonlyMap<string, Refusal> = new Map<string, Refusal>([
  ["key_not_found", ["key_not_found", {}]],
  ["key_already_exists", ["key_already_exists", {}]],
  ["canceled", ["canceled", {}]],
  ["user_prefers_password", ["canceled", { userFallback: true }]],
  ["locked", ["retries_exhausted", { lockedOut: true }]],
  ["not_configured", ["not_configured", {}]],
  ["prompt_still_open", ["prompt_still_open", {}]],
]);

/** `driver` decides which binary is loaded (tests pass a fake one). */
export function createProtectedKeysWith(
  config: ProtectedKeysConfig,
  driver: InProcessDriver,
): ProtectedKeys {
  if (typeof config !== "object" || config === null) {
    throw invalidArgument(
      `createProtectedKeys() needs a config object like { namespace: "com.example.app" }, got ${describe(config)}.`,
    );
  }
  const namespace = checkName("namespace", config.namespace);
  const { logger } = normalizeConfig({ logger: config.logger });
  return new Keys(namespace, new SafeLogger(logger), driver);
}

class Keys implements ProtectedKeys {
  readonly #namespace: string;
  readonly #logger: SafeLogger;
  readonly #driver: InProcessDriver;
  #prompting = false;

  constructor(namespace: string, logger: SafeLogger, driver: InProcessDriver) {
    this.#namespace = namespace;
    this.#logger = logger;
    this.#driver = driver;
  }

  async isAvailable(): ReturnType<ProtectedKeys["isAvailable"]> {
    // `check` takes no key, but the native call always takes a name.
    const answer = await this.#run("check", "-", SILENT);
    if (answer.ok && answer.outcome === "done") return { available: true };
    const { code, error } = answer.ok ? unexpected(answer) : answer;
    return { available: false, reason: code, error };
  }

  create(id: string, options: ProtectedKeyPromptOptions): ReturnType<ProtectedKeys["create"]> {
    return this.#prompt("create", id, options).then(done);
  }

  unlock(id: string, options: ProtectedKeyPromptOptions): ReturnType<ProtectedKeys["unlock"]> {
    return this.#prompt("unlock", id, options).then((answer) => {
      if (!answer.ok) return answer;
      if (answer.outcome !== "unlocked" || answer.key?.length !== 32) return unexpected(answer);
      // A plain array of the app's own; the binding's copy is wiped.
      const key = new Uint8Array(answer.key);
      answer.key.fill(0);
      return { ok: true, key };
    });
  }

  exists(id: string): ReturnType<ProtectedKeys["exists"]> {
    return this.#run("exists", checkName("id", id), SILENT).then((answer) => {
      if (!answer.ok) return answer;
      if (answer.outcome === "exists") return { ok: true, exists: true };
      return answer.outcome === "missing" ? { ok: true, exists: false } : unexpected(answer);
    });
  }

  delete(id: string): ReturnType<ProtectedKeys["delete"]> {
    return this.#run("delete", checkName("id", id), SILENT).then(done);
  }

  /** Validates synchronously, so that a bug in the app throws at the call. */
  #prompt(operation: "create" | "unlock", id: string, options: unknown): Promise<Answer> {
    checkName("id", id);
    if (typeof options !== "object" || options === null) {
      throw invalidArgument(
        `${operation}() needs an options object like { reason: "Unlock your vault" }, got ${describe(options)}.`,
      );
    }
    const call = validateCallOptions(options);
    if (call.reason === undefined) {
      throw invalidArgument(`${operation}() needs a "reason", for example "Unlock your vault".`);
    }
    if (call.allowDevicePassword !== undefined) {
      throw invalidArgument(
        '"allowDevicePassword" does not apply to protected keys: Windows Hello always accepts the PIN.',
      );
    }
    const owner = toOwnerHandle(call.window);
    return this.#runPrompt(operation, id, owner, {
      owner: owner.ok ? owner.handle : null,
      ifWindowHidden: call.ifWindowHidden ?? "restore",
      timeoutMs: call.timeoutMs,
      signal: call.signal,
    });
  }

  async #runPrompt(
    operation: "create" | "unlock",
    id: string,
    owner: ReturnType<typeof toOwnerHandle>,
    call: Call,
  ): Promise<Answer> {
    let refused: KeyFailure | undefined;
    if (this.#prompting) refused = failure("already_in_progress");
    else if (call.signal?.aborted) refused = failure("aborted");
    else if (!owner.ok) refused = failure("window_unavailable", { windowProblem: owner.problem });
    if (refused !== undefined) {
      this.#logEnd(operation, refused.code, 0);
      return refused;
    }
    this.#prompting = true;
    try {
      return await this.#run(operation, id, call);
    } finally {
      this.#prompting = false;
    }
  }

  async #run(operation: Operation, id: string, call: Call): Promise<Answer> {
    const started = Date.now();
    let answer: Answer;
    try {
      answer = await this.#start(operation, id, call, started);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      answer = { ok: false, code: "unknown", error: osError(undefined, detail, "none") };
    }
    this.#logEnd(operation, answer.ok ? "ok" : answer.code, Date.now() - started);
    return answer;
  }

  async #start(operation: Operation, id: string, call: Call, started: number): Promise<Answer> {
    const load = this.#driver.load();
    if (!load.ok) {
      const error = errorFromJSON(load.error.toJSON());
      return { ok: false, code: error.code as KeyFailureCode, error };
    }
    const { binding } = load;
    if (binding.startKeyOperation === undefined) {
      const error = loadError("other", {
        details: {
          osMessage:
            "The binary has no protected keys: the platform package is older than native-biometrics.",
          pathsTried: [load.path],
        },
      });
      return { ok: false, code: "native_load_failed", error };
    }
    const handle = binding.startKeyOperation(
      operation,
      this.#namespace,
      id,
      call.owner,
      call.ifWindowHidden,
    );
    this.#logger.debug({ event: "key.start", operation });

    return new Promise<Answer>((resolve, reject) => {
      let settled = false;
      const settle = (act: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        call.signal?.removeEventListener("abort", onAbort);
        act();
      };
      const giveUp = (code: "timeout" | "aborted") =>
        settle(() => {
          try {
            binding.cancel(handle.id);
          } catch {
            // A broken binary; the app still gets its answer.
          }
          const durationMs = Date.now() - started;
          resolve(failure(code, { durationMs }, { timeoutMs: call.timeoutMs }));
        });
      const onAbort = () => giveUp("aborted");
      const timer =
        call.timeoutMs === undefined ? undefined : setTimeout(giveUp, call.timeoutMs, "timeout");
      call.signal?.addEventListener("abort", onAbort, { once: true });

      handle.result.then(
        (native) => {
          if (settled) this.#discardLate(operation, id, native, binding);
          settle(() => resolve(this.#map(native, Date.now() - started)));
        },
        (error: unknown) => settle(() => reject(error)),
      );
    });
  }

  /**
   * The app already has its answer (timeout, abort), so nobody is waiting for
   * this one: wipe a released key, and delete a key the user created as the app
   * gave up, so that the next `create()` does not find a key nobody knows about.
   * The binding does the same when its cancel wins; this covers an answer that
   * was already on its way.
   */
  #discardLate(
    operation: Operation,
    id: string,
    native: NativeKeyResult,
    binding: Pick<NativeBinding, "startKeyOperation">,
  ): void {
    native.key?.fill(0);
    if (operation !== "create" || !native.ok || native.outcome !== "done") return;
    try {
      binding.startKeyOperation?.("delete", this.#namespace, id, null, "restore");
      this.#logger.debug({ event: "key.late_create_deleted" });
    } catch {
      // A broken binary; nothing more can be done.
    }
  }

  #map(native: NativeKeyResult, durationMs: number): Answer {
    if (native.ok) {
      const refusal = REFUSALS.get(native.outcome ?? "");
      if (refusal !== undefined) return failure(refusal[0], { durationMs, ...refusal[1] });
      const success: Success = { ok: true, outcome: native.outcome };
      if (native.key !== undefined) success.key = native.key;
      return success;
    }
    // Errors have the shape that verify() already maps.
    const mapped = mapNativeVerify(
      native.error === undefined ? { ok: false } : { ok: false, error: native.error },
      "none",
      durationMs,
      this.#logger,
    );
    if (mapped.ok) return unexpected({ ok: true, outcome: "none" });
    return { ok: false, code: mapped.code as KeyFailureCode, error: mapped.error };
  }

  #logEnd(operation: Operation, code: string, durationMs: number): void {
    this.#logger.info({ event: "key.end", operation, code, durationMs });
  }
}

function checkName(label: "namespace" | "id", value: unknown): string {
  if (typeof value !== "string" || !NAME.test(value)) {
    throw invalidArgument(
      `"${label}" must be 1 to 64 characters: letters, digits, ".", "_" or "-", got ${describe(value)}.`,
    );
  }
  return value;
}

function done(answer: Answer): { ok: true } | KeyFailure {
  if (!answer.ok) return answer;
  return answer.outcome === "done" ? { ok: true } : unexpected(answer);
}

/** A success this package does not know: never treated as one. */
function unexpected(answer: Success): KeyFailure {
  answer.key?.fill(0);
  return {
    ok: false,
    code: "unknown",
    error: osError(undefined, `unexpected key outcome "${answer.outcome}"`, "none"),
  };
}

function failure(
  code: SimpleFailureCode,
  details: Partial<BiometricErrorDetails> = {},
  values: Record<string, number | undefined> = {},
): KeyFailure {
  return { ok: false, code, error: errorFor(code, { isolation: "none", details, values }) };
}
