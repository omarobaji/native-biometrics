# Electron: a secret revealed only after `verify()` (safeStorage recipe)

**Read this first.** This recipe is a **UI gate around Electron `safeStorage`, not a key tied to the biometric.** The secret on disk is encrypted by the operating system for your user account (DPAPI on Windows, the Keychain on macOS), and `verify()` does not take part in that encryption. Any code running as the same user can call `safeStorage.decryptString` on the file **without any prompt**: a patched copy of your app, another process of the same user, or malware. What the gate does give you is that your honest app asks the person at the keyboard before it shows or uses the secret. A key that cannot be released without the biometric is the planned key-bound mode ([SECURITY.md](../../SECURITY.md), [docs/SECURITY-MODEL.md](../../docs/SECURITY-MODEL.md)).

**Supported Electron range: 45.x.** This example calls `safeStorage.isEncryptionAvailable`, `encryptString` and `decryptString`. Electron's [breaking-changes page](https://www.electronjs.org/docs/latest/breaking-changes) lists them as deprecated in 45 and removed in 46, with `isAsyncEncryptionAvailable`, `encryptStringAsync` and `decryptStringAsync` as the replacements. This example has not been moved to the async methods or run against them, so on Electron 46 it does not typecheck; the nightly beta job skips it for that reason.

Use it for "don't leave an open app showing my API token to whoever sits down", not for protecting data from an attacker who already runs code as the user.

## What it shows

- `vault.store(secret)` encrypts with `safeStorage.encryptString` and writes the bytes to a file. No prompt: the app decides what to keep.
- `vault.reveal({ window })` calls `verify()` first and reads the file only if it returns `ok`. A canceled, timed-out or refused prompt never touches the file.
- Every non-verified outcome comes back as a typed result with the `verify()` result inside, so you can show the right message ([docs/ERRORS.md](../../docs/ERRORS.md)). Nothing throws for an expected outcome.
- The vault takes `safeStorage` and `verify` as parameters, so you can test it without Electron or a prompt (use the mock driver from [docs/INTEGRATION-TESTING.md](../../docs/INTEGRATION-TESTING.md) if you want a full `createBiometrics` in a test).
- `electron-store` works the same way: keep the string that `encryptString` returns (base64 it) in the store instead of a file, and call `reveal` the same way.

## Running it

```bash
# from the repository root: npm install && npm run build
cd examples/electron-safe-storage-vault
npm install
npm start
```

The app stores a demo secret, shows the Hello or Touch ID prompt owned by its window, and logs whether the secret was revealed. CI only typechecks and builds it (`npm run check:examples`); the prompt is a device test.
