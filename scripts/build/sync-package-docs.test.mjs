import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  absolutizeLinks,
  REPO_BLOB_BASE,
  SYNCED_FILES,
  syncPackageDocs,
} from "./sync-package-docs.mjs";

test("copies LICENSE byte for byte and README with only its links changed", () => {
  const base = mkdtempSync(join(tmpdir(), "sync-docs-"));
  const root = join(base, "root");
  const pkg = join(base, "pkg");
  mkdirSync(root);
  mkdirSync(pkg);
  for (const f of SYNCED_FILES) writeFileSync(join(root, f), `content of ${f}\n`);
  writeFileSync(join(root, "README.md"), "See [errors](docs/ERRORS.md).\n");
  syncPackageDocs(`${root}/`, `${pkg}/`);
  assert.equal(readFileSync(join(pkg, "LICENSE"), "utf8"), "content of LICENSE\n");
  assert.equal(
    readFileSync(join(pkg, "README.md"), "utf8"),
    `See [errors](${REPO_BLOB_BASE}docs/ERRORS.md).\n`,
  );
});

test("fails loudly when a source file is missing", () => {
  const base = mkdtempSync(join(tmpdir(), "sync-docs-"));
  assert.throws(() => syncPackageDocs(`${base}/`, `${base}/`));
});

test("relative links and images become absolute, anchors and titles kept", () => {
  const b = "https://x/blob/main/";
  assert.equal(absolutizeLinks("[a](docs/ERRORS.md#why)", b), `[a](${b}docs/ERRORS.md#why)`);
  assert.equal(absolutizeLinks("[a](./SECURITY.md)", b), `[a](${b}SECURITY.md)`);
  assert.equal(absolutizeLinks('![logo](img/l.png "Logo")', b), `![logo](${b}img/l.png "Logo")`);
});

test("absolute URLs, in-page anchors, root paths and mailto stay as they are", () => {
  for (const md of [
    "[a](https://example.com/x)",
    "[a](http://example.com)",
    "[a](#tested-on)",
    "[a](/docs/x.md)",
    "[a](mailto:someone@example.com)",
  ]) {
    assert.equal(absolutizeLinks(md, "https://x/"), md);
  }
});

test("the real README has no relative link left after the rewrite", () => {
  const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
  const out = absolutizeLinks(readme);
  const relative = [...out.matchAll(/\]\(([^)\s]+)/g)]
    .map((m) => m[1])
    .filter((t) => !/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(t));
  assert.deepEqual(relative, []);
  assert.ok(out.includes(`${REPO_BLOB_BASE}docs/ERRORS.md`));
});
