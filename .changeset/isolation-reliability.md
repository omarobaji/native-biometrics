---
"native-biometrics": minor
---

Isolation `"process"` / `"worker"`: a helper that hangs after it started is now replaced, and its open calls resolve `helper_failed` with the new `helperReason: "unresponsive"`; an unreadable reply fails its call instead of leaving it waiting. Windows: canceling a prompt no longer holds a lock that could block later prompts. Testing: `createMockBiometrics({ platform }).isAvailable()` reports the platform you chose. Documented: in `"worker"` mode, a native load that hangs can keep the app from quitting.

Breaking: an unknown (for example misspelled) option now throws `invalid_argument` in `verify()`, `createBiometrics()`, `registerBiometricsIpc()`, `createUnlockSession()` and the protected-key prompts, instead of being ignored. Migration: remove or correct the option named in the message.

Electron bridge: a prompt is aborted when the page that asked navigates away, and `isTrustedSender` runs again before `onVerified`. Unlock sessions (experimental): `createUnlockSession()` throws when a re-lock signal you asked for is missing or cannot be set up, instead of staying unlocked. Protected keys (experimental): canceling no longer calls Windows on your app's thread.
