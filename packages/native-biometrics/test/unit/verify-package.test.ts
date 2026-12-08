// RE2: verify-package logic against fixture directory trees (no real files).
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_TARGETS } from "../../src/loader/index.js";
import {
  findFiles,
  type PackageFs,
  parseVerifyPackageArgs,
  verifyPackage,
} from "../../src/verify-package.js";

const APP = join("out", "App");

/** Builds a fake file system from a list of file paths. */
function fsOf(files: string[]): PackageFs {
  const dirs = new Map<string, Set<string>>();
  const add = (dir: string, entry: string): void => {
    const set = dirs.get(dir) ?? new Set<string>();
    set.add(entry);
    dirs.set(dir, set);
  };
  for (const file of files) {
    const parts = file.split(/[\\/]/);
    for (let i = 1; i <= parts.length; i++) {
      add(
        parts.slice(0, i - 1).join("/") === "" ? "." : join(...parts.slice(0, i - 1)),
        parts[i - 1] as string,
      );
    }
  }
  const fileSet = new Set(files.map((f) => join(f)));
  return {
    readdir(dir) {
      const entries = dirs.get(join(dir));
      if (entries === undefined) throw new Error("ENOENT");
      return [...entries];
    },
    isDirectory(path) {
      if (fileSet.has(join(path))) return false;
      return dirs.has(join(path));
    },
  };
}

const x64 = "native-biometrics.win32-x64-msvc.node";
const arm64 = "native-biometrics.win32-arm64-msvc.node";
const defaults = { platform: "win32", arch: "x64" };

describe("verify-package (RE2)", () => {
  it.each(["arm64", "x64"])(
    "macOS %s: finds the universal binary in Contents/Resources/app.asar.unpacked",
    (arch) => {
      const app = join("dist", "mac-universal", "Vault.app");
      const file = "native-biometrics.darwin-universal.node";
      const path = join(
        app,
        "Contents",
        "Resources",
        "app.asar.unpacked",
        "node_modules",
        "@native-biometrics",
        "binding-darwin-universal",
        file,
      );
      const out = verifyPackage(["--platform", "darwin", "--arch", arch, app], fsOf([path]));
      expect(out.exitCode).toBe(0);
      expect(out.lines.join("\n")).toContain(path);
    },
  );

  it("macOS: a binary left inside app.asar fails with a darwin hint", () => {
    const app = join("dist", "mac", "Vault.app");
    const path = join(
      app,
      "Contents",
      "Resources",
      "app.asar",
      "node_modules",
      "@native-biometrics",
      "binding-darwin-universal",
      "native-biometrics.darwin-universal.node",
    );
    const out = verifyPackage(["--platform", "darwin", "--arch", "arm64", app], fsOf([path]));
    expect(out.exitCode).toBe(1);
    expect(out.lines.join("\n")).toContain(
      "npm install --os=darwin (one universal package for both Mac CPUs)",
    );
  });

  it("binary found unpacked: exit 0 and lists the path", () => {
    const path = join(APP, "resources", "app.asar.unpacked", "node_modules", "pkg", x64);
    const out = verifyPackage([APP], fsOf([path]), defaults);
    expect(out.exitCode).toBe(0);
    expect(out.lines.join("\n")).toContain(`OK: ${x64} found outside the ASAR archive`);
    expect(out.lines.join("\n")).toContain(path);
  });

  it("binary found next to the app (not in an asar at all): exit 0", () => {
    const out = verifyPackage([APP], fsOf([join(APP, "resources", x64)]), defaults);
    expect(out.exitCode).toBe(0);
  });

  it("binary only inside app.asar: exit 1 with Why and Fix", () => {
    const out = verifyPackage(
      [APP],
      fsOf([join(APP, "resources", "app.asar", "node_modules", x64)]),
      defaults,
    );
    expect(out.exitCode).toBe(1);
    const text = out.lines.join("\n");
    expect(text).toContain(`FAIL: ${x64} not found (outside app.asar)`);
    expect(text).toContain("Why:");
    expect(text).toContain(
      'Fix: npm install --os=win32 --cpu=x64, and add "**/*.node" to asarUnpack',
    );
  });

  it("binary for the wrong CPU: exit 1", () => {
    const out = verifyPackage(
      [APP],
      fsOf([join(APP, "resources", "app.asar.unpacked", arm64)]),
      defaults,
    );
    expect(out.exitCode).toBe(1);
    expect(out.lines.join("\n")).toContain(x64);
  });

  it("missing binary and missing directory: exit 1", () => {
    expect(verifyPackage([APP], fsOf([join(APP, "other.txt")]), defaults).exitCode).toBe(1);
    expect(verifyPackage(["nope"], fsOf([]), defaults).exitCode).toBe(1);
  });

  it("unsupported --platform/--arch: exit 2 with usage and the supported list", () => {
    for (const args of [
      ["--platform", "linux", "--arch", "x64", APP],
      ["--arch", "mips", APP],
    ]) {
      const out = verifyPackage(args, fsOf([]), defaults);
      expect(out.exitCode).toBe(2);
      expect(out.lines[0]).toContain("Usage: native-biometrics verify-package");
      expect(out.lines[1]).toBe(`Supported: ${Object.keys(SUPPORTED_TARGETS).join(", ")}`);
    }
  });

  it("no directory: exit 2", () => {
    expect(
      verifyPackage(["--platform", "win32", "--arch", "x64"], fsOf([]), defaults).exitCode,
    ).toBe(2);
  });

  it("uses --platform/--arch over the defaults", () => {
    const file = join(APP, arm64);
    const out = verifyPackage(
      ["--platform", "win32", "--arch", "arm64", APP],
      fsOf([file]),
      defaults,
    );
    expect(out.exitCode).toBe(0);
  });
});

describe("parseVerifyPackageArgs", () => {
  it("finds a directory that follows a flag without a value", () => {
    expect(parseVerifyPackageArgs(["--verbose", APP], defaults).dir).toBe(APP);
    expect(parseVerifyPackageArgs(["--platform", "win32", "--verbose", APP], defaults).dir).toBe(
      APP,
    );
  });

  it("takes the last positional argument and ignores flag values", () => {
    const parsed = parseVerifyPackageArgs(
      ["--platform", "win32", "--arch", "ia32", "a", "b"],
      defaults,
    );
    expect(parsed).toEqual({ platform: "win32", arch: "ia32", dir: "b" });
  });

  it("a trailing value flag without a value keeps the default", () => {
    expect(parseVerifyPackageArgs([APP, "--arch"], defaults)).toEqual({ ...defaults, dir: APP });
  });
});

describe("findFiles", () => {
  it("stops at depth 12", () => {
    const deep = join("r", ...Array.from({ length: 14 }, (_, i) => `d${i}`), x64);
    expect(findFiles("r", x64, fsOf([deep]))).toEqual([]);
  });

  it("skips entries it cannot stat", () => {
    const fs: PackageFs = {
      readdir: () => ["bad", x64],
      isDirectory: (p) => {
        if (p.endsWith("bad")) throw new Error("EACCES");
        return false;
      },
    };
    expect(findFiles("r", x64, fs)).toEqual([join("r", x64)]);
  });

  it("the real file system works too", () => {
    expect(
      findFiles(join(import.meta.dirname, "..", "..", "src"), "verify-package.ts"),
    ).toHaveLength(1);
  });
});
