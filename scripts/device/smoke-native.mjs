#!/usr/bin/env node
// Loads the locally built .node binary and prints its build facts.
// Interim check for Phase 0 until `self-check` exists (Phase 4).
//
//   node scripts/device/smoke-native.mjs [--availability]
//
// --availability also asks the OS whether a prompt could be shown (never
// prompts) and checks the answer arrives within 10 s as a plain object: on a CI
// runner with no Touch ID or Windows Hello the answer is a reason, not an error.
//
// Exit codes: 0 ok · 1 binary missing or failed to load · 2 dynamic C runtime
// (decision 0004 broken) · 3 nothing to check on this host · 4 availability
// did not answer in time or answered with an internal error.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FOLDERS = {
  "win32-x64": "win32-x64-msvc",
  "win32-arm64": "win32-arm64-msvc",
  "win32-ia32": "win32-ia32-msvc",
  // One universal file for both Mac CPUs (decision 0022, D-M3).
  "darwin-arm64": "darwin-universal",
  "darwin-x64": "darwin-universal",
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

// Plain Node has no package identity (backlog ID1). A packaged host would say
// `packaged (<family name>)`, which this script does not run in.
if (process.platform === "win32" && info.packageIdentity !== "unpackaged") {
  console.error(
    `[smoke-native] packageIdentity is ${JSON.stringify(info.packageIdentity)}, expected "unpackaged" under plain Node.\n` +
      "  Why: the package-identity probe (GetCurrentPackageFamilyName) answered something else.\n" +
      "  Fix: see crates/core/src/platform/windows/package.rs; record the value in the journal if this host really is packaged.",
  );
  process.exit(3);
}

// Backlog PV2: the signature probe answers one of the four documented statuses.
// It is not asserted to be `unsigned` here, so a signed release build still passes;
// `smoke-signature.mjs` checks the real outcomes with a throwaway certificate.
if (process.platform === "win32") {
  const signature = binding.binarySignature();
  console.warn(`[smoke-native] binarySignature ${JSON.stringify(signature)}`);
  if (!["signed", "unsigned", "invalid", "unknown"].includes(signature?.status)) {
    console.error(
      `[smoke-native] binarySignature().status is ${JSON.stringify(signature?.status)}, expected signed, unsigned, invalid or unknown.\n` +
        "  Why: the Authenticode probe returned an unexpected shape.\n" +
        "  Fix: see crates/core/src/platform/windows/authenticode.rs.",
    );
    process.exit(3);
  }
}

if (process.argv.includes("--availability")) {
  const AVAILABILITY_TIMEOUT_MS = 10_000;
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve("timeout"), AVAILABILITY_TIMEOUT_MS);
  });
  const answer = await Promise.race([binding.availability({ allowDevicePassword: true }), timeout]);
  clearTimeout(timer);
  if (answer === "timeout") {
    console.error(
      `[smoke-native] availability() did not answer within ${AVAILABILITY_TIMEOUT_MS} ms.\n` +
        "  Why: the native call is stuck (a blocked worker thread, or a prompt that should never appear).\n" +
        "  Fix: run the core tests (`npm run test:rust`) and report this output.",
    );
    process.exit(4);
  }
  console.warn("[smoke-native] availability:", JSON.stringify(answer));
  if (answer.ok !== true && answer.error?.kind === "internal") {
    console.error(
      "[smoke-native] availability() answered with an internal error.\n" +
        `  Detail: ${answer.error.detail}\n` +
        "  Fix: this is a bug in the binding; report this output.",
    );
    process.exit(4);
  }
}
