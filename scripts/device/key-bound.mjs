#!/usr/bin/env node
// Device test of key-bound mode (docs/overnight/MANUAL-WINDOWS-CHECKLIST.md, KB).
// Needs a person at a Windows PC with Windows Hello: it prompts three times, and
// deletes its own test key at the end. Needs a full build (`npm run build`).
//
//   node scripts/device/key-bound.mjs              create, unlock twice, delete
//   node scripts/device/key-bound.mjs --keep       same, but keeps the key and prints its fingerprint
//   node scripts/device/key-bound.mjs --unlock     unlocks a kept key (after a reboot: same fingerprint?)
//   node scripts/device/key-bound.mjs --delete     deletes a kept key
//   node scripts/device/key-bound.mjs --race       verify() and two unlocks at once: one dialog only
//
// The key itself is never printed, only the start of its SHA-256.
import { createHash } from "node:crypto";
import { createProtectedKeys } from "../../packages/native-biometrics/dist/experimental.mjs";
import { createBiometrics } from "../../packages/native-biometrics/dist/index.mjs";

const keys = createProtectedKeys({ namespace: "native-biometrics-device-test" });
const ID = "device-test";
const options = { reason: "native-biometrics device test" };
const [mode = "--all"] = process.argv.slice(2);

/** @param {string} label @param {{ ok: boolean, error?: unknown }} result */
function check(label, result) {
  console.warn(`${result.ok ? "ok  " : "FAIL"} ${label}`);
  if (!result.ok) {
    console.error(String(result.error));
    process.exit(1);
  }
}

async function unlock(/** @type {string} */ label) {
  const started = Date.now();
  const result = await keys.unlock(ID, options);
  check(label, result);
  if (!result.ok) return "";
  const fingerprint = createHash("sha256").update(result.key).digest("hex").slice(0, 16);
  result.key.fill(0);
  console.warn(`     key fingerprint ${fingerprint}, ${Date.now() - started} ms`);
  return fingerprint;
}

if (!["--all", "--keep", "--unlock", "--delete", "--race"].includes(mode)) {
  console.error(`Unknown option ${mode}. Use --keep, --unlock, --delete or --race.`);
  process.exit(1);
}

if (mode === "--race") {
  // Decision 0018: one Windows Hello dialog at a time, across verify() and
  // protected keys and across clients. Three prompts start in the same tick;
  // exactly one dialog may open. Answer it (or cancel it).
  check("create (prompt 1)", await keys.create(ID, options));
  const other = createProtectedKeys({ namespace: "native-biometrics-device-test" });
  const results = await Promise.all([
    createBiometrics().verify({
      reason: "native-biometrics device test (race)",
      timeoutMs: 60_000,
    }),
    keys.unlock(ID, { ...options, timeoutMs: 60_000 }),
    other.unlock(ID, { ...options, timeoutMs: 60_000 }),
  ]);
  for (const result of results) if (result.ok && "key" in result) result.key.fill(0);
  const codes = results.map((result) => (result.ok ? "ok" : result.code));
  console.warn(`     answers: ${codes.join(", ")}`);
  check("exactly one prompt opened, the others answered prompt_still_open", {
    ok: codes.filter((code) => code === "prompt_still_open").length === 2,
    error: `answers were ${codes.join(", ")}`,
  });
  check("delete", await keys.delete(ID));
} else if (mode === "--unlock") {
  await unlock("unlock a kept key");
} else if (mode === "--delete") {
  check("delete", await keys.delete(ID));
} else {
  const available = await keys.isAvailable();
  check("isAvailable", available.available ? { ok: true } : { ok: false, error: available.error });
  check("create (prompt 1 of 3)", await keys.create(ID, options));
  const again = await keys.create(ID, options);
  check("a second create is refused without a prompt", {
    ok: !again.ok && again.code === "key_already_exists",
    error: "it was not refused with key_already_exists",
  });
  const first = await unlock("unlock (prompt 2 of 3)");
  const second = await unlock("unlock again (prompt 3 of 3: did Windows really ask again?)");
  check("both unlocks gave the same key", { ok: first === second, error: "the keys differ" });
  if (mode !== "--keep") {
    check("delete", await keys.delete(ID));
    const gone = await keys.exists(ID);
    check("the key is gone", { ok: gone.ok && !gone.exists, error: "it still exists" });
    check("deleting a missing key succeeds", await keys.delete(ID));
  }
}
