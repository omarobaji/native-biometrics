// InProcessDriver (isolation "none") against a fake binding: lazy load, cached
// failures, and "a broken binary never throws into the app" (P1, L-rows).
import { describe, expect, it } from "vitest";
import { InProcessDriver } from "../../src/driver.js";
import type { LoaderEnvironment } from "../../src/loader/index.js";

/** The default policy: Touch ID or the device password. */
const POLICY = { allowDevicePassword: true } as const;

type Binding = {
  availability: (policy: unknown) => Promise<unknown>;
  startVerify: (
    owner: string | null,
    message: string,
    ifHidden: string,
    policy: unknown,
  ) => unknown;
  cancel: (id: number) => void;
  nativeInfo: () => unknown;
  binarySignature: () => unknown;
};

function env(binding: Partial<Binding> | Error, loads?: { count: number }): LoaderEnvironment {
  return {
    platform: "win32",
    arch: "x64",
    resolve: () => "C:\\app\\node_modules\\@native-biometrics\\binding-win32-x64-msvc\\x.node",
    resolvePaths: () => [],
    load: () => {
      if (loads) loads.count++;
      if (binding instanceof Error) throw binding;
      return {
        availability: async () => ({ ok: true, availability: "available" }),
        startVerify: () => ({
          id: 7,
          result: Promise.resolve({ ok: true, outcome: "verified" }),
        }),
        cancel: () => {},
        nativeInfo: () => ({ version: "1.2.3" }),
        ...binding,
      };
    },
    exists: () => false,
    packageDir: "C:\\app\\node_modules\\native-biometrics",
  };
}

const missing = () => Object.assign(new Error("Cannot find module"), { code: "MODULE_NOT_FOUND" });

describe("InProcessDriver with a working binding", () => {
  it("passes availability, verify, cancel and info through", async () => {
    const cancelled: number[] = [];
    const driver = new InProcessDriver(env({ cancel: (id) => void cancelled.push(id) }));
    await expect(driver.availability(POLICY)).resolves.toEqual({
      ok: true,
      availability: "available",
    });
    const { id, result } = driver.startVerify(null, "Unlock", "restore", POLICY);
    expect(id).toBe(7);
    await expect(result).resolves.toEqual({ ok: true, outcome: "verified" });
    driver.cancel(id);
    expect(cancelled).toEqual([7]);
    await expect(driver.info()).resolves.toMatchObject({
      loaded: true,
      native: { version: "1.2.3" },
    });
    await expect(driver.shutdown()).resolves.toBeUndefined();
  });

  it("info carries the binary signature when the binary reports one", async () => {
    const signature = { status: "signed", signer: "Example Ltd" };
    const driver = new InProcessDriver(env({ binarySignature: () => signature }));
    await expect(driver.info()).resolves.toMatchObject({ binarySignature: signature });
  });

  it("info omits the signature for a binary without the call, or when it throws", async () => {
    const old = await new InProcessDriver(env({})).info();
    expect(old.loaded).toBe(true);
    expect(old).not.toHaveProperty("binarySignature");
    const throwing = await new InProcessDriver(
      env({
        binarySignature: () => {
          throw new Error("boom");
        },
      }),
    ).info();
    expect(throwing).toMatchObject({ loaded: true, native: { version: "1.2.3" } });
    expect(throwing).not.toHaveProperty("binarySignature");
  });

  it("passes the policy to the binding (macOS biometrics-only, button titles)", async () => {
    const seen: unknown[] = [];
    const driver = new InProcessDriver(
      env({
        availability: async (policy) => {
          seen.push(policy);
          return { ok: true, availability: "available" };
        },
        startVerify: (_owner, _message, _ifHidden, policy) => {
          seen.push(policy);
          return { id: 1, result: Promise.resolve({ ok: true, outcome: "verified" }) };
        },
      }),
    );
    const vault = { allowDevicePassword: false, fallbackTitle: "", cancelTitle: "Not now" };
    await driver.availability({ allowDevicePassword: false });
    await driver.startVerify(null, "unlock your vault", "restore", vault).result;
    expect(seen).toEqual([{ allowDevicePassword: false }, vault]);
  });

  it("loads lazily, once", async () => {
    const loads = { count: 0 };
    const driver = new InProcessDriver(env({}, loads));
    expect(loads.count).toBe(0);
    await driver.availability(POLICY);
    await driver.availability(POLICY);
    expect(loads.count).toBe(1);
  });

  it("cancel never throws, even if the binary does", () => {
    const driver = new InProcessDriver(
      env({
        cancel: () => {
          throw new Error("broken binary");
        },
      }),
    );
    driver.load();
    expect(() => driver.cancel(3)).not.toThrow();
  });

  it("cancel ignores id 0 and a driver that never loaded", () => {
    const cancelled: number[] = [];
    const driver = new InProcessDriver(env({ cancel: (id) => void cancelled.push(id) }));
    driver.cancel(5);
    driver.load();
    driver.cancel(0);
    expect(cancelled).toEqual([]);
  });

  it("a throwing availability becomes a typed internal error", async () => {
    const driver = new InProcessDriver(
      env({
        availability: async () => {
          throw new Error("boom");
        },
      }),
    );
    await expect(driver.availability(POLICY)).resolves.toEqual({
      ok: false,
      error: { kind: "internal", detail: "boom" },
    });
  });

  it("a throwing startVerify becomes a typed internal error, id 0", async () => {
    const driver = new InProcessDriver(
      env({
        startVerify: () => {
          throw new Error("bad args");
        },
      }),
    );
    const { id, result } = driver.startVerify(null, "x", "restore", POLICY);
    expect(id).toBe(0);
    await expect(result).resolves.toMatchObject({ ok: false, error: { kind: "internal" } });
  });

  it("a rejecting verify promise becomes a typed internal error (non-Error values too)", async () => {
    const driver = new InProcessDriver(
      env({ startVerify: () => ({ id: 1, result: Promise.reject("plain string") }) }),
    );
    const { result } = driver.startVerify(null, "x", "restore", POLICY);
    await expect(result).resolves.toEqual({
      ok: false,
      error: { kind: "internal", detail: "plain string" },
    });
  });

  it("info reports a failing nativeInfo without losing the path", async () => {
    const driver = new InProcessDriver(
      env({
        nativeInfo: () => {
          throw new Error("no info");
        },
      }),
    );
    const info = await driver.info();
    expect(info.loaded).toBe(true);
    expect(info.binaryPath).toContain("x.node");
    expect(info.failure?.code).toBe("unknown");
  });
});

describe("InProcessDriver with a binary that fails to load", () => {
  it("resolves every call to a typed failure and caches it until reset()", async () => {
    const loads = { count: 0 };
    const driver = new InProcessDriver(env(missing(), loads));
    const availability = await driver.availability(POLICY);
    expect(availability).toMatchObject({ ok: false, failure: { code: "native_load_failed" } });
    const { id, result } = driver.startVerify(null, "x", "restore", POLICY);
    expect(id).toBe(0);
    await expect(result).resolves.toMatchObject({
      ok: false,
      failure: { code: "native_load_failed" },
    });
    await expect(driver.info()).resolves.toMatchObject({ loaded: false });
    expect(loads.count).toBe(1);

    driver.reset();
    await driver.availability(POLICY);
    expect(loads.count).toBe(2);
  });

  it("reset() keeps a successful load", async () => {
    const loads = { count: 0 };
    const driver = new InProcessDriver(env({}, loads));
    await driver.availability(POLICY);
    driver.reset();
    await driver.availability(POLICY);
    expect(loads.count).toBe(1);
  });
});
