---
"native-biometrics": patch
---

Electron helper (`registerBiometricsIpc`) security changes:

- `isTrustedSender(webContents, senderFrame)` now also receives the frame that sent the message (Electron's `event.senderFrame`), so an app can refuse calls from embedded sub-frames (`senderFrame.parent !== null`) or unexpected URLs.
- `isTrustedSender` must return exactly `true`; any other value, or a throw, refuses the call. Previously a throw rejected the renderer's `invoke()` with the app's error text.
- If `onVerified` throws, the renderer now gets `{ ok: false, code: "unknown" }` with a fixed message (fail closed). Previously the call rejected and the error text could reach the renderer. Your `onFailed` logging is unchanged.
