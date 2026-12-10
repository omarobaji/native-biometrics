#!/usr/bin/env node
// Builds and typechecks every folder in examples/ against the BUILT package (backlog EL5).
// Run `npm run build:ts` first.
//
// Two kinds of example exist:
//  - an app with its own package.json (the Electron ones): `npm ci --ignore-scripts` (Electron's
//    binary download is a postinstall script; the types ship in the package, so it is skipped),
//    then its `typecheck` and `build` scripts, and its `test` script when it has one;
//  - plain Node files, listed in examples/tsconfig.plain.json and typechecked together.
// An example folder that is neither fails the check, so a new example cannot slip past CI.
// Each example's README must exist, and if it tells the reader to run `npm start` or
// `npm run <script>`, that script must exist in the example's package.json or the root one.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const examplesDir = join(root, "examples");
const PLAIN_TSCONFIG = "tsconfig.plain.json";

/**
 * @param {{ name: string, hasPackageJson: boolean, hasReadme: boolean, readme: string,
 *   scripts: string[], plainIncludes: string[] }[]} examples
 * @param {string[]} [rootScripts] scripts of the repository's root package.json; a README may
 *   tell the reader to run one of those from the repository root
 * @returns {string[]} problems, empty when every example is accounted for
 */
export function findProblems(examples, rootScripts = []) {
  const problems = [];
  for (const ex of examples) {
    if (!ex.hasReadme) problems.push(`${ex.name}: README.md is missing.`);
    if (!ex.hasPackageJson && !ex.plainIncludes.some((p) => p.startsWith(`${ex.name}/`))) {
      problems.push(
        `${ex.name}: has no package.json and is not listed in examples/${PLAIN_TSCONFIG}, so CI would not check it.`,
      );
    }
    if (ex.hasPackageJson) {
      for (const script of ["typecheck", "build"]) {
        if (!ex.scripts.includes(script)) {
          problems.push(`${ex.name}: package.json has no "${script}" script.`);
        }
      }
      const wanted = new Set();
      if (/\bnpm start\b/.test(ex.readme)) wanted.add("start");
      for (const m of ex.readme.matchAll(/\bnpm run ([\w:-]+)/g)) wanted.add(m[1]);
      for (const script of wanted) {
        if (!ex.scripts.includes(script) && !rootScripts.includes(script)) {
          problems.push(
            `${ex.name}: README tells the reader to run "${script}" but neither its package.json nor the root one has such a script.`,
          );
        }
      }
    }
  }
  return problems;
}

function readExamples() {
  const plain = JSON.parse(readFileSync(join(examplesDir, PLAIN_TSCONFIG), "utf8"));
  /** @type {string[]} */
  const plainIncludes = plain.include ?? [];
  return readdirSync(examplesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "node_modules")
    .map((d) => {
      const dir = join(examplesDir, d.name);
      const pkgPath = join(dir, "package.json");
      const hasPackageJson = existsSync(pkgPath);
      const readmePath = join(dir, "README.md");
      return {
        name: d.name,
        hasPackageJson,
        hasReadme: existsSync(readmePath),
        readme: existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "",
        scripts: hasPackageJson
          ? Object.keys(JSON.parse(readFileSync(pkgPath, "utf8")).scripts ?? {})
          : [],
        plainIncludes,
      };
    });
}

/** @returns {boolean} */
function run(label, command, args, cwd) {
  console.log(`\n> ${label}`);
  const r = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (r.status !== 0) console.error(`check-examples: FAILED: ${label}`);
  return r.status === 0;
}

function main() {
  const builtTypes = join(root, "packages/native-biometrics/dist/index.d.mts");
  if (!existsSync(builtTypes)) {
    console.error(`check-examples: ${builtTypes} is missing. Run \`npm run build:ts\` first.`);
    return 1;
  }
  const examples = readExamples();
  const rootScripts = Object.keys(
    JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts ?? {},
  );
  const problems = findProblems(examples, rootScripts);
  if (problems.length > 0) {
    console.error(`check-examples:\n- ${problems.join("\n- ")}`);
    return 1;
  }
  let ok = true;
  const tsc = join(root, "node_modules/typescript/bin/tsc");
  ok =
    run(
      "typecheck plain Node examples",
      process.execPath,
      [tsc, "-p", join(examplesDir, PLAIN_TSCONFIG)],
      root,
    ) && ok;
  for (const ex of examples.filter((e) => e.hasPackageJson)) {
    const cwd = join(examplesDir, ex.name);
    const installed = run(
      `${ex.name}: npm ci --ignore-scripts`,
      "npm",
      ["ci", "--ignore-scripts"],
      cwd,
    );
    ok = installed && ok;
    if (!installed) continue;
    ok = run(`${ex.name}: typecheck`, "npm", ["run", "typecheck"], cwd) && ok;
    ok = run(`${ex.name}: build`, "npm", ["run", "build"], cwd) && ok;
    if (ex.scripts.includes("test"))
      ok = run(`${ex.name}: test`, "npm", ["run", "test"], cwd) && ok;
  }
  if (ok) console.log(`\ncheck-examples: ${examples.length} example(s) typecheck and build.`);
  return ok ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
