import assert from "node:assert/strict";
import { test } from "node:test";
import { checkReport } from "./assert-report.mjs";

const loaded = (path) => ({ binary: { loaded: true, path } });
const failed = (code, loadReason) => ({
  binary: { loaded: false, error: { code, details: { loadReason } } },
});

test("loads: passes only for a binary loaded from app.asar.unpacked", () => {
  assert.deepEqual(
    checkReport("loads", loaded("C:\\app\\resources\\app.asar.unpacked\\node_modules\\x.node")),
    [],
  );
  assert.equal(checkReport("loads", loaded("C:\\app\\resources\\app.asar\\x.node")).length, 1);
  assert.ok(checkReport("loads", failed("binary_not_found")).length >= 1);
});

test("binary_in_asar: passes only for exactly that error", () => {
  assert.deepEqual(
    checkReport("binary_in_asar", failed("native_load_failed", "binary_in_asar")),
    [],
  );
  assert.equal(checkReport("binary_in_asar", failed("binary_not_found")).length, 1);
  assert.equal(
    checkReport("binary_in_asar", failed("native_load_failed", "invalid_image")).length,
    1,
  );
  assert.ok(checkReport("binary_in_asar", loaded("C:\\app.asar.unpacked\\x.node")).length >= 1);
});

test("a missing report, a crash and a malformed report never pass", () => {
  for (const expectation of ["loads", "binary_in_asar"]) {
    assert.equal(checkReport(expectation, undefined).length, 1);
    assert.equal(checkReport(expectation, null).length, 1);
    assert.equal(checkReport(expectation, { crash: "boom" }).length, 1);
    assert.equal(checkReport(expectation, {}).length, 1);
  }
});

test("an unknown expectation fails", () => {
  assert.equal(checkReport("nope", loaded("x")).length, 1);
});
