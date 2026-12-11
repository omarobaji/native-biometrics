#!/usr/bin/env node
// DLL import gate (backlog RE1, decisions 0004 / D7 / I4).
//
// Reads the text printed by `dumpbin /dependents <file>` (a file argument, or
// stdin when the argument is `-`) and fails when the binary imports any DLL
// that is not on the allow-list below. Parsing is pure and unit-tested on Linux;
// only producing the dumpbin text needs Windows.
//
//   node scripts/check/check-pe.mjs <dumpbin-output.txt>
//   dumpbin /dependents x.node | node scripts/check/check-pe.mjs -
//
// The allow-list is the exact set observed in the Binaries workflow on all three
// release targets (win32-x64, win32-ia32, win32-arm64), run 47577483310. Adding a
// DLL is a deliberate edit here and needs a reason in the PR.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Lower-case DLL names the release binary may import. */
export const ALLOWED_DLLS = new Set([
  "kernel32.dll",
  "ntdll.dll",
  "user32.dll",
  "ole32.dll",
  "oleaut32.dll",
  "bcryptprimitives.dll",
  "api-ms-win-core-winrt-l1-1-0.dll",
  "api-ms-win-core-synch-l1-2-0.dll",
  // PV2: `self-check` verifies the binary's own Authenticode signature
  // (WinVerifyTrust, WTHelper*, CertGetNameStringW). These two are in every
  // Windows install; the CRT rules below still apply.
  "wintrust.dll",
  "crypt32.dll",
  // Key-bound mode: HKDF and the signature check (BCryptHash, BCryptVerifySignature).
  // Part of every Windows install, like bcryptprimitives.dll.
  "bcrypt.dll",
]);

/** C runtime families that mean `+crt-static` is missing (decision 0004). */
const CRT = /^(vcruntime|msvcp|vccorlib|msvcr|ucrtbase|api-ms-win-crt-)/i;

/**
 * Extracts the imported DLL names from `dumpbin /dependents` output. Both the
 * normal and the delay-load sections are read: a delay-loaded DLL is still a
 * dependency of the binary.
 * @param {string} text
 * @returns {string[]} names as printed, in order, duplicates kept
 */
export function parseDependents(text) {
  const names = [];
  let inSection = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^Image has the following (delay load )?dependencies:$/i.test(line)) {
      inSection = true;
    } else if (/^Summary$/i.test(line)) {
      inSection = false;
    } else if (inSection && /^\S+\.dll$/i.test(line)) {
      names.push(line);
    }
  }
  return names;
}

/**
 * @param {string} text dumpbin output
 * @returns {string[]} problems, empty when the imports are acceptable
 */
export function checkDependents(text) {
  const names = parseDependents(text);
  if (names.length === 0) {
    return ["no imports found in the dumpbin output: wrong input, or the format changed"];
  }
  const problems = [];
  for (const name of new Set(names.map((n) => n.toLowerCase()))) {
    if (CRT.test(name)) {
      problems.push(`${name}: a C runtime DLL is imported, +crt-static is missing`);
    } else if (!ALLOWED_DLLS.has(name)) {
      problems.push(`${name}: not on the allow-list in scripts/check/check-pe.mjs`);
    }
  }
  return problems;
}

function main(argv) {
  const arg = argv[2];
  if (!arg) {
    console.error("usage: node scripts/check/check-pe.mjs <dumpbin-output-file | ->");
    return 2;
  }
  const text = readFileSync(arg === "-" ? 0 : arg, "utf8");
  const problems = checkDependents(text);
  if (problems.length > 0) {
    for (const p of problems) console.error(`check-deps: ${p}`);
    return 1;
  }
  console.log(`check-deps: ${parseDependents(text).length} imports, all on the allow-list`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
