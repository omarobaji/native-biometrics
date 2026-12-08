---
"native-biometrics": minor
---

macOS: Touch ID (or the Mac password) through LocalAuthentication, in beta. One universal binary (`@native-biometrics/binding-darwin-universal`, x64 + arm64, macOS 11+, ad-hoc signed) installs on every Mac. `isAvailable()` reports `biometryType` and `biometricsOnly`; macOS answers carry `details.subReason`, `userFallback`, `canceledBy` and `lockedOut`, with macOS wording in `why` / `fix`. New: `loadReason: "signature_rejected"`, availability `reason: "retries_exhausted"`, and `load_blocked`'s message no longer says "Windows". The mock (`native-biometrics/testing`) scripts Touch ID answers by name.
