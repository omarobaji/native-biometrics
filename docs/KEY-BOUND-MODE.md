# Key-bound mode (experimental)

`verify()` answers yes or no, so code that can change your app can skip the
question. Key-bound mode answers with a **key** instead: 32 secret bytes that
Windows releases only after a successful Windows Hello prompt. Encrypt your data
with it, and skipping the prompt gets an attacker nothing to decrypt with.

- **Status:** experimental, Windows only (`native-biometrics/experimental`). Tested on
  real hardware (Windows 11 x64, PIN; see [What has been tested](#what-has-been-tested)),
  not independently reviewed. The API may change in any release.
- **Use it for:** data at rest that only this user on this PC should read: a vault,
  saved tokens, private notes.
- **Use `verify()` instead for:** confirming an action ("delete this project?"), or
  unlocking a screen when there is nothing to decrypt.
- Design and Windows details: [rfcs/key-bound-mode.md](rfcs/key-bound-mode.md).
  Threat model: [SECURITY-MODEL.md](SECURITY-MODEL.md#key-bound-mode-experimental).

## The flow

**Once, when the user turns Windows Hello on in your app:**

1. `create(id)` prompts, and Windows makes a key pair. The private key stays in
   Windows Hello, in the TPM when the PC has one.
2. `unlock(id)` prompts again and returns the key.
3. Your app encrypts its data key with it (below), saves the result, and wipes the key.

**Every time after that, restarts included:** `unlock(id)` prompts and returns
**the same key**. Nothing is created again and nothing is stored by this package:
the key is worked out again on each unlock.

```ts
import { createProtectedKeys } from "native-biometrics/experimental";

// Your app's id. Never change it: the keys would be lost.
const keys = createProtectedKeys({ namespace: "com.example.vault" });

// Turning Hello on: start from a new key. A key left from an interrupted setup
// protects nothing yet, and may have been read.
await keys.delete("main");
const created = await keys.create("main", { reason: "Turn on Windows Hello" });
if (!created.ok) {
  // created.error says why; keep using the password
}

const result = await keys.unlock("main", { reason: "Unlock your vault" });
if (result.ok) {
  try {
    // use result.key (a Uint8Array of 32 bytes)
  } finally {
    result.key.fill(0);
  }
} else if (result.code === "key_not_found") {
  // Windows Hello lost the key: ask for the password, then offer to turn Hello on again
} else {
  // canceled, timeout, ...: show the password field
}
```

## API

| Call | Prompts? | Returns |
|---|---|---|
| `createProtectedKeys({ namespace, logger? })` | — | A client. Throws only for an invalid namespace. |
| `keys.isAvailable()` | No | `{ available: true }` or `{ available: false, reason, error }` |
| `keys.create(id, options)` | Yes | `{ ok: true }`, or `key_already_exists` without a prompt |
| `keys.unlock(id, options)` | Yes | `{ ok: true, key }`, or `key_not_found` without a prompt |
| `keys.exists(id)` | No | `{ ok: true, exists }` |
| `keys.delete(id)` | No | `{ ok: true }`, also when there was no key. **Permanent.** |

Failures are `{ ok: false, code, error }`, like `verify()`'s; only invalid arguments
throw. `namespace` and `id` are 1 to 64 characters: letters, digits, `.`, `_`, `-`.

Options of `create` and `unlock`:

| Option | Default | Meaning |
|---|---|---|
| `reason` | required | Kept for the log and for other platforms. Windows' key prompt does **not** show it. |
| `window` | none | Brought to the front before the prompt, so the prompt opens over it. Windows' key prompt cannot be attached to a window. |
| `timeoutMs` | none | Stop waiting and answer `timeout`. Windows keeps its dialog until the user closes it; a key that arrives later is wiped, and a key created later is deleted. |
| `signal` | none | `AbortSignal`; aborting answers `aborted` at once. Same caveat. |
| `ifWindowHidden` | `"restore"` | `"restore"`, `"fail"` or `"unowned"`, as for `verify()`. |

Result codes you will see, besides those of `verify()` (`canceled`, `timeout`,
`not_configured`, `prompt_still_open`, ...): [`key_not_found`](ERRORS.md#key_not_found)
and [`key_already_exists`](ERRORS.md#key_already_exists). A user who picks "use a
password" in the dialog gets `canceled` with `error.details.userFallback: true`:
show your password field.

The calls always run in your app's process, whatever the client's isolation mode:
the key never crosses a pipe. So unlike `verify()` with `isolation: "process"`, a
native crash here ends your app's process. macOS and Linux answer
`unsupported_platform` for now.

One Windows Hello dialog at a time: while one is open, from `verify()` or from
another protected-key call, `create()` and `unlock()` answer `prompt_still_open`.

## When the key is lost

The key exists only in Windows Hello, for one Windows account on one PC. It is
**gone for good** after:

- "I forgot my PIN", or removing Windows Hello;
- clearing the TPM (some BIOS updates and repairs do it);
- resetting or reinstalling Windows, or moving to another PC;
- signing in with another Windows account;
- `delete()`, by your app or by any program that uses the same namespace.

It is unavailable, but not lost, while Windows Hello is turned off by policy or the
user cancels. The Windows account password cannot open it: Windows Hello keys open
only with the Hello PIN, fingerprint or face.

## Keep a second way in

**Never encrypt data with the key directly.** Encrypt it with a random **data key**,
and store that data key twice:

| Copy | Wrapped by | Opens with |
|---|---|---|
| 1 | The protected key | Windows Hello, every day |
| 2 | A key derived from the user's password (or your server, for apps with an online account) | The password, when copy 1 is lost |

On `key_not_found`, ask for the password, open copy 2, then offer to turn Windows
Hello on again: `delete()` and `create()` a new key and wrap the data key again.
[examples/key-bound-vault](../examples/key-bound-vault/) does exactly this.

An app that uses the protected key alone **will** lose users' data.

## If the key may have been read

The key is the same on every unlock, so a copy of it never stops working. After
malware on the PC, or a Windows Hello prompt the user approved by mistake:
decrypt with the password, encrypt again with a **new data key**, then
`delete()`, `create()` and wrap the new data key. Replacing only the protected
key is not enough: whoever read it may also hold the data key. The example's
`rotateKeys` does this.

## What has been tested

On Windows 11 x64 (build 26300) with a PIN, Node 26 and Electron 45, on 2026-12-11
(checklist KB1 to KB3 in
[MANUAL-WINDOWS-CHECKLIST.md](overnight/MANUAL-WINDOWS-CHECKLIST.md)):

- Windows prompted on every unlock, and every unlock gave the same key.
- The same key after a restart.
- Cancel answers `canceled`; a timeout answers on time while Windows keeps its dialog.
- The prompt opened in front and took the keyboard focus, also from a minimized
  Electron window.

Not tested yet: a PIN reset (the likeliest way real users lose the key; next
device check, KB4), packaged (MSIX) apps, Windows 10, fingerprint or face, arm64
and 32-bit hardware, Remote Desktop, and a PC without a TPM.
