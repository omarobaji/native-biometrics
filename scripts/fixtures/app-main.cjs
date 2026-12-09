"use strict";
// Main process of the packaged fixture apps (backlog EL1). Not an example: it only proves that the
// packaged app can load native-biometrics. `--self-check <file>` writes the self-check report there
// and exits, because a packaged GUI exe on Windows has no console to print to.
const { app } = require("electron");
const { writeFileSync } = require("node:fs");
const { selfCheck } = require("native-biometrics");

const flag = process.argv.indexOf("--self-check");
const out = flag === -1 ? undefined : process.argv[flag + 1];

app.whenReady().then(async () => {
  let code = 0;
  try {
    const report = await selfCheck();
    if (out !== undefined) writeFileSync(out, JSON.stringify(report, null, 2));
  } catch (error) {
    code = 3;
    if (out !== undefined) writeFileSync(out, JSON.stringify({ crash: String(error) }));
  }
  app.exit(code);
});
