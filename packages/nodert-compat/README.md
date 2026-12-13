# @native-biometrics/nodert-compat

A drop-in for the Windows Hello part of NodeRT's `windows.security.credentials.ui`
(`@nodert-win10-*`): `UserConsentVerifier.checkAvailabilityAsync`,
`UserConsentVerifier.requestVerificationAsync` and the two enums, with NodeRT's
names and numbers. It runs on [native-biometrics](https://github.com/omarobaji/native-biometrics):
prebuilt, no node-gyp, no VC++ runtime DLLs, loads in Electron.

```diff
- const { UserConsentVerifier, UserConsentVerificationResult } =
-   require("@nodert-win10-20h1/windows.security.credentials.ui");
+ const { UserConsentVerifier, UserConsentVerificationResult } =
+   require("@native-biometrics/nodert-compat");
```

Your callbacks stay as they are:

```js
UserConsentVerifier.requestVerificationAsync("Unlock your workspace", (err, result) => {
  if (err) return fallbackToPassword();
  if (result === UserConsentVerificationResult.verified) unlock();
  else fallbackToPassword();
});
```

## What differs

- **Outcomes NodeRT has no value for arrive as `err`.** `timeout`, `aborted`,
  `already_in_progress`, `prompt_still_open`, `window_unavailable`,
  `native_load_failed`, `helper_failed`, `unsupported_platform` and `unknown`
  are passed as `err`, a `BiometricError` with `code`, `why` and `fix`. For
  `checkAvailabilityAsync`, `retries_exhausted` also arrives as `err`
  (NodeRT's availability enum has no such value).
- **A bad message throws synchronously** (`invalid_argument`), and a missing
  callback throws a `TypeError`.
- **No window by default.** NodeRT could not pass one, so the prompt is not
  owned by your app and can open behind it. To fix that, build the verifier with
  your window:
  `createUserConsentVerifier({ window: mainWindow })` (same methods).
- Only `UserConsentVerifier` and its two enums are provided, not `CredentialPicker`.

Full mapping and the reasons to migrate:
[docs/MIGRATING-FROM-NODERT.md](https://github.com/omarobaji/native-biometrics/blob/main/docs/MIGRATING-FROM-NODERT.md).
New code should use `native-biometrics` directly (promises, typed results).

MIT.
