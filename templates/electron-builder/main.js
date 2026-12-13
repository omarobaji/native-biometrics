// Main process. It owns the unlock decision: the renderer can only ask, and the Windows Hello
// prompt is owned by the window that asked, so it opens in front of your app.
const path = require("node:path");
const { app, BrowserWindow } = require("electron");
const { createBiometrics } = require("native-biometrics");
const { registerBiometricsIpc } = require("native-biometrics/electron");

const biometrics = createBiometrics({
  defaults: {
    reason: { default: "Unlock Biometrics Starter", macos: "unlock Biometrics Starter" },
  },
});

let mainWindow = null;

app.whenReady().then(() => {
  mainWindow = new BrowserWindow({
    width: 480,
    height: 520,
    webPreferences: {
      preload: path.join(__dirname, "dist", "preload.js"),
      contextIsolation: true,
      sandbox: true,
    },
  });
  void mainWindow.loadFile(path.join(__dirname, "index.html"));

  registerBiometricsIpc({
    client: biometrics,
    // Only your own window may ask for a prompt.
    isTrustedSender: (webContents) => webContents === mainWindow?.webContents,
    // Runs in the main process after a successful prompt. Open your vault or session here;
    // never send a secret to the renderer.
    onVerified: async () => {},
  });
});

app.on("window-all-closed", () => app.quit());
