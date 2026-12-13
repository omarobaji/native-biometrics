#!/usr/bin/env node
// Packaged-app fixtures (backlog EL1). Windows x64 and macOS: it builds tiny Electron apps that use
// native-biometrics with the MOCK binding, packages them, runs the packaged app with
// `--self-check <file>` and checks what the loader reported, in every isolation mode.
//
//   builder          electron-builder, asarUnpack            -> binary loads from app.asar.unpacked
//                    (macOS: then signed with the hardened runtime, ad-hoc)
//   forge            Electron Forge + auto-unpack-natives    -> binary loads from app.asar.unpacked
//   forge-negative   Electron Forge, asar: {} (NO unpacking) -> loader answers binary_in_asar
//   builder-signed   (Windows) electron-builder with a self-signed test certificate (PK4)
//   template-builder, template-forge (Windows) templates/* as an app developer gets them (EX1)
//   forge-signed     (Windows) Electron Forge + windowsSign with the same certificate (PK4)
//                    both must leave an Authenticode signature on the .node in app.asar.unpacked
//
// Not provable in CI: GitHub's macOS runners have System Integrity Protection off, so macOS does not
// enforce library validation there (loadReason signature_rejected), and there is no Developer ID, so
// a real Team ID and notarisation stay a device test.
//
// Usage: node scripts/fixtures/run-fixtures.mjs [builder|forge|forge-negative ...]
// Needs: `npm run build:mock-native && npm run build:ts` at the repository root, and
// `npm ci` in fixtures/packaged (the packagers). Work files go to fixtures/.work/.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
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
  "builder-signed": { expectation: "loads", signed: true },
  "forge-signed": { expectation: "loads", signed: true },
  // EX1: the starter templates, packaged with their own config; only verify-package judges the output.
  "template-builder": { expectation: "loads", template: "electron-builder" },
  "template-forge": { expectation: "loads", template: "electron-forge-vite" },
};
const mac = process.platform === "darwin";
const platform = mac ? "darwin" : "win32";
const arch = process.arch;
const bindingFolder = mac ? "darwin-universal" : "win32-x64-msvc";

// Windows PowerShell 5.1 by absolute path: the PKI module (New-SelfSignedCertificate, the Cert: drive)
// is not loaded by every `powershell` found on PATH.
const WINDOWS_POWERSHELL = join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);

// Windows PowerShell 5.1 cannot autoload its modules (the Cert: drive) when it inherits the PSModulePath
// of PowerShell 7, the runner's default shell, so child PowerShell processes get the environment without it.
const { PSModulePath: _inheritedModulePath, ...POWERSHELL_ENV } = process.env;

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

/** EX1: copies templates/<template> and points its native-biometrics dependency at the tarballs. */
function stageTemplate(name, template, tarballs) {
  const app = join(work, name, "app");
  rmSync(join(work, name), { recursive: true, force: true });
  mkdirSync(join(work, name), { recursive: true });
  const source = join(root, "templates", template);
  cpSync(source, app, {
    recursive: true,
    // Leftovers of a local run, judged by the path inside the template only.
    filter: (src) => !/^(node_modules|dist|out|\.vite)([\\/]|$)/.test(relative(source, src)),
  });
  const pkgFile = join(app, "package.json");
  const pkg = readJson(pkgFile);
  pkg.dependencies = {
    ...pkg.dependencies,
    "native-biometrics": `file:${tarballs.main}`,
    [`@native-biometrics/binding-${bindingFolder}`]: `file:${tarballs.binding}`,
  };
  writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));
  npm(["install", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: app });
  return app;
}

/** EX1: `npm run build`, then electron-builder with the template's own electron-builder.yml. */
function packageTemplateWithBuilder(app) {
  npm(["run", "build"], { cwd: app });
  const cli = join(app, "node_modules", "electron-builder", "cli.js");
  must(
    process.execPath,
    [
      cli,
      "--dir",
      "--win",
      "--x64",
      "--publish",
      "never",
      // No signing tools in CI: this only skips editing the exe, not the unpack rule under test.
      "-c.win.signAndEditExecutable=false",
    ],
    { cwd: app, env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" } },
  );
  return join(app, "dist", "win-unpacked");
}

/** EX1: `electron-forge package` with the template's own forge.config.mjs (Vite builds inside it). */
function packageTemplateWithForge(app) {
  const cli = join(app, "node_modules", "@electron-forge", "cli", "dist", "electron-forge.js");
  must(process.execPath, [cli, "package", "--platform", "win32", "--arch", "x64"], { cwd: app });
  return join(app, "out", "Biometrics Starter-win32-x64");
}

function packageWithBuilder(app, cert) {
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
        // Signed fixture (PK4): exactly the config docs/PACKAGING.md documents. Unsigned fixture:
        // nothing to sign with.
        win: cert
          ? {
              target: "dir",
              signtoolOptions: {
                certificateFile: cert.file,
                certificatePassword: cert.password,
                signingHashAlgorithms: ["sha256"],
              },
              signExts: [".node"],
            }
          : { target: "dir", signAndEditExecutable: false },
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
  signHardened(join(dir, "NbFixture.app"), [
    "allow-jit", // V8
    "allow-unsigned-executable-memory", // V8
    "disable-library-validation", // ad-hoc signatures share no Team ID
  ]);
  return dir;
}

/** macOS: ad-hoc signs `path` with the hardened runtime and the given `com.apple.security.cs.*`. */
function signHardened(path, entitlements) {
  const plist = join(work, "entitlements.plist");
  const keys = entitlements.map((name) => `<key>com.apple.security.cs.${name}</key><true/>`);
  writeFileSync(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${keys.join("")}</dict></plist>\n`,
  );
  must("codesign", [
    "--force",
    "--deep",
    "--sign",
    "-",
    "--options",
    "runtime",
    "--entitlements",
    plist,
    path,
  ]);
  must("codesign", ["--verify", "--strict", "--deep", path]);
}

function packageWithForge(app, unpack, cert) {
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
  packagerConfig: { asar: ${asar}, name: "NbFixture"${
    cert
      ? `,
    windowsSign: { certificateFile: ${JSON.stringify(cert.file)}, certificatePassword: ${JSON.stringify(cert.password)}, hashes: ["sha256"] }`
      : ""
  } },
  plugins: ${unpack ? "[new AutoUnpackNativesPlugin({})]" : "[]"},
};
`,
  );
  const cli = join(tools, "node_modules", "@electron-forge", "cli", "dist", "electron-forge.js");
  must(process.execPath, [cli, "package", "--platform", platform, "--arch", arch], { cwd: app });
  return join(app, "out", `NbFixture-${platform}-${arch}`);
}

/** Windows: creates a self-signed code-signing certificate and exports it as a .pfx (PK4). */
function createTestCertificate() {
  const file = join(work, "test-signing.pfx");
  const password = "nb-fixture-test-only";
  const subject = "CN=native-biometrics fixture test";
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$c = New-SelfSignedCertificate -Type CodeSigningCert -Subject '${subject}' -CertStoreLocation Cert:\\CurrentUser\\My`,
    `$p = ConvertTo-SecureString -String '${password}' -Force -AsPlainText`,
    `Export-PfxCertificate -Cert $c -FilePath '${file}' -Password $p | Out-Null`,
  ].join("; ");
  must(WINDOWS_POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: POWERSHELL_ENV,
  });
  return { file, password, subject };
}

function walkFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walkFiles(join(dir, e.name)) : [join(dir, e.name)],
  );
}

/** Windows: Authenticode signer subject (or "") of every .exe, .dll and .node under `dir`. */
function readSignatures(dir) {
  const files = walkFiles(dir).filter((f) => /\.(exe|dll|node)$/i.test(f));
  const listFile = join(work, "to-check.json");
  writeFileSync(listFile, JSON.stringify(files));
  const script =
    `$f = Get-Content -Raw '${listFile}' | ConvertFrom-Json; ` +
    "$f | ForEach-Object { $s = Get-AuthenticodeSignature -LiteralPath $_; " +
    "[pscustomobject]@{ path = $_; status = [string]$s.Status; " +
    "subject = $(if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { '' }) } } | " +
    "ConvertTo-Json -Compress";
  const result = spawnSync(
    WINDOWS_POWERSHELL,
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      encoding: "utf8",
      env: POWERSHELL_ENV,
    },
  );
  if (result.status !== 0) throw new Error(`Get-AuthenticodeSignature failed: ${result.stderr}`);
  const parsed = JSON.parse(result.stdout);
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** PK4: the app's certificate must sign the .node (and the exe) in the packaged output. */
function checkSigned(dir, cert) {
  const rows = readSignatures(dir);
  for (const row of rows) {
    log(
      `  ${row.subject ? "signed  " : "unsigned"} ${row.status.padEnd(12)} ${relative(dir, row.path)}`,
    );
  }
  const problems = [];
  const mine = (row) => row.subject === cert.subject;
  const nodes = rows.filter((r) => /\.node$/i.test(r.path));
  if (nodes.length === 0) problems.push("no .node file found in the packaged output.");
  for (const row of nodes) {
    if (!mine(row))
      problems.push(`${relative(dir, row.path)} is not signed with the app certificate.`);
    if (!/app\.asar\.unpacked/.test(row.path))
      problems.push(`${relative(dir, row.path)} is not under app.asar.unpacked.`);
  }
  if (!rows.some((r) => /NbFixture\.exe$/i.test(r.path) && mine(r))) {
    problems.push("NbFixture.exe is not signed with the app certificate.");
  }
  return problems;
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

function main() {
  if (!mac && (process.platform !== "win32" || process.arch !== "x64")) {
    console.error("[fixtures] These fixtures run on Windows x64 and macOS only.");
    process.exit(2);
  }
  const wanted = process.argv.slice(2);
  // The signed fixtures need signtool and the certificate store: Windows only.
  const names =
    wanted.length > 0
      ? wanted
      : Object.keys(FIXTURES).filter((n) => !(mac && (FIXTURES[n].signed || FIXTURES[n].template)));
  for (const name of names) {
    if (!(name in FIXTURES)) {
      console.error(
        `[fixtures] Unknown fixture "${name}". Known: ${Object.keys(FIXTURES).join(", ")}`,
      );
      process.exit(2);
    }
  }
  mkdirSync(work, { recursive: true });
  const tarballs = buildTarballs();
  const failures = [];
  const cert = names.some((n) => FIXTURES[n].signed) && !mac ? createTestCertificate() : undefined;
  for (const name of names) {
    const { expectation, signed, template } = FIXTURES[name];
    log(`=== ${name} (expects: ${expectation}) ===`);
    try {
      if (template) {
        const staged = stageTemplate(name, template, tarballs);
        const dir =
          template === "electron-builder"
            ? packageTemplateWithBuilder(staged)
            : packageTemplateWithForge(staged);
        const verify = verifyPackageExit(dir);
        if (verify !== 0)
          failures.push(`${name}: verify-package exited with ${verify}, expected 0.`);
        else log(`${name}: OK`);
        continue;
      }
      const app = stageApp(name, tarballs);
      const dir = name.startsWith("builder")
        ? packageWithBuilder(app, signed ? cert : undefined)
        : packageWithForge(
            app,
            name.startsWith("forge") && name !== "forge-negative",
            signed ? cert : undefined,
          );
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
      if (signed && cert) problems.push(...checkSigned(dir, cert));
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
