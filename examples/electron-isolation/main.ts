// Electron main process with native code fully isolated in a helper process.
import { app, BrowserWindow, Menu } from "electron";
import log from "electron-log/main";
import { autoUpdater } from "electron-updater";
import { createBiometrics, selfCheck } from "native-biometrics";
import { registerBiometricsIpc } from "native-biometrics/electron";
import { vault } from "./vault";

// One client for the whole app. The helper starts on first use, not at launch.
const biometrics = createBiometrics({
  isolation: "process",
  helperStartupTimeoutMs: 5_000,
  logger: {
    debug: (event) => log.debug("[biometrics]", event),
    info: (event) => log.info("[biometrics]", event),
    warn: (event) => log.warn("[biometrics]", event),
    error: (event) => log.error("[biometrics]", event),
  },
});

let mainWindow: BrowserWindow | null = null;

app.whenReady().then(() => {
  mainWindow = new BrowserWindow({
    /* ...same as electron-unlock... */
  });

  registerBiometricsIpc({
    client: biometrics,
    isTrustedSender: (wc) => wc === mainWindow?.webContents,
    onVerified: () => vault.unlockWithDeviceKey(),
    // Every non-ok result is logged in full; the renderer only gets the code.
    onFailed: (result) => log.warn(result.error.toString()),
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Help",
        submenu: [
          {
            label: "Diagnostics",
            click: async () =>
              log.info("[biometrics] self-check", await selfCheck({ client: biometrics })),
          },
        ],
      },
    ]),
  );

  autoUpdater.checkForUpdatesAndNotify().catch((error: unknown) => log.warn("[updater]", error));
});

// Windows locks a loaded .node file. Stop the helper before the installer replaces files.
autoUpdater.on("update-downloaded", async () => {
  await biometrics.shutdown();
  autoUpdater.quitAndInstall();
});
