---
"native-biometrics": minor
---

`isolation: "worker"`: the native code runs in a `worker_thread`, so a binary load that hangs (for example a slow antivirus scan) answers `helper_failed` / `start_timeout` instead of stalling your main thread. Same watchdog, restart limit and `reload()` as `"process"`; a native crash still ends the process. `helper_failed` messages now say "helper" instead of "helper process", and `details.isolation` reports `"worker"` in that mode.
