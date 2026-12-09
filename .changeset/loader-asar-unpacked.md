---
"native-biometrics": patch
---

Packaged Electron apps: the loader now finds a binary unpacked to `app.asar.unpacked` even when Electron reports its path inside `app.asar`. Before, an app packaged correctly (electron-builder `asarUnpack`, Forge auto-unpack-natives) could fail with `native_load_failed` / `binary_in_asar`. A binary really left inside `app.asar` still fails with that code.

The types `NativeInfo`, `BiometricErrorInit` and, from `native-biometrics/electron` and `native-biometrics/electron/preload`, the structural Electron types (`ElectronMainLike`, `BrowserWindowLike`, `IpcMainInvokeEventLike`, `WebContentsLike`, `ElectronPreloadLike`) are now exported, since they already appeared in public signatures.
