#!/usr/bin/env node
// Support-policy gate (backlog DOC6). Dependency-free.
//
// SUPPORT.md lists the supported Node.js majors; this checks that list against
// the CI matrix in .github/workflows/ci.yml (`node: [..]`) and the lowest major
// against `engines.node` in the main package.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** @param {string} md @returns {number[] | undefined} majors from the "| Node.js | 22, 24 | ..." row */
export function supportedNodeMajors(md) {
  const row = /^\|\s*Node\.js\s*\|\s*([\d,\s]+?)\s*\|/m.exec(md);
  return row ? row[1].split(",").map((s) => Number(s.trim())) : undefined;
}

/** @param {string} yaml @returns {number[] | undefined} majors from the first `node: [..]` matrix line */
export function ciNodeMajors(yaml) {
  const m = /^\s*node:\s*\[([\d,\s]+)\]/m.exec(yaml);
  return m ? m[1].split(",").map((s) => Number(s.trim())) : undefined;
}

/** @param {string} range e.g. ">=22" @returns {number | undefined} */
export function enginesMinMajor(range) {
  const m = /^>=\s*(\d+)/.exec(range ?? "");
  return m ? Number(m[1]) : undefined;
}

/** @returns {string[]} problems */
export function checkSupport({ supportMd, ciYaml, enginesNode }) {
  const problems = [];
  const doc = supportedNodeMajors(supportMd);
  const ci = ciNodeMajors(ciYaml);
  const min = enginesMinMajor(enginesNode);
  if (!doc) problems.push("SUPPORT.md has no 'Node.js' row listing majors");
  if (!ci) problems.push("ci.yml has no `node: [..]` matrix");
  if (min === undefined) problems.push(`engines.node '${enginesNode}' is not '>=<major>'`);
  if (doc && ci && doc.join() !== ci.join()) {
    problems.push(`SUPPORT.md Node majors [${doc}] differ from the CI matrix [${ci}]`);
  }
  if (doc && min !== undefined && Math.min(...doc) !== min) {
    problems.push(
      `lowest Node major in SUPPORT.md (${Math.min(...doc)}) differs from engines.node (>=${min})`,
    );
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (p) => readFileSync(`${root}/${p}`, "utf8");
  const problems = checkSupport({
    supportMd: read("SUPPORT.md"),
    ciYaml: read(".github/workflows/ci.yml"),
    enginesNode: JSON.parse(read("packages/native-biometrics/package.json")).engines?.node,
  });
  if (problems.length > 0) {
    console.error(problems.map((p) => `check-support: ${p}`).join("\n"));
    process.exit(1);
  }
  console.log("check-support: SUPPORT.md matches the CI matrix and engines.node");
}
