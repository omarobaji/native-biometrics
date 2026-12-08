#!/usr/bin/env node
// Copies the root README.md and LICENSE into packages/native-biometrics so the
// npm tarball carries them (backlog PK1). The copies are gitignored build
// output: the root files stay the single source of truth.
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SYNCED_FILES = ["README.md", "LICENSE"];

/**
 * @param {string} rootDir directory holding the source files (with trailing slash)
 * @param {string} pkgDir destination package directory (with trailing slash)
 */
export function syncPackageDocs(rootDir, pkgDir) {
  for (const f of SYNCED_FILES) copyFileSync(`${rootDir}${f}`, `${pkgDir}${f}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  syncPackageDocs(
    fileURLToPath(new URL("../../", import.meta.url)),
    fileURLToPath(new URL("../../packages/native-biometrics/", import.meta.url)),
  );
}
