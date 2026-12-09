// ARCHITECTURE.md §5 through an injected environment: every loadReason (L3, L4, L5).
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InProcessDriver } from "../../src/driver.js";
import {
  classifyLoadError,
  isInsideAsar,
  type LoaderEnvironment,
  loadBinding,
} from "../../src/loader/index.js";

/** The default policy: Touch ID or the device password. */
const POLICY = { allowDevicePassword: true } as const;

const goodBinding = {
  availability: () => {},
  startVerify: () => {},
  cancel: () => {},
  nativeInfo: () => {},
};

function env(overrides: Partial<LoaderEnvironment>): LoaderEnvironment {
  return {
    platform: "win32",
    arch: "x64",
    resolve: () =>
      "C:\\app\\node_modules\\@native-biometrics\\binding-win32-x64-msvc\\native-biometrics.win32-x64-msvc.node",
    resolvePaths: () => ["C:\\app\\node_modules", "C:\\node_modules"],
    load: () => goodBinding,
    exists: () => false,
    packageDir: "C:\\app\\node_modules\\native-biometrics",
    ...overrides,
  };
}

const notFound = () => {
  throw Object.assign(new Error("Cannot find module"), { code: "MODULE_NOT_FOUND" });
};

describe("loadBinding", () => {
  it("loads the platform package for win32-x64", () => {
    const result = loadBinding(env({}));
    expect(result.ok).toBe(true);
  });

  it("unsupported platform: no resolve, no load (C6)", () => {
    let touched = false;
    const result = loadBinding(
      env({
        platform: "linux",
        resolve: () => {
          touched = true;
          return "";
        },
      }),
    );
    expect(result).toMatchObject({ ok: false, unsupported: true });
    if (!result.ok) expect(result.error.code).toBe("unsupported_platform");
    expect(touched).toBe(false);
  });

  it("binary_not_found lists every path tried and the install command (L3, D2)", () => {
    const result = loadBinding(env({ resolve: notFound }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.details.loadReason).toBe("binary_not_found");
    expect(result.error.details.pathsTried).toEqual([
      join("C:\\app\\node_modules", "@native-biometrics/binding-win32-x64-msvc"),
      join("C:\\node_modules", "@native-biometrics/binding-win32-x64-msvc"),
    ]);
    expect(result.error.fix).toContain("npm install @native-biometrics/binding-win32-x64-msvc");
  });

  it("arm64 machine looks for the arm64 package", () => {
    const result = loadBinding(env({ arch: "arm64", resolve: notFound }));
    if (result.ok) throw new Error("expected failure");
    expect(result.error.message).toBe(
      `The native binary for ${process.platform}-${process.arch} could not be found.`,
    );
    expect(result.error.details.pathsTried?.[0]).toContain("binding-win32-arm64-msvc");
  });

  it("32-bit Node/Electron looks for the ia32 package (decision 0017)", () => {
    const result = loadBinding(env({ arch: "ia32", resolve: notFound }));
    if (result.ok) throw new Error("expected failure");
    expect(result.error.details.pathsTried?.[0]).toContain("binding-win32-ia32-msvc");
  });

  it("binary_in_asar is detected before loading (L4, D12)", () => {
    let loaded = false;
    const result = loadBinding(
      env({
        resolve: () =>
          "C:/App/resources/app.asar/node_modules/@native-biometrics/binding-win32-x64-msvc/x.node",
        load: () => {
          loaded = true;
          return goodBinding;
        },
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.details.loadReason).toBe("binary_in_asar");
    expect(loaded).toBe(false);
  });

  it.each([
    ["darwin", "arm64"],
    ["darwin", "x64"],
  ] as const)("%s-%s resolves the one universal package", (platform, arch) => {
    const asked: string[] = [];
    const result = loadBinding(
      env({
        platform,
        arch,
        resolve: (request) => {
          asked.push(request);
          return "/app/node_modules/@native-biometrics/binding-darwin-universal/native-biometrics.darwin-universal.node";
        },
      }),
    );
    expect(result.ok).toBe(true);
    expect(asked.some((r) => r.includes("@native-biometrics/binding-darwin-universal"))).toBe(true);
  });

  it("a binary inside a macOS app.asar is detected before loading", () => {
    let loaded = false;
    const result = loadBinding(
      env({
        platform: "darwin",
        arch: "arm64",
        resolve: () =>
          "/Applications/Vault.app/Contents/Resources/app.asar/node_modules/@native-biometrics/binding-darwin-universal/native-biometrics.darwin-universal.node",
        load: () => {
          loaded = true;
          return goodBinding;
        },
      }),
    );
    if (result.ok) throw new Error("expected failure");
    expect(result.error.details.loadReason).toBe("binary_in_asar");
    expect(loaded).toBe(false);
  });

  it("a binary resolved through app.asar but unpacked on disk loads from app.asar.unpacked", () => {
    const resolved =
      "C:/App/resources/app.asar/node_modules/@native-biometrics/binding-win32-x64-msvc/x.node";
    const unpacked = resolved.replace("app.asar", "app.asar.unpacked");
    const loadedFrom: string[] = [];
    const result = loadBinding(
      env({
        resolve: () => resolved,
        exists: (p) => p === unpacked,
        load: (p) => {
          loadedFrom.push(p);
          return goodBinding;
        },
      }),
    );
    expect(result.ok).toBe(true);
    expect(loadedFrom).toEqual([unpacked]);
  });

  it("app.asar.unpacked is fine", () => {
    expect(isInsideAsar("C:/App/resources/app.asar.unpacked/node_modules/x.node")).toBe(false);
    expect(
      isInsideAsar("C:\\App\\resources\\app.asar\\node_modules\\x.node".replaceAll("\\", "/")),
    ).toBe(true);
  });

  it.each([
    ["\\\\?\\C:\\x.node is not a valid Win32 application.", "wrong_arch"],
    ["dlopen(x.node): mach-o file, but is an incompatible architecture", "wrong_arch"],
    ["Access is denied.\r\n\\\\?\\C:\\x.node", "load_blocked"],
    [
      "dlopen(/Applications/Vault.app/Contents/Resources/app.asar.unpacked/x.node, 0x0001): code signature in <8E3A> '/Applications/Vault.app/x.node' not valid for use in process: mapping process and mapped file (non-platform) have different Team IDs",
      "signature_rejected",
    ],
    ["dlopen(x.node): code signature invalid for '/tmp/x.node'", "signature_rejected"],
    [
      "dlopen(x.node): not valid for use in process: library load disallowed by system policy",
      "signature_rejected",
    ],
    ["The specified module could not be found.", "other"],
  ] as const)("classifies %j as %s", (message, reason) => {
    expect(classifyLoadError(message)).toBe(reason);
    const result = loadBinding(
      env({
        load: () => {
          throw new Error(message);
        },
      }),
    );
    if (result.ok) throw new Error("expected failure");
    expect(result.error.details.loadReason).toBe(reason);
    expect(result.error.details.osMessage).toBe(message);
  });

  it("a binary without the expected functions is a load failure, not a crash", () => {
    const result = loadBinding(env({ load: () => ({ nativeInfo: () => {} }) }));
    if (result.ok) throw new Error("expected failure");
    expect(result.error.details.loadReason).toBe("other");
  });

  it("falls back to the repo's npm/<platform>/ build only inside the source repository", () => {
    const repo = "C:\\src\\native-biometrics";
    const local = join(repo, "npm", "win32-x64-msvc", "native-biometrics.win32-x64-msvc.node");
    const result = loadBinding(
      env({
        resolve: notFound,
        packageDir: join(repo, "packages", "native-biometrics"),
        exists: (p) => p === join(repo, "crates", "node", "Cargo.toml") || p === local,
      }),
    );
    expect(result).toMatchObject({ ok: true, path: local });
  });
});

// TS3: the import-never-throws matrix. Every way the binary can be missing or
// broken resolves to a typed result with the documented code and `loadReason`,
// both from `loadBinding` and through the in-process driver (what `isAvailable()`
// and `verify()` use). Messages below are injected stand-ins for what the OS or
// Node would say; what a real Windows machine says is in MANUAL-WINDOWS-CHECKLIST.md (M16).
describe("import-never-throws matrix (TS3)", () => {
  const throwing = (value: unknown) => () => {
    throw value;
  };
  const asarPath =
    "C:/App/resources/app.asar/node_modules/@native-biometrics/binding-win32-x64-msvc/x.node";

  interface Row {
    name: string;
    env: Partial<LoaderEnvironment>;
    code: "native_load_failed" | "unsupported_platform";
    loadReason?: string;
    osMessage?: string;
    scenario: string;
  }

  const rows: Row[] = [
    {
      name: "missing binary (optional dependency skipped)",
      env: { resolve: notFound },
      code: "native_load_failed",
      loadReason: "binary_not_found",
      scenario: "L3",
    },
    {
      name: "missing binary, resolver throws something that is not an Error",
      env: { resolve: throwing("nope") },
      code: "native_load_failed",
      loadReason: "binary_not_found",
      scenario: "L3",
    },
    {
      name: "missing binary, resolver has no search paths",
      env: { resolve: notFound, resolvePaths: () => null },
      code: "native_load_failed",
      loadReason: "binary_not_found",
      scenario: "L3",
    },
    {
      name: "wrong platform: linux",
      env: { platform: "linux" },
      code: "unsupported_platform",
      scenario: "C6",
    },
    {
      name: "unsupported CPU on macOS",
      env: { platform: "darwin", arch: "ia32" },
      code: "unsupported_platform",
      scenario: "C6",
    },
    {
      name: "wrong platform: freebsd",
      env: { platform: "freebsd" },
      code: "unsupported_platform",
      scenario: "C6",
    },
    {
      name: "unsupported CPU on Windows",
      env: { arch: "ppc64" },
      code: "unsupported_platform",
      scenario: "C6",
    },
    {
      name: "wrong arch: OS says the binary is for another CPU",
      env: { load: throwing(new Error("\\\\?\\C:\\x.node is not a valid Win32 application.")) },
      code: "native_load_failed",
      loadReason: "wrong_arch",
      osMessage: "\\\\?\\C:\\x.node is not a valid Win32 application.",
      scenario: "L1",
    },
    {
      name: "corrupted .node: the loader reports a malformed file",
      env: { load: throwing(new Error("C:\\x.node: file too short or malformed")) },
      code: "native_load_failed",
      loadReason: "other",
      osMessage: "C:\\x.node: file too short or malformed",
      scenario: "L5",
    },
    {
      name: "corrupted .node: loading throws a non-Error value",
      env: { load: throwing("boom") },
      code: "native_load_failed",
      loadReason: "other",
      osMessage: "boom",
      scenario: "L5",
    },
    {
      name: "corrupted .node: loading throws undefined",
      env: { load: throwing(undefined) },
      code: "native_load_failed",
      loadReason: "other",
      osMessage: "undefined",
      scenario: "L5",
    },
    {
      name: "binary inside app.asar",
      env: { resolve: () => asarPath },
      code: "native_load_failed",
      loadReason: "binary_in_asar",
      scenario: "L4",
    },
    {
      name: "ABI mismatch: built for another NODE_MODULE_VERSION",
      env: {
        load: throwing(
          new Error(
            "The module 'C:\\x.node' was compiled against a different Node.js version using NODE_MODULE_VERSION 127. This version of Node.js requires NODE_MODULE_VERSION 131.",
          ),
        ),
      },
      code: "native_load_failed",
      loadReason: "other",
      osMessage:
        "The module 'C:\\x.node' was compiled against a different Node.js version using NODE_MODULE_VERSION 127. This version of Node.js requires NODE_MODULE_VERSION 131.",
      scenario: "L1",
    },
    {
      name: "blocked by antivirus or application control",
      env: { load: throwing(new Error("Access is denied.")) },
      code: "native_load_failed",
      loadReason: "load_blocked",
      osMessage: "Access is denied.",
      scenario: "L5",
    },
    {
      name: "loads but exports nothing (null)",
      env: { load: () => null },
      code: "native_load_failed",
      loadReason: "other",
      scenario: "L1",
    },
    {
      name: "loads but exports a primitive",
      env: { load: () => 42 },
      code: "native_load_failed",
      loadReason: "other",
      scenario: "L1",
    },
    {
      name: "loads but exports the wrong shape (version mismatch)",
      env: { load: () => ({ availability: "not a function" }) },
      code: "native_load_failed",
      loadReason: "other",
      scenario: "L1",
    },
  ];

  it.each(rows)("$scenario · $name → typed result, never a throw", (row) => {
    const result = loadBinding(env(row.env));
    if (result.ok) throw new Error("expected a failure");
    expect(result.unsupported).toBe(row.code === "unsupported_platform");
    expect(result.error.code).toBe(row.code);
    expect(result.error.details.loadReason).toBe(row.loadReason);
    if (row.osMessage !== undefined) expect(result.error.details.osMessage).toBe(row.osMessage);
    // The full contract shape, so the app can log or show it as is.
    const json = result.error.toJSON();
    for (const field of ["message", "why", "fix", "docsUrl"] as const) {
      expect(json[field].length).toBeGreaterThan(0);
    }
    expect(json.docsUrl.endsWith(`#${row.code}`)).toBe(true);
  });

  it.each(rows)(
    "$scenario · $name → availability() and startVerify() resolve typed",
    async (row) => {
      const driver = new InProcessDriver(env(row.env));
      const availability = await driver.availability(POLICY);
      expect(availability).toMatchObject({ ok: false, failure: { code: row.code } });
      const started = driver.startVerify(null, "reason text", "restore", POLICY);
      expect(started.id).toBe(0);
      await expect(started.result).resolves.toMatchObject({
        ok: false,
        failure: { code: row.code },
      });
      expect(() => driver.cancel(started.id)).not.toThrow();
      const info = await driver.info();
      expect(info).toMatchObject({ loaded: false, failure: { code: row.code } });
    },
  );

  it("a failed load is cached, and reset() lets the next call retry (reload)", async () => {
    let attempts = 0;
    const driver = new InProcessDriver(
      env({
        load: () => {
          attempts += 1;
          if (attempts === 1) throw new Error("Access is denied.");
          return goodBinding;
        },
      }),
    );
    await driver.availability(POLICY);
    await driver.availability(POLICY);
    expect(attempts).toBe(1);
    driver.reset();
    expect(driver.load().ok).toBe(true);
    expect(attempts).toBe(2);
  });
});
