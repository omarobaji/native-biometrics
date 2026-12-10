---
"native-biometrics": minor
---

Isolation `"process"` / `"worker"`: a prompt canceled while the helper is starting no longer opens, `shutdown()` during that start leaves nothing running, and shutdowns no longer count as crashes. The Electron bridge no longer adds listeners on every prompt. Breaking: the `focusAssist` option, which never did anything, is removed.
