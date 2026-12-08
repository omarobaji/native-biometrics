---
"native-biometrics": minor
---

Option layers (decision 0022): the app sets its policy once and can lock it.

- `createBiometrics({ defaults, platforms, lock, onUnsupportedOption })`: verify options for every call, per platform (`win32`, `darwin`, `linux`), and a list of options a call may not change (a different value throws `invalid_argument`). Code only: no `package.json` field or environment variable.
- `reason` may come from `defaults`, and may be `{ default, macos?, windows? }` for different wording per platform. `verify()` and `verify({})` work when the client sets it.
- New verify options: `allowDevicePassword` (default `true`; `false` = biometrics only, which Windows Hello cannot enforce, so `onUnsupportedOption` decides: `"fail"` by default answers `unsupported_platform` with `details.unsupportedOption`, `"warn"` prompts and logs `option.unsupported`), and the macOS-only `fallbackTitle` / `cancelTitle` (ignored on Windows, logged at debug).
- `isAvailable({ allowDevicePassword })` checks another policy; it throws `invalid_argument` only for invalid or locked options.
- `client.options` and `selfCheck().options`: the resolved, frozen policy, without the reason text.
- `createMockBiometrics()` accepts the same layers plus `platform`, so a Linux CI can test a Windows policy.
- Electron: `registerBiometricsIpc({ rendererOptions, resolveOptions })`. **Behaviour change:** a renderer request with a key outside `rendererOptions` (default `reason`, `timeoutMs`) is now refused with `invalid_argument` instead of the extra key being ignored. The preload bridge's `verify()` takes an optional `reason`.
