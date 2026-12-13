# RFC: key-bound mode

- **Status:** Experimental on Windows (`native-biometrics/experimental`). Tested on a real device (Windows 11 x64, PIN, 2026-12-11), not independently reviewed. Keep a second way to the data (below).
- **User guide:** [KEY-BOUND-MODE.md](../KEY-BOUND-MODE.md)
- **Threat model:** [SECURITY-MODEL.md](../SECURITY-MODEL.md#key-bound-mode-experimental)
- **Example:** [examples/key-bound-vault](../../examples/key-bound-vault/)

## Why

`verify()` answers yes or no, and the app decides what that means. Code that can change the app can skip the question. In key-bound mode the prompt's result is a **key**: without the prompt there is nothing to decrypt with.

## API

```ts
import { createProtectedKeys } from "native-biometrics/experimental";

const keys = createProtectedKeys({ namespace: "com.example.vault" });

await keys.isAvailable();                                // no prompt
await keys.create("main", { reason: "Turn on Hello" });  // prompts
const result = await keys.unlock("main", { reason: "Unlock your vault" }); // prompts
if (result.ok) {
  // result.key: 32 secret bytes
  result.key.fill(0);
}
await keys.exists("main");                               // no prompt
await keys.delete("main");                               // no prompt, for good
```

- Results are typed like `verify()`'s. Two new codes: [`key_not_found`](../ERRORS.md#key_not_found) and [`key_already_exists`](../ERRORS.md#key_already_exists). Only invalid arguments throw.
- `create()` does not return the key: getting it needs a second prompt, through `unlock()`.
- `namespace` is required because Windows scopes these credentials to the user, so unpackaged apps can share one list.
- It always runs in the calling process, whatever the client's isolation mode: the key never crosses a pipe.
- macOS and Linux answer `unsupported_platform`.

## Recovery is the app's job

The key is **gone for good** after a Windows Hello PIN reset, a cleared TPM, a move to another PC, or `delete()`. The package cannot get it back and does not try to.

So never encrypt data with it directly. Use **envelope encryption**: a random data key encrypts the data, and is stored twice, wrapped by the protected key and by a key derived from the user's password. Losing one leaves the other.

## How it works on Windows

1. `create`: [`KeyCredentialManager.RequestCreateAsync`](https://learn.microsoft.com/uwp/api/windows.security.credentials.keycredentialmanager.requestcreateasync) makes a key pair named `native-biometrics:v1:<namespace>:<id>` (Windows refuses a name with `/`), with `FailIfExists`.
2. `unlock`: [`RequestSignAsync`](https://learn.microsoft.com/uwp/api/windows.security.credentials.keycredential.requestsignasync) signs a fixed message derived from that name. Windows prompts.
3. The signature is checked against the public key as RSASSA-PKCS1-v1_5 with SHA-256. That scheme is deterministic ([RFC 8017 §8.2](https://www.rfc-editor.org/rfc/rfc8017#section-8.2)); a signature of any other kind is refused, because a key made from it could never be made again.
4. The key is HKDF-SHA256 ([RFC 5869](https://www.rfc-editor.org/rfc/rfc5869)) of the signature, bound to the name. The signature never reaches JavaScript; the package wipes its copies, Windows' result buffer included.

Nothing is stored by the package. The message and the HKDF salt are public; the only secret is the private key held by Windows.

**The name format, message and salt are frozen** once released: changing any of them loses every user's key.

### Decisions

| Question | Choice | Why |
|---|---|---|
| A fixed or a stored random message? | Fixed | A stored one is another file to lose. Nobody can sign either without the private key. What a stored one would add is rotation without a new Windows key; with a fixed one, rotating means `delete()` and `create()` (see the threat model). |
| `KeyCredentialManager` or the CNG "Passport" provider? | `KeyCredentialManager` | Documented. The provider could own the prompt, but its key-name format is undocumented. |
| Can the prompt be owned by a window? (PLAN Q9) | No, not through this API | It takes no window. The app's window is brought forward first instead. |
| Our own crypto? | No | Windows CNG does the hashing and checking. One new dependency, `zeroize`, wipes memory. |

## Device questions

Steps in [MANUAL-WINDOWS-CHECKLIST.md](../overnight/MANUAL-WINDOWS-CHECKLIST.md).

Answered on Windows 11 x64 with a PIN, 2026-12-11 (KB1 to KB3):

- **Every unlock prompts.** Three prompts in a row, none reused.
- **The key is stable:** the same on every unlock and after a reboot.
- **The prompt opens in front** and takes the keyboard focus, also from a minimized Electron window.

That first run also found two bugs, fixed before release: Windows refuses key names containing `/`, and a process crashed on its second key operation.

Still open:

- The same key after a Windows update?
- What happens without a TPM, over Remote Desktop, and after a PIN reset?
- Packaged (MSIX) and unpackaged: are their keys separate? An app that moves from one to the other may lose its key.
- A PIN reset is the likeliest way real users lose the key: the next device check (KB4).
- Fingerprint and face, Windows 10, arm64 hardware.

## Before it is stable

1. The open device questions are answered.
2. An independent security review.
3. macOS: a Keychain item with `biometryCurrentSet`, for signed apps with a provisioning profile (decision D-M8).
