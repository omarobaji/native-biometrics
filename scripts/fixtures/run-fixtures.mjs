#!/usr/bin/env node
// Packaged-app fixtures (backlog EL1). Windows x64 and macOS: it builds tiny Electron apps that use
// native-biometrics with the MOCK binding, packages them, runs the packaged app with
// `--self-check <file>` and checks what the loader reported, in every isolation mode.
//
//   builder          electron-builder, asarUnpack            -> binary loads from app.asar.unpacked
//                    (macOS: then signed with the hardened runtime, ad-hoc)
//   forge            Electron Forge + auto-unpack-natives    -> binary loads from app.asar.unpacked
//   forge-negative   Electron Forge, asar: {} (NO unpacking) -> loader answers binary_in_asar
//   hardened-negative  macOS only: a hardened Node.js that keeps library validation on, like an app
//                    whose own signature does not cover our binary -> signature_rejected
//
// CI has no Developer ID, so what stays unproven here is a real Team ID and notarisation.
//
// Usage: node scripts/fixtures/run-fixtures.mjs [builder|forge|forge-negative ...]
// Needs: `npm run build:mock-native && npm run build:ts` at the repository root, and
// `npm ci` in fixtures/packaged (the packagers). Work files go to fixtures/.work/.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkReport } from "./assert-report.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const tools = join(root, "fixtures", "packaged");
// Not inside fixtures/packaged: Electron Forge walks up from the app looking for its own project.
const work = join(root, "fixtures", ".work");
const FIXTURES = {
  builder: { expectation: "loads" },
  forge: { expectation: "loads" },
  "forge-negative": { expectation: "binary_in_asar" },
  "hardened-negative": { expectation: "signature_rejected", only: "darwin" },
};
const mac = process.platform === "darwin";
const platform = mac ? "darwin" : "win32";
const arch = process.arch;
const bindingFolder = mac ? "darwin-universal" : "win32-x64-msvc";

const log = (msg) => console.log(`[fixtures] ${msg}`);

function run(cmd, args, options = {}) {
  log(`$ ${[cmd, ...args].join(" ")}`);
  const result = spawnSync(cmd, args, { stdio: "inherit", shell: false, ...options });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function must(cmd, args, options) {
  const status = run(cmd, args, options);
  if (status !== 0) throw new Error(`\`${cmd} ${args.join(" ")}\` exited with ${status}.`);
}

// Runs npm through its JS entry (set by `npm run`), with this Node and no shell: npm is a .cmd shim on Windows.
function npm(args, options) {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error("Run this through `npm run test:fixtures` so npm_execpath is set.");
  must(process.execPath, [cli, ...args], options);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Packs the real package and a binding package holding the MOCK binary, like a registry install. */
function buildTarballs() {
  const dest = join(work, "tarballs");
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const pkgDir = join(root, "packages", "native-biometrics");
  const version = readJson(join(pkgDir, "package.json")).version;
  npm(["pack", "--pack-destination", dest], { cwd: pkgDir });

  const mock = join(pkgDir, "test", ".native", "native-biometrics.node");
  if (!existsSync(mock)) {
    throw new Error("The mock binary is missing. Run `npm run build:mock-native` first.");
  }
  const file = `native-biometrics.${bindingFolder}.node`;
  const bindingDir = join(work, "binding");
  rmSync(bindingDir, { recursive: true, force: true });
  mkdirSync(bindingDir, { recursive: true });
  copyFileSync(mock, join(bindingDir, file));
  writeFileSync(
    join(bindingDir, "package.json"),
    JSON.stringify(
      {
        name: `@native-biometrics/binding-${bindingFolder}`,
        version,
        main: file,
        os: [platform],
        ...(mac ? {} : { cpu: ["x64"] }),
        files: [file],
      },
      null,
      2,
    ),
  );
  npm(["pack", "--pack-destination", dest], { cwd: bindingDir });

  const tgz = readdirSync(dest);
  const main = tgz.find((f) => /^native-biometrics-\d/.test(f));
  const binding = tgz.find((f) => f.startsWith(`native-biometrics-binding-${bindingFolder}-`));
  if (!main || !binding) throw new Error(`Tarballs not found in ${dest}: ${tgz.join(", ")}`);
  return { main: join(dest, main), binding: join(dest, binding) };
}

/** Writes the app (package.json + main) and installs the two tarballs, like an app developer. */
function stageApp(name, tarballs) {
  const app = join(work, name, "app");
  rmSync(join(work, name), { recursive: true, force: true });
  mkdirSync(app, { recursive: true });
  copyFileSync(join(root, "scripts", "fixtures", "app-main.cjs"), join(app, "main.cjs"));
  // EL2: the version matrix sets FIXTURE_ELECTRON (for example "44.x"); otherwise the version the
  // tools folder pins is used. Only electron's version is read at install time, see below.
  const electron =
    process.env.FIXTURE_ELECTRON ||
    readJson(join(tools, "node_modules", "electron", "package.json")).version;
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify(
      {
        name: "nb-fixture",
        productName: "NbFixture",
        version: "1.0.0",
        description: "native-biometrics packaged-app fixture",
        author: "native-biometrics contributors",
        license: "MIT",
        main: "main.cjs",
        dependencies: {
          "native-biometrics": `file:${tarballs.main}`,
          [`@native-biometrics/binding-${bindingFolder}`]: `file:${tarballs.binding}`,
        },
        devDependencies: { electron },
        config: { forge: "./forge.config.cjs" },
      },
      null,
      2,
    ),
  );
  // --ignore-scripts: the packagers download Electron themselves; only electron's version is read.
  npm(["install", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: app });
  return app;
}

function packageWithBuilder(app) {
  writeFileSync(
    join(app, "electron-builder.json"),
    JSON.stringify(
      {
        appId: "dev.native-biometrics.fixture",
        productName: "NbFixture",
        directories: { output: "dist" },
        files: ["main.cjs", "package.json", "node_modules/**/*"],
        asar: true,
        // Exactly what docs/PACKAGING.md tells apps to use.
        asarUnpack: ["**/node_modules/@native-biometrics/**/*.node"],
        npmRebuild: false,
        // Signed below with the hardened runtime: CI has no certificate for electron-builder to use.
        mac: { target: "dir", identity: null },
        win: { target: "dir", signAndEditExecutable: false },
      },
      null,
      2,
    ),
  );
  const cli = join(tools, "node_modules", "electron-builder", "cli.js");
  must(
    process.execPath,
    [
      cli,
      "--dir",
      mac ? "--mac" : "--win",
      `--${arch}`,
      "--config",
      "electron-builder.json",
      "--publish",
      "never",
    ],
    { cwd: app, env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" } },
  );
  if (!mac) return join(app, "dist", "win-unpacked");
  const dir = join(app, "dist", arch === "arm64" ? "mac-arm64" : "mac");
  signHardened(join(dir, "NbFixture.app"), [...JIT, "disable-library-validation"], ["--deep"]);
  return dir;
}

/** What V8 needs under the hardened runtime. */
const JIT = ["allow-jit", "allow-unsigned-executable-memory"];

/** macOS: ad-hoc signs `path` with the hardened runtime and the given `com.apple.security.cs.*`. */
function signHardened(path, entitlements, extraArgs = []) {
  const plist = join(work, "entitlements.plist");
  const keys = entitlements.map((name) => `<key>com.apple.security.cs.${name}</key><true/>`);
  writeFileSync(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${keys.join("")}</dict></plist>\n`,
  );
  must("codesign", [
    "--force",
    ...extraArgs,
    "--sign",
    "-",
    "--options",
    "runtime",
    "--entitlements",
    plist,
    path,
  ]);
  must("codesign", ["--verify", "--strict", ...extraArgs, path]);
}

/**
 * A hardened process with library validation on refuses a library signed by someone else. An
 * Electron app signed that way cannot even load its own framework without a real Team ID, so this
 * uses a copy of Node.js, which is one file.
 */
function runHardenedNode(app, name) {
  const node = join(work, name, "node-hardened");
  copyFileSync(process.execPath, node);
  signHardened(node, JIT);
  const reportFile = join(work, name, "self-check.json");
  const script = join(app, "check.cjs");
  writeFileSync(
    script,
    `require("native-biometrics").selfCheck().then((report) =>
  require("node:fs").writeFileSync(${JSON.stringify(reportFile)}, JSON.stringify(report)));
`,
  );
  const status = run(node, [script], { cwd: app, timeout: 120_000 });
  log(`${name}: hardened Node.js exited with ${status}`);
  return readReport(reportFile, name);
}

function packageWithForge(app, unpack) {
  // Resolve the plugin the way Node does from the tools folder: Forge 8 packages are ESM-only
  // with an "exports" map and no "main", so a require() of the package folder path fails.
  const plugin = createRequire(join(tools, "package.json")).resolve(
    "@electron-forge/plugin-auto-unpack-natives",
  );
  // Negative fixture: an options object, not `asar: true`. Since Forge 8 (@electron/packager 20),
  // `asar: true` unpacks *.node files by default; an object replaces that default, which is how
  // an app that sets its own ASAR options still ends up with the binary inside app.asar.
  const asar = unpack ? "true" : "{}";
  writeFileSync(
    join(app, "forge.config.cjs"),
    `const { AutoUnpackNativesPlugin } = require(${JSON.stringify(plugin)});
module.exports = {
  packagerConfig: { asar: ${asar}, name: "NbFixture" },
  plugins: ${unpack ? "[new AutoUnpackNativesPlugin({})]" : "[]"},
};
`,
  );
  const cli = join(tools, "node_modules", "@electron-forge", "cli", "dist", "electron-forge.js");
  must(process.execPath, [cli, "package", "--platform", platform, "--arch", arch], { cwd: app });
  return join(app, "out", `NbFixture-${platform}-${arch}`);
}

function listTree(dir, depth) {
  if (depth < 0 || !existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    return [path, ...(e.isDirectory() ? listTree(path, depth - 1) : [])];
  });
}

function runPackaged(dir, name) {
  const exe = mac
    ? join(dir, "NbFixture.app", "Contents", "MacOS", "NbFixture")
    : join(dir, "NbFixture.exe");
  if (!existsSync(exe)) {
    log(`Missing ${exe}. Contents of ${join(dir, "..")}:`);
    for (const entry of listTree(join(dir, ".."), 3)) log(`  ${entry}`);
    throw new Error(`The packager did not produce ${exe}.`);
  }
  const reportFile = join(work, name, "self-check.json");
  rmSync(reportFile, { force: true });
  const status = run(exe, ["--self-check", reportFile], { timeout: 120_000, stdio: "inherit" });
  log(`${name}: packaged app exited with ${status}`);
  return readReport(reportFile, name);
}

function readReport(reportFile, name) {
  if (!existsSync(reportFile)) return undefined;
  const report = readJson(reportFile);
  log(`${name}: self-check report\n${JSON.stringify(report, null, 2)}`);
  return report;
}

function verifyPackageExit(dir) {
  const bin = join(root, "packages", "native-biometrics", "bin", "native-biometrics.cjs");
  return run(
    process.execPath,
    [bin, "verify-package", "--platform", platform, "--arch", arch, dir],
    { stdio: "inherit" },
  );
}

/** Does this fixture run on this OS? */
function available(name) {
  const { only } = FIXTURES[name];
  return only === undefined || only === platform;
}

function main() {
  if (!mac && (process.platform !== "win32" || process.arch !== "x64")) {
    console.error("[fixtures] These fixtures run on Windows x64 and macOS only.");
    process.exit(2);
  }
  const wanted = process.argv.slice(2);
  const names = wanted.length > 0 ? wanted : Object.keys(FIXTURES).filter(available);
  for (const name of names) {
    if (!(name in FIXTURES) || !available(name)) {
      console.error(
        `[fixtures] Unknown fixture "${name}" on ${platform}. Known: ${Object.keys(FIXTURES).filter(available).join(", ")}`,
      );
      process.exit(2);
    }
  }
  mkdirSync(work, { recursive: true });
  const tarballs = buildTarballs();
  const failures = [];
  for (const name of names) {
    const { expectation } = FIXTURES[name];
    log(`=== ${name} (expects: ${expectation}) ===`);
    try {
      const app = stageApp(name, tarballs);
      if (expectation === "signature_rejected") {
        const problems = checkReport(expectation, runHardenedNode(app, name));
        if (problems.length > 0) failures.push(`${name}: ${problems.join(" ")}`);
        else log(`${name}: OK`);
        continue;
      }
      const dir =
        name === "builder" ? packageWithBuilder(app) : packageWithForge(app, name === "forge");
      const report = runPackaged(dir, name);
      const problems = checkReport(expectation, report);
      // verify-package looks for the binary outside app.asar: found when unpacked, not when not.
      const verify = verifyPackageExit(dir);
      if (expectation === "loads" && verify !== 0) {
        problems.push(`verify-package exited with ${verify}, expected 0.`);
      }
      if (expectation === "binary_in_asar" && verify !== 1) {
        problems.push(
          `verify-package exited with ${verify}, expected 1 (binary only inside app.asar).`,
        );
      }
      if (problems.length > 0) failures.push(`${name}: ${problems.join(" ")}`);
      else log(`${name}: OK`);
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length > 0) {
    console.error(`\n[fixtures] FAILED\n  ${failures.join("\n  ")}`);
    process.exit(1);
  }
  log("All fixtures behaved as expected.");
}

main();
