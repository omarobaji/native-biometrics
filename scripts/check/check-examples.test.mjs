import assert from "node:assert/strict";
import { test } from "node:test";
import { findProblems } from "./check-examples.mjs";

const plainIncludes = ["plain/*.ts"];
const base = {
  hasPackageJson: false,
  hasReadme: true,
  readme: "",
  scripts: [],
  plainIncludes,
};

test("accepts a listed plain example and a complete app example", () => {
  const problems = findProblems([
    { ...base, name: "plain" },
    {
      ...base,
      name: "app",
      hasPackageJson: true,
      scripts: ["build", "typecheck", "start"],
      readme: "Run `npm start`.",
    },
  ]);
  assert.deepEqual(problems, []);
});

test("rejects a folder that CI would not check", () => {
  const problems = findProblems([{ ...base, name: "orphan" }]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /orphan: has no package.json and is not listed/);
});

test("rejects a missing README", () => {
  const problems = findProblems([{ ...base, name: "plain", hasReadme: false }]);
  assert.match(problems.join("\n"), /plain: README.md is missing/);
});

test("rejects an app without typecheck or build scripts", () => {
  const problems = findProblems([{ ...base, name: "app", hasPackageJson: true, scripts: [] }]);
  assert.equal(problems.length, 2);
});

test("rejects a README command that has no script", () => {
  const problems = findProblems([
    {
      ...base,
      name: "app",
      hasPackageJson: true,
      scripts: ["build", "typecheck"],
      readme: "Run `npm start`, then `npm run demo:x`.",
    },
  ]);
  assert.equal(problems.length, 2);
  assert.match(problems.join("\n"), /"start"/);
  assert.match(problems.join("\n"), /"demo:x"/);
});

test("accepts a README command that is a root script", () => {
  const problems = findProblems(
    [
      {
        ...base,
        name: "app",
        hasPackageJson: true,
        scripts: ["build", "typecheck"],
        readme: "From the repo root: `npm run example:app`.",
      },
    ],
    ["example:app"],
  );
  assert.deepEqual(problems, []);
});
