// Edge cases of argument validation and the window handle reader: every bad
// input is a documented invalid_argument, never a crash (P3, W-rows).
import { describe, expect, it } from "vitest";
import { isWindowReadyForPrompt } from "../../src/electron/index.js";
import { BiometricError } from "../../src/errors.js";
import { normalizeVerifyOptions } from "../../src/options/resolve.js";
import {
  describe as describeValue,
  MAX_REASON_LENGTH,
  toOwnerHandle,
} from "../../src/options/validate.js";

const bad = (options: unknown) => {
  try {
    normalizeVerifyOptions(options);
  } catch (error) {
    expect(error).toBeInstanceOf(BiometricError);
    return error as BiometricError;
  }
  throw new Error("expected an invalid_argument error");
};

describe("describe()", () => {
  it("names each kind of value without leaking long text", () => {
    expect(describeValue(null)).toBe("null");
    expect(describeValue("short")).toBe('"short"');
    expect(describeValue("x".repeat(60))).toBe(`"${"x".repeat(40)}…"`);
    expect(describeValue(5n)).toBe("5n");
    expect(describeValue(new Map())).toBe("Map");
    expect(describeValue(Object.create(null))).toBe("object");
    expect(describeValue(undefined)).toBe("undefined");
    expect(describeValue(42)).toBe("42");
  });
});

describe("normalizeVerifyOptions: rejected inputs", () => {
  it.each([
    ["no options", undefined],
    ["null options", null],
    ["a string", "Unlock"],
  ])("%s", (_name, value) => {
    expect(bad(value).code).toBe("invalid_argument");
  });

  it.each([
    ["ifWindowHidden", { reason: "x", ifWindowHidden: "sometimes" }, /ifWindowHidden/],
    ["focusAssist", { reason: "x", focusAssist: "yes" }, /focusAssist/],
    ["signal", { reason: "x", signal: {} }, /signal/],
    ["window", { reason: "x", window: 12 }, /window/],
    ["empty reason", { reason: "   " }, /reason/],
    ["timeoutMs", { reason: "x", timeoutMs: -1 }, /timeoutMs/],
  ])("%s", (_name, options, message) => {
    expect(bad(options).message).toMatch(message);
  });

  it("reason: up to MAX_REASON_LENGTH characters, counted as code points (decision 0019)", () => {
    expect(MAX_REASON_LENGTH).toBe(250);
    expect(() => normalizeVerifyOptions({ reason: "x".repeat(250) })).not.toThrow();
    const error = bad({ reason: "x".repeat(251) });
    expect(error.code).toBe("invalid_argument");
    expect(error.message).toMatch(/251 characters; the limit is 250/);
    // 250 emoji are 500 UTF-16 code units but 250 characters: accepted.
    expect(() => normalizeVerifyOptions({ reason: "🔒".repeat(250) })).not.toThrow();
    expect(bad({ reason: "🔒".repeat(251) }).message).toMatch(/251 characters/);
    // Arabic text counts one per letter, like Latin.
    expect(() => normalizeVerifyOptions({ reason: "افتح".repeat(62) })).not.toThrow();
  });

  it("accepts null as 'no window' and floors fractional timeouts", () => {
    const ok = normalizeVerifyOptions({ reason: "x", window: null, timeoutMs: 10.9 });
    expect(ok.window).toBeUndefined();
    expect(ok.timeoutMs).toBe(10);
  });
});

describe("toOwnerHandle", () => {
  const win = (raw: unknown) => ({
    getNativeWindowHandle: () => raw as Buffer,
    isDestroyed: () => false,
  });

  it("reads 8-byte and 4-byte little-endian handles", () => {
    const eight = Buffer.alloc(8);
    eight.writeBigUInt64LE(0x2a0c4n);
    const four = Buffer.alloc(4);
    four.writeUInt32LE(0x1234);
    expect(toOwnerHandle(win(eight) as never)).toEqual({ ok: true, handle: String(0x2a0c4) });
    expect(toOwnerHandle(win(four) as never)).toEqual({ ok: true, handle: String(0x1234) });
  });

  it("no window means unowned", () => {
    expect(toOwnerHandle(undefined)).toEqual({ ok: true, handle: null });
  });

  it("a getNativeWindowHandle() that throws means destroyed", () => {
    const throwing = {
      getNativeWindowHandle: () => {
        throw new Error("Object has been destroyed");
      },
    };
    expect(toOwnerHandle(throwing as never)).toEqual({ ok: false, problem: "destroyed" });
  });

  it.each([
    ["a non-Buffer", "nope", /must return a Buffer/],
    ["a 3-byte Buffer", Buffer.alloc(3), /4 or 8 bytes/],
    ["a zero handle", Buffer.alloc(8), /handle is 0/],
  ])("rejects %s", (_name, raw, message) => {
    expect(() => toOwnerHandle(win(raw) as never)).toThrow(message);
  });
});

describe("isWindowReadyForPrompt (W6)", () => {
  const base = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isFocused: () => true,
  };
  it("is true only for a shown, restored, focused window", () => {
    expect(isWindowReadyForPrompt(base)).toBe(true);
    expect(isWindowReadyForPrompt({ ...base, isDestroyed: () => true })).toBe(false);
    expect(isWindowReadyForPrompt({ ...base, isVisible: () => false })).toBe(false);
    expect(isWindowReadyForPrompt({ ...base, isMinimized: () => true })).toBe(false);
    expect(isWindowReadyForPrompt({ ...base, isFocused: () => false })).toBe(false);
  });
});

describe("fractional timeouts (found by the TS7 fuzz test)", () => {
  it("rejects values below 1 ms instead of flooring them to an immediate 0 ms timeout", () => {
    for (const timeoutMs of [0.5, 0.999, Number.MIN_VALUE]) {
      expect(bad({ reason: "x", timeoutMs }).code).toBe("invalid_argument");
    }
    expect(normalizeVerifyOptions({ reason: "x", timeoutMs: 1.9 }).timeoutMs).toBe(1);
  });
});
