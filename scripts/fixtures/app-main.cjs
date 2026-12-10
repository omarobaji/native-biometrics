"use strict";
// Main process of the packaged fixture apps (backlog EL1). Not an example: it only proves that the
// packaged app can load native-biometrics. `--self-check <file>` writes the self-check report there
// and exits, because a packaged GUI exe on Windows has no console to print to.
const { app } = require("electron");
const { writeFileSync } = require("node:fs");
const { createBiometrics, selfCheck } = require("native-biometrics");

const flag = process.argv.indexOf("--self-check");
const out = flag === -1 ? undefined : process.argv[flag + 1];

app.whenReady().then(async () => {
  let code = 0;
  try {
    const report = await selfCheck();
    // The isolation modes start dist/helper.cjs, which is inside app.asar here: each must load the
    // binary from there and answer a prompt (the mock binding always verifies).
    report.isolations = {};
    for (const isolation of ["process", "worker"]) {
      const client = createBiometrics({ isolation, helperStartupTimeoutMs: 30_000 });
      const { binary } = await selfCheck({ client });
      const result = await client.verify({ reason: "packaged fixture", timeoutMs: 30_000 });
      await client.shutdown();
      report.isolations[isolation] = { binary, verify: result.ok ? "verified" : result.code };
    }
    if (out !== undefined) writeFileSync(out, JSON.stringify(report, null, 2));
  } catch (error) {
    code = 3;
    if (out !== undefined) writeFileSync(out, JSON.stringify({ crash: String(error) }));
  }
  app.exit(code);
});
