import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockBiometrics } from "native-biometrics/testing";
import { approve } from "./guard.ts";

test("runs only after verified", async () => {
  const mock = createMockBiometrics({ next: "verified" });
  assert.deepEqual(await approve(mock, "Allow deploy"), { approved: true });
});

for (const outcome of ["canceled", "not_configured"] as const) {
  test(`refuses on ${outcome}`, async () => {
    const mock = createMockBiometrics({ next: outcome });
    const approval = await approve(mock, "Allow deploy");
    assert.equal(approval.approved, false);
    if (!approval.approved) assert.match(approval.message, /^Not run:/);
  });
}
