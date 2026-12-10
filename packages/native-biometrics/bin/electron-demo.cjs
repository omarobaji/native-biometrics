"use strict";
// Run by the app's own Electron for `npx native-biometrics verify --electron`:
// opens a small window, shows the prompt owned by that window, prints the
// result and exits with the same codes as `verify` (0 verified, 1 refused,
// 2 not available). Not part of the API.
const { app, BrowserWindow } = require("electron");
const { createBiometrics } = require("../dist/index.cjs");

const args = process.argv.slice(2);
function arg(name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

// macOS shows "<app> is trying to <reason>", so the default reads as an action.
const reason = arg("--reason") ?? "run the native-biometrics demo";
const timeout = arg("--timeout");

function page(text) {
  const safe = text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><title>native-biometrics demo</title>` +
      `<body style="font:15px system-ui;margin:24px"><h3>native-biometrics</h3><p>${safe}</p></body>`,
  )}`;
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 480,
    height: 240,
    title: "native-biometrics demo",
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, javascript: false },
  });
  await window.loadURL(page("The prompt opens attached to this window."));

  const client = createBiometrics({
    logger: {
      debug: () => {},
      info: (e) => process.stderr.write(`info  ${JSON.stringify(e)}\n`),
      warn: (e) => process.stderr.write(`warn  ${JSON.stringify(e)}\n`),
      error: (e) => process.stderr.write(`error ${JSON.stringify(e)}\n`),
    },
  });
  let code = 2;
  let text;
  try {
    const availability = await client.isAvailable();
    if (!availability.available) {
      text = availability.error.toString();
    } else {
      const result = await client.verify({
        reason,
        window,
        ...(timeout === undefined ? {} : { timeoutMs: Number(timeout) }),
      });
      text = result.ok ? "verified" : result.error.toString();
      code = result.ok ? 0 : 1;
    }
  } catch (error) {
    text = `unexpected error: ${String(error)}`;
  }
  process.stdout.write(`${text}\n`);
  await window.loadURL(page(text)).catch(() => {});
  await client.shutdown();
  setTimeout(() => app.exit(code), 1500);
});
