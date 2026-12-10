// Electron main process: stores a demo secret, then reveals it only after verify() succeeds.
// Run it with `npm start` on a Windows or macOS machine; the window is the owner of the prompt.

import path from "node:path";
import { app, BrowserWindow, safeStorage } from "electron";
import { createBiometrics } from "native-biometrics";
import { createVault } from "./vault";

const biometrics = createBiometrics({
  defaults: { reason: { default: "Show your saved secret", macos: "show your saved secret" } },
});

const vault = createVault({
  safeStorage,
  verify: (options) => biometrics.verify(options),
  file: path.join(app.getPath("userData"), "secret.bin"),
});

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 480, height: 320 });
  await window.loadURL("data:text/html,<h3>Waiting for the unlock prompt…</h3>");

  const stored = await vault.store("demo secret: not a real credential");
  if (!stored.ok) {
    process.stderr.write("safeStorage encryption is not available on this machine.\n");
    app.quit();
    return;
  }

  const revealed = await vault.reveal({ window });
  if (revealed.ok) {
    // A real app would use the secret here and never print it.
    process.stderr.write(`[vault] secret revealed (${revealed.secret.length} characters)\n`);
  } else if (revealed.reason === "not_verified") {
    // Every non-verified outcome is a result with a code, never an exception.
    process.stderr.write(`${revealed.result.error.toString()}\n`);
  } else {
    process.stderr.write(`[vault] ${revealed.reason}\n`);
  }
  app.quit();
});
