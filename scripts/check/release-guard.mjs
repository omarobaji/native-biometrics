#!/usr/bin/env node
// Release preconditions (backlog RE4, decision 0021). Pure and unit-tested; the
// release workflow runs it before packing and again right before publishing.
//
//   node scripts/check/release-guard.mjs --ref refs/tags/v0.1.0-beta.0 --npm-tag next [--dry-run]
//
// Reads the version from packages/native-biometrics/package.json.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { versionProblem } from "../build/set-version.mjs";

/**
 * @param {{ version: string, ref: string, npmTag: string, dryRun: boolean }} input
 * @returns {string[]} problems; empty when the release may go ahead
 */
export function checkRelease({ version, ref, npmTag, dryRun }) {
  const problems = [];
  const bad = versionProblem(version);
  if (bad) problems.push(bad);
  if (version === "0.0.0" || version.startsWith("0.0.0-")) {
    problems.push(
      `version ${version} is a placeholder; run scripts/build/set-version.mjs in a release PR first`,
    );
  }
  const prerelease = version.includes("-");
  if (npmTag !== "next" && npmTag !== "latest") {
    problems.push(`npm tag must be "next" or "latest", got "${npmTag}"`);
  } else if (prerelease && npmTag === "latest") {
    problems.push(`${version} is a pre-release: publish it on "next", never on "latest"`);
  }
  // A real publish only from the tag that names this exact version, so the
  // tarball, the provenance statement and the git history agree.
  if (!dryRun && ref !== `refs/tags/v${version}`) {
    problems.push(`a real publish must run from refs/tags/v${version}, this run is on ${ref}`);
  }
  return problems;
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv;
  const main = JSON.parse(
    readFileSync(new URL("../../packages/native-biometrics/package.json", import.meta.url), "utf8"),
  );
  const input = {
    version: main.version,
    ref: arg(argv, "--ref") ?? "",
    npmTag: arg(argv, "--npm-tag") ?? "",
    dryRun: argv.includes("--dry-run"),
  };
  const problems = checkRelease(input);
  for (const p of problems) console.error(`release-guard: ${p}`);
  if (problems.length === 0) {
    console.log(
      `release-guard: ok, ${input.version} on "${input.npmTag}"${input.dryRun ? " (dry run)" : ` from ${input.ref}`}`,
    );
  }
  process.exitCode = problems.length > 0 ? 1 : 0;
}
