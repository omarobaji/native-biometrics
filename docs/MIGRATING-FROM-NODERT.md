# Migrating from NodeRT `windows.security.credentials.ui`

For apps using `@nodert-win10-*/windows.security.credentials.ui` (or the `win11-22h2` variants) for Windows Hello.

## Why migrate

Found by reading the published `@nodert-win10-20h1/windows.security.credentials.ui@0.1.0` source:

| NodeRT behaviour | Effect in production | native-biometrics |
|---|---|---|
| Compiles with node-gyp on every install against SDK `10.0.19041.0`, `nan: "latest"` | Breaks on new CI images and toolchains | Prebuilt, nothing compiles |
| C++/CX (`/ZW`), dynamic C runtime | Needs `vcruntime140`, `msvcp140`, `vccorlib140` on the user's machine | Static runtime, no DLLs |
| `RequestVerificationAsync` without a window | Dialog can open behind the app | Dialog owned by your window |
| Only `Platform::Exception` caught in the async continuation | Cancellation or other C++ exceptions can terminate the process | All outcomes mapped, panics caught |
| 92 unchecked `ToLocalChecked()` calls | `FATAL ERROR: v8::ToLocalChecked Empty MaybeLocal` aborts | No unchecked V8 calls (napi-rs) |
| NAN, not context-aware | Cannot load in Electron renderers (14+); rebuild per Electron version | Node-API, one binary for all versions |
| Hidden runtime require of `@nodert-win10-20h1/windows.storage.streams` | "Cannot find module" if that path is touched | Single package |
| Results as bare integers via callbacks | Unreadable logs | Named codes, promises, full error details |

## API mapping

```ts
// Before (NodeRT)
const { UserConsentVerifier, UserConsentVerificationResult } =
  require("@nodert-win10-20h1/windows.security.credentials.ui");

UserConsentVerifier.requestVerificationAsync("Unlock your workspace", (err, result) => {
  if (err) return fallbackToPassword();
  if (result === UserConsentVerificationResult.verified) unlock();
  else fallbackToPassword();
});

// After
import { biometrics } from "native-biometrics";

const result = await biometrics.verify({ reason: "Unlock your workspace", window: mainWindow });
if (result.ok) unlock();
else fallbackToPassword(result.code);
```

| NodeRT `UserConsentVerificationResult` | Value | native-biometrics |
|---|---|---|
| `verified` | 0 | `{ ok: true }` |
| `deviceNotPresent` | 1 | `device_not_present` |
| `notConfiguredForUser` | 2 | `not_configured` |
| `disabledByPolicy` | 3 | `disabled_by_policy` |
| `deviceBusy` | 4 | `device_busy` |
| `retriesExhausted` | 5 | `retries_exhausted` |
| `canceled` | 6 | `canceled` |

`checkAvailabilityAsync` → `biometrics.isAvailable()`, with the same reasons as names.
