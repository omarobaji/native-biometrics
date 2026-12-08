// The helper-process wire format: anything unexpected is described, never thrown (PLAN Phase 6).
import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  parseHelperMessage,
  parseParentMessage,
} from "../../src/isolation/protocol.js";

describe("parseHelperMessage", () => {
  it("accepts ready, log and result messages", () => {
    const ready = { v: PROTOCOL_VERSION, type: "ready", payload: { pid: 1 } };
    const log = { v: PROTOCOL_VERSION, type: "log", payload: { event: "prompt.start" } };
    const result = { v: PROTOCOL_VERSION, id: 4, type: "result", payload: { ok: true } };
    expect(parseHelperMessage(ready)).toBe(ready);
    expect(parseHelperMessage(log)).toBe(log);
    expect(parseHelperMessage(result)).toBe(result);
  });

  it.each([
    ["null", null],
    ["a string", "hello"],
    ["a number", 5],
  ])("rejects %s", (_name, value) => {
    expect(parseHelperMessage(value)).toHaveProperty("invalid");
  });

  it("rejects an unsupported protocol version", () => {
    expect(parseHelperMessage({ v: 2, type: "ready", payload: {} })).toEqual({
      invalid: "unsupported protocol version 2",
    });
  });

  it("rejects ready/log without payload and result without id or payload", () => {
    expect(parseHelperMessage({ v: 1, type: "ready" })).toEqual({
      invalid: "ready without payload",
    });
    expect(parseHelperMessage({ v: 1, type: "log", payload: null })).toEqual({
      invalid: "log without payload",
    });
    expect(parseHelperMessage({ v: 1, type: "result", payload: {} })).toEqual({
      invalid: "result without id or payload",
    });
    expect(parseHelperMessage({ v: 1, type: "result", id: 1 })).toEqual({
      invalid: "result without id or payload",
    });
  });

  it("rejects an unknown type", () => {
    expect(parseHelperMessage({ v: 1, type: "boom" })).toEqual({
      invalid: 'unknown message type "boom"',
    });
  });
});

/** The default policy: Touch ID or the device password. */
const POLICY = { allowDevicePassword: true };

describe("parseParentMessage", () => {
  it("accepts availability and info", () => {
    const a = { v: 1, id: 1, type: "availability", payload: { policy: POLICY } };
    const i = { v: 1, id: 2, type: "info" };
    expect(parseParentMessage(a)).toBe(a);
    expect(parseParentMessage(i)).toBe(i);
  });

  it("accepts a valid verify and cancel", () => {
    const verify = {
      v: 1,
      id: 3,
      type: "verify",
      payload: { owner: null, message: "Unlock", ifHidden: "restore", policy: POLICY },
    };
    const owned = { ...verify, payload: { ...verify.payload, owner: "1234" } };
    const cancel = { v: 1, id: 4, type: "cancel", payload: { verifyId: 3 } };
    expect(parseParentMessage(verify)).toBe(verify);
    expect(parseParentMessage(owned)).toBe(owned);
    expect(parseParentMessage(cancel)).toBe(cancel);
  });

  it("accepts a biometrics-only verify with macOS button titles", () => {
    const verify = {
      v: 1,
      id: 5,
      type: "verify",
      payload: {
        owner: null,
        message: "unlock your vault",
        ifHidden: "restore",
        policy: { allowDevicePassword: false, fallbackTitle: "", cancelTitle: "Not now" },
      },
    };
    expect(parseParentMessage(verify)).toBe(verify);
  });

  it.each([
    ["not an object", 5],
    ["null", null],
    ["wrong version", { v: 9, id: 1, type: "info" }],
    ["no id", { v: 1, type: "info" }],
    ["unknown type", { v: 1, id: 1, type: "nope" }],
    ["verify without payload", { v: 1, id: 1, type: "verify" }],
    [
      "verify with numeric owner",
      {
        v: 1,
        id: 1,
        type: "verify",
        payload: { owner: 5, message: "x", ifHidden: "restore", policy: POLICY },
      },
    ],
    [
      "verify with non-string message",
      {
        v: 1,
        id: 1,
        type: "verify",
        payload: { owner: null, message: 5, ifHidden: "restore", policy: POLICY },
      },
    ],
    [
      "verify with unknown ifHidden",
      {
        v: 1,
        id: 1,
        type: "verify",
        payload: { owner: null, message: "x", ifHidden: "maybe", policy: POLICY },
      },
    ],
    ["availability without policy", { v: 1, id: 1, type: "availability" }],
    [
      "availability with a non-boolean allowDevicePassword",
      { v: 1, id: 1, type: "availability", payload: { policy: { allowDevicePassword: "no" } } },
    ],
    [
      "verify without policy",
      { v: 1, id: 1, type: "verify", payload: { owner: null, message: "x", ifHidden: "restore" } },
    ],
    [
      "verify with a non-string cancel title",
      {
        v: 1,
        id: 1,
        type: "verify",
        payload: {
          owner: null,
          message: "x",
          ifHidden: "restore",
          policy: { allowDevicePassword: false, cancelTitle: 5 },
        },
      },
    ],
    ["cancel without payload", { v: 1, id: 1, type: "cancel" }],
    [
      "cancel with non-numeric verifyId",
      { v: 1, id: 1, type: "cancel", payload: { verifyId: "1" } },
    ],
  ])("rejects %s", (_name, value) => {
    expect(parseParentMessage(value)).toBeUndefined();
  });
});
