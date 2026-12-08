# native-biometrics

> **Status: `0.1.0-beta.1` pre-release, Windows only.** Install with `npm install native-biometrics`. Tested on real Windows 11 x64 hardware with a PIN; Windows 10, arm64 devices and fingerprint/face readers are not yet verified ([docs/device-testing/windows.md](docs/device-testing/windows.md)). The binaries are not code-signed yet (see [Code signing policy](#code-signing-policy)). Changes: [CHANGELOG.md](CHANGELOG.md).

Biometric and device-owner verification for Node.js and Electron apps: **Windows Hello** and **Touch ID** behind one small, typed API.

- **No node-gyp, ever.** Prebuilt binaries for each platform; nothing compiles on your machine or in CI.
- **No Visual C++ runtime needed.** The Windows binary links the C runtime statically, so it runs on a clean machine.
- **Never freezes or crashes your app.** Loading is lazy and guarded, every call is async and can be aborted, and an optional helper process isolates the native code completely.
- **Every outcome has a name.** Expected outcomes (canceled, not set up, locked out…) come back as typed results with a clear message, cause and fix, never as a crash.
- **The prompt belongs to your window.** On Windows, the Windows Hello dialog is attached to the window you pass, not floating somewhere behind it.

> **Coming from NodeRT** (`@nodert-win10-*/windows.security.credentials.ui`)? Most apps change one call: [docs/MIGRATING-FROM-NODERT.md](docs/MIGRATING-FROM-NODERT.md).

## Try it first

See a real Windows Hello prompt on your machine before writing any code:

| Command | Run it from | What you see |
|---|---|---|
| `npx native-biometrics verify` | Any terminal (Node 22+) | A Windows Hello prompt that belongs to no window, because a terminal has none, so Windows may open it behind other windows. Shows that the binary loads on your machine and Windows Hello answers. |
| `npx native-biometrics verify --electron` | Your Electron project's folder | A small window started with **your project's own Electron** (nothing extra is downloaded), with the prompt attached to it, exactly as your app gets it with `verify({ window })`. Attached prompts need Windows 11; on Windows 10 it falls back to the terminal behaviour. |

Both print `verified` or the result code with its message, cause and fix, and exit with `0` (verified), `1` (not verified: canceled, timed out, failed) or `2` (not available on this machine). `npx native-biometrics self-check` prints a diagnostic report without showing a prompt.

---

## Why this exists

Electron has `systemPreferences.promptTouchID()` on macOS, but **nothing for Windows Hello**. The usual replacement, NodeRT's `windows.security.credentials.ui`, is unmaintained (last release 2020), compiles with node-gyp on every install, needs the Visual C++ runtime DLLs, has no way to attach the prompt to your window, and can crash the process on unexpected errors. See [`docs/MIGRATING-FROM-NODERT.md`](docs/MIGRATING-FROM-NODERT.md).

WebAuthn in the renderer can reach Windows Hello too, but only as a passkey ceremony on an `https://` origin. Most Electron apps load from `file://` or a custom scheme and just need "is this still the owner of the machine?".

| | native-biometrics | NodeRT `windows.security.credentials.ui` | WebAuthn in the renderer |
|---|---|---|---|
| Install | Prebuilt per CPU, no install scripts | node-gyp build on every install | Built in |
| Visual C++ runtime on the user's machine | Not needed (static) | Needed | Not needed |
| Dialog attached to your window | Yes (Windows 11) | No | Browser-managed |
| Unexpected native errors | Typed result; optional helper process isolates crashes | Can terminate the process | Rejected promise |
| Works from `file://` / custom schemes | Yes | Yes | No, needs a secure origin |
| One binary across Node and Electron versions | Yes (Node-API) | No, rebuild per Electron version | n/a |
| Maintained | Yes | Last release 2020 | n/a |

### What it protects, and what it doesn't

Today `verify()` is a **consent check**: the OS confirms the person at the machine is its owner, and your app gets a typed yes or no. That is the right tool for "unlock the app", "confirm this action" or "show the saved password", but it is a UI gate: code that can already modify your app (a patched JavaScript bundle, malware running as the user) can skip it. Releasing a secret only after a successful prompt (a TPM-backed key on Windows, the Keychain on macOS) is the planned **key-bound mode** (v1.x). Details: [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) and [SECURITY.md](SECURITY.md).

## Quick start

```bash
npm install native-biometrics@next
```

```ts
// main.ts — Electron main process: unlock the local vault
import { app, BrowserWindow, ipcMain } from "electron";
import { biometrics } from "native-biometrics";

ipcMain.handle("vault:unlock-with-biometrics", async (event) => {
  const availability = await biometrics.isAvailable();
  if (!availability.available) {
    // e.g. "not_configured": user never set up a Windows Hello PIN
    return { method: "password", reason: availability.reason };
  }

  const result = await biometrics.verify({
    reason: "Unlock your workspace",
    window: BrowserWindow.fromWebContents(event.sender) ?? undefined,
  });

  if (result.ok) return { method: "biometrics", unlocked: await vault.unlockWithDeviceKey() };

  console.warn(result.error.toString()); // what happened, why, how to fix, details
  return { method: "password", reason: result.code };
});
```

More in [`examples/`](examples/).

## API at a glance

| Call | Returns | Throws? |
|---|---|---|
| `biometrics.isAvailable()` | `{ available: true, platform }` or `{ available: false, reason, error }` | Never |
| `biometrics.verify(options)` | `{ ok: true }` or `{ ok: false, code, error }` | Only for invalid arguments (`invalid_argument`) |
| `createBiometrics(config)` | A client with its own isolation mode and logger | Only for invalid config |
| `client.shutdown()` | Stops the helper process (isolation `"process"`), e.g. before an auto-update | Never |
| `client.reload()` | Retries loading the native binary after a `native_load_failed` | Never |
| `selfCheck({ client? })` | Diagnostic report: platform, arch, binary path, load result, availability, isolation | Never |
| `native-biometrics/testing` | `createMockBiometrics({ availability, next, delayMs })`: same client logic over a scripted driver, for your app's tests on any OS | Only for invalid arguments |
| `native-biometrics/electron` | `registerBiometricsIpc({ client, isTrustedSender, onVerified?, onFailed? })`, a safe main-process IPC handler. Aborts prompts when their window closes, the system suspends or the screen locks, and shuts the client down when the app quits (also ending prompts the main process started itself). `isWindowReadyForPrompt(win)` tells you whether an automatic prompt will be in front | Only for invalid config |
| `native-biometrics/electron/preload` | `exposeBiometrics({ key })` → `window[key]` with `isAvailable()`, `verify({ reason, timeoutMs? })`, `cancel()` | — |

`biometrics` is a default client created with `createBiometrics()`. Types exported: `VerifyResult`, `Availability`, `ResultCode`, `BiometricError`, `BiometricsBridge`.

CLI: `npx native-biometrics self-check` prints the diagnostic report; `npx native-biometrics verify-package --platform win32 --arch arm64 <dir>` checks a packaged app contains the right binary outside the ASAR (see [docs/PACKAGING.md](docs/PACKAGING.md)); `npx native-biometrics verify` shows a real prompt, and `verify --electron` shows it attached to a window of your project's Electron (see [Try it first](#try-it-first)).

`isAvailable()` waits at most 10 s for the OS; after that it answers `{ available: false, reason: "timeout" }`.

**Electron preload:** sandboxed preloads (Electron's default) can only `require("electron")`, so bundle your preload script (esbuild, webpack, Vite). `examples/electron-unlock` shows a minimal esbuild setup.

`verify` options:

| Option | Default | Meaning |
|---|---|---|
| `reason` | required | Short text shown in the OS dialog, at most `MAX_REASON_LENGTH` (250) characters, or `invalid_argument` is thrown: Windows never shortens it and a long text grows the dialog past small screens. Translate it. Never put secrets in it. |
| `window` | none | `BrowserWindow`, native handle `Buffer`, or `bigint` HWND. Owns the dialog on Windows. |
| `timeoutMs` | none | Stop waiting after this many ms and resolve `timeout`. Windows keeps its dialog open until the user closes it (that answer is ignored), so prefer no timeout. See [docs/ERRORS.md](docs/ERRORS.md#windows-keeps-the-dialog-open). |
| `signal` | none | `AbortSignal`; aborting resolves `aborted` at once. Same caveat: the Windows dialog may stay until the user closes it. |
| `ifWindowHidden` | `"restore"` | `"restore"`, `"fail"` (`window_unavailable`) or `"unowned"`. |
| `focusAssist` | `false` | Windows only. Opt-in workaround for the dialog opening behind other windows (v0.2; accepted and logged as unavailable until then). |

Client config (`createBiometrics`):

| Option | Default | Meaning |
|---|---|---|
| `isolation` | `"none"` | `"none"` or `"process"` (`"worker"` arrives in v0.2 and throws `invalid_argument` until then). See [ARCHITECTURE.md](ARCHITECTURE.md#7-isolation-modes). |
| `logger` | none | `{ debug, info, warn, error }`. Receives structured events. |
| `helperStartupTimeoutMs` | `5000` | Isolation `"process"` only: how long the helper may take to start. |

### Logging

The `logger` receives structured events (`{ event: "prompt.end", code, durationMs, ... }`). By default it never receives the `reason` text, user names or file paths; a test (`test/unit/logging.test.ts`) fails if one of the events it exercises gains a field that is not on its list of documented fields. Events: `availability`, `prompt.start`, `prompt.end`, `prompt.unowned`, `prompt.long_reason` (length only), `prompt.late_reply`, `prompt.behind`, `prompt.owner_ignored`, `focus_assist.unavailable`, `helper.ready`, `helper.exit`, `helper.start_timeout`, `helper.spawn_failed`, `helper.bad_message`, `helper.error` (error text from inside the helper), `shutdown`, `reload`. Operating-system error text (`helper.spawn_failed.message`, `error.details.osMessage`) is passed through as the OS gave it.

Without a `logger`, nothing is written. To see the events on stderr while debugging, start the app with `NATIVE_BIOMETRICS_DEBUG=1` (exactly `1`); a `logger` you pass replaces that output.

## Result codes

`verified` (as `ok: true`) · `canceled` · `retries_exhausted` · `device_busy` · `not_configured` · `disabled_by_policy` · `device_not_present` · `unsupported_platform` · `timeout` · `aborted` · `already_in_progress` · `prompt_still_open` · `window_unavailable` · `native_load_failed` · `helper_failed` · `unknown` · `invalid_argument` (thrown).

Each one, with cause, owner and recommended UX: [`docs/ERRORS.md`](docs/ERRORS.md). When one shows up in practice: [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md).

## Platforms

| | Windows 10/11 | macOS | Linux |
|---|---|---|---|
| Consent prompt | v1, Windows Hello | v1, Touch ID / password | later (polkit / fprintd) |
| Dialog owned by your window | v1, Windows 11 (build 22000+); Windows 10 shows it unowned and logs `prompt.owner_ignored`. The owned dialog is modal, and if your app is in the background Windows opens it behind the active window (logs `prompt.behind`) | system places it | — |
| Secret tied to the biometric | v1.x, TPM-backed key | v1.x, Keychain | later |
| CPU | x64, arm64, ia32 (32-bit) | x64, arm64 | x64 (later) |

## Documentation

- [PLAN.md](PLAN.md): the phased plan from foundations to v1.x, with milestones, risks and timeline
- [design/SCENARIOS.md](design/SCENARIOS.md): every scenario the package handles (Markdown version of the design canvas, plus static snapshots in `design/snapshots/`)
- [ARCHITECTURE.md](ARCHITECTURE.md): layers, loading, threading, isolation, error model, security model
- [SETUP.md](SETUP.md): local development setup, build, test, release
- [CONTRIBUTING.md](CONTRIBUTING.md): the project rules, including documentation duties
- [docs/ERRORS.md](docs/ERRORS.md): the error contract
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md): what each result code usually means in practice
- [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md): what `verify()` protects and what it does not, threat model
- [docs/PACKAGING.md](docs/PACKAGING.md): Electron packaging, ASAR, bundlers, cross-CPU builds
- [docs/RELEASING.md](docs/RELEASING.md): how a version is built, (signed,) published to npm, and rolled back
- [docs/MIGRATING-FROM-NODERT.md](docs/MIGRATING-FROM-NODERT.md)
- [docs/device-testing/windows.md](docs/device-testing/windows.md): manual checks on real Windows Hello hardware
- [docs/INTEGRATION-TESTING.md](docs/INTEGRATION-TESTING.md): the Test Bench plan, from manual sessions to automated integration tests

## Code signing policy

**Status:** the `.node` binaries are **not code-signed** yet. The SignPath Foundation open-source program declined the first application (December 2026) because the project is too new to show public adoption; we plan to reapply once it has. This section will then say which release was the first signed one.

Until then, you can check that what you installed is what this repository built:

- **npm provenance:** every package is published from the release workflow with a signed provenance attestation. Run `npm audit signatures` in your project; npmjs.com also shows a provenance badge linking each version to its workflow run.
- **Checksums:** each [GitHub release](https://github.com/omarobaji/native-biometrics/releases) attaches `SHA256SUMS` for the four npm tarballs, plus a CycloneDX SBOM.

If the project is accepted later: free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org), under these rules:

- **What is signed:** only the three native binaries this repository builds, `native-biometrics.win32-{x64,arm64,ia32}-msvc.node`, published in the `@native-biometrics/binding-win32-*` npm packages. Nothing from other projects is signed under this certificate.
- **How they are built:** by the `Binaries` and release workflows in [`.github/workflows/`](.github/workflows), only on GitHub-hosted runners, from a commit on `main` or a `v*` tag. Each binary carries its product name (`native-biometrics`) and the package version in its Windows version resource, and CI fails if either is missing or differs.
- **Approval:** every signing request is approved by hand by an approver below, after checking that it comes from the release workflow run for the matching tag.

| Role | Members |
|---|---|
| Committers and reviewers | [@omarobaji](https://github.com/omarobaji) |
| Approvers | [@omarobaji](https://github.com/omarobaji) |

All members use multi-factor authentication on GitHub, and will on SignPath.

**Privacy:** this program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it. The package makes no network requests at all; Windows Hello runs locally on the user's machine.

## License

MIT. See [LICENSE](LICENSE).
