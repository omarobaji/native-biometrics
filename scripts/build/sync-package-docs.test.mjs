import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SYNCED_FILES, syncPackageDocs } from "./sync-package-docs.mjs";

test("copies README.md and LICENSE byte for byte", () => {
  const base = mkdtempSync(join(tmpdir(), "sync-docs-"));
  const root = join(base, "root");
  const pkg = join(base, "pkg");
  mkdirSync(root);
  mkdirSync(pkg);
  for (const f of SYNCED_FILES) writeFileSync(join(root, f), `content of ${f}\n`);
  syncPackageDocs(`${root}/`, `${pkg}/`);
  for (const f of SYNCED_FILES) {
    assert.equal(readFileSync(join(pkg, f), "utf8"), `content of ${f}\n`);
  }
});

test("fails loudly when a source file is missing", () => {
  const base = mkdtempSync(join(tmpdir(), "sync-docs-"));
  assert.throws(() => syncPackageDocs(`${base}/`, `${base}/`));
});
