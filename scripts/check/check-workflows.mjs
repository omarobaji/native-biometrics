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
//   6. every remote `uses:` is pinned to a full 40-hex commit SHA (backlog SC1)
//   5. no `write-all`, no `secrets: inherit`, and no `<scope>: write` permission
//      except the allow-list below (CodeQL uploads results with security-events)
//   7. `id-token: write` (npm trusted publishing, decision 0021) and
//      `attestations: write` (artifact attestations, PV1) only in a job that
//      runs in the protected `release` environment
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../../.github/workflows/", import.meta.url));

/** Write scopes a workflow may ask for; anything else needs a deliberate edit here. */
export const ALLOWED_WRITE_SCOPES = new Set(["security-events", "id-token", "attestations"]);

/** The only environment whose jobs may mint an OIDC token (owner approval, main and v* tags only). */
export const PUBLISH_ENVIRONMENT = "release";

/** Removes a trailing YAML comment, leaving `#` inside quotes alone. */
export function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

/** @param {string} name @param {string} text @returns {string[]} */
export function checkWorkflow(name, text) {
  const problems = [];
  const lines = text.split(/\r?\n/);
  const code = lines.map(stripComment);

  if (code.some((l) => /^\s*permissions:\s*write-all\b/.test(l))) {
    problems.push(`${name}: \`permissions: write-all\` is not allowed`);
  }
  for (const l of code) {
    const m = /^\s*(?:-\s*)?uses:\s*(\S+)/.exec(l);
    if (!m) continue;
    const ref = m[1];
    if (ref.startsWith("./") || ref.startsWith("docker://")) continue;
    if (!/@[0-9a-f]{40}$/.test(ref)) {
      problems.push(`${name}: \`uses: ${ref}\` is not pinned to a full commit SHA`);
    }
  }
  if (code.some((l) => /^\s*secrets:\s*inherit\b/.test(l))) {
    problems.push(`${name}: \`secrets: inherit\` is not allowed`);
  }
  for (const l of code) {
    const m = /^\s+([a-z-]+):\s*write\s*$/.exec(l);
    if (m && !ALLOWED_WRITE_SCOPES.has(m[1])) {
      problems.push(`${name}: \`${m[1]}: write\` permission is not on the allow-list`);
    }
  }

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
  const oidc = new Map(); // job → { idToken, attestations, environment }
  for (let i = start + 1; i < code.length; i++) {
    const l = code[i];
    if (/^\S/.test(l)) break; // next top-level key
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l);
    if (m) {
      current = m[1];
      jobs.set(current, false);
      oidc.set(current, { idToken: false, attestations: false, environment: undefined });
    } else if (current && /^ {4}permissions:/.test(l)) {
      jobs.set(current, true);
    }
    if (current && /^\s+id-token:\s*write\s*$/.test(l)) oidc.get(current).idToken = true;
    if (current && /^\s+attestations:\s*write\s*$/.test(l)) oidc.get(current).attestations = true;
    const env = current && /^ {4}environment:\s*(\S+)\s*$/.exec(l);
    if (env) oidc.get(current).environment = env[1].replace(/^["']|["']$/g, "");
  }
  if (jobs.size === 0) problems.push(`${name}: no jobs found`);
  for (const [job, has] of jobs) {
    if (!has) problems.push(`${name}: job \`${job}\` has no \`permissions:\` block`);
  }
  for (const [job, { idToken, attestations, environment }] of oidc) {
    if (environment === PUBLISH_ENVIRONMENT) continue;
    for (const [asked, scope] of [
      [idToken, "id-token"],
      [attestations, "attestations"],
    ]) {
      if (asked) {
        problems.push(
          `${name}: job \`${job}\` asks for \`${scope}: write\` outside the \`${PUBLISH_ENVIRONMENT}\` environment`,
        );
      }
    }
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
