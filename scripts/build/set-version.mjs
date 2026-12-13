#!/usr/bin/env node
// Sets one version everywhere it must agree (backlog RE4, decision 0021):
//   - packages/native-biometrics/package.json
//   - every npm/*/package.json (the binding packages)
//   - packages/nodert-compat/package.json, including its exact dependency on
//     native-biometrics
//   - templates/*/package.json: the dependency on native-biometrics becomes ^<version>
//   - [workspace.package] version and the native-biometrics-core path dependency
//     in Cargo.toml, and the two workspace crates in Cargo.lock
//   - the workspace entry in package-lock.json (the private root stays 0.0.0)
// The Windows version resource reads the Cargo version (decision 0020), so the
// binary, the binding package and the main package all carry the same number.
// Dependency-free. Run it, review the diff, commit it in a release PR:
//
//   node scripts/build/set-version.mjs 0.1.0-beta.0
//
// scripts/check/check-versions.mjs then confirms everything agrees.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** SemVer 2.0.0, without leading zeros in numeric parts. */
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** @param {string} version @returns {string | undefined} a problem, or undefined */
export function versionProblem(version) {
  if (!SEMVER.test(version))
    return `"${version}" is not a valid SemVer version (like 0.1.0 or 0.1.0-beta.0)`;
  if (version.includes("+"))
    return `"${version}": build metadata (+...) is not allowed; npm ignores it`;
  return undefined;
}

/** @param {string} text package.json text @param {string} version */
export function setPackageVersion(text, version) {
  const json = JSON.parse(text);
  json.version = version;
  return `${JSON.stringify(json, null, 2)}\n`;
}

/** @param {string} text nodert-compat package.json text @param {string} version */
export function setCompatVersion(text, version) {
  const json = JSON.parse(text);
  json.version = version;
  if (json.dependencies?.["native-biometrics"] === undefined)
    throw new Error("nodert-compat: no dependency on native-biometrics");
  json.dependencies["native-biometrics"] = version;
  return `${JSON.stringify(json, null, 2)}\n`;
}

/** @param {string} text a template package.json text @param {string} version */
export function setTemplateDependency(text, version) {
  const json = JSON.parse(text);
  if (json.dependencies?.["native-biometrics"] === undefined)
    throw new Error(`${json.name}: no dependency on native-biometrics`);
  json.dependencies["native-biometrics"] = `^${version}`;
  return `${JSON.stringify(json, null, 2)}\n`;
}

/** @param {string} toml root Cargo.toml @param {string} version */
export function setCargoVersion(toml, version) {
  const section = /^(\[workspace\.package\]\s*\n(?:(?!\[)[^\n]*\n)*?)version\s*=\s*"[^"]*"/m;
  if (!section.test(toml)) throw new Error("Cargo.toml: no version in [workspace.package]");
  let out = toml.replace(section, `$1version = "${version}"`);
  const dep = /^(native-biometrics-core\s*=\s*\{[^}\n]*\bversion\s*=\s*)"[^"]*"/m;
  if (!dep.test(out))
    throw new Error("Cargo.toml: no version on the native-biometrics-core dependency");
  out = out.replace(dep, `$1"${version}"`);
  return out;
}

/** @param {string} lock Cargo.lock @param {string} version */
export function setLockVersion(lock, version) {
  let out = lock;
  for (const name of ["native-biometrics-core", "native-biometrics-node"]) {
    const entry = new RegExp(`^(name = "${name}"\\nversion = )"[^"]*"`, "m");
    if (!entry.test(out)) throw new Error(`Cargo.lock: no entry for ${name}`);
    out = out.replace(entry, `$1"${version}"`);
  }
  return out;
}

/** @param {string} text package-lock.json @param {string} version */
export function setNpmLockVersion(text, version) {
  const lock = JSON.parse(text);
  const entry = lock.packages?.["packages/native-biometrics"];
  if (entry === undefined)
    throw new Error("package-lock.json: no packages/native-biometrics entry");
  entry.version = version;
  const compat = lock.packages?.["packages/nodert-compat"];
  if (compat === undefined) throw new Error("package-lock.json: no packages/nodert-compat entry");
  compat.version = version;
  compat.dependencies["native-biometrics"] = version;
  return `${JSON.stringify(lock, null, 2)}\n`;
}

function main(argv) {
  const version = argv[2];
  const problem =
    version === undefined
      ? "usage: node scripts/build/set-version.mjs <version>"
      : versionProblem(version);
  if (problem) {
    console.error(`set-version: ${problem}`);
    return 2;
  }
  const edit = (path, fn) => {
    const file = join(root, path);
    writeFileSync(file, fn(readFileSync(file, "utf8"), version));
    console.log(`set-version: ${path} → ${version}`);
  };
  edit("packages/native-biometrics/package.json", setPackageVersion);
  edit("packages/nodert-compat/package.json", setCompatVersion);
  for (const e of readdirSync(join(root, "npm"), { withFileTypes: true })) {
    if (e.isDirectory()) edit(`npm/${e.name}/package.json`, setPackageVersion);
  }
  for (const e of readdirSync(join(root, "templates"), { withFileTypes: true })) {
    if (e.isDirectory()) edit(`templates/${e.name}/package.json`, setTemplateDependency);
  }
  edit("Cargo.toml", setCargoVersion);
  edit("Cargo.lock", setLockVersion);
  edit("package-lock.json", setNpmLockVersion);
  console.log("set-version: now run `node scripts/check/check-versions.mjs` and review the diff");
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
