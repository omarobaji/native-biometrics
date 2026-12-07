# Changelog

All notable changes to `native-biometrics` and its `@native-biometrics/binding-*` packages, which always share one version. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org/). Pre-releases are published on the npm dist-tag `next` only.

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
- **Tested on real hardware:** Windows 11 x64 with a PIN ([docs/DEVICE-TESTING.md](docs/DEVICE-TESTING.md)). Not yet verified on hardware: Windows 10, arm64 devices, fingerprint readers and face cameras.
- **macOS (Touch ID)** is planned for v1; on other platforms `isAvailable()` answers `unsupported_platform`.
