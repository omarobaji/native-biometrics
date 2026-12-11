#!/usr/bin/env node
// Measures the cost of the native layer: cold load and call overhead. Informational only; it
// never prompts and never fails on a slow number (backlog PL6).
//
//   node scripts/bench/bench.mjs [--file <path-to-.node>] [--runs 20] [--calls 2000] [--json]
//
// Without --file it uses the binary that `npm run build` leaves in npm/<target>/.
// What is measured:
//   coldLoad        fresh `node` process: time to require() the .node file (median of --runs)
//   nativeInfo      synchronous call that does no OS work: pure N-API call overhead (5 batches,
//                   each sample is the mean of one batch)
//   availability    async call that asks the OS whether a prompt could be shown (never prompts);
//                   on a CI runner the answer is a reason, which is fine
// Numbers depend on the machine. Always print the environment next to them and never compare
// numbers from different machines.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FOLDERS = {
  "win32-x64": "win32-x64-msvc",
  "win32-arm64": "win32-arm64-msvc",
  "win32-ia32": "win32-ia32-msvc",
  "darwin-arm64": "darwin-universal",
  "darwin-x64": "darwin-universal",
};

/** Reads `--name value`; returns the fallback when the flag is absent. */
export function readFlag(args, name, fallback) {
  const at = args.indexOf(name);
  return at === -1 ? fallback : args[at + 1];
}

/** Positive integer from a flag, or an Error that says what to do. */
export function readCount(args, name, fallback) {
  const raw = readFlag(args, name, String(fallback));
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a whole number of at least 1 (got "${raw}").`);
  }
  return value;
}

/** Nearest-rank percentile of a list of numbers (sorted copy; input is not changed). */
export function percentile(values, p) {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank];
}

/** Summary used in the report: median, p95 and max, in the unit of the input. */
export function summarize(values) {
  return {
    n: values.length,
    median: percentile(values, 50),
    p95: percentile(values, 95),
    max: Math.max(...values),
  };
}

function binaryPath(args) {
  const given = readFlag(args, "--file", undefined);
  if (given !== undefined) return resolve(given);
  const folder = FOLDERS[`${process.platform}-${process.arch}`];
  if (folder === undefined) return undefined;
  return join(repoRoot, "npm", folder, `native-biometrics.${folder}.node`);
}

function coldLoadMs(file, runs) {
  const code =
    "const t=process.hrtime.bigint();require(process.argv[1]);" +
    "process.stdout.write(String(Number(process.hrtime.bigint()-t)/1e6))";
  const times = [];
  for (let i = 0; i < runs; i += 1) {
    const child = spawnSync(process.execPath, ["-e", code, file], { encoding: "utf8" });
    if (child.status !== 0) {
      throw new Error(`cold-load child failed: ${child.stderr || child.error?.message}`);
    }
    times.push(Number(child.stdout));
  }
  return times;
}

function timeSync(fn, calls) {
  for (let i = 0; i < Math.min(100, calls); i += 1) fn(); // warm up
  const start = process.hrtime.bigint();
  for (let i = 0; i < calls; i += 1) fn();
  return Number(process.hrtime.bigint() - start) / 1e3 / calls; // microseconds per call
}

async function timeAsync(fn, calls) {
  const each = [];
  for (let i = 0; i < Math.min(20, calls); i += 1) await fn(); // warm up
  for (let i = 0; i < calls; i += 1) {
    const start = process.hrtime.bigint();
    await fn();
    each.push(Number(process.hrtime.bigint() - start) / 1e3); // microseconds
  }
  return each;
}

export function environment() {
  const cpus = os.cpus();
  return {
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    node: process.version,
    cpu: cpus[0]?.model?.trim() ?? "unknown",
    cpuCount: cpus.length,
    ci: process.env.CI === "true" ? "GitHub Actions runner" : "not CI",
    runnerImage: process.env.ImageOS ?? process.env.ImageVersion ?? null,
  };
}

function round(n) {
  return Math.round(n * 100) / 100;
}

export function toMarkdown(report) {
  const env = report.environment;
  const row = (name, unit, s) =>
    `| ${name} | ${unit} | ${s.n} | ${round(s.median)} | ${round(s.p95)} | ${round(s.max)} |`;
  return [
    `**Environment:** ${env.ci}, ${env.platform}-${env.arch} ${env.osRelease}, Node ${env.node}, ` +
      `${env.cpu} (${env.cpuCount} logical CPUs)${env.runnerImage ? `, image ${env.runnerImage}` : ""}`,
    `**Binary:** \`${report.binary}\``,
    "",
    "| Measurement | Unit | Samples | Median | p95 | Max |",
    "|---|---|---|---|---|---|",
    row("cold load (`require` of the .node file, fresh process)", "ms", report.coldLoadMs),
    row("`nativeInfo()` (sync, no OS work)", "µs/call", report.nativeInfoUs),
    row("`availability()` (async, asks the OS, never prompts)", "µs/call", report.availabilityUs),
    "",
  ].join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const runs = readCount(args, "--runs", 20);
  const calls = readCount(args, "--calls", 2000);
  const file = binaryPath(args);
  if (file === undefined || !existsSync(file)) {
    console.error(
      `[bench] No binary to measure${file ? `: ${file}` : ` for ${process.platform}-${process.arch}`}.\n` +
        "  Fix: run `npm run build` first, or pass --file <path-to-.node>.",
    );
    process.exit(1);
  }
  const binding = createRequire(import.meta.url)(file);
  const availabilityRuns = Math.min(calls, 200);
  const report = {
    environment: environment(),
    binary: file.startsWith(repoRoot) ? file.slice(repoRoot.length + 1) : file,
    coldLoadMs: summarize(coldLoadMs(file, runs)),
    nativeInfoUs: summarize(
      Array.from({ length: 5 }, () => timeSync(() => binding.nativeInfo(), Math.ceil(calls / 5))),
    ),
    availabilityUs: summarize(
      await timeAsync(() => binding.availability({ allowDevicePassword: true }), availabilityRuns),
    ),
  };
  if (args.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(toMarkdown(report));
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `### Benchmarks (informational)\n\n${toMarkdown(report)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[bench] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
