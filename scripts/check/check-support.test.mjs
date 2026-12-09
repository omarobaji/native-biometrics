import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkSupport,
  ciNodeMajors,
  enginesMinMajor,
  supportedNodeMajors,
} from "./check-support.mjs";

const md = "| What | S |\n|---|---|\n| Node.js | 22, 24, 26 | x |\n";
const yaml = "    strategy:\n      matrix:\n        node: [22, 24, 26]\n";

test("parses the three sources", () => {
  assert.deepEqual(supportedNodeMajors(md), [22, 24, 26]);
  assert.deepEqual(ciNodeMajors(yaml), [22, 24, 26]);
  assert.equal(enginesMinMajor(">=22"), 22);
  assert.equal(enginesMinMajor("^22"), undefined);
});

test("matching sources pass", () => {
  assert.deepEqual(checkSupport({ supportMd: md, ciYaml: yaml, enginesNode: ">=22" }), []);
});

test("a CI matrix change that SUPPORT.md does not follow fails", () => {
  const p = checkSupport({ supportMd: md, ciYaml: yaml.replace("26", "28"), enginesNode: ">=22" });
  assert.match(p.join("\n"), /differ from the CI matrix/);
});

test("engines raised above the documented minimum fails", () => {
  const p = checkSupport({ supportMd: md, ciYaml: yaml, enginesNode: ">=24" });
  assert.match(p.join("\n"), /engines\.node/);
});

test("missing rows are reported, not ignored", () => {
  const p = checkSupport({ supportMd: "nothing", ciYaml: "nothing", enginesNode: undefined });
  assert.equal(p.length, 3);
});
