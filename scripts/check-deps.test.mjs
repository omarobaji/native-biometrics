import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALLOWED_DLLS, checkDependents, parseDependents } from "./check-deps.mjs";
import { checkSize, DEFAULT_MAX_BYTES } from "./check-size.mjs";

const dump = (names, header = "Image has the following dependencies:") =>
  [
    "Dump of file x.node",
    "",
    "File Type: DLL",
    "",
    `  ${header}`,
    "",
    ...names.map((n) => `    ${n}`),
    "",
    "  Summary",
    "",
    "        4000 .data",
  ].join("\r\n");

// What the Binaries workflow printed on windows-latest, run 47577483310.
const OBSERVED = [
  "kernel32.dll",
  "api-ms-win-core-winrt-l1-1-0.dll",
  "oleaut32.dll",
  "user32.dll",
  "ntdll.dll",
  "ole32.dll",
  "bcryptprimitives.dll",
  "KERNEL32.dll",
  "api-ms-win-core-synch-l1-2-0.dll",
];

test("the observed real import list passes", () => {
  assert.deepEqual(checkDependents(dump(OBSERVED)), []);
});

test("parseDependents ignores the summary and keeps order", () => {
  assert.deepEqual(parseDependents(dump(["a.dll", "B.dll"])), ["a.dll", "B.dll"]);
});

test("a C runtime DLL fails with the crt-static message", () => {
  for (const crt of ["VCRUNTIME140.dll", "msvcp140.dll", "vccorlib140.dll", "ucrtbase.dll"]) {
    const problems = checkDependents(dump([...OBSERVED, crt]));
    assert.equal(problems.length, 1, crt);
    assert.match(problems[0], /crt-static is missing/);
  }
});

test("any DLL outside the allow-list fails, case-insensitively", () => {
  const problems = checkDependents(dump([...OBSERVED, "ADVAPI32.dll", "ws2_32.dll"]));
  assert.equal(problems.length, 2);
  assert.match(problems.join("\n"), /advapi32\.dll: not on the allow-list/);
});

test("a delay-loaded DLL is checked too", () => {
  const text = `${dump(OBSERVED)}\r\n${dump(["shell32.dll"], "Image has the following delay load dependencies:")}`;
  assert.match(checkDependents(text).join("\n"), /shell32\.dll/);
});

test("empty or unrelated input fails instead of passing silently", () => {
  assert.equal(checkDependents("").length, 1);
  assert.equal(checkDependents("Dump of file x.node\nFile Type: DLL\n").length, 1);
});

test("allow-list entries are lower-case so the lookup works", () => {
  for (const n of ALLOWED_DLLS) assert.equal(n, n.toLowerCase());
});

test("size gate: at the budget passes, one byte over fails", () => {
  assert.deepEqual(checkSize(DEFAULT_MAX_BYTES), []);
  assert.equal(checkSize(DEFAULT_MAX_BYTES + 1).length, 1);
  assert.equal(DEFAULT_MAX_BYTES, 1572864);
});

test("CLI exit codes: pass 0, broken input 1, no argument 2", () => {
  const dir = mkdtempSync(join(tmpdir(), "check-deps-"));
  const script = fileURLToPath(new URL("./check-deps.mjs", import.meta.url));
  const good = join(dir, "good.txt");
  const bad = join(dir, "bad.txt");
  writeFileSync(good, dump(OBSERVED));
  writeFileSync(bad, dump([...OBSERVED, "VCRUNTIME140.dll"]));
  execFileSync(process.execPath, [script, good], { stdio: "pipe" });
  assert.equal(spawnSync(process.execPath, [script, bad], { stdio: "pipe" }).status, 1);
  assert.equal(spawnSync(process.execPath, [script], { stdio: "pipe" }).status, 2);

  const size = fileURLToPath(new URL("./check-size.mjs", import.meta.url));
  assert.equal(
    spawnSync(process.execPath, [size, good, "--max-bytes", "10"], { stdio: "pipe" }).status,
    1,
  );
  assert.equal(spawnSync(process.execPath, [size, good], { stdio: "pipe" }).status, 0);
});
