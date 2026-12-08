#!/usr/bin/env node
// Device probe for DEVICE-TESTING.md E4/E5: does canceling a prompt dismiss
// the Windows Hello dialog? Unlike the CLI, this keeps the process alive after
// the timeout, so the native cancel has time to run and we can watch the dialog.
//
//   npm run build:ts
//   node scripts/device/probe-cancel.mjs [--isolation process]
//
// Step 1 times out after 5 s and then waits 20 s: watch the dialog, don't touch it.
// Step 2 starts a second prompt while the first dialog may still be open,
// which is what happens when a user clicks "Unlock" again after a timeout.
import { createBiometrics } from "../../packages/native-biometrics/dist/index.mjs";

const isolation = process.argv.includes("--isolation") ? "process" : "none";
const t0 = Date.now();
const log = (level) => (e) =>
  process.stderr.write(
    `${String(Date.now() - t0).padStart(6)} ms ${level.padEnd(5)} ${JSON.stringify(e)}\n`,
  );
const client = createBiometrics({
  isolation,
  logger: { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") },
});
const say = (text) =>
  process.stderr.write(`${String(Date.now() - t0).padStart(6)} ms >>>   ${text}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

say(`isolation=${isolation}`);
say("STEP 1: prompt with a 5 s timeout. Do NOT touch the dialog.");
const first = await client.verify({ reason: "Probe step 1: do not touch", timeoutMs: 5000 });
say(`step 1 result: ${first.ok ? "verified" : first.code}`);
say("Process stays alive for 20 s. Is the dialog still on screen? Note it, still don't touch it.");
await sleep(20_000);

say(
  "STEP 2: second prompt (30 s timeout). If the step-1 dialog is still open, try entering your PIN in it.",
);
const second = await client.verify({ reason: "Probe step 2", timeoutMs: 30_000 });
say(`step 2 result: ${second.ok ? "verified" : `${second.code}`}`);
if (!second.ok) say(second.error.toString().split("\n").slice(0, 3).join(" | "));

await sleep(3000);
await client.shutdown();
say(
  "done. Report: did the dialog close at 5 s? how many dialogs did you see in step 2? what result?",
);
