// Self-tests for the workflow gate: `node --test scripts/`. A gate that cannot
// fail proves nothing, so each rule has a case that must be rejected.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkWorkflow, stripComment } from "./check-workflows.mjs";

const good = `name: x
on:
  pull_request:
permissions: {}
jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - run: echo hi # a comment
`;

// GitHub expression text, built so linters do not mistake it for a JS template.
const expr = (x) => `$\u007b{ ${x} }}`;

const has = (text, needle) => checkWorkflow("w.yml", text).some((p) => p.includes(needle));

test("a minimal least-privilege workflow passes", () => {
  assert.deepEqual(checkWorkflow("w.yml", good), []);
});

test("missing top-level permissions is rejected", () => {
  assert.ok(has(good.replace("permissions: {}\n", ""), "top-level"));
});

test("a job without permissions is rejected", () => {
  assert.ok(
    has(good.replace("    permissions:\n      contents: read\n", ""), "has no `permissions:`"),
  );
});

test("pull_request_target is rejected", () => {
  assert.ok(has(good.replace("pull_request:", "pull_request_target:"), "pull_request_target"));
});

test("secrets in a pull_request workflow are rejected, GITHUB_TOKEN is not", () => {
  assert.ok(
    has(
      good.replace("echo hi", "echo " + expr("secrets.NPM_TOKEN") + ""),
      "secrets are referenced",
    ),
  );
  assert.deepEqual(
    checkWorkflow("w.yml", good.replace("echo hi", "echo " + expr("secrets.GITHUB_TOKEN") + "")),
    [],
  );
});

test("write-all is rejected", () => {
  assert.ok(
    has(
      good.replace("    permissions:\n      contents: read", "    permissions: write-all"),
      "write-all",
    ),
  );
});

test("contents: write is rejected, security-events: write is allowed", () => {
  assert.ok(has(good.replace("contents: read", "contents: write"), "contents: write"));
  assert.deepEqual(
    checkWorkflow(
      "w.yml",
      good.replace("contents: read", "contents: read\n      security-events: write"),
    ),
    [],
  );
});

test("secrets: inherit is rejected", () => {
  assert.ok(
    has(good.replace("    runs-on: ubuntu-latest", "    secrets: inherit"), "secrets: inherit"),
  );
});

test("a commented-out violation is ignored; # inside quotes is not a comment", () => {
  assert.deepEqual(
    checkWorkflow("w.yml", good.replace("echo hi", "echo hi\n      # permissions: write-all")),
    [],
  );
  assert.equal(stripComment('run: echo "a # b" # real'), 'run: echo "a # b" ');
  assert.ok(
    has(
      good.replace("echo hi # a comment", 'echo "x # y" && echo " + expr("secrets.TOKEN") + "'),
      "secrets are referenced",
    ),
  );
});

test("remote actions must be pinned to a full commit SHA; local and docker refs are exempt", () => {
  assert.ok(
    has(good.replace("3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1", "v7"), "not pinned"),
  );
  assert.ok(has(good.replace("3d3c42e5aac5ba805825da76410c181273ba90b1", "3d3c42e"), "not pinned"));
  const local = good.replace(
    "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1",
    "./.github/actions/x",
  );
  assert.deepEqual(checkWorkflow("w.yml", local), []);
});

const publishJob = (environment) => `name: x
on:
  workflow_dispatch:
permissions: {}
jobs:
  publish:
    runs-on: ubuntu-latest
${environment ? `    environment: ${environment}\n` : ""}    permissions:
      contents: read
      id-token: write
    steps:
      - run: npm publish
`;

test("id-token: write is allowed in a job of the release environment (decision 0021)", () => {
  assert.deepEqual(checkWorkflow("w.yml", publishJob("release")), []);
});

test("id-token: write outside the release environment is rejected", () => {
  assert.ok(has(publishJob(undefined), "outside the `release` environment"));
  assert.ok(has(publishJob("staging"), "outside the `release` environment"));
});
