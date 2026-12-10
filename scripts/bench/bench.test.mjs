import assert from "node:assert/strict";
import { test } from "node:test";
import { percentile, readCount, readFlag, summarize, toMarkdown } from "./bench.mjs";

test("percentile uses nearest rank and does not change its input", () => {
  const values = [5, 1, 4, 2, 3];
  assert.equal(percentile(values, 50), 3);
  assert.equal(percentile(values, 95), 5);
  assert.equal(percentile(values, 0), 1);
  assert.deepEqual(values, [5, 1, 4, 2, 3]);
  assert.ok(Number.isNaN(percentile([], 50)));
});

test("summarize reports n, median, p95 and max", () => {
  assert.deepEqual(summarize([10, 20, 30, 40]), { n: 4, median: 20, p95: 40, max: 40 });
});

test("flags: value, fallback, and a clear error for bad counts", () => {
  assert.equal(readFlag(["--runs", "7"], "--runs", "1"), "7");
  assert.equal(readFlag([], "--runs", "1"), "1");
  assert.equal(readCount(["--runs", "7"], "--runs", 20), 7);
  assert.equal(readCount([], "--runs", 20), 20);
  assert.throws(() => readCount(["--runs", "0"], "--runs", 20), /at least 1/);
  assert.throws(() => readCount(["--runs", "abc"], "--runs", 20), /--runs/);
});

test("the report always names the environment and the unit of every row", () => {
  const stat = { n: 3, median: 1.234, p95: 2, max: 3 };
  const text = toMarkdown({
    environment: {
      platform: "win32",
      arch: "x64",
      osRelease: "10.0.26100",
      node: "v22.0.0",
      cpu: "Test CPU",
      cpuCount: 4,
      ci: "GitHub Actions runner",
      runnerImage: "win25",
    },
    binary: "npm/x/y.node",
    coldLoadMs: stat,
    nativeInfoUs: stat,
    availabilityUs: stat,
  });
  assert.match(text, /GitHub Actions runner, win32-x64/);
  assert.match(text, /\| ms \|/);
  assert.match(text, /µs\/call/);
  assert.match(text, /1\.23/);
});
