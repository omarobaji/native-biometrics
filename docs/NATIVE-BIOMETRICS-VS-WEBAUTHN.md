# native-biometrics or WebAuthn (passkeys)?

Both can end in a Windows Hello prompt, but they answer different questions.

| Question | Tool |
|---|---|
| "Is this person who they say they are, to my server?" | WebAuthn / passkeys |
| "Is the person at this machine its owner, right now, before my local app unlocks something?" | native-biometrics |

## What WebAuthn in an Electron renderer can do

- Register and use a passkey: a key pair whose private key stays on the authenticator, with the public key stored on your server (the "relying party"). MDN describes the credential as an "un-phishable and data-breach resistant asymmetric key pair instead of a password", and the assertion as proof to a service that the authenticator holds the key pair ([MDN, Web Authentication API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API)).
- Use Windows Hello and security keys in renderer mode on Windows ([Clerk, Electron passkeys](https://clerk.com/docs/reference/electron/passkeys.md)).

## What it cannot do for a local unlock

- **It is a ceremony with a server, not a local yes or no.** The result is a signed assertion that a relying party verifies. A local app has no server to hand it to, and the browser API does not return "the owner is present" as a value you can trust without that check ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API)).
- **It needs a secure context and an origin the relying party accepts.** WebAuthn "is only available to pages which are in a secure context" ([Chromium, origins that support WebAuthn](https://chromium.googlesource.com/chromium/src/+/main/content/browser/webauth/origins.md)). Chromium's list of supported origins names HTTPS pages, `localhost`, and extension schemes; it does not list `file://`. Clerk documents that its renderer mode works for "an `https://` page served from your own domain" and does not work for `http://localhost` or a custom scheme, and says nothing about `file://` ([Clerk](https://clerk.com/docs/reference/electron/passkeys.md)). Apps that load their UI from `file://` or an app-specific scheme should therefore not plan on renderer WebAuthn; test it in your own app before relying on it.
- **Platform differences.** On macOS, Touch ID in renderer mode needs Electron 42 or later and `app.configureWebAuthn()`; on Linux only security keys work in renderer mode ([Clerk](https://clerk.com/docs/reference/electron/passkeys.md)).

## What native-biometrics does instead

`verify()` asks the OS to confirm that the person at the machine is its owner and returns a typed result to your app. No server, no origin, no relying party, so it works from `file://` and custom schemes. It is a consent check: code that can already modify your app can skip it. See [SECURITY-MODEL.md](SECURITY-MODEL.md) for exactly what it does and does not protect.

## Which to use

| You want to | Use |
|---|---|
| Sign users in to your service without passwords | Passkeys (a WebAuthn flow or a passkey library) |
| Unlock a local vault, reveal a saved secret, confirm a destructive action | native-biometrics |
| Both | Both (below) |

## They combine well

Use a passkey for the server login, once per sign-in. Use native-biometrics for the local step after that: re-unlock after the app locks, or confirm a sensitive action, without going back to the server. The two do not share state: a passkey login does not unlock local data, and a `verify()` success does not authenticate to your server.

## Sources checked

Checked 2026-12-10. Statements about Chromium, MDN and Clerk above are limited to what those pages say; where a page is silent (`file://`), this page says so rather than guessing.

- [MDN, Web Authentication API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API)
- [Chromium, origins that support WebAuthn](https://chromium.googlesource.com/chromium/src/+/main/content/browser/webauth/origins.md)
- [Clerk, Electron passkeys](https://clerk.com/docs/reference/electron/passkeys.md)
