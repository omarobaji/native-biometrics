// ARCHITECTURE.md §5 through an injected environment: every loadReason (L3, L4, L5).
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyLoadError,
  isInsideAsar,
  type LoaderEnvironment,
  loadBinding,
} from "../src/loader.js";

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
