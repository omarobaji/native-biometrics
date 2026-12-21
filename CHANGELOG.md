# Changelog

All notable changes to `native-biometrics` and its `@native-biometrics/binding-*` packages, which always share one version. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org/). Pre-releases are published on the npm dist-tag `next` only.

## Unreleased

### Removed

- **`focusAssist`** (breaking). The option never did anything: it was accepted and logged as unavailable. Remove it from `verify()` calls, `defaults`, `platforms` and `lock`: it now throws `invalid_argument`, like any unknown option.

### Fixed

- **Isolation `"process"` and `"worker"`, canceled prompts:** a timeout or abort while the helper was still starting was ignored, so the dialog opened after the call had already answered. No dialog opens now.
- **Isolation, `shutdown()`:** shutting down while the helper was starting left that start's timer running, and it could leave a second helper process behind. Calls waiting for the helper are now answered at once.
- **Isolation, restart limit:** helpers stopped by `shutdown()` no longer count towards the crash limit, so an app that shuts down after each unlock no longer gets `helper_failed`.
- **Electron bridge:** each prompt added listeners to its window and `webContents` that were never removed. They are now added once.
- **Windows:** a panic in the native worker thread answers with an error instead of stopping later prompts.

## 0.2.0-beta.1 — 2026-12-10

Results from the first run of the package on a real Mac (2026-12-10, [docs/device-testing/macos.md](docs/device-testing/macos.md#package-checks-2026-12-10)).

### Fixed

- **macOS, screen lock:** `canceledBy: "system"` was documented as "the screen locked". A screen lock does not end the prompt: the Touch ID dialog stays open and is answered after unlocking (S7.1). `why`, ERRORS.md, TROUBLESHOOTING.md, the README and the type docs are corrected. The Electron bridge still aborts prompts on `lock-screen`, by design.
- **Packaged Electron apps:** a binary correctly unpacked to `app.asar.unpacked` could still fail with `native_load_failed` / `binary_in_asar`, because Electron reports its path inside `app.asar`. The loader now finds it.
- **README on npm:** its relative links pointed at files that do not exist there. They now link to GitHub.
- **CLI default reason:** `npx native-biometrics verify` showed "Node is trying to native-biometrics device test." Its default reason is now "run a native-biometrics device test" (and "run the native-biometrics demo" for `verify --electron`).

### Changed

- **Docs:** the Touch ID dialog comes to the front with focus even when the app is in the background or a full-screen app is showing (S4.1, S4.2), so macOS needs no `focusAssist` (MAC-049 closed with no change). An x86_64 Node under Rosetta loads the universal binary and prompts as native (S8).

## 0.2.0-beta.0 — 2026-12-08

Pre-release on `next`: macOS (beta), option layers and worker isolation. Install with `npm install native-biometrics@next`.

### Added

- **macOS: Touch ID consent prompt** (beta) through Apple's LocalAuthentication: Touch ID or the Mac password by default, Touch ID only with `allowDevicePassword: false`. One universal binary for both Mac CPUs (`@native-biometrics/binding-darwin-universal`, macOS 11 or later, ad-hoc signed). Timeout and abort close the macOS dialog. `fallbackTitle` / `cancelTitle` set the button titles; `fallbackTitle: ""` hides "Use Password…". See the README's macOS notes and [docs/platforms/macos.md](docs/platforms/macos.md).
- **macOS answers in detail:** `error.details.userFallback` (the password button of a biometrics-only prompt), `canceledBy: "system"` (macOS ended the prompt), `lockedOut`, `subReason` (`no_fingerprints`, `no_password`, `keyboard_not_paired`, `keyboard_disconnected`, `no_ui`), `osCode` and `osDomain`. `why` and `fix` use macOS wording on a Mac, including the Touch ID settings link.
- **`isAvailable()` says which biometric:** `biometryType` (`"touch_id"`, `"windows_hello"`, or `"none"` when only the device password works right now) and `biometricsOnly`. The Electron bridge passes `biometryType` to the renderer for button labels.
- **Option layers** (decision 0022): `createBiometrics({ defaults, platforms, lock, onUnsupportedOption })`, `reason` per platform (`{ default, macos?, windows? }`), `isAvailable({ allowDevicePassword })`, `client.options`, and `registerBiometricsIpc({ rendererOptions, resolveOptions })`.
- **`isolation: "worker"`:** the native code runs in a `worker_thread`; a binary load that hangs answers `helper_failed` / `start_timeout` instead of stalling the main thread.
- **Testing:** `createMockBiometrics({ platform: "darwin", next: "user_fallback" })` and the other Touch ID names (`system_cancel`, `lockout`, `no_fingerprints`, `no_password`, `keyboard_not_paired`, `not_interactive`); `client.calls` records each prompt's `allowDevicePassword`.
- **`self-check`** reports `runtime.osVersion` (e.g. "macOS 27 (Darwin 26.0.0)") and `availability.biometryType`.
- **`verify-package --platform darwin`** finds the binary inside a packaged `.app`.

### Changed

- `native_load_failed` gains `loadReason: "signature_rejected"` (macOS library validation refused the binary: sign the app so nested code gets your Team ID). `load_blocked` now says "The OS refused…" instead of "Windows refused…".
- `isAvailable()` can answer `reason: "retries_exhausted"` (macOS, biometrics only, Touch ID locked).
- `helper_failed` messages say "helper" instead of "helper process", and `details.isolation` is `"worker"` in worker mode.
- Electron helper: `isTrustedSender(webContents, senderFrame)` gets the sending frame and must return exactly `true`; a throwing `onVerified` fails closed.
- **Smaller package:** source maps are no longer published (they embedded the TypeScript source). `native-biometrics` is now about 80 kB to download and 280 kB installed, down from 159 kB and 703 kB. Stack traces point at the readable, unminified JavaScript in `dist/`.

### Known limitations of this pre-release

- **macOS is beta:** tested on an Apple silicon MacBook Pro with macOS 27. Intel Macs, desktop Macs with a Touch ID keyboard, signed and notarised apps, the Electron helper process and Mac App Store builds are being verified ([docs/device-testing/macos.md](docs/device-testing/macos.md)).
- **Windows binaries are still unsigned**; the macOS binary is ad-hoc signed.

## 0.1.0-beta.1 — 2026-12-07

First published pre-release. `0.1.0-beta.0` was tagged but never reached npm: the release workflow passed the tarballs to `npm publish` without `./`, so npm treated them as GitHub repositories. This version is the same code with that fixed, and every release dry run now runs `npm publish --dry-run` on each tarball.

First pre-release. Windows only; install with `npm install native-biometrics@next`.

### Added

- **Windows Hello consent prompt** for Node.js ≥ 22 and Electron: `isAvailable()` and `verify({ reason, window?, timeoutMs?, signal?, ifWindowHidden? })`. Every outcome is a typed result with a message, cause and fix ([docs/ERRORS.md](docs/ERRORS.md)); only invalid arguments throw, and importing never throws.
- **Owned dialog** on Windows 11: the prompt is attached to the window you pass, centred on it and modal. Minimized or hidden windows are restored first (`ifWindowHidden`). On Windows builds without the owned-dialog API the prompt falls back to an unowned dialog and logs `prompt.owner_ignored`.
- **Isolation:** `isolation: "process"` runs Windows Hello in a helper process (Electron `utilityProcess` or `child_process.fork`), so a native crash or hang never takes the app down; a crashed helper answers `helper_failed` and restarts on the next call.
- **Electron helpers:** `registerBiometricsIpc` (trusted senders only, aborts on window close, suspend and screen lock, shuts the client down on quit), `exposeBiometrics` for sandboxed preloads, `isWindowReadyForPrompt`.
- **Testing:** `native-biometrics/testing` with `createMockBiometrics` for apps' own tests.
- **CLI:** `npx native-biometrics self-check`, `verify`, `verify-package`.
- **Prebuilt binaries** for win32 x64, arm64 and ia32 (32-bit), statically linked C runtime (no Visual C++ redistributable needed), with product name and version in their Windows version resource.

### Behaviour worth knowing

- **No default timeout** (decision 0018). Windows does not close its dialog when an app cancels, so `timeout` and `aborted` mean "stopped waiting": the dialog stays until the user closes it, and its answer is ignored. While such a dialog is open, a new `verify()` answers `prompt_still_open` instead of opening a second one.
- **`reason` is limited to 250 characters** (decision 0019): Windows never shortens it and a long text pushes the PIN field off small screens. `MAX_REASON_LENGTH` is exported.
- **Background apps cannot take focus:** if your window is not in the foreground, Windows opens the owned dialog behind the active app and the package logs `prompt.behind`.

### Known limitations of this pre-release

- **Unsigned binaries.** Code signing through the SignPath Foundation open-source program is being applied for (README, "Code signing policy").
- **Tested on real hardware:** Windows 11 x64 with a PIN ([docs/device-testing/windows.md](docs/device-testing/windows.md)). Not yet verified on hardware: Windows 10, arm64 devices, fingerprint readers and face cameras.
- **macOS (Touch ID)** is planned for v1; on other platforms `isAvailable()` answers `unsupported_platform`.
