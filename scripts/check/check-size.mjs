#!/usr/bin/env node
// Binary size budget gate (backlog RE1, 1.5 MB per release binary).
//
//   node scripts/check/check-size.mjs <file> [--max-bytes N]
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** 1.5 MB, the budget from the plan. */
export const DEFAULT_MAX_BYTES = 1.5 * 1024 * 1024;

/** @param {number} size @param {number} max @returns {string[]} */
export function checkSize(size, max = DEFAULT_MAX_BYTES) {
  return size > max ? [`${size} bytes is over the budget of ${max} bytes`] : [];
}

function main(argv) {
  const file = argv[2];
  const i = argv.indexOf("--max-bytes");
  const max = i === -1 ? DEFAULT_MAX_BYTES : Number(argv[i + 1]);
  if (!file || !Number.isFinite(max) || max <= 0) {
    console.error("usage: node scripts/check/check-size.mjs <file> [--max-bytes N]");
    return 2;
  }
  const size = statSync(file).size;
  console.log(`check-size: ${file} is ${size} bytes (budget ${max})`);
  const problems = checkSize(size, max);
  for (const p of problems) console.error(`check-size: ${p}`);
  return problems.length > 0 ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
