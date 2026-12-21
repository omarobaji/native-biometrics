# Security model

What `native-biometrics` protects, what it does not, and what is planned. This
page is deliberately conservative: where a claim would need a real device or a
review that has not happened, it says so. To report a vulnerability, see
[SECURITY.md](../SECURITY.md). The short version is in
[ARCHITECTURE.md §9](../ARCHITECTURE.md#9-security-model).

## In one paragraph

`verify()` is a **local user-presence check**. It asks the operating system
(Windows Hello today) to confirm that the person at the machine is the device
owner, and returns a typed yes or no. It is **not a cryptographic key** and it
does not protect any secret by itself. Anything that can run code as the signed-in
user, or modify your app, is outside what it defends against.

## What consent-mode `verify()` does

- Shows the OS dialog with your `reason` text and reports the outcome as a typed
  result (`verified`, `canceled`, `not_configured`, and so on; see
  [ERRORS.md](ERRORS.md)).
- Reports `ok: true` only when the OS reported a successful verification.
  Reporting `verified` when the OS did not verify the user is in scope for
  vulnerability reports ([SECURITY.md](../SECURITY.md#scope-what-counts-as-a-vulnerability)).
- Never writes the `reason` text, user names or file paths to logs by default
  (checked by `test/unit/logging.test.ts` for the events it exercises).
- In the Electron helper, only handles calls from `webContents` your app marks as
  trusted through `isTrustedSender`.

## What it does not do

- **It does not bind a secret to the biometric.** Nothing is encrypted or
  unlocked by the prompt. Your app decides what a `verified` result unlocks.
- **It does not stop code running as the user.** A patched JavaScript bundle,
  a debugger attached to your process, or malware in the user's session can
  skip the call or fake its result. Such an attacker is out of scope.
- **It does not protect data at rest.** For example, a secret stored with
  Electron `safeStorage` can be decrypted by any code running as the user
  without a prompt; a `verify()` call before reading it is a UI gate only.
- **It does not authenticate to a server.** It proves nothing to a remote party.
  Use passkeys/WebAuthn for that.
- **It does not control what the OS offers.** Windows Hello may offer a PIN
  fallback; which factor the user picks is the OS's decision and is not reported.
- **It does not authenticate the binary itself.** The `.node` files are not
  code-signed yet ([README](../README.md#code-signing-policy)). Releases are
  built in CI and published with provenance, and `SHA256SUMS` is attached to
  each GitHub release.

## Threat model

| Threat | In scope? | Notes |
|---|---|---|
| Someone at an unlocked, unattended machine uses your app | Yes, partly | `verify()` before a sensitive action asks the OS to confirm the owner. It is only as strong as the OS's own Windows Hello setup. |
| Another local person without the owner's session | Not applicable | They cannot run code as the user; the OS session is the boundary. |
| Malware or an attacker running as the same user | **No** | Can skip the check, patch your app, or read data your app already decrypted. |
| Tampered JavaScript in your app (supply chain in your own dependencies) | **No** | Same as above. |
| A web page or renderer calling the main process through IPC | Yes | The Electron helper accepts only `webContents` for which your `isTrustedSender` returns true. See the review below. |
| `reason` text or secrets appearing in logs or errors | Yes | Not logged by default; `reason` length only (`prompt.long_reason`). Operating-system error text is passed through as the OS gave it. |
| Replaced or tampered package or binary | Yes | Binaries are built only in CI from tagged commits; npm provenance and `SHA256SUMS` let you check them. Not code-signed yet. |
| Antivirus quarantining the binary | Out of scope | Reported as `load_blocked`; see [ERRORS.md](ERRORS.md). |
| Spoofing the Windows Hello dialog | Not assessed | Not reviewed; do not rely on the dialog's look as a security property. |

## Electron helper: review (EL3)

Reviewed from the source and covered by tests in
`test/electron/electron-security.test.ts`, `test/electron/preload-unit.test.ts` and
`test/electron/preload-sandbox.test.ts`. This is a code review of the helper, not an
audit of your app.

| Property | State |
|---|---|
| Channels | Three, namespaced (`native-biometrics:is-available`, `:verify`, `:cancel`), all `ipcMain.handle`; nothing is sent to the renderer unprompted. |
| Sender | `isTrustedSender(webContents, senderFrame)` runs first on every channel, and again after a successful prompt, before `onVerified`. A prompt is also aborted when the page that asked navigates away, so its unlock never reaches the next page. A callback that throws counts as "not trusted" and the renderer sees only `Request refused.` |
| Frame | The helper does **not** decide which frames are allowed; it passes Electron's `event.senderFrame` as the second argument (`undefined` when Electron gives none). A window that can show other content should check `frame.parent === null` and the frame's `url` in that callback. |
| Arguments | A renderer request may carry only the keys in `rendererOptions` (default `reason`, `timeoutMs`); any other key (a window handle, a signal, `allowDevicePassword`) is refused with `invalid_argument` and nothing is prompted. Values are validated in the main process and answered, not thrown. The window always comes from the sender. |
| Policy | Security options come from the main process: the client's `defaults` / `platforms` and `resolveOptions(webContents, frame)` for a window. The client's `lock` applies to every call, including through IPC (answered `invalid_argument`). A `resolveOptions` that throws refuses the call with a fixed message. |
| Renderer output | Only `{ ok, code, message }`. If your `onVerified` throws, the renderer gets `unknown` with a fixed message, never your error text. `onFailed` receives the full error in the main process. |
| Logs | `reason` is not logged (length only). |
| Sandbox | The built preload needs only `require("electron")` and runs in a sandboxed context (`preload-sandbox.test.ts`). It does not need `nodeIntegration`; it is meant for `contextIsolation: true`. |

Not covered here: running inside real Electron with those `webPreferences`
(needs Windows and the device tests), and your own `isTrustedSender` policy.

## Who decides the policy (option layers, decision 0022)

The app that integrates the package sets every verify option once, in `createBiometrics({ defaults, platforms, lock, onUnsupportedOption })`, in code only: no `package.json` field and no environment variable can change it, so a user or another process cannot weaken the check from outside the app's code. `lock` stops a call site or a renderer from changing an option (`invalid_argument`). A stricter option the OS cannot honour is never weakened silently: with `onUnsupportedOption: "fail"` (default), `allowDevicePassword: false` on Windows answers `unsupported_platform` instead of showing a prompt that offers the PIN. `client.options` and `selfCheck()` show the policy in force, without the reason text.

What this does **not** change: code that can already modify your app (patched JavaScript, malware as the user) can also change or skip this configuration, as for consent mode itself.

## Key-bound mode (experimental)

`native-biometrics/experimental` (Windows only) ties a **key** to the prompt: the
app gets 32 secret bytes only after Windows Hello succeeds, and decrypts its data
with them. Guide: [KEY-BOUND-MODE.md](KEY-BOUND-MODE.md); design:
[rfcs/key-bound-mode.md](rfcs/key-bound-mode.md). It has been tested on one real
device (Windows 11 x64, PIN: the key is stable and every unlock prompts) but **not
independently reviewed**; the table below is the design's intent, not a tested claim.

| Threat | `verify()` | Key-bound mode |
|---|---|---|
| A patched app, or another program, skips the prompt | No | **Yes**: no prompt, no key |
| Someone copies the app's files to another PC | No | **Yes**, when the PC has a TPM: the private key stays in it. Without one, Windows keeps it in software |
| Malware running as the user, while the vault is locked | No | **Partly**: it cannot take the key silently, but it can show its own Windows Hello prompt and hope the user approves it |
| Malware running as the user, after an unlock | No | **No**: it can read the key or the data from the app's memory |
| Someone read the key once (malware after an unlock, a fake prompt the user approved) | No | **No, until the app rotates**: the key is the same on every unlock and works for good. With a copy of the app's files it decrypts them, also later and on another PC. See "After a suspected compromise" below |
| Malware deletes the key | n/a | **No**: deleting needs no prompt. The recovery path is what saves the data |
| Someone who knows the Windows Hello PIN | No | **No**: the PIN is always accepted |

**The key can be lost for good**: a Windows Hello PIN reset, a cleared TPM, a new
PC. An app must keep a second way in; see
[examples/key-bound-vault](../examples/key-bound-vault/).

How the key is handled: the signature it comes from is never passed to
JavaScript, and the package wipes its copies of it, including Windows' result
buffer (Windows' own Hello service, which makes the signature, is outside the
package's reach). The key goes from the native code into one JavaScript buffer,
which the package wipes once the app has its own copy. A key that arrives after a
timeout or abort is wiped, not returned, and a key created as the app gave up is
deleted. Keys and `reason` texts are never logged. The app must wipe its own copy
(`key.fill(0)`). Wiping is best effort: a Rust move, a garbage collector, a swap
file or a crash dump can still hold a copy.

Only one Windows Hello dialog is open at a time, across `verify()` and protected
keys and across clients: the second call answers `prompt_still_open` instead of
stacking a second dialog (decision 0018).

**After a suspected compromise** (malware on the PC, a prompt approved by
mistake): a released key never expires, so replace it, and replace the **data
key** too. Whoever read the protected key may also have read the data key from
memory, or can unwrap it from a copy of the files. Decrypt with the recovery
path, encrypt again with a new data key, then `delete()` and `create()` the
protected key and wrap the new data key. `rotateKeys` in
[examples/key-bound-vault](../examples/key-bound-vault/) does this.

## Guidance for app authors

- Use `verify()` for "confirm before showing or doing something", not as your
  only protection for data at rest. For that, see key-bound mode above.
- Keep the `reason` text short, translated, and free of secrets.
- Decide in your app what every non-`verified` code does; do not treat
  `not_configured` or `device_not_present` as "allow".
- Treat a `verified` result as valid for the action it was requested for;
  do not cache it across a screen lock or suspend.
