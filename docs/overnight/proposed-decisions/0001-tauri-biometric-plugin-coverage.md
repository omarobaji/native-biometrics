# Proposed decision 0001: Tauri biometric plugin coverage (GR4b)

Status: proposed (owner to accept or reject). Date: 2026-12-13.

## Findings (from Tauri's own docs, fetched 2026-12-13)

- The official `@tauri-apps/plugin-biometric` JavaScript reference says it prompts
  for biometric authentication "on Android, iOS and macOS"; options such as
  `allowDeviceCredential` and `cancelTitle` are listed for Android, iOS and macOS.
  Windows and Linux are not mentioned.
  Source: https://v2.tauri.app/reference/javascript/biometric/
- The plugin index table at https://v2.tauri.app/plugin/ shows no platform marks
  for Biometric, and its description mentions only Android and iOS. The two pages
  disagree with each other, which is itself a sign that desktop is not a supported target.
- Conclusion: **desktop Windows is not covered by the official plugin.**
- A third-party plugin, `tauri-plugin-biometry` (MIT, not official), claims
  Windows support through the WebAuthn platform API with the PRF extension and
  Windows 11 only. It is a different mechanism (a passkey per app, key derived
  from PRF), not a plain user-consent prompt like `UserConsentVerifier`.
  Source: https://github.com/Choochmeque/tauri-plugin-biometry (claims not verified here).

## Proposal

1. Do **not** scaffold `tauri-plugin-native-biometrics` now. The core crate has
   `publish = false`, no crates.io name is reserved and docs.rs was never checked,
   so a plugin would depend on an unpublished crate.
2. Re-evaluate when the core crate is publishable (GR4a is done in CI, publishing
   is an owner action). A Tauri plugin would be a thin wrapper over `crates/core`
   exposing the same typed results; it needs a Windows device test (checklist).
3. Until then, mention in docs only what is verified above; do not claim Tauri support.

## Left for the owner

Accept/reject, and whether Tauri on Windows is worth a plugin at all.
