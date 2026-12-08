// node --test scripts/release-guard.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkRelease } from "./release-guard.mjs";

const ok = {
  version: "0.1.0-beta.0",
  ref: "refs/tags/v0.1.0-beta.0",
  npmTag: "next",
  dryRun: false,
};
const fails = (patch, needle) => {
  const problems = checkRelease({ ...ok, ...patch });
  assert.ok(
    problems.some((p) => p.includes(needle)),
    `${JSON.stringify(patch)} → ${problems}`,
  );
};

test("a pre-release from its own tag on next passes", () => {
  assert.deepEqual(checkRelease(ok), []);
});

test("a stable release may go on latest or next", () => {
  for (const npmTag of ["latest", "next"]) {
    assert.deepEqual(
      checkRelease({ ...ok, version: "0.1.0", ref: "refs/tags/v0.1.0", npmTag }),
      [],
    );
  }
});

test("a pre-release on latest is refused", () => fails({ npmTag: "latest" }, 'never on "latest"'));
test("unknown npm tags are refused", () => fails({ npmTag: "beta" }, "must be"));
test("placeholders are refused", () => {
  fails({ version: "0.0.0", ref: "refs/tags/v0.0.0" }, "placeholder");
  fails({ version: "0.0.0-reserved.0", ref: "refs/tags/v0.0.0-reserved.0" }, "placeholder");
});
test("a real publish from a branch or another tag is refused", () => {
  fails({ ref: "refs/heads/main" }, "must run from refs/tags/v0.1.0-beta.0");
  fails({ ref: "refs/tags/v0.1.0-beta.1" }, "must run from");
});
test("a dry run may run from main", () => {
  assert.deepEqual(checkRelease({ ...ok, ref: "refs/heads/main", dryRun: true }), []);
});
test("invalid versions are refused", () =>
  fails({ version: "0.1", ref: "refs/tags/v0.1" }, "SemVer"));
