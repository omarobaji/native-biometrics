// Electron main process: owns the vault, answers unlock requests from the renderer.

import path from "node:path";
import { app, BrowserWindow } from "electron";
import { createBiometrics, type IfWindowHidden } from "native-biometrics";
import { registerBiometricsIpc } from "native-biometrics/electron";
import { vault } from "./vault"; // your encrypted store; not part of this example

// Every package event goes to the terminal that started the app (prompt.start,
// prompt.end with the result code, ...). In a real app, send these to your
// log file; they never contain the reason text or any secret.
const write = (level: string) => (event: object) =>
  process.stderr.write(`[biometrics] ${level.padEnd(5)} ${JSON.stringify(event)}\n`);
// Device-test switches (docs/device-testing/windows.md §2). All optional; unset = normal app.
//   EXAMPLE_ISOLATION=process      run Windows Hello in the helper process (E12)
//   EXAMPLE_PROMPT_AFTER_MS=8000   main prompts by itself after N ms, like an auto-lock
//                                  timer; minimize or cover the window meanwhile (E2)
//   EXAMPLE_HIDDEN=1               start with the window hidden (E3; use with PROMPT_AFTER)
//   EXAMPLE_IF_HIDDEN=fail         ifWindowHidden for that prompt: restore | fail | unowned
//   EXAMPLE_PROMPT_AGAIN_MS=5000   after the main-process prompt ends, prompt once more
//                                  N ms later (with EXAMPLE_TIMEOUT_MS: a second prompt
//                                  while the first dialog is still open, checklist M17)
const env = process.env;
const biometrics = createBiometrics({
  // EXAMPLE_ISOLATION=process | worker | none (default)
  isolation:
    env["EXAMPLE_ISOLATION"] === "process" || env["EXAMPLE_ISOLATION"] === "worker"
      ? env["EXAMPLE_ISOLATION"]
      : "none",
  // One reason for every prompt. macOS shows "<App> is trying to <reason>." and
  // adds the period, so its wording is a lower-case verb phrase.
  defaults: { reason: { default: "Unlock your workspace", macos: "unlock your workspace" } },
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
    show: env["EXAMPLE_HIDDEN"] !== "1",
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

  const promptAfterMs = Number(env["EXAMPLE_PROMPT_AFTER_MS"]);
  if (promptAfterMs > 0) {
    setTimeout(() => void promptFromMain(), promptAfterMs);
  }
});

// What an auto-lock timer does: the main process asks, whatever state the window is in.
async function promptFromMain(round = 1) {
  const window = mainWindow;
  if (!window) return;
  const before = { minimized: window.isMinimized(), visible: window.isVisible() };
  const ifWindowHidden = (env["EXAMPLE_IF_HIDDEN"] ?? "restore") as IfWindowHidden;
  const timeoutMs =
    Number(env["EXAMPLE_TIMEOUT_MS"]) > 0 ? Number(env["EXAMPLE_TIMEOUT_MS"]) : undefined;
  const result = await biometrics.verify({
    window,
    ifWindowHidden,
    timeoutMs,
  });
  process.stderr.write(
    `[example] prompt from main #${round}: window before=${JSON.stringify(before)} ifWindowHidden=${ifWindowHidden} → ${
      result.ok ? "verified" : result.code
    }\n`,
  );
  if (!result.ok) process.stderr.write(`${result.error.toString()}\n`);
  const againMs = Number(env["EXAMPLE_PROMPT_AGAIN_MS"]);
  if (round === 1 && againMs > 0) setTimeout(() => void promptFromMain(2), againMs);
}

// Quitting with a prompt open: registerBiometricsIpc aborts it and shuts the
// client down on "will-quit" (prompts from promptFromMain included). Windows
// keeps its dialog on screen anyway until the user closes it (decision 0018).
app.on("window-all-closed", () => app.quit());
