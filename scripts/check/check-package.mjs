#!/usr/bin/env node
// Published-file gate (backlog TS8). Runs `npm pack --dry-run --json` for
// packages/native-biometrics (needs a prior build) and asserts:
//   1. the file list equals EXPECTED_FILES exactly (chunk hashes normalised),
//      so nothing from src/, test/, configs or coverage can leak in, and a
//      deliberate new output file needs a deliberate edit here;
//   2. every path named by main/module/types/bin/exports is in the tarball;
//   3. packed and unpacked sizes stay within a budget.
// Type resolution (node10/node16/bundler) and package.json lint are in the
// `check:package` script of the package (publint + are-the-types-wrong).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { syncPackageDocs } from "../build/sync-package-docs.mjs";

/** Budget in bytes. Measured at introduction: 102632 packed, 447024 unpacked. */
// Raised 2026-12-08 from 150 kB / 600 kB for the option layers (decision 0022):
// measured 141 kB packed / 622 kB unpacked, about half of the growth in source maps.
// Raise again only deliberately, with the measured sizes in this comment.
// 2026-12-08: source maps dropped (they embedded the TypeScript source and were
// 423 kB of 703 kB). Measured with macOS and worker isolation: 80 kB packed /
// 280 kB unpacked. Budgets leave room for growth; raise only deliberately.
// 2026-12-14 (owner request): key-bound mode (#35), createUnlockSession and the
// native-biometrics/nodert subpath together measure 102 381 B packed / 359 988 B
// unpacked; budgets raised to 110 kB / 380 kB.
export const MAX_PACKED_BYTES = 110_000;
export const MAX_UNPACKED_BYTES = 380_000;

const formats = ["cjs", "mjs"];
const dts = ["d.cts", "d.mts"];
// No source maps ship (tsdown sourcemap: false); a .map in the tarball fails this check.
const withFormats = (/** @type {string} */ base, /** @type {string[]} */ exts) =>
  exts.map((e) => `${base}.${e}`);

/** Names with a content hash are written with `HASH`. */
export const EXPECTED_FILES = [
  "package.json",
  "README.md",
  "LICENSE",
  "bin/native-biometrics.cjs",
  "bin/electron-demo.cjs",
  ...[
    "cli",
    "experimental",
    "helper",
    "index",
    "testing",
    "nodert",
    "electron/index",
    "electron/preload",
  ].flatMap((n) => [...withFormats(`dist/${n}`, formats), ...dts.map((e) => `dist/${n}.${e}`)]),
  "dist/session-HASH.d.mts",
  "dist/session-HASH.d.cts",
  // nodert.ts imports ./index.js, so index and nodert share these chunks (one default client).
  "dist/index-HASH.d.mts",
  "dist/index-HASH.d.cts",
  ...withFormats("dist/src-HASH", formats),
  ...withFormats("dist/client-HASH", formats),
  ...withFormats("dist/make-error-HASH", formats),
  ...withFormats("dist/protocol-HASH", formats),
  ...withFormats("dist/self-check-HASH", formats),
  ...withFormats("dist/validate-HASH", formats),
  ...withFormats("dist/validate-HASH", dts),
].sort();

/** @param {string} p */
export function normalise(p) {
  return p.replace(/-[A-Za-z0-9_-]{8}(\.)/, "-HASH$1");
}

/** All file paths a package.json points consumers at. @param {any} pkg */
export function referencedPaths(pkg) {
  const out = new Set();
  const add = (/** @type {unknown} */ v) => {
    if (typeof v === "string") out.add(v.replace(/^\.\//, ""));
    else if (v && typeof v === "object") for (const x of Object.values(v)) add(x);
  };
  for (const k of ["main", "module", "types", "bin", "exports"]) add(pkg[k]);
  return [...out];
}

/**
 * @param {{files: {path: string}[], size: number, unpackedSize: number}} pack
 * @param {any} pkg
 * @returns {string[]} problems
 */
export function checkPack(pack, pkg) {
  const problems = [];
  const actual = pack.files.map((f) => f.path);
  const actualNorm = actual.map(normalise).sort();
  for (const f of actualNorm) {
    if (!EXPECTED_FILES.includes(f)) problems.push(`unexpected file in tarball: ${f}`);
  }
  for (const f of EXPECTED_FILES) {
    if (!actualNorm.includes(f)) problems.push(`expected file missing from tarball: ${f}`);
  }
  for (const f of actualNorm) {
    if (new Set(actualNorm).size !== actualNorm.length) {
      problems.push(`duplicate file after hash normalisation: ${f}`);
      break;
    }
  }
  for (const p of referencedPaths(pkg)) {
    if (!actual.includes(p))
      problems.push(`package.json points at ${p}, which is not in the tarball`);
  }
  if (pack.size > MAX_PACKED_BYTES) {
    problems.push(`packed size ${pack.size} B exceeds budget ${MAX_PACKED_BYTES} B`);
  }
  if (pack.unpackedSize > MAX_UNPACKED_BYTES) {
    problems.push(`unpacked size ${pack.unpackedSize} B exceeds budget ${MAX_UNPACKED_BYTES} B`);
  }
  return problems;
}

function main() {
  const dir = fileURLToPath(new URL("../../packages/native-biometrics/", import.meta.url));
  // `--ignore-scripts` below skips `prepack`, so do its copy step explicitly.
  syncPackageDocs(fileURLToPath(new URL("../../", import.meta.url)), dir);
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const raw = execFileSync(npm, ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: dir,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  const pack = JSON.parse(raw)[0];
  const pkg = JSON.parse(readFileSync(`${dir}package.json`, "utf8"));
  const problems = checkPack(pack, pkg);
  if (problems.length > 0) {
    console.error(`check-package: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(
    `check-package: ok, ${pack.files.length} files, ${pack.size} B packed, ${pack.unpackedSize} B unpacked`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
