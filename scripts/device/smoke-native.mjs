#!/usr/bin/env node
// Loads the locally built .node binary and prints its build facts.
// Interim check for Phase 0 until `self-check` exists (Phase 4).
//
//   node scripts/device/smoke-native.mjs
//
// Exit codes: 0 ok · 1 binary missing or failed to load · 2 dynamic C runtime
// (decision 0004 broken) · 3 nothing to check on this host.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FOLDERS = {
  "win32-x64": "win32-x64-msvc",
  "win32-arm64": "win32-arm64-msvc",
  "win32-ia32": "win32-ia32-msvc",
};

const host = `${process.platform}-${process.arch}`;
const folder = FOLDERS[host];
if (folder === undefined) {
  console.warn(`[smoke-native] Nothing to check: ${host} has no native implementation yet.`);
  process.exit(3);
}

const file = join(repoRoot, "npm", folder, `native-biometrics.${folder}.node`);
if (!existsSync(file)) {
  console.error(
    `[smoke-native] No binary at ${file}\n` +
      "  Why: the native build has not run on this machine yet.\n" +
      "  Fix: run `npm run build:debug` (or `npm run build`) first.",
  );
  process.exit(1);
}

let binding;
try {
  binding = createRequire(import.meta.url)(file);
} catch (error) {
  console.error(
    `[smoke-native] The binary exists but failed to load: ${file}\n` +
      `  OS message: ${error instanceof Error ? error.message : String(error)}\n` +
      "  Fix: rebuild with `npm run build:debug`; if it persists, paste this output in the journal.",
  );
  process.exit(1);
}

const info = binding.nativeInfo();
console.warn("[smoke-native] Loaded", file);
console.warn(JSON.stringify(info, null, 2));

if (process.platform === "win32" && info.crtStatic !== true) {
  console.error(
    "[smoke-native] crtStatic is false: the binary needs the Visual C++ runtime DLLs.\n" +
      "  Why: +crt-static is missing from .cargo/config.toml for this target.\n" +
      "  Fix: restore .cargo/config.toml (decision 0004) and rebuild.",
  );
  process.exit(2);
}
