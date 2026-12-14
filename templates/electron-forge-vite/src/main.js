// Main process. It owns the unlock decision: the renderer can only ask, and the Windows Hello
// prompt is owned by the window that asked, so it opens in front of your app.
import path from "node:path";
import { app, BrowserWindow } from "electron";
import { createBiometrics } from "native-biometrics";
import { registerBiometricsIpc } from "native-biometrics/electron";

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
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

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
