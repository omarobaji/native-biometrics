# native-biometrics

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

Both print `verified` or the result code with its message, cause and fix, and exit with `0` (verified), `1` (not verified: canceled, timed out, failed) or `2` (not available on this machine). `npx native-biometrics self-check` prints a diagnostic report without showing a prompt; `binary.native.packageIdentity` says whether the process has Windows package identity (`unpackaged`, `packaged (<family name>)`, or `not applicable` off Windows); `binary.binarySignature` says whether Windows verifies the binary's Authenticode signature (`status`: `signed`, `unsigned`, `invalid`, `unknown`; `signer` when signed; `reason` otherwise; today every published binary is `unsigned`). Both are informational: nothing in the library depends on them.

---

## Why this exists

Electron has `systemPreferences.promptTouchID()` on macOS, but **nothing for Windows Hello**. The usual replacement, NodeRT's `windows.security.credentials.ui`, is unmaintained (last release 2020), compiles with node-gyp on every install, needs the Visual C++ runtime DLLs, has no way to attach the prompt to your window, and can crash the process on unexpected errors. See [`docs/MIGRATING-FROM-NODERT.md`](docs/MIGRATING-FROM-NODERT.md).

WebAuthn in the renderer can reach Windows Hello too, but only as a passkey ceremony on an `https://` origin. Most Electron apps load from `file://` or a custom scheme and just need "is this still the owner of the machine?". See [`docs/NATIVE-BIOMETRICS-VS-WEBAUTHN.md`](docs/NATIVE-BIOMETRICS-VS-WEBAUTHN.md) for when to use which, and how they combine.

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

Today `verify()` is a **consent check**: the OS confirms the person at the machine is its owner, and your app gets a typed yes or no. That is the right tool for "unlock the app", "confirm this action" or "show the saved password", but it is a UI gate: code that can already modify your app (a patched JavaScript bundle, malware running as the user) can skip it. To protect the data itself, [**key-bound mode**](docs/KEY-BOUND-MODE.md) (`native-biometrics/experimental`, Windows only, not yet reviewed) releases an encryption key only after a successful prompt. Details: [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) and [SECURITY.md](SECURITY.md).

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
    // e.g. "not_configured": no Windows Hello PIN, or no Touch ID fingerprint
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

Starting a new Electron app? Copy a template: [`templates/electron-builder`](templates/electron-builder) (electron-builder, esbuild preload) or [`templates/electron-forge-vite`](templates/electron-forge-vite) (Electron Forge + Vite). Both unlock with `verify` owned by the window, fall back to a password form, and keep the binary outside the ASAR; CI packages each on Windows and runs `verify-package` on the output. More in [`examples/`](examples/).

## API at a glance

| Call | Returns | Throws? |
|---|---|---|
| `biometrics.isAvailable(options?)` | `{ available: true, platform, biometryType, biometricsOnly }` or `{ available: false, reason, error }`. `biometryType` is `"touch_id"`, `"windows_hello"`, or `"none"` when only the device password works right now; `options.allowDevicePassword` checks another policy | Only for invalid or locked options |
| `biometrics.verify(options)` | `{ ok: true }` or `{ ok: false, code, error }` | Only for invalid arguments (`invalid_argument`) |
| `createBiometrics(config)` | A client with its own isolation mode, logger and option layers ([Configuration](#configuration-one-policy-per-app)) | Only for invalid config |
| `client.options` | The resolved configuration for this platform, frozen; text the user sees shows only as `"<set>"` | — |
| `createUnlockSession({ client, graceMs, relockOnLock?, relockOnSuspend?, relockOnIdleMs?, powerEvents?, verifyOptions? })` | **Experimental.** A session with `unlock()`, `isUnlocked()`, `lock()`, `onLock(cb)`, `dispose()` ([Unlock sessions](#unlock-sessions-experimental)) | Only for invalid options |
| `client.shutdown()` | Stops the helper (isolation `"process"` or `"worker"`), e.g. before an auto-update | Never |
| `client.reload()` | Retries loading the native binary after a `native_load_failed` | Never |
| `selfCheck({ client? })` | Diagnostic report: platform, arch, binary path, load result, availability, isolation, resolved options | Never |
| `native-biometrics/nodert` | NodeRT drop-in: `UserConsentVerifier.checkAvailabilityAsync` / `requestVerificationAsync` (Node-style callbacks) and the two enums, with NodeRT's names and numbers; `createUserConsentVerifier({ window?, client? })` for a window-owned prompt. Outcomes NodeRT has no value for reach the callback as an `Error`. See [docs/MIGRATING-FROM-NODERT.md](docs/MIGRATING-FROM-NODERT.md) | Only for invalid arguments |
| `native-biometrics/testing` | `createMockBiometrics({ availability, next, delayMs, defaults, platforms, lock, onUnsupportedOption, platform })`: same client logic over a scripted driver, for your app's tests on any OS; `platform` lets a Linux CI check your Windows or macOS policy and wording. Touch ID answers have their own names (`user_fallback`, `system_cancel`, `lockout`, `no_fingerprints`, …); `client.calls` records each prompt's `allowDevicePassword` | Only for invalid arguments |
| `native-biometrics/electron` | `registerBiometricsIpc({ client, isTrustedSender, onVerified?, onFailed?, rendererOptions?, resolveOptions? })`, a safe main-process IPC handler. The renderer may pass only `rendererOptions` (default `reason`, `timeoutMs`); `resolveOptions(webContents, frame)` sets options per window. Aborts prompts when their window closes, the system suspends or the screen locks, and shuts the client down when the app quits (also ending prompts the main process started itself). `isWindowReadyForPrompt(win)` tells you whether an automatic prompt will be in front | Only for invalid config |
| `native-biometrics/electron/preload` | `exposeBiometrics({ key })` → `window[key]` with `isAvailable()`, `verify({ reason?, timeoutMs? })`, `cancel()` | — |
| `native-biometrics/experimental` | `createProtectedKeys({ namespace })` → `isAvailable()`, `create(id, options)`, `unlock(id, options)` (`{ ok: true, key }`: 32 bytes, released only after Windows Hello), `exists(id)`, `delete(id)`. Windows only, experimental: [docs/KEY-BOUND-MODE.md](docs/KEY-BOUND-MODE.md) | Only for invalid arguments |

`biometrics` is a default client created with `createBiometrics()`. Types exported: `VerifyResult`, `Availability`, `BiometryType`, `SubReason`, `ResultCode`, `BiometricError`, `BiometricsBridge`, and for configuration `Reason`, `VerifyDefaults`, `PlatformDefaults`, `LockableOption`, `ClientOptions`.

CLI: `npx native-biometrics self-check` prints the diagnostic report; `npx native-biometrics verify-package --platform win32 --arch arm64 <dir>` checks a packaged app contains the right binary outside the ASAR (see [docs/PACKAGING.md](docs/PACKAGING.md)); `npx native-biometrics verify` shows a real prompt, and `verify --electron` shows it attached to a window of your project's Electron (see [Try it first](#try-it-first)).

`isAvailable()` waits at most 10 s for the OS; after that it answers `{ available: false, reason: "timeout" }`.

**Electron preload:** sandboxed preloads (Electron's default) can only `require("electron")`, so bundle your preload script (esbuild, webpack, Vite). `examples/electron-unlock` shows a minimal esbuild setup.

`verify` options:

| Option | Default | Meaning |
|---|---|---|
| `reason` | required, here or in the client's `defaults` | Short text shown in the OS dialog: a string, or `{ default, macos?, windows? }` for different wording per platform. Each string at most `MAX_REASON_LENGTH` (250) characters, or `invalid_argument` is thrown: Windows never shortens it and a long text grows the dialog past small screens. macOS shows it as "*YourApp* is trying to *reason*." and adds the period, so write `macos` as a verb phrase without a final period ("unlock your vault"). Translate it. Never put secrets in it. |
| `window` | none | `BrowserWindow`, native handle `Buffer`, or `bigint` HWND. Owns the dialog on Windows. macOS places the dialog itself, centred on screen; the window is still restored and shown first by the Electron helper. |
| `timeoutMs` | none | Stop waiting after this many ms and resolve `timeout`. Windows keeps its dialog open until the user closes it (that answer is ignored), so prefer no timeout. See [docs/ERRORS.md](docs/ERRORS.md#windows-keeps-the-dialog-open). macOS closes its dialog. |
| `signal` | none | `AbortSignal`; aborting resolves `aborted` at once. Same caveat: the Windows dialog may stay until the user closes it; macOS closes it. |
| `ifWindowHidden` | `"restore"` | `"restore"`, `"fail"` (`window_unavailable`) or `"unowned"`. |
| `allowDevicePassword` | `true` | `false` asks for biometrics only. Windows Hello always offers the PIN, so there the client's `onUnsupportedOption` decides: `"fail"` (default) answers `unsupported_platform` without prompting. |
| `fallbackTitle`, `cancelTitle` | system titles | macOS button titles (`fallbackTitle: ""` hides "Use Password…"). Ignored on other platforms (logged at debug). |

Client config (`createBiometrics`):

| Option | Default | Meaning |
|---|---|---|
| `isolation` | `"none"` | `"none"`, `"worker"` (native code in a `worker_thread`: a load that hangs can't stall your main thread, but can keep the app from quitting) or `"process"` (a helper process: a native crash ends only the helper). See [ARCHITECTURE.md](ARCHITECTURE.md#7-isolation-modes). Does not apply to `native-biometrics/experimental`: protected keys always run in your app's process, so that the key never crosses a pipe. |
| `logger` | none | `{ debug, info, warn, error }`. Receives structured events. |
| `helperStartupTimeoutMs` | `5000` | Isolation `"process"` and `"worker"`: how long the helper may take to start (including loading the binary). |
| `defaults` | none | Any `verify` option except `window` and `signal`, applied to every call of this client. |
| `platforms` | none | `{ win32?, darwin?, linux? }`: the same options for one platform, applied after `defaults`. |
| `lock` | `[]` | Options a call may not change (`reason`, `allowDevicePassword`, `timeoutMs`, `ifWindowHidden`): a different value throws `invalid_argument`. |
| `onUnsupportedOption` | `"fail"` | What happens when the resolved options ask for something this OS cannot do (today `allowDevicePassword: false` on Windows): `"fail"` answers `unsupported_platform`, `"warn"` prompts anyway and logs `option.unsupported`. |

### Configuration: one policy per app

The app that installs the package decides its policy once, in `createBiometrics()`; individual calls adjust only what it leaves open, and through Electron IPC the renderer can pass only `reason` and `timeoutMs` (narrow it with `rendererOptions`, set options per window with `resolveOptions`). Each `verify()` and `isAvailable()` resolves its options in this order, a later layer winning unless the option is locked:

| # | Layer | Set by |
|---|---|---|
| 1 | Built-in defaults (`allowDevicePassword: true`, `ifWindowHidden: "restore"`, no timeout) | the package |
| 2 | `defaults` | your app, in `createBiometrics()` |
| 3 | `platforms.win32` / `platforms.darwin` / `platforms.linux` | your app |
| 4 | the `verify()` / `isAvailable()` call | the calling code |

```ts
import { createBiometrics } from "native-biometrics";

// A password manager: the OS prompt or the device password may unlock the vault,
// and no call site (or renderer bug) can change that policy.
export const vaultBiometrics = createBiometrics({
  defaults: {
    reason: { default: "Unlock your vault", macos: "unlock your vault" },
    allowDevicePassword: true,
  },
  platforms: { win32: { ifWindowHidden: "restore" } },
  lock: ["allowDevicePassword", "reason"],
});

const result = await vaultBiometrics.verify({ timeoutMs: 60_000 }); // reason and policy from the layers
console.log(vaultBiometrics.options); // { reason: "<set>", allowDevicePassword: true, lock: [...], ... }
```

There is no `package.json` field or environment variable for these options: bundled apps lose `package.json` lookups, several clients may need different policies, and a variable on a user's machine could weaken the check. The default `biometrics` client keeps the built-in defaults; create your own client to set a policy.

### Unlock sessions (experimental)

Prompting on every click is tiring. A session prompts while locked, stays unlocked for a grace period, and locks again on a lock screen, suspend or idle signal. **Experimental:** the shape may change in a minor release.

```ts
import { biometrics, createUnlockSession } from "native-biometrics";
import { electronPowerEvents } from "native-biometrics/electron";

const session = createUnlockSession({
  client: biometrics,
  graceMs: 120_000, // stay unlocked for two minutes
  relockOnIdleMs: 300_000, // optional: lock after five idle minutes
  powerEvents: electronPowerEvents(), // call after the app is ready
  verifyOptions: { reason: "Open your vault" },
});

session.onLock((why) => console.log("locked:", why)); // "grace_expired" | "lock_screen" | "suspend" | "idle" | "manual"
const result = await session.unlock(); // prompts only while locked; concurrent calls share one prompt
if (result.ok) console.log("show the secrets");
```

- `unlock()` returns the same `VerifyResult` as `verify()`; a failed prompt leaves the session locked. `isUnlocked()`, `lock()`, `onLock(cb)` and `dispose()` complete it.
- A lock, suspend or idle signal cancels an open prompt, and a success that arrives after it is reported as `aborted`: nothing is kept across a lock event.
- Signals come from `powerEvents`. `electronPowerEvents()` (from `native-biometrics/electron`) is built on Electron's `powerMonitor`; plain Node must pass its own, or only `graceMs` and `lock()` re-lock. A re-lock option whose signal is missing or fails to start throws, so a session never stays unlocked silently. Test with `createMockPowerEvents()` from `native-biometrics/testing`.
- Like the rest of the package this is a consent check, not a key ([What it protects](#what-it-protects-and-what-it-doesnt)): a session only remembers that the check passed.

### Logging

The `logger` receives structured events (`{ event: "prompt.end", code, durationMs, ... }`). By default it never receives the `reason` text, user names or file paths; a test (`test/unit/logging.test.ts`) fails if one of the events it exercises gains a field that is not on its list of documented fields. Events: `availability`, `prompt.start`, `prompt.end`, `prompt.unowned`, `prompt.long_reason` (length only), `prompt.late_reply`, `prompt.behind`, `prompt.owner_ignored`, `prompt.system_placed` (macOS, debug: a window was passed and the system placed the dialog), `option.unsupported` (an option this OS cannot honour, `onUnsupportedOption: "warn"`), `option.ignored` (a macOS-only option on another OS, debug), `helper.ready`, `helper.exit`, `helper.start_timeout`, `helper.spawn_failed`, `helper.bad_message`, `helper.error` (error text from inside the helper), `shutdown`, `reload`. Operating-system error text (`helper.spawn_failed.message`, `error.details.osMessage`) is passed through as the OS gave it.

Without a `logger`, nothing is written. To see the events on stderr while debugging, start the app with `NATIVE_BIOMETRICS_DEBUG=1` (exactly `1`); a `logger` you pass replaces that output.

## Result codes

`verified` (as `ok: true`) · `canceled` · `retries_exhausted` · `device_busy` · `not_configured` · `disabled_by_policy` · `device_not_present` · `unsupported_platform` · `timeout` · `aborted` · `already_in_progress` · `prompt_still_open` · `window_unavailable` · `key_not_found` · `key_already_exists` · `native_load_failed` · `helper_failed` · `unknown` · `invalid_argument` (thrown).

Each one, with cause, owner and recommended UX: [`docs/ERRORS.md`](docs/ERRORS.md). When one shows up in practice: [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md).

## Platforms

| | Windows 10/11 | macOS | Linux |
|---|---|---|---|
| Consent prompt | v1, Windows Hello | **beta**, Touch ID or the Mac password (`allowDevicePassword: false`: Touch ID only); macOS 11 or later | later (polkit / fprintd) |
| Dialog owned by your window | v1, Windows 11 (build 22000+); Windows 10 shows it unowned and logs `prompt.owner_ignored`. The owned dialog is modal, and if your app is in the background Windows opens it behind the active window (logs `prompt.behind`) | system places it, centred on screen; it shows your app's name and icon | — |
| Timeout / abort closes the dialog | no (the answer is ignored; `prompt_still_open` guards against a second dialog) | yes | — |
| [Secret tied to the prompt](docs/KEY-BOUND-MODE.md) | experimental (`native-biometrics/experimental`) | later, Keychain | later |
| CPU | x64, arm64, ia32 (32-bit) | one universal binary: x64 and arm64 | x64 (later) |

### Tested on

Verified on real hardware, one row per device and authenticator. Anything not listed is untested, not known to work. Add yours with the [device report form](https://github.com/omarobaji/native-biometrics/issues/new?template=device-report.yml); what to run is in [docs/device-testing/windows.md](docs/device-testing/windows.md).

| Device | Windows | CPU | Authenticator | Node / Electron | Report |
|---|---|---|---|---|---|
| Lenovo 83JC laptop (owner) | Windows 11, 10.0.26300 | x64 | PIN | Node 26.14.0 / Electron 45.6.1 | [run log, device A, 2026-12-07](docs/overnight/MANUAL-WINDOWS-CHECKLIST.md#run-log); key-bound mode KB1–KB3, 2026-12-11 |

### macOS notes

- **Name and icon in the dialog:** macOS shows the name and icon of the app that asks: your Electron app's bundle. A plain Node.js script shows `node` and a generic icon; the package can't change either (LocalAuthentication has no icon option).
- **Dialog in front:** macOS centres the Touch ID dialog on screen and brings it to the front with focus, even when the user has just switched to another app or a full-screen app is showing. No workaround is needed.
- **Button titles:** `fallbackTitle` and `cancelTitle` (at most 64 characters). `fallbackTitle: ""` hides the password button of a biometrics-only prompt.
- **What a cancel means:** `error.details.userFallback` is `true` when the user clicked the password button of a biometrics-only prompt (show your password field at once), and `error.details.canceledBy` is `"system"` when macOS ended the prompt rather than the user. Locking the screen does not end it: the dialog stays open and can be answered after unlocking.
- **Not set up:** `not_configured` with `details.subReason` (`no_fingerprints`, `no_password`); link users to `x-apple.systempreferences:com.apple.Touch-ID-Settings.extension`.
- **Signed apps:** sign and notarise as usual; your signing tool re-signs the binary with your Team ID. Packaging, universal builds and the hardened runtime: [docs/PACKAGING.md](docs/PACKAGING.md#macos). On Windows, make your packager sign our `.node` too: [config for electron-builder and Forge](docs/PACKAGING.md#signing-your-app-so-it-also-signs-our-binary).

```ts
// Test your app's Touch ID handling on any OS
import { createMockBiometrics } from "native-biometrics/testing";

const biometrics = createMockBiometrics({ platform: "darwin", next: "user_fallback" });
const result = await biometrics.verify({ reason: "unlock your vault", allowDevicePassword: false });
// result.code === "canceled", result.error.details.userFallback === true
```

## Documentation

- [PLAN.md](PLAN.md): the phased plan from foundations to v1.x, with milestones, risks and timeline
- [design/SCENARIOS.md](design/SCENARIOS.md): every scenario the package handles (Markdown version of the design canvas, plus static snapshots in `design/snapshots/`)
- [ARCHITECTURE.md](ARCHITECTURE.md): layers, loading, threading, isolation, error model, security model
- [SETUP.md](SETUP.md): local development setup, build, test, release
- [CONTRIBUTING.md](CONTRIBUTING.md): the project rules, including documentation duties
- [docs/API.md](docs/API.md): the generated API reference (TypeDoc) and how to build it
- [docs/ERRORS.md](docs/ERRORS.md): the error contract
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md): what each result code usually means in practice
- [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md): what `verify()` protects and what it does not, threat model
- [docs/KEY-BOUND-MODE.md](docs/KEY-BOUND-MODE.md): key-bound mode (experimental): the flow, the API, when the key is lost and how to keep a second way in
- [docs/PACKAGING.md](docs/PACKAGING.md): Electron packaging, ASAR, bundlers, cross-CPU builds
- [docs/RELEASING.md](docs/RELEASING.md): how a version is built, (signed,) published to npm, and rolled back
- [docs/MIGRATING-FROM-NODERT.md](docs/MIGRATING-FROM-NODERT.md)
- [docs/device-testing/windows.md](docs/device-testing/windows.md): manual checks on real Windows Hello hardware
- [docs/device-testing/macos.md](docs/device-testing/macos.md): manual checks on real Touch ID hardware
- [docs/platforms/macos.md](docs/platforms/macos.md): how the macOS backend talks to LocalAuthentication
- [docs/INTEGRATION-TESTING.md](docs/INTEGRATION-TESTING.md): the Test Bench plan, from manual sessions to automated integration tests

## Code signing policy

**Status:** the Windows `.node` binaries are **not code-signed** yet. The macOS binary is **ad-hoc signed** (no Developer ID): that is what macOS requires to load it, and apps that sign and notarise re-sign it with their own Team ID ([PACKAGING.md](docs/PACKAGING.md#macos)). The SignPath Foundation open-source program declined the first application (December 2026) because the project is too new to show public adoption; we plan to reapply once it has. This section will then say which release was the first signed one.

Until then, you can check that what you installed is what this repository built:

- **npm provenance:** every package is published from the release workflow with a signed provenance attestation. Run `npm audit signatures` in your project; npmjs.com also shows a provenance badge linking each version to its workflow run.
- **Build attestations:** real releases attest the three Windows `.node` files, the macOS `.node` file and every npm tarball (GitHub artifact attestations, signed in the release workflow). With a downloaded file: `gh attestation verify <file> --repo omarobaji/native-biometrics`. See [docs/PACKAGING.md](docs/PACKAGING.md#verifying-attestations).
- **Checksums:** each [GitHub release](https://github.com/omarobaji/native-biometrics/releases) attaches `SHA256SUMS` for the npm tarballs, plus a CycloneDX SBOM.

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
