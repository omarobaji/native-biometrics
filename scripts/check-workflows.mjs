#!/usr/bin/env node
// Workflow hygiene gate (backlog SC2). Dependency-free, line-based on purpose:
// the workflows are plain GitHub Actions YAML, and this runs before `npm ci`.
//
// Asserts for every .github/workflows/*.yml:
//   1. top-level `permissions: {}` (nothing by default)
//   2. every job declares its own `permissions:` block (least privilege)
//   3. no `pull_request_target` trigger
//   4. no `secrets.` reference in a workflow triggered by `pull_request`
//      (GITHUB_TOKEN is not a secret reference and is allowed)
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../.github/workflows/", import.meta.url));

/** @param {string} name @param {string} text @returns {string[]} */
export function checkWorkflow(name, text) {
  const problems = [];
  const lines = text.split(/\r?\n/);
  const code = lines.map((l) => l.replace(/(^|\s)#.*$/, ""));

  if (!code.some((l) => /^permissions:\s*\{\s*\}\s*$/.test(l))) {
    problems.push(`${name}: top-level \`permissions: {}\` is missing`);
  }
  if (code.some((l) => /pull_request_target/.test(l))) {
    problems.push(`${name}: \`pull_request_target\` is not allowed`);
  }
  const onPullRequest = code.some(
    (l) =>
      /^\s{0,2}(pull_request|on:\s*\[?.*pull_request)\b/.test(l) && !/pull_request_target/.test(l),
  );
  if (onPullRequest && code.some((l) => /\bsecrets\.(?!GITHUB_TOKEN\b)\w+/.test(l))) {
    problems.push(`${name}: secrets are referenced in a workflow that runs on pull_request`);
  }

  // Jobs: keys indented by two spaces under the top-level `jobs:`.
  const start = code.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start === -1) {
    problems.push(`${name}: no \`jobs:\` section`);
    return problems;
  }
  let current = null;
  const jobs = new Map();
  for (let i = start + 1; i < code.length; i++) {
    const l = code[i];
    if (/^\S/.test(l)) break; // next top-level key
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l);
    if (m) {
      current = m[1];
      jobs.set(current, false);
    } else if (current && /^ {4}permissions:/.test(l)) {
      jobs.set(current, true);
    }
  }
  if (jobs.size === 0) problems.push(`${name}: no jobs found`);
  for (const [job, has] of jobs) {
    if (!has) problems.push(`${name}: job \`${job}\` has no \`permissions:\` block`);
  }
  return problems;
}

function main() {
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  const problems = files.flatMap((f) => checkWorkflow(f, readFileSync(join(dir, f), "utf8")));
  for (const p of problems) console.error(`✗ ${p}`);
  if (problems.length > 0) process.exit(1);
  console.log(`✓ ${files.length} workflow file(s) pass the permissions checks`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
