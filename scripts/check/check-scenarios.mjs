#!/usr/bin/env node
// Scenario traceability gate (backlog DOC7). Dependency-free.
//
// Every scenario ID in design/SCENARIOS.md must
//   1. appear in the first column of the PLAN.md §21 table (ranges such as
//      `C1–C4` and lists such as `C1–C4, C6` are expanded), and
//   2. be referenced by at least one test file (the ID as a whole word anywhere
//      in a file under packages/*/test, crates/*/tests or a scripts/**/*.test.mjs),
//      or be listed in design/scenario-status.json as "manual" (needs a person or
//      a real device), "future" (not built yet) or "untraced" (a known gap: it may
//      well be tested, but no test names the ID yet; fix by naming it in a test).
//      Nothing new may join the untraced list without a reviewer seeing it.
// A status entry for an ID that has a test reference, or for an unknown ID, fails
// too, so the file cannot go stale. Run `--report` to print the gap list.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const ID = /^[A-Z]{1,2}\d{1,2}$/;

/** @param {string} md @returns {string[]} IDs from the first column of table rows */
export function scenarioIds(md) {
  const ids = [];
  for (const line of md.split("\n")) {
    const cell = /^\|\s*([A-Z]{1,2}\d{1,2})\s*\|/.exec(line);
    if (cell) ids.push(cell[1]);
  }
  return [...new Set(ids)];
}

/** @param {string} token e.g. "C1–C4" or "C6" @returns {string[]} */
function expand(token) {
  const m = /^([A-Z]+)(\d+)\s*[–-]\s*(?:[A-Z]+)?(\d+)$/.exec(token);
  if (!m) return ID.test(token) ? [token] : [];
  const out = [];
  for (let n = Number(m[2]); n <= Number(m[3]); n++) out.push(`${m[1]}${n}`);
  return out;
}

/** @param {string} plan PLAN.md text @returns {Set<string>} IDs covered by §21 */
export function planIds(plan) {
  const start = plan.search(/^## 21\. Scenario traceability/m);
  if (start < 0) return new Set();
  const rest = plan.slice(start);
  const end = rest.slice(3).search(/^## /m);
  const section = end < 0 ? rest : rest.slice(0, end + 3);
  const ids = new Set();
  for (const line of section.split("\n")) {
    const first = /^\|\s*([^|]+?)\s*\|/.exec(line)?.[1];
    if (!first || /^-+$/.test(first) || first.startsWith("Scenario IDs")) continue;
    // Only the part before the first descriptive word: tokens like "C1–C4", "C6", "W1".
    for (const m of first.matchAll(/[A-Z]{1,2}\d{1,2}(?:\s*[–-]\s*[A-Z]{0,2}\d{1,2})?/g)) {
      for (const id of expand(m[0])) ids.add(id);
    }
  }
  return ids;
}

/** @param {string} text @returns {Set<string>} whole-word scenario IDs in a text */
export function referencedIds(text) {
  return new Set(text.match(/\b[A-Z]{1,2}\d{1,2}\b/g) ?? []);
}

/**
 * @param {{ ids: string[], plan: Set<string>, referenced: Set<string>, status: Record<string, string> }} input
 * @returns {{ problems: string[], gaps: string[] }}
 */
export function checkScenarios({ ids, plan, referenced, status }) {
  const problems = [];
  const gaps = [];
  const known = new Set(ids);
  for (const id of ids) {
    if (!plan.has(id)) problems.push(`${id} is in design/SCENARIOS.md but not in PLAN.md §21`);
    const s = status[id];
    if (s !== undefined && s !== "manual" && s !== "future" && s !== "untraced") {
      problems.push(
        `${id}: status must be "manual", "future" or "untraced", got ${JSON.stringify(s)}`,
      );
    }
    if (referenced.has(id)) {
      if (s !== undefined)
        problems.push(`${id} has a test reference; remove it from design/scenario-status.json`);
    } else if (s === undefined) {
      problems.push(`${id} has no test reference and no "manual"/"future"/"untraced" status`);
    } else {
      gaps.push(`${id} (${s})`);
    }
  }
  for (const id of Object.keys(status)) {
    if (!known.has(id)) problems.push(`design/scenario-status.json lists unknown scenario ${id}`);
  }
  for (const id of plan) {
    if (!known.has(id))
      problems.push(`PLAN.md §21 mentions ${id}, which is not in design/SCENARIOS.md`);
  }
  return { problems, gaps };
}

function testFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    // .native holds the locally built mock binary (gitignored); a binary can contain any byte
    // sequence, so it would "reference" scenario IDs at random.
    if (name === "node_modules" || name === "dist" || name === "target" || name === ".native")
      continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) testFiles(p, out);
    else if (!name.endsWith(".node")) out.push(p);
  }
  return out;
}

export function collectTestFiles(rootDir) {
  const files = [];
  for (const pkg of existsSync(join(rootDir, "packages"))
    ? readdirSync(join(rootDir, "packages"))
    : []) {
    testFiles(join(rootDir, "packages", pkg, "test"), files);
  }
  for (const crate of existsSync(join(rootDir, "crates"))
    ? readdirSync(join(rootDir, "crates"))
    : []) {
    testFiles(join(rootDir, "crates", crate, "tests"), files);
  }
  return [...files, ...testFiles(join(rootDir, "scripts")).filter((f) => /\.test\.mjs$/.test(f))];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (p) => readFileSync(join(root, p), "utf8");
  const referenced = new Set();
  for (const f of collectTestFiles(root)) {
    // check-scenarios.test.mjs holds made-up IDs for its own fixtures.
    if (relative(root, f).endsWith("check-scenarios.test.mjs")) continue;
    for (const id of referencedIds(readFileSync(f, "utf8"))) referenced.add(id);
  }
  const statusPath = "design/scenario-status.json";
  const status = existsSync(join(root, statusPath)) ? JSON.parse(read(statusPath)) : {};
  const ids = scenarioIds(read("design/SCENARIOS.md"));
  const { problems, gaps } = checkScenarios({
    ids,
    plan: planIds(read("PLAN.md")),
    referenced,
    status,
  });
  if (process.argv.includes("--report")) {
    console.log(
      `${ids.length} scenarios; ${gaps.length} without a test reference:\n${gaps.join("\n")}`,
    );
  }
  if (problems.length > 0) {
    console.error(problems.map((p) => `check-scenarios: ${p}`).join("\n"));
    process.exit(1);
  }
  console.log(
    `check-scenarios: ${ids.length} scenarios traced (${gaps.length} listed in scenario-status.json)`,
  );
}
