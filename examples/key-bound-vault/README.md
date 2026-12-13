# Key-bound vault (experimental)

**Situation:** a password manager. Skipping the Windows Hello prompt must not be enough to read the vault, and losing Windows Hello must not lose the vault.

`vault.ts` encrypts the data with one random **data key**, stored twice:

| Wrapped by | Opens with | Can be lost? |
|---|---|---|
| A protected key (`native-biometrics/experimental`) | Windows Hello | Yes: a Hello reset, a cleared TPM, a new PC |
| A key derived from the master password (scrypt) | The password | Only if the user forgets it |

Copy that shape. An app that encrypts its data with the protected key alone **will** lose users' data.

- Turning Hello on prompts twice: once to create the key, once to use it.
- On `key_not_found` (from the package) or `key_changed` (this example's own code: the key no longer opens the stored copy), show the password field, then let the user turn Hello on again.
- Turning Hello on always makes a new key (`delete()`, then `create()`): a key left from an interrupted setup is never reused.
- `rotateKeys` is for a suspected compromise: a new data key and new salt, the data encrypted again, the Hello copy dropped. A released key works until it is replaced, so replacing only the Hello key is not enough: whoever read it may also hold the data key.
- Every key is wiped with `fill(0)` after use. The decrypted text is an ordinary string, which JavaScript cannot wipe.

Windows only for now. Guide: [docs/KEY-BOUND-MODE.md](../../docs/KEY-BOUND-MODE.md). What this does and does not protect: [docs/SECURITY-MODEL.md](../../docs/SECURITY-MODEL.md#key-bound-mode-experimental).
