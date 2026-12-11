// A driver runs the native calls somewhere: in this process (isolation "none"),
// in a helper process ("process") or nowhere at all (the test mock). The client
// adds every policy on top (timeouts, single flight, abort, messages), so each
// isolation mode behaves identically.
import type { BiometricErrorJSON } from "./errors.js";
import {
  type LoaderEnvironment,
  type LoadResult,
  loadBinding,
  type NativeBinding,
} from "./loader/index.js";
import { osError } from "./make-error.js";
import type {
  NativeAvailabilityResult,
  NativeBinarySignature,
  NativeInfo,
  NativePolicy,
  NativeVerifyResult,
} from "./native.js";

export type IfWindowHidden = "restore" | "fail" | "unowned";

/** A failure decided before or around the native call (load, helper, platform). */
export interface DriverFailure {
  ok: false;
  failure: BiometricErrorJSON;
}

export type DriverAvailability = NativeAvailabilityResult | DriverFailure;
export type DriverVerify = NativeVerifyResult | DriverFailure;

export interface DriverInfo {
  loaded: boolean;
  binaryPath?: string;
  native?: NativeInfo;
  /** Authenticode signature of the loaded binary; absent when the binary predates it or the call failed. */
  binarySignature?: NativeBinarySignature;
  failure?: BiometricErrorJSON;
}

export interface Driver {
  /** `policy` is the resolved `allowDevicePassword` (titles don't apply). */
  availability(policy: NativePolicy): Promise<DriverAvailability>;
  /** Starts a prompt. `owner` is a decimal window handle or null. Never throws. */
  startVerify(
    owner: string | null,
    message: string,
    ifHidden: IfWindowHidden,
    policy: NativePolicy,
  ): { id: number; result: Promise<DriverVerify> };
  /** Answers prompt `id` as canceled and asks the OS to cancel it (Windows ignores that; decision 0018). */
  cancel(id: number): void;
  info(): Promise<DriverInfo>;
  /** Releases resources (helper process). Pending prompts are canceled first. */
  shutdown(): Promise<void>;
}

export function isFailure(value: DriverAvailability | DriverVerify): value is DriverFailure {
  return "failure" in value;
}

/** Runs the binary in this process, loading it lazily on first use (P1). */
export class InProcessDriver implements Driver {
  #load: LoadResult | undefined;
  readonly #environment: LoaderEnvironment | undefined;

  constructor(environment?: LoaderEnvironment) {
    this.#environment = environment;
  }

  /** Loads once and caches the result, success or failure (ARCHITECTURE §5 step 6). */
  load(): LoadResult {
    this.#load ??= loadBinding(this.#environment);
    return this.#load;
  }

  /** Forgets a cached failure so the next call tries again (`client.reload()`). */
  reset(): void {
    if (this.#load !== undefined && !this.#load.ok) this.#load = undefined;
  }

  async availability(policy: NativePolicy): Promise<DriverAvailability> {
    const load = this.load();
    if (!load.ok) return { ok: false, failure: load.error.toJSON() };
    return guard(() => load.binding.availability(policy));
  }

  startVerify(
    owner: string | null,
    message: string,
    ifHidden: IfWindowHidden,
    policy: NativePolicy,
  ): { id: number; result: Promise<DriverVerify> } {
    const load = this.load();
    if (!load.ok) {
      return {
        id: 0,
        result: Promise.resolve<DriverVerify>({ ok: false, failure: load.error.toJSON() }),
      };
    }
    try {
      const handle = load.binding.startVerify(owner, message, ifHidden, policy);
      return { id: handle.id, result: guard(() => handle.result) };
    } catch (error) {
      return { id: 0, result: Promise.resolve<DriverVerify>(internalError(error)) };
    }
  }

  cancel(id: number): void {
    const load = this.#load;
    if (load?.ok !== true || id === 0) return;
    try {
      load.binding.cancel(id);
    } catch {
      // The binding catches panics; a throw here means a broken binary. The
      // client still resolves the prompt (timeout/aborted) without native help.
    }
  }

  async info(): Promise<DriverInfo> {
    const load = this.load();
    if (!load.ok) return { loaded: false, failure: load.error.toJSON() };
    try {
      const info: DriverInfo = {
        loaded: true,
        binaryPath: load.path,
        native: load.binding.nativeInfo(),
      };
      const signature = binarySignatureOf(load.binding);
      if (signature !== undefined) info.binarySignature = signature;
      return info;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        loaded: true,
        binaryPath: load.path,
        failure: osError(undefined, detail, "none").toJSON(),
      };
    }
  }

  async shutdown(): Promise<void> {
    // Nothing to release: the binary stays loaded for the life of the process.
  }
}

/** Signature report of the loaded binary; a failing or missing call is just absent. */
function binarySignatureOf(binding: NativeBinding): NativeBinarySignature | undefined {
  try {
    return binding.binarySignature?.();
  } catch {
    return undefined;
  }
}

/** Runs a native call, turning any unexpected throw/rejection into a typed internal error. */
async function guard<T extends NativeAvailabilityResult | NativeVerifyResult>(
  call: () => Promise<T>,
): Promise<T | InternalError> {
  try {
    return await call();
  } catch (error) {
    return internalError(error);
  }
}

/**
 * Native-shaped `{ ok: false, error: { kind: "internal" } }`, so the client maps
 * an unexpected throw exactly like a native internal error (code `unknown`).
 */
interface InternalError {
  ok: false;
  error: { kind: "internal"; detail: string };
}

function internalError(error: unknown): InternalError {
  return {
    ok: false,
    error: { kind: "internal", detail: error instanceof Error ? error.message : String(error) },
  };
}

export type { NativeBinding, NativePolicy };
