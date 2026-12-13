#!/usr/bin/env node
// Version-sync gate (backlog RE3). Dependency-free.
//
// Asserts that these all carry one version:
//   - packages/native-biometrics/package.json
//   - every npm/*/package.json (the per-platform binding packages)
//   - packages/nodert-compat/package.json (GR1), which must depend on exactly
//     that version of native-biometrics
//   - templates/*/package.json, whose dependency on native-biometrics must be
//     `^<that version>` (a caret range on a prerelease never matches another minor)
//   - [workspace.package] version in Cargo.toml, and each crate inherits it
// and that, when the main package declares `optionalDependencies` on the
// bindings, they list exactly the npm/* packages at exactly that version.
// With --release the optionalDependencies are required (backlog PK2: release.yml
// injects them with scripts/build/inject-bindings.mjs right before packing).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** @param {string} toml @returns {string | undefined} */
export function workspaceVersion(toml) {
  const section = /^\[workspace\.package\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(toml);
  return section ? /^version\s*=\s*"([^"]+)"/m.exec(section[1])?.[1] : undefined;
}

/** @param {string} toml true when the crate has `version.workspace = true` */
export function inheritsVersion(toml) {
  return /^version\.workspace\s*=\s*true\s*$/m.test(toml);
}

/**
 * @param {{ main: any, bindings: any[], compat?: any, templates?: any[], cargoVersion?: string, crates: Record<string, boolean>, release?: boolean }} input
 * @returns {{ problems: string[], notes: string[] }}
 */
export function checkVersions({
  main,
  bindings,
  compat,
  templates = [],
  cargoVersion,
  crates,
  release = false,
}) {
  const problems = [];
  const notes = [];
  const want = main.version;
  for (const b of bindings) {
    if (b.version !== want)
      problems.push(`${b.name}: version ${b.version}, main package has ${want}`);
  }
  if (compat !== undefined) {
    if (compat.version !== want)
      problems.push(`${compat.name}: version ${compat.version}, main package has ${want}`);
    const dep = compat.dependencies?.[main.name];
    if (dep !== want)
      problems.push(`${compat.name}: depends on ${main.name} ${dep}, expected exactly ${want}`);
  }
  for (const t of templates) {
    const dep = t.dependencies?.[main.name];
    if (dep !== `^${want}`)
      problems.push(`${t.name}: depends on ${main.name} ${dep}, expected ^${want}`);
  }
  if (cargoVersion === undefined)
    problems.push("Cargo.toml: [workspace.package] version not found");
  else if (cargoVersion !== want)
    problems.push(`Cargo.toml: workspace version ${cargoVersion}, main package has ${want}`);
  for (const [name, ok] of Object.entries(crates)) {
    if (!ok) problems.push(`${name}: does not use \`version.workspace = true\``);
  }
  const optional = main.optionalDependencies;
  if (optional === undefined && release) {
    problems.push(
      "main package has no optionalDependencies on the binding packages; run scripts/build/inject-bindings.mjs before packing",
    );
  } else if (optional === undefined) {
    notes.push(
      "main package has no optionalDependencies on the binding packages (see backlog PK2)",
    );
  } else {
    const names = bindings.map((b) => b.name);
    for (const name of names) {
      if (!(name in optional)) problems.push(`optionalDependencies is missing ${name}`);
      else if (optional[name] !== want)
        problems.push(`optionalDependencies ${name} is ${optional[name]}, expected ${want}`);
    }
    for (const name of Object.keys(optional)) {
      if (name.startsWith("@native-biometrics/") && !names.includes(name)) {
        problems.push(`optionalDependencies lists ${name}, which is not a package in npm/`);
      }
    }
  }
  return { problems, notes };
}

export function load(dir = root) {
  const json = (p) => JSON.parse(readFileSync(join(dir, p), "utf8"));
  const bindings = readdirSync(join(dir, "npm"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => json(`npm/${e.name}/package.json`));
  const crates = {};
  for (const e of readdirSync(join(dir, "crates"), { withFileTypes: true })) {
    if (e.isDirectory()) {
      crates[`crates/${e.name}`] = inheritsVersion(
        readFileSync(join(dir, "crates", e.name, "Cargo.toml"), "utf8"),
      );
    }
  }
  const templates = existsSync(join(dir, "templates"))
    ? readdirSync(join(dir, "templates"), { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => json(`templates/${e.name}/package.json`))
    : [];
  return {
    templates,
    main: json("packages/native-biometrics/package.json"),
    bindings,
    compat: json("packages/nodert-compat/package.json"),
    cargoVersion: workspaceVersion(readFileSync(join(dir, "Cargo.toml"), "utf8")),
    crates,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const release = process.argv.includes("--release");
  const { problems, notes } = checkVersions({ ...load(), release });
  for (const n of notes) console.log(`check-versions: note: ${n}`);
  for (const p of problems) console.error(`check-versions: ${p}`);
  if (problems.length === 0) console.log("check-versions: all versions agree");
  process.exitCode = problems.length > 0 ? 1 : 0;
}
