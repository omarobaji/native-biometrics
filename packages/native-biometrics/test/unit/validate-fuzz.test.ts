// TS7: argument validation fuzzing. Random odd values for `reason`, `window`,
// `timeoutMs`, `signal`, options objects and config either throw the documented
// `invalid_argument` error or are accepted with the documented normal form;
// nothing else is thrown, nothing crashes or hangs (P3).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BiometricError } from "../../src/errors.js";
import { normalizeVerifyOptions } from "../../src/options/resolve.js";
import { isWindowLike, normalizeConfig, toOwnerHandle } from "../../src/options/validate.js";
import { createMockBiometrics } from "../../src/testing.js";

const RUNS = 1000;
const MAX_TIMER_MS = 2_147_483_647;

/** Anything JSON-ish plus the awkward JS values that real callers do pass by mistake. */
const odd = fc.anything({
  withBigInt: true,
  withBoxedValues: true,
  withNullPrototype: true,
  withTypedArray: true,
  withSparseArray: true,
  withDate: true,
  withMap: true,
  withSet: true,
});

const oddNumber = fc.oneof(
  fc.double({ noNaN: false }),
  fc.integer(),
  fc.constantFrom(0, -0, 1, 0.5, MAX_TIMER_MS, MAX_TIMER_MS + 1, Number.MAX_SAFE_INTEGER),
);

const handleBytes = fc.oneof(
  fc.uint8Array({ minLength: 0, maxLength: 16 }),
  fc.constantFrom(4, 8).chain((n) => fc.uint8Array({ minLength: n, maxLength: n })),
);

const windowLike = fc.oneof(
  odd,
  fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }),
  handleBytes,
  handleBytes.map((bytes) => ({
    getNativeWindowHandle: () => bytes,
    isDestroyed: () => false,
  })),
  fc.constantFrom(true, false).map((destroyed) => ({
    getNativeWindowHandle: () => {
      throw new Error("Object has been destroyed");
    },
    isDestroyed: () => destroyed,
  })),
  odd.map((returned) => ({ getNativeWindowHandle: () => returned })),
);

const signalLike = fc.oneof(
  odd,
  fc.constant(new AbortController().signal),
  fc
    .boolean()
    .map((aborted) => ({ aborted, addEventListener: () => {}, removeEventListener: () => {} })),
);

const verifyOptions = fc.oneof(
  odd,
  fc.record(
    {
      reason: fc.oneof(
        fc.string(),
        fc.string({ unit: "binary" }),
        odd,
        // The per-platform reason object (MAC-040).
        fc.record(
          { default: fc.oneof(fc.string(), odd), macos: fc.oneof(fc.string(), odd), windows: odd },
          { requiredKeys: [] },
        ),
      ),
      window: windowLike,
      timeoutMs: fc.oneof(oddNumber, odd),
      signal: signalLike,
      ifWindowHidden: fc.oneof(fc.constantFrom("restore", "fail", "unowned"), odd),
      focusAssist: fc.oneof(fc.boolean(), odd),
      allowDevicePassword: fc.oneof(fc.boolean(), odd),
      fallbackTitle: fc.oneof(fc.string({ maxLength: 80 }), odd),
      cancelTitle: fc.oneof(fc.string({ maxLength: 80 }), odd),
    },
    { requiredKeys: [] },
  ),
);

/** The documented outcome of a bad argument. */
function expectInvalidArgument(error: unknown): void {
  expect(error).toBeInstanceOf(BiometricError);
  const e = error as BiometricError;
  expect(e.code).toBe("invalid_argument");
  expect(e.message).not.toBe("");
  expect(e.why).not.toBe("");
  expect(e.fix).not.toBe("");
}

describe("argument validation fuzz (TS7)", () => {
  it("normalizeVerifyOptions: invalid_argument or a normalized object, nothing else", () => {
    fc.assert(
      fc.property(verifyOptions, (options) => {
        let normalized: ReturnType<typeof normalizeVerifyOptions>;
        try {
          normalized = normalizeVerifyOptions(options);
        } catch (error) {
          expectInvalidArgument(error);
          return;
        }
        expect(typeof normalized.reason).toBe("string");
        expect(normalized.reason.trim()).not.toBe("");
        if (normalized.timeoutMs !== undefined) {
          expect(Number.isInteger(normalized.timeoutMs)).toBe(true);
          expect(normalized.timeoutMs).toBeGreaterThanOrEqual(1);
          expect(normalized.timeoutMs).toBeLessThanOrEqual(MAX_TIMER_MS);
        }
        expect(["restore", "fail", "unowned"]).toContain(normalized.ifWindowHidden);
        expect(typeof normalized.focusAssist).toBe("boolean");
        expect(typeof normalized.allowDevicePassword).toBe("boolean");
        for (const title of [normalized.fallbackTitle, normalized.cancelTitle]) {
          if (title === undefined) continue;
          expect(typeof title).toBe("string");
          expect([...title].length).toBeLessThanOrEqual(64);
        }
        if (normalized.cancelTitle !== undefined)
          expect(normalized.cancelTitle.trim()).not.toBe("");
      }),
      { numRuns: RUNS },
    );
  });

  it("normalizeVerifyOptions never throws a non-BiometricError for any `reason`", () => {
    fc.assert(
      fc.property(odd, (reason) => {
        try {
          normalizeVerifyOptions({ reason });
        } catch (error) {
          expectInvalidArgument(error);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("timeoutMs is accepted exactly when it is unset or a finite number in 1..2^31-1 (then floored)", () => {
    fc.assert(
      fc.property(fc.oneof(oddNumber, odd), (timeoutMs) => {
        const valid =
          timeoutMs === undefined ||
          (typeof timeoutMs === "number" &&
            Number.isFinite(timeoutMs) &&
            timeoutMs >= 1 &&
            timeoutMs <= MAX_TIMER_MS);
        try {
          const normalized = normalizeVerifyOptions({ reason: "x", timeoutMs });
          expect(valid).toBe(true);
          expect(normalized.timeoutMs).toBe(
            timeoutMs === undefined ? undefined : Math.floor(timeoutMs as number),
          );
        } catch (error) {
          expect(valid).toBe(false);
          expectInvalidArgument(error);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("toOwnerHandle (given anything isWindowLike accepts): invalid_argument or a handle string / destroyed", () => {
    fc.assert(
      fc.property(windowLike.filter(isWindowLike), (window) => {
        try {
          const owner = toOwnerHandle(window as never);
          if (owner.ok) {
            if (owner.handle !== null) expect(owner.handle).toMatch(/^[1-9]\d*$/);
          } else {
            expect(owner.problem).toBe("destroyed");
          }
        } catch (error) {
          expectInvalidArgument(error);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("normalizeConfig: invalid_argument or a normalized config", () => {
    const config = fc.oneof(
      odd,
      fc.record(
        {
          isolation: fc.oneof(fc.constantFrom("none", "worker", "process"), odd),
          logger: fc.oneof(
            odd,
            fc.constant({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }),
          ),
          helperStartupTimeoutMs: fc.oneof(oddNumber, odd),
        },
        { requiredKeys: [] },
      ),
    );
    fc.assert(
      fc.property(config, (value) => {
        try {
          const normalized = normalizeConfig(value);
          expect(["none", "worker", "process"]).toContain(normalized.isolation);
          expect(Number.isInteger(normalized.helperStartupTimeoutMs)).toBe(true);
          expect(normalized.helperStartupTimeoutMs).toBeGreaterThanOrEqual(1);
          expect(normalized.helperStartupTimeoutMs).toBeLessThanOrEqual(MAX_TIMER_MS);
        } catch (error) {
          expectInvalidArgument(error);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("client.verify() with fuzzed options: rejects invalid_argument or resolves a typed result, never hangs", async () => {
    const client = createMockBiometrics();
    await fc.assert(
      fc.asyncProperty(verifyOptions, async (options) => {
        try {
          const result = await client.verify(options as never);
          expect(typeof result.ok).toBe("boolean");
          if (!result.ok) expect(result.error).toBeInstanceOf(BiometricError);
        } catch (error) {
          expectInvalidArgument(error);
        }
      }),
      { numRuns: RUNS },
    );
  }, 60_000);
});
