#!/usr/bin/env node
// Copies the root README.md and LICENSE into packages/native-biometrics so the
// npm tarball carries them (backlog PK1). The copies are gitignored build
// output: the root files stay the single source of truth.
//
// The README's relative links (docs/ERRORS.md, ARCHITECTURE.md, ...) are written
// for the repository root. npm resolves relative links against
// `repository.directory` (packages/native-biometrics), where those files do not
// exist, so the copy rewrites them to absolute GitHub URLs on main.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SYNCED_FILES = ["README.md", "LICENSE"];

/** Where the README's relative links point in the published copy. */
export const REPO_BLOB_BASE = "https://github.com/omarobaji/native-biometrics/blob/main/";

/**
 * Rewrites relative inline Markdown links and images (`[x](docs/A.md#y)`,
 * `![x](./img.png)`) to absolute URLs under `base`. Absolute URLs, in-page
 * anchors (`#...`), root-relative paths and `mailto:` are left alone.
 * @param {string} markdown
 * @param {string} [base]
 * @returns {string}
 */
export function absolutizeLinks(markdown, base = REPO_BLOB_BASE) {
  return markdown.replace(/\]\(([^)\s]+)([^)]*)\)/g, (match, target, rest) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(target)) return match;
    return `](${base}${target.replace(/^\.\//, "")}${rest})`;
  });
}

/**
 * @param {string} rootDir directory holding the source files (with trailing slash)
 * @param {string} pkgDir destination package directory (with trailing slash)
 */
export function syncPackageDocs(rootDir, pkgDir) {
  for (const f of SYNCED_FILES) {
    if (f === "README.md") {
      writeFileSync(`${pkgDir}${f}`, absolutizeLinks(readFileSync(`${rootDir}${f}`, "utf8")));
    } else {
      copyFileSync(`${rootDir}${f}`, `${pkgDir}${f}`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  syncPackageDocs(
    fileURLToPath(new URL("../../", import.meta.url)),
    fileURLToPath(new URL("../../packages/native-biometrics/", import.meta.url)),
  );
}
