// Messages between the client (parent) and the helper process. Versioned: an
// unknown version or type is a `helper_failed`, never a crash (PLAN.md Phase 6).
import type {
  DriverAvailability,
  DriverInfo,
  DriverVerify,
  IfWindowHidden,
  NativePolicy,
} from "../driver.js";
import type { BiometricsLogEvent } from "../options/validate.js";

export const PROTOCOL_VERSION = 1;

export type ParentMessage =
  | { v: 1; id: number; type: "availability"; payload: { policy: NativePolicy } }
  | {
      v: 1;
      id: number;
      type: "verify";
      payload: {
        owner: string | null;
        message: string;
        ifHidden: IfWindowHidden;
        policy: NativePolicy;
      };
    }
  | { v: 1; id: number; type: "cancel"; payload: { verifyId: number } }
  | { v: 1; id: number; type: "info" }
  /** Is the helper still running its event loop? Answered at once with "pong". */
  | { v: 1; id: number; type: "ping" };

export type HelperMessage =
  | { v: 1; type: "ready"; payload: { pid: number } }
  | { v: 1; type: "pong" }
  | { v: 1; id: number; type: "result"; payload: DriverAvailability | DriverVerify | DriverInfo }
  | { v: 1; type: "log"; payload: BiometricsLogEvent };

/** The numeric `id` of a message that may be malformed otherwise. */
export function messageId(value: unknown): number | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { id } = value as { id?: unknown };
  return typeof id === "number" ? id : undefined;
}

/** Validates an incoming helper message; anything unexpected returns a description of what is wrong. */
export function parseHelperMessage(value: unknown): HelperMessage | { invalid: string } {
  if (typeof value !== "object" || value === null)
    return { invalid: `not an object: ${typeof value}` };
  const message = value as Record<string, unknown>;
  if (message["v"] !== PROTOCOL_VERSION)
    return { invalid: `unsupported protocol version ${String(message["v"])}` };
  switch (message["type"]) {
    case "pong":
      return message as unknown as HelperMessage;
    case "ready":
    case "log":
      return typeof message["payload"] === "object" && message["payload"] !== null
        ? (message as unknown as HelperMessage)
        : { invalid: `${String(message["type"])} without payload` };
    case "result":
      return typeof message["id"] === "number" &&
        typeof message["payload"] === "object" &&
        message["payload"] !== null
        ? (message as unknown as HelperMessage)
        : { invalid: "result without id or payload" };
    default:
      return { invalid: `unknown message type ${JSON.stringify(message["type"])}` };
  }
}

/** Validates an incoming parent message (helper side). */
export function parseParentMessage(value: unknown): ParentMessage | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const message = value as Record<string, unknown>;
  if (message["v"] !== PROTOCOL_VERSION || typeof message["id"] !== "number") return undefined;
  const payload = message["payload"] as Record<string, unknown> | undefined;
  switch (message["type"]) {
    case "info":
    case "ping":
      return message as unknown as ParentMessage;
    case "availability":
      return payload !== undefined && isPolicy(payload["policy"])
        ? (message as unknown as ParentMessage)
        : undefined;
    case "verify":
      return payload !== undefined &&
        (payload["owner"] === null || typeof payload["owner"] === "string") &&
        typeof payload["message"] === "string" &&
        ["restore", "fail", "unowned"].includes(String(payload["ifHidden"])) &&
        isPolicy(payload["policy"])
        ? (message as unknown as ParentMessage)
        : undefined;
    case "cancel":
      return payload !== undefined && typeof payload["verifyId"] === "number"
        ? (message as unknown as ParentMessage)
        : undefined;
    default:
      return undefined;
  }
}

/** `{ allowDevicePassword: boolean, fallbackTitle?: string, cancelTitle?: string }`. */
function isPolicy(value: unknown): value is NativePolicy {
  if (typeof value !== "object" || value === null) return false;
  const policy = value as Record<string, unknown>;
  const optionalString = (key: string) =>
    policy[key] === undefined || typeof policy[key] === "string";
  return (
    typeof policy["allowDevicePassword"] === "boolean" &&
    optionalString("fallbackTitle") &&
    optionalString("cancelTitle")
  );
}
