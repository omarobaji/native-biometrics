import assert from "node:assert/strict";
import { test } from "node:test";
import { checkMarkdown, extractTsBlocks } from "./check-readme-snippets.mjs";

const fence = "```";

test("extracts ts and typescript blocks with the line of the first code line", () => {
  const md = [
    "# T",
    "",
    `${fence}ts`,
    "const a = 1;",
    fence,
    `${fence}bash`,
    "npm i",
    fence,
    `${fence}typescript`,
    "const b = 2;",
    fence,
  ].join("\n");
  assert.deepEqual(extractTsBlocks(md), [
    { line: 4, code: "const a = 1;" },
    { line: 10, code: "const b = 2;" },
  ]);
});

test("honours the skip marker only on the line directly before the fence", () => {
  const md = [
    "<!-- snippet: skip -->",
    `${fence}ts`,
    "oops(",
    fence,
    "",
    `${fence}ts`,
    "const ok = 1;",
    fence,
  ].join("\n");
  assert.deepEqual(
    extractTsBlocks(md).map((b) => b.code),
    ["const ok = 1;"],
  );
});

test("an unclosed fence is an error", () => {
  assert.throws(() => extractTsBlocks(`${fence}ts\nconst a = 1;`), /Unclosed/);
});

test("no ts blocks fails instead of passing vacuously", () => {
  assert.equal(checkMarkdown("# nothing here").ok, false);
});

test("a correct snippet against the built package passes", () => {
  const md = `${fence}ts\nimport { biometrics } from "native-biometrics";\nconst r = await biometrics.isAvailable();\nconsole.log(r.available);\n${fence}`;
  const res = checkMarkdown(md);
  assert.equal(res.ok, true, res.output);
});

test("a wrong option name is caught", () => {
  const md = `${fence}ts\nimport { biometrics } from "native-biometrics";\nawait biometrics.verify({ reasonn: "x" });\n${fence}`;
  const res = checkMarkdown(md);
  assert.equal(res.ok, false);
  assert.match(res.output, /reasonn|reason/);
});

test("an export that does not exist is caught", () => {
  const md = `${fence}ts\nimport { nope } from "native-biometrics";\nconsole.log(nope);\n${fence}`;
  assert.equal(checkMarkdown(md).ok, false);
});
