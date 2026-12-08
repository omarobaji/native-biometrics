// `native-biometrics verify-package`: checks that a packaged app folder contains the
// binary for the target platform/CPU outside the ASAR archive (RE2, PLAN 7.2).
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { binaryFileName, SUPPORTED_TARGETS } from "./loader/index.js";

/** Result of the command: the exit code (0 ok, 1 fail, 2 usage) and the lines to print. */
export interface VerifyPackageOutcome {
  exitCode: 0 | 1 | 2;
  lines: string[];
}

/** Directory listing, injectable for tests. */
export interface PackageFs {
  readdir(dir: string): string[];
  isDirectory(path: string): boolean;
}

const nodeFs: PackageFs = {
  readdir: (dir) => readdirSync(dir),
  isDirectory: (path) => statSync(path).isDirectory(),
};

const VALUE_FLAGS = new Set(["--platform", "--arch"]);

/**
 * Reads `--platform <p>`, `--arch <a>` and the directory (the last positional argument).
 * Only `--platform` and `--arch` take a value, so a directory that follows any other
 * flag is still found.
 */
export function parseVerifyPackageArgs(
  args: readonly string[],
  defaults: { platform: string; arch: string } = { platform: process.platform, arch: process.arch },
): { platform: string; arch: string; dir: string | undefined } {
  let platform = defaults.platform;
  let arch = defaults.arch;
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (VALUE_FLAGS.has(a)) {
      const value = args[i + 1];
      if (value !== undefined) {
        if (a === "--platform") platform = value;
        else arch = value;
      }
      i++;
    } else if (!a.startsWith("--")) {
      positional.push(a);
    }
  }
  return { platform, arch, dir: positional.at(-1) };
}

/** Walks `dir` (at most 12 levels deep) and returns the paths of files called `name`. */
export function findFiles(dir: string, name: string, fs: PackageFs = nodeFs, depth = 0): string[] {
  if (depth > 12) return [];
  let entries: string[];
  try {
    entries = fs.readdir(dir);
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry);
    let isDir = false;
    try {
      isDir = fs.isDirectory(path);
    } catch {
      continue;
    }
    if (isDir) found.push(...findFiles(path, name, fs, depth + 1));
    else if (entry === name) found.push(path);
  }
  return found;
}

/** Pure apart from reading the directory; never throws. */
export function verifyPackage(
  args: readonly string[],
  fs: PackageFs = nodeFs,
  defaults?: { platform: string; arch: string },
): VerifyPackageOutcome {
  const { platform, arch, dir } = parseVerifyPackageArgs(args, defaults);
  const folder = SUPPORTED_TARGETS[`${platform}-${arch}`];
  if (folder === undefined || dir === undefined) {
    return {
      exitCode: 2,
      lines: [
        "Usage: native-biometrics verify-package --platform win32 --arch arm64 <packaged-app-dir>",
        `Supported: ${Object.keys(SUPPORTED_TARGETS).join(", ")}`,
      ],
    };
  }
  const wanted = binaryFileName(folder);
  const unpacked = findFiles(dir, wanted, fs).filter(
    (p) => !p.includes("app.asar") || p.includes("app.asar.unpacked"),
  );
  if (unpacked.length > 0) {
    return {
      exitCode: 0,
      lines: [`OK: ${wanted} found outside the ASAR archive:\n  ${unpacked.join("\n  ")}`],
    };
  }
  return {
    exitCode: 1,
    lines: [
      `FAIL: ${wanted} not found (outside app.asar) in ${dir}.\n` +
        `  Why: the ${platform}-${arch} binary package was not installed before packaging, or the file is inside app.asar.\n` +
        `  Fix: ${installHint(platform, arch)}, and add "**/*.node" to asarUnpack. See docs/PACKAGING.md.`,
    ],
  };
}

/** The install command for the target's binary package. One universal macOS package serves both CPUs. */
function installHint(platform: string, arch: string): string {
  return platform === "darwin"
    ? "npm install --os=darwin (one universal package for both Mac CPUs)"
    : `npm install --os=${platform} --cpu=${arch}`;
}
