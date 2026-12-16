---
"native-biometrics": minor
---

Isolation `"process"` / `"worker"`: a helper that hangs after it started is now replaced, and its open calls resolve `helper_failed` with the new `helperReason: "unresponsive"`; an unreadable reply fails its call instead of leaving it waiting. Windows: canceling a prompt no longer holds a lock that could block later prompts. Testing: `createMockBiometrics({ platform }).isAvailable()` reports the platform you chose. Documented: in `"worker"` mode, a native load that hangs can keep the app from quitting.
