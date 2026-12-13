---
"native-biometrics": minor
---

Experimental key-bound mode: `native-biometrics/experimental` (Windows only).

- `createProtectedKeys({ namespace })` gives `isAvailable`, `create`, `unlock`, `exists` and `delete`. `unlock()` releases a 32-byte key only after the Windows Hello prompt succeeds, so an app can encrypt data with it.
- The key is lost for good after a Windows Hello reset, a cleared TPM or a move to another PC: keep a second way in. See `docs/rfcs/key-bound-mode.md` and `examples/key-bound-vault`.
- Two new result codes, `key_not_found` and `key_already_exists`, only from protected keys. `verify()` never returns them and `FailureCode` does not include them, but `ResultCode` and `RESULT_CODES` do: code that switches exhaustively on `ResultCode` must handle them.
- `verify()` and protected-key prompts share one guard: while a Windows Hello dialog is open, the other answers `prompt_still_open` instead of opening a second one.
- May change in any release. Not independently reviewed yet.
