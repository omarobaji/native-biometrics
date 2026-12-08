import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkPack,
  EXPECTED_FILES,
  MAX_PACKED_BYTES,
  normalise,
  referencedPaths,
} from "./check-package.mjs";

const pkg = {
  main: "./dist/index.cjs",
  types: "./dist/index.d.cts",
  bin: { x: "./bin/native-biometrics.cjs" },
  exports: { ".": { import: { default: "./dist/index.mjs" } }, "./package.json": "./package.json" },
};
const good = () => ({
  files: EXPECTED_FILES.map((p) => ({ path: p.replace("HASH", "AbCd1234") })),
  size: 1000,
  unpackedSize: 5000,
});

test("normalise replaces only the 8-char hash before the extension", () => {
  assert.equal(normalise("dist/client-DVBS16qK.mjs.map"), "dist/client-HASH.mjs.map");
  assert.equal(normalise("dist/index.mjs"), "dist/index.mjs");
});

test("referencedPaths walks strings, objects and bin", () => {
  assert.deepEqual(
    referencedPaths(pkg).sort(),
    [
      "bin/native-biometrics.cjs",
      "dist/index.cjs",
      "dist/index.d.cts",
      "dist/index.mjs",
      "package.json",
    ].sort(),
  );
});

test("exact expected list passes", () => {
  assert.deepEqual(checkPack(good(), pkg), []);
});

test("an extra source file is reported", () => {
  const p = good();
  p.files.push({ path: "src/index.ts" });
  assert.match(checkPack(p, pkg).join("\n"), /unexpected file in tarball: src\/index\.ts/);
});

test("a missing output is reported", () => {
  const p = good();
  p.files = p.files.filter((f) => f.path !== "dist/index.mjs");
  const out = checkPack(p, pkg).join("\n");
  assert.match(out, /expected file missing from tarball: dist\/index\.mjs/);
  assert.match(out, /points at dist\/index\.mjs/);
});

test("size budget is enforced", () => {
  const p = good();
  p.size = MAX_PACKED_BYTES + 1;
  assert.match(checkPack(p, pkg).join("\n"), /packed size/);
});
