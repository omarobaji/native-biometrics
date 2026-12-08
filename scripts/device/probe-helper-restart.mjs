#!/usr/bin/env node
// Device probe for MANUAL-WINDOWS-CHECKLIST M18 (backlog RC10): after the helper
// process is killed mid-prompt, Windows keeps its dialog (decision 0018). Does a
// fresh helper then answer `prompt_still_open`, or stack a second dialog?
// Windows only. Needs the built TypeScript package and a binary in npm/<platform>/.
//
//   npm run build:ts
//   node scripts/device/probe-helper-restart.mjs
//
// Do not touch any Windows Hello dialog until the script says so.
import { execFileSync } from "node:child_process";
import { createBiometrics } from "../../packages/native-biometrics/dist/index.mjs";

const t0 = Date.now();
const stamp = () => `${String(Date.now() - t0).padStart(6)} ms`;
const log = (level) => (e) =>
  process.stderr.write(`${stamp()} ${level.padEnd(5)} ${JSON.stringify(e)}\n`);
const say = (text) => process.stderr.write(`${stamp()} >>>   ${text}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (process.platform !== "win32") {
  say("Windows only.");
  process.exit(2);
}

/** Kills this script's child processes except the PowerShell running the command: that leaves the helper. */
function killHelper() {
  const command = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }`;
  const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", command], {
    encoding: "utf8",
  });
  return out.trim().split(/\s+/).filter(Boolean);
}

const client = createBiometrics({
  isolation: "process",
  logger: { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") },
});

say("STEP 1: prompt through the helper process. Do NOT touch the dialog.");
const first = client.verify({ reason: "Probe M18 step 1: do not touch" });
await sleep(5000);
const killed = killHelper();
say(`killed helper process(es): ${killed.join(", ") || "none found"}`);
const firstResult = await first;
say(`step 1 result: ${firstResult.ok ? "verified" : firstResult.code}`);
if (!firstResult.ok) say(firstResult.error.toString().split("\n").slice(0, 2).join(" | "));

say("The step-1 dialog should still be on screen (orphaned). Still don't touch it.");
await sleep(4000);

say("STEP 2: new prompt; a fresh helper starts. Count the Windows Hello dialogs now.");
const second = await client.verify({ reason: "Probe M18 step 2", timeoutMs: 20_000 });
say(`step 2 result: ${second.ok ? "verified" : second.code}`);

await client.shutdown();
say(
  "Done. Close any dialog left with Cancel. Report: step 1 result, step 2 result, and whether a second dialog appeared.",
);
