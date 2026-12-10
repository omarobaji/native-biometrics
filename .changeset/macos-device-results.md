---
"native-biometrics": patch
---

macOS: `canceledBy: "system"` no longer claims a screen lock ends the prompt. On a real Mac the Touch ID dialog stays open while the screen is locked and is answered after unlocking (spike S7.1); `why`, the type docs and the mock's `system_cancel` description now say so. `npx native-biometrics verify` and `verify --electron` use a default reason that reads correctly in macOS's "<app> is trying to <reason>." sentence.
