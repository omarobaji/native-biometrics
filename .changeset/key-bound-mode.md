---
"native-biometrics": minor
---

Experimental key-bound mode: `native-biometrics/experimental` (Windows only).

- `createProtectedKeys({ namespace })` gives `isAvailable`, `create`, `unlock`, `exists` and `delete`. `unlock()` releases a 32-byte key only after the Windows Hello prompt succeeds, so an app can encrypt data with it.
- The key is lost for good after a Windows Hello reset, a cleared TPM or a move to another PC: keep a second way in. See `docs/rfcs/key-bound-mode.md` and `examples/key-bound-vault`.
- Two new result codes, `key_not_found` and `key_already_exists`, only from protected keys. `verify()` is unchanged.
- May change in any release. Not independently reviewed yet.
