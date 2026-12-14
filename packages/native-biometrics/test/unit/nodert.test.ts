import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { BiometricError } from "../../src/errors.js";
import {
  createUserConsentVerifier,
  UserConsentVerificationResult,
  type UserConsentVerifier,
  UserConsentVerifierAvailability,
} from "../../src/nodert.js";
import { createMockBiometrics } from "../../src/testing.js";

type Settled<T> = { error: Error | null; result: T | undefined };

function call<T>(
  start: (cb: (error: Error | null, result?: T) => void) => void,
): Promise<Settled<T>> {
  return new Promise((resolve) => start((error, result) => resolve({ error, result })));
}

// Numbers read from the published NodeRT source (@nodert-win10-20h1/windows.security.credentials.ui@0.1.0,
// _nodert_generated.cpp and its .d.ts): the Windows.Security.Credentials.UI enums.
describe("enum values equal NodeRT's", () => {
  it("UserConsentVerificationResult", () => {
    expect({ ...UserConsentVerificationResult }).toEqual({
      verified: 0,
      deviceNotPresent: 1,
      notConfiguredForUser: 2,
      disabledByPolicy: 3,
      deviceBusy: 4,
      retriesExhausted: 5,
      canceled: 6,
    });
  });
  it("UserConsentVerifierAvailability", () => {
    expect({ ...UserConsentVerifierAvailability }).toEqual({
      available: 0,
      deviceNotPresent: 1,
      notConfiguredForUser: 2,
      disabledByPolicy: 3,
      deviceBusy: 4,
    });
  });
});

// The body of this block is the usage from docs/MIGRATING-FROM-NODERT.md ("Before"), unchanged.
describe("NodeRT-style code against the shim", () => {
  const nodertStyle = (
    verifier: typeof UserConsentVerifier,
    done: (outcome: string) => void,
  ): void => {
    verifier.requestVerificationAsync("Unlock your workspace", (err, result) => {
      if (err) return done("fallback");
      if (result === UserConsentVerificationResult.verified) done("unlock");
      else done("fallback");
    });
  };
  const run = (verifier: typeof UserConsentVerifier): Promise<string> =>
    new Promise((resolve) => nodertStyle(verifier, resolve));

  it("unlocks on verified", async () => {
    const v = createUserConsentVerifier({ client: createMockBiometrics({ next: "verified" }) });
    expect(await run(v)).toBe("unlock");
  });
  it("falls back on canceled", async () => {
    const v = createUserConsentVerifier({ client: createMockBiometrics({ next: "canceled" }) });
    expect(await run(v)).toBe("fallback");
  });
  it("falls back on a code NodeRT has no value for", async () => {
    const v = createUserConsentVerifier({ client: createMockBiometrics({ next: "unknown" }) });
    expect(await run(v)).toBe("fallback");
  });
});

describe("requestVerificationAsync mapping", () => {
  const table = [
    ["verified", UserConsentVerificationResult.verified],
    ["device_not_present", UserConsentVerificationResult.deviceNotPresent],
    ["not_configured", UserConsentVerificationResult.notConfiguredForUser],
    ["disabled_by_policy", UserConsentVerificationResult.disabledByPolicy],
    ["device_busy", UserConsentVerificationResult.deviceBusy],
    ["retries_exhausted", UserConsentVerificationResult.retriesExhausted],
    ["canceled", UserConsentVerificationResult.canceled],
  ] as const;
  it.each(table)("%s → %i", async (outcome, expected) => {
    const v = createUserConsentVerifier({ client: createMockBiometrics({ next: outcome }) });
    const { error, result } = await call<number>((cb) => v.requestVerificationAsync("Unlock", cb));
    expect(error).toBeNull();
    expect(result).toBe(expected);
  });

  it.each(["unknown", "helper_failed", "native_load_failed", "unsupported_platform"] as const)(
    "%s is an Error with the code, not a number",
    async (outcome) => {
      const v = createUserConsentVerifier({ client: createMockBiometrics({ next: outcome }) });
      const { error, result } = await call<number>((cb) =>
        v.requestVerificationAsync("Unlock", cb),
      );
      expect(result).toBeUndefined();
      expect(error).toBeInstanceOf(BiometricError);
      expect((error as BiometricError).code).toBe(outcome);
    },
  );

  it("throws invalid_argument synchronously for a bad message, like an argument check", () => {
    const v = createUserConsentVerifier({ client: createMockBiometrics() });
    expect(() => v.requestVerificationAsync("", () => {})).toThrow(BiometricError);
  });

  it("throws TypeError without a callback", () => {
    const v = createUserConsentVerifier({ client: createMockBiometrics() });
    // @ts-expect-error the point of the test
    expect(() => v.requestVerificationAsync("Unlock")).toThrow(TypeError);
    // @ts-expect-error the point of the test
    expect(() => v.checkAvailabilityAsync()).toThrow(TypeError);
  });

  it("passes the window to the prompt", async () => {
    const client = createMockBiometrics();
    const v = createUserConsentVerifier({ client, window: 12345n });
    await call<number>((cb) => v.requestVerificationAsync("Unlock", cb));
    expect(client.calls[0]?.owned).toBe(true);
  });

  it("does not swallow an exception thrown by the callback", async () => {
    const v = createUserConsentVerifier({ client: createMockBiometrics() });
    const seen = new Promise<Error>((resolve) => process.once("uncaughtException", resolve));
    v.requestVerificationAsync("Unlock", () => {
      throw new Error("from callback");
    });
    expect((await seen).message).toBe("from callback");
  });
});

describe("checkAvailabilityAsync mapping", () => {
  const table = [
    ["available", UserConsentVerifierAvailability.available],
    ["device_not_present", UserConsentVerifierAvailability.deviceNotPresent],
    ["not_configured", UserConsentVerifierAvailability.notConfiguredForUser],
    ["disabled_by_policy", UserConsentVerifierAvailability.disabledByPolicy],
    ["device_busy", UserConsentVerifierAvailability.deviceBusy],
  ] as const;
  it.each(table)("%s → %i", async (availability, expected) => {
    const v = createUserConsentVerifier({ client: createMockBiometrics({ availability }) });
    const { error, result } = await call<number>((cb) => v.checkAvailabilityAsync(cb));
    expect(error).toBeNull();
    expect(result).toBe(expected);
  });

  it.each(["retries_exhausted", "unsupported_platform", "helper_failed"] as const)(
    "%s has no NodeRT value: Error",
    async (availability) => {
      const v = createUserConsentVerifier({ client: createMockBiometrics({ availability }) });
      const { error, result } = await call<number>((cb) => v.checkAvailabilityAsync(cb));
      expect(result).toBeUndefined();
      expect((error as BiometricError).code).toBe(availability);
    },
  );
});

describe("package entry", () => {
  it("exports what NodeRT's main exports (CommonJS require)", () => {
    const require = createRequire(import.meta.url);
    const mod = require("../../dist/nodert.cjs") as Record<string, unknown>;
    expect(Object.keys(mod).sort()).toEqual(
      [
        "UserConsentVerificationResult",
        "UserConsentVerifier",
        "UserConsentVerifierAvailability",
        "createUserConsentVerifier",
      ].sort(),
    );
  });
});

describe("a client that rejects", () => {
  const boom = new Error("boom");
  const client = {
    isAvailable: () => Promise.reject(boom),
    verify: () => Promise.reject("plain string"),
  };
  it("checkAvailabilityAsync passes the rejection to the callback", async () => {
    const v = createUserConsentVerifier({ client });
    const { error } = await call<UserConsentVerifierAvailability>((cb) =>
      v.checkAvailabilityAsync(cb),
    );
    expect(error).toBe(boom);
  });
  it("requestVerificationAsync wraps a non-Error rejection", async () => {
    const v = createUserConsentVerifier({ client });
    const { error } = await call<UserConsentVerificationResult>((cb) =>
      v.requestVerificationAsync("Unlock", cb),
    );
    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toBe("plain string");
  });
});
