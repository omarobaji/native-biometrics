# RFC: key-bound mode

- **Status:** Experimental on Windows (`native-biometrics/experimental`). Not yet run on a real device, not independently reviewed. Do not use it for data you cannot lose.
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
4. The key is HKDF-SHA256 ([RFC 5869](https://www.rfc-editor.org/rfc/rfc5869)) of the signature, bound to the name. The signature is wiped and never leaves the native code.

Nothing is stored by the package. The message and the HKDF salt are public; the only secret is the private key held by Windows.

**The name format, message and salt are frozen** once released: changing any of them loses every user's key.

### Decisions

| Question | Choice | Why |
|---|---|---|
| A fixed or a stored random message? | Fixed | A stored one is another file to lose, and adds nothing: nobody can sign either without the private key. |
| `KeyCredentialManager` or the CNG "Passport" provider? | `KeyCredentialManager` | Documented. The provider could own the prompt, but its key-name format is undocumented. |
| Can the prompt be owned by a window? (PLAN Q9) | No, not through this API | It takes no window. The app's window is brought forward first instead. |
| Our own crypto? | No | Windows CNG does the hashing and checking. One new dependency, `zeroize`, wipes memory. |

## Open questions (need a real device)

Steps in [MANUAL-WINDOWS-CHECKLIST.md](../overnight/MANUAL-WINDOWS-CHECKLIST.md):

- Is the key the same after a reboot and after a Windows update?
- Does every unlock really prompt, or can Windows reuse a recent one?
- Does the prompt open in front of the app?
- What happens without a TPM, over Remote Desktop, and after a PIN reset?
- Packaged (MSIX) and unpackaged: are their keys separate? An app that moves from one to the other may lose its key.

## Before it is stable

1. The device questions are answered.
2. An independent security review.
3. macOS: a Keychain item with `biometryCurrentSet`, for signed apps with a provisioning profile (decision D-M8).
