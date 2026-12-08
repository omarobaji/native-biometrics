#!/usr/bin/env node
// Adds optionalDependencies on every npm/* binding package, at exactly the main
// package's version, to packages/native-biometrics/package.json (backlog PK2).
// Run by release.yml right before packing; not committed, so dev installs never
// try to fetch unpublished bindings. Dependency-free. `--check` prints the
// result without writing.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "../check/check-versions.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));

/**
 * @param {any} main the main package.json
 * @param {{ name: string }[]} bindings the npm/* package.json files
 * @returns {any} a copy of main with optionalDependencies set
 */
export function injectBindings(main, bindings) {
  const optionalDependencies = { ...main.optionalDependencies };
  for (const name of Object.keys(optionalDependencies)) {
    if (name.startsWith("@native-biometrics/binding-")) delete optionalDependencies[name];
  }
  for (const { name } of [...bindings].sort((a, b) => a.name.localeCompare(b.name))) {
    optionalDependencies[name] = main.version;
  }
  return { ...main, optionalDependencies };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { main, bindings } = load();
  const next = injectBindings(main, bindings);
  const text = `${JSON.stringify(next, null, 2)}\n`;
  if (process.argv.includes("--check")) process.stdout.write(text);
  else writeFileSync(join(root, "packages/native-biometrics/package.json"), text);
  console.error(
    `inject-bindings: ${Object.keys(next.optionalDependencies).length} bindings at ${main.version}`,
  );
}
