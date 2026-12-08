#!/usr/bin/env node
// Builds the native .node binary with the napi-rs CLI into npm/<platform>/.
//
//   node scripts/build/build-native.mjs [--release] [--target <rust-triple>]
//   node scripts/build/build-native.mjs --mock
//
// --mock builds the test binding for THIS host (any OS, including Linux) with
// the `mock` feature into packages/native-biometrics/test/.native/. It answers
// from a script instead of the OS and is never published (PLAN.md Phase 3).
//
// On a host with no implementation yet (Linux, and macOS until Phase 11) it
// skips with a clear message and exits 0, so `npm run build` and CI work on
// every OS. TypeScript tests use the mock driver and need no binary.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Rust target triple -> napi-rs platform folder (npm/<folder>/).
const TARGETS = {
  "x86_64-pc-windows-msvc": "win32-x64-msvc",
  "aarch64-pc-windows-msvc": "win32-arm64-msvc",
  "i686-pc-windows-msvc": "win32-ia32-msvc",
};

// Host (process.platform-process.arch) -> default Rust target triple.
const HOST_DEFAULTS = {
  "win32-x64": "x86_64-pc-windows-msvc",
  "win32-arm64": "aarch64-pc-windows-msvc",
  "win32-ia32": "i686-pc-windows-msvc",
};

function requireCargo() {
  const cargo = spawnSync("cargo", ["--version"], { encoding: "utf8", shell: false });
  if (cargo.error || cargo.status !== 0) {
    fail(
      "Rust is not installed or `cargo` is not on PATH.",
      "The native binary is compiled from crates/node with Cargo.",
      "Install Rust with rustup (see SETUP.md §1), open a new terminal, then run `rustup toolchain install`.",
    );
  }
}

// Run the napi-rs CLI's JS entry with this Node, not through npx: no shell,
// no .cmd shim on Windows, and the version pinned in package-lock.json.
function resolveNapiCli() {
  try {
    const require = createRequire(import.meta.url);
    const cliPackageJson = require.resolve("@napi-rs/cli/package.json");
    const { bin } = JSON.parse(readFileSync(cliPackageJson, "utf8"));
    return join(dirname(cliPackageJson), typeof bin === "string" ? bin : bin.napi);
  } catch {
    return fail(
      "The napi-rs CLI is not installed.",
      "@napi-rs/cli is a dev dependency of this repository.",
      "Run `npm install` at the repository root first.",
    );
  }
}

function fail(message, why, fix) {
  console.error(`[build-native] ${message}\n  Why: ${why}\n  Fix: ${fix}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const release = args.includes("--release");
const mock = args.includes("--mock");
const targetIndex = args.indexOf("--target");
const requestedTarget = targetIndex === -1 ? undefined : args[targetIndex + 1];
const unknown = args.filter(
  (arg, i) =>
    !["--release", "--target", "--mock"].includes(arg) &&
    !(targetIndex !== -1 && i === targetIndex + 1),
);
if (unknown.length > 0) {
  fail(
    `Unknown argument(s): ${unknown.join(" ")}`,
    "This script only accepts --release, --target <rust-triple> and --mock.",
    "Run: node scripts/build/build-native.mjs [--release] [--target aarch64-pc-windows-msvc]",
  );
}

const host = `${process.platform}-${process.arch}`;

if (mock) {
  requireCargo();
  const napiCli = resolveNapiCli();
  const mockArgs = [
    napiCli,
    "build",
    "--package-json-path",
    "packages/native-biometrics/package.json",
    "--manifest-path",
    "crates/node/Cargo.toml",
    "--features",
    "mock",
    "--output-dir",
    "packages/native-biometrics/test/.native",
    "--dts",
    "mock.d.ts",
  ];
  console.warn(
    "[build-native] Mock test binding for this host -> packages/native-biometrics/test/.native/",
  );
  const result = spawnSync(process.execPath, mockArgs, { cwd: repoRoot, stdio: "inherit" });
  process.exit(result.status ?? 1);
}
const target = requestedTarget ?? HOST_DEFAULTS[host];

if (target === undefined) {
  console.warn(
    `[build-native] Skipping the native build: ${host} has no implementation yet.\n` +
      "  Windows ships in v0.1, macOS in v1, Linux later (decision 0011).\n" +
      "  The TypeScript build and the mock-driver tests still run on this machine.",
  );
  process.exit(0);
}

const folder = TARGETS[target];
if (folder === undefined) {
  fail(
    `Unsupported --target ${target}.`,
    `Only these targets are configured: ${Object.keys(TARGETS).join(", ")}.`,
    "Pick one of them, or add the target to TARGETS here and to napi.targets in packages/native-biometrics/package.json.",
  );
}

if (!process.platform.startsWith("win") && target.endsWith("windows-msvc")) {
  fail(
    `Cannot build ${target} on ${host}.`,
    "Windows binaries need Microsoft's linker (MSVC); this script does not cross-compile.",
    "Build on Windows, or rely on CI. For a compile-only check here: cargo check --target " +
      target,
  );
}

requireCargo();
const napiCli = resolveNapiCli();

const napiArgs = [
  napiCli,
  "build",
  "--platform",
  "--no-js",
  "--package-json-path",
  "packages/native-biometrics/package.json",
  "--manifest-path",
  "crates/node/Cargo.toml",
  "--target",
  target,
  "--output-dir",
  `npm/${folder}`,
  // Internal type definitions for the TS layer (Phase 3 wraps them).
  "--dts",
  "../../packages/native-biometrics/src/native.d.ts",
];
if (release) napiArgs.push("--release");

console.warn(
  `[build-native] ${release ? "Release" : "Debug"} build for ${target} -> npm/${folder}/`,
);
const result = spawnSync(process.execPath, napiArgs, { cwd: repoRoot, stdio: "inherit" });
if (result.error) {
  fail(
    `Could not start the napi-rs CLI: ${result.error.message}`,
    "Node failed to launch the CLI script.",
    "Run `npm install` at the repository root, then retry.",
  );
}
process.exit(result.status ?? 1);
