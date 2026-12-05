// Electron main process: owns the vault, answers unlock requests from the renderer.

import path from "node:path";
import { app, BrowserWindow } from "electron";
import { createBiometrics } from "native-biometrics";
import { registerBiometricsIpc } from "native-biometrics/electron";
import { vault } from "./vault"; // your encrypted store; not part of this example

// Every package event goes to the terminal that started the app (prompt.start,
// prompt.end with the result code, ...). In a real app, send these to your
// log file; they never contain the reason text or any secret.
const write = (level: string) => (event: object) =>
  process.stderr.write(`[biometrics] ${level.padEnd(5)} ${JSON.stringify(event)}\n`);
const biometrics = createBiometrics({
  logger: {
    debug: write("debug"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
  },
});

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 480,
    height: 640,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
    },
  });
  // dist/main.js → ../index.html
  // Optional prompt timeout for testing, e.g. `$env:EXAMPLE_TIMEOUT_MS=5000`.
  const timeoutMs = process.env["EXAMPLE_TIMEOUT_MS"];
  void mainWindow.loadFile(path.join(__dirname, "..", "index.html"), {
    query: timeoutMs ? { timeoutMs } : {},
  });
}

app.whenReady().then(() => {
  createWindow();

  // One safe IPC entry point for the renderer.
  // - Only accepts calls from webContents we trust.
  // - Uses the calling window as the owner of the Windows Hello dialog.
  // - Runs onVerified in the main process, so the renderer never gets the vault key.
  registerBiometricsIpc({
    client: biometrics,
    isTrustedSender: (webContents) => webContents === mainWindow?.webContents,
    onVerified: async () => {
      await vault.unlockWithDeviceKey();
    },
  });
});

// A prompt open while the user quits is cancelled and resolves "aborted".
// Nothing else to do here: the package cleans up on "before-quit".
app.on("window-all-closed", () => app.quit());
