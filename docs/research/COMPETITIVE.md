# Competitive analysis: biometric and consent packages for Electron, Node.js and Rust

Researched 2026-12-08. Every claim links its source; "inferred" marks a conclusion drawn from a source rather than stated by it. Re-check versions and dates before quoting this file publicly.

**Bottom line.** Nothing on npm or crates.io today combines Windows + macOS + Linux, window ownership on Windows, typed results, a real cancel, prebuilt binaries for every CPU, process isolation and a mock for tests. Each competitor wins on one axis: Electron's built-in is zero-install on macOS, `electron-windows-hello` ships both Windows CPUs in one package and exposes foreground rights for helper processes, `robius-authentication` covers mobile and has a Linux polkit start, `tauri-plugin-biometry` and `passport-desktop` store secrets behind biometrics. To be the best, native-biometrics must close five gaps: a published Rust crate (and Tauri plugin), key-bound secrets, focus rights for helper-process prompts, one Windows package for all CPUs, and a complete Linux backend. The backlog at the end turns each gap into an item.

---

## 1. Electron's built-in options and their bottlenecks

### 1.1 `systemPreferences.promptTouchID()` / `canPromptTouchID()`

| # | Bottleneck | Evidence | What native-biometrics does instead |
|---|---|---|---|
| E1 | **macOS only.** Nothing for Windows Hello or Linux. | Docs list both methods as macOS ([Electron docs](https://www.electronjs.org/docs/api/system-preferences)); Bitwarden and others asked for Windows Hello for years ([Bitwarden forum](https://community.bitwarden.com/t/support-windows-hello-unlocking/527)) | One API on Windows, macOS, Linux |
| E2 | **Touch ID only, no password fallback policy.** `canPromptTouchID` checks `LAPolicyDeviceOwnerAuthenticationWithBiometrics` ([original PR source](https://ayakael.net/mirrors/electron/commit/46a24c82ff115221d17f158911bb41f53a01c1e1)). That policy returns false in clamshell mode, even with an external Touch ID keyboard, per a developer report ([Apple forums](https://developer.apple.com/forums/thread/711838)). | Source + forum | `allowDevicePassword` (default true) picks `deviceOwnerAuthentication`, so clamshell and lockout still work |
| E3 | **Untyped failures.** The promise "rejects with an error message" ([original PR](https://github.com/electron/electron/pull/16707)); the docs example only logs `err` ([docs](http://beta.electronjs.org/docs/latest/api/system-preferences/)). Apps parse strings to tell cancel from lockout. | PR text, docs | Typed `code` + `why` / `fix` + raw `osCode` / `osDomain` |
| E4 | **No cancel, no timeout.** The API takes only `reason`. | Docs signature | `timeoutMs`, `AbortSignal`, `invalidate()` closes the dialog |
| E5 | **Crashed the app on an invalid reason** until fixed in Electron 42.9.1, 43.4.1 and 44 ([v42.9.1 notes](https://github.com/electron/electron/releases/tag/v42.9.1), [PR 52781](https://github.com/electron/electron/pull/52781)). Apps on older majors still crash. | Release notes | Validation in TS and again in Rust; nothing reaches Objective-C unchecked |
| E6 | **Consent only, not protection.** Its own docs: the API "will not protect your user data", suggesting keytar for the key ([doc mirror](https://jetbrains.github.io/kotlin-wrappers/kotlin-electron/electron.core/-system-preferences/prompt-touch-i-d.html)). keytar is no longer maintained (inferred from its archived repository; verify before quoting). An app using `safeStorage` cannot attach a biometric access control to the stored item ([issue writeup](https://github.com/swaff-y/thunder-desktop/issues/181)). | Docs, issue | Key-bound mode (PLAN Phase 12, backlog KB0) |
| E7 | **No reuse window.** `touchIDAuthenticationAllowableReuseDuration` is not exposed (node-mac-auth exposes it as `reuseDuration`, [npm](https://npmjs.com/package/node-mac-auth)). | Docs vs node-mac-auth | Candidate option `reuseWithinMs` (backlog CP6) |
| E8 | **No mock, no availability detail.** `canPromptTouchID()` is a boolean with no reason. | Docs | `isAvailable()` with reasons; `native-biometrics/testing` |

### 1.2 WebAuthn in the renderer, `app.configureWebAuthn`

| # | Bottleneck | Evidence |
|---|---|---|
| E9 | A passkey ceremony, not "is this the device owner?". Needs an origin the relying-party checks accept; `file://`, custom schemes and `localhost` fail ([Clerk docs](https://clerk.com/docs/reference/electron/passkeys)). |
| E10 | macOS Touch ID passkeys need Electron 42+ and `app.configureWebAuthn()` ([Clerk docs](https://clerk.com/docs/reference/electron/passkeys.md)). |
| E11 | Repeated macOS WebAuthn crashes and hangs fixed only in 2026: requests hanging until timeout, crashes when locale resources were missing ([v45.0.0-alpha.2 notes](https://newreleases.io/project/github/electron/electron/release/v45.0.0-alpha.2), [PR 51592](https://releases.electronjs.org/pr/51592)). |
| E12 | Long-standing issue: WebAuthn worked on Windows but not on macOS and Linux ([issue 24573](https://github.com/electron/electron/issues/24573)). |

Positioning: native-biometrics does not compete with passkeys. The README should say when to use a passkey library (Clerk, electron-webauthn) and when a consent prompt is the right tool.

---

## 2. npm packages

| Package | Platforms | Model | Binaries | Status | Main weaknesses |
|---|---|---|---|---|---|
| [`electron-windows-hello`](https://github.com/huhuanming/electron-windows-hello) | Windows x64, arm64 | Consent, window-owned; `checkAvailability`, `requestVerification({ windowHandle, message })`, `allowSetForegroundWindow(pid)` | Both CPUs in one package, chosen by `process.arch`; Node-API, Rust | New: 0 stars, 3 commits when read; Windows 10 interaction untested by its author | Windows only; errors **reject** (interop missing, destroyed window, API errors); overlapping calls return `DeviceBusy`; no timeout; no isolation, no mock, no logger |
| [`passport-desktop`](https://cdn.jsdelivr.net/npm/passport-desktop@0.1.2/README.md) | Windows (32/64-bit prebuilds) | Key-based (Microsoft Passport): create key, sign challenge | Prebuilt | Last push Aug 2023 ([ecosystems](https://awesome.ecosyste.ms/projects/github.com%2Fmarkusjx%2Fpassport-desktop)) | Windows only; inspired by GPL Bitwarden code (its README); no window ownership (2026-12-05 journal) |
| [`node-ms-passport`](https://github.com/MarkusJx/node-ms-passport) | Windows | Passport + credential storage | Built with cmake-js, needs VS, CMake, Windows SDK | Archived Aug 2023, deprecated for passport-desktop | Compiles on install |
| NodeRT `windows.security.credentials.ui` | Windows | Consent | node-gyp on install, VC++ runtime | Unmaintained since 2020 (`docs/MIGRATING-FROM-NODERT.md`) | Every failure mode this package was built to remove |
| [`node-mac-auth`](https://github.com/codebytere/node-mac-auth) | macOS | Consent, `reuseDuration` | 11 kB unpacked ([npm](https://npmjs.com/package/node-mac-auth)): no prebuilt binary, so it compiles on install (inferred) | Low downloads | macOS only; promise rejects with a reason string; needs an app bundle to own the prompt (its own README) |
| [`macos-touchid`](https://www.npmjs.com/package/macos-touchid), [`@neabyte/touchid`](https://www.pkgstats.com/pkg:@neabyte/touchid) | macOS | Consent | Build from source (`build:native` in its README) | Small | macOS only, compile step |
| [`@clerk/electron-passkeys`](https://www.npmjs.com/package/@clerk/electron-passkeys) | macOS 12+, Windows 10 1903+ | WebAuthn passkeys via AuthenticationServices / webauthn.dll | napi-rs, prebuilt optional packages | Active (Clerk) | Passkeys for Clerk only; "no native path on Linux" ([docs](https://clerk.com/docs/reference/electron/passkeys.md)) |
| [`electron-webauthn`](https://www.pkgstats.com/pkg:akey-electron-webauthn), [`electron-webauthn-mac`](https://www.pkgstats.com/pkg:electron-webauthn-mac) | macOS | WebAuthn passkeys | Signed app + entitlements required | Active | Passkeys, macOS only, entitlements |
| [`capacitor-biometric-authentication`](https://libraries.io/npm/capacitor-biometric-authentication) | Claims Windows Hello on Electron | WebAuthn-based | — | — | Inherits WebAuthn's origin limits (inferred from its keywords) |

---

## 3. Rust crates

| Crate | Platforms | Model | Notable | Weaknesses |
|---|---|---|---|---|
| [`robius-authentication`](https://docs.rs/crate/robius-authentication/0.3.1) 0.3.1 | Windows Hello, macOS/iOS Touch ID/Face ID, Android, Linux polkit | Consent; `PolicyBuilder` (`password`, `companion`, polkit `action_ids`); per-platform text | The most complete cross-platform Rust crate; Linux via polkit with a packaged `.policy` file | `authenticate` is synchronous with a callback; async "not implemented"; no window handle (`RawContext` is `()`); no cancellation described; Linux "currently incomplete"; on Linux `message` is unused because polkit reads the text from the action ([source](https://docs.rs/robius-authentication/0.3.1/src/robius_authentication/lib.rs.html)) |
| [`tauri-plugin-biometric`](https://v2.tauri.app/plugin/biometric/) (official) | Android, iOS; macOS Touch ID added in v2.5.0, Oct 2026 ([changelog](https://v2.tauri.app/release/biometric/)) | Consent + Android cipher | Official Tauri | No Windows or Linux |
| [`tauri-plugin-biometry`](https://docs.rs/crate/tauri-plugin-biometry/latest/source/README.md) | iOS, Android, macOS, Windows | Consent + biometric-protected data storage, passcode fallback | "Automatically focuses Windows Hello dialog" ([pkgstats](https://www.pkgstats.com/pkg:@choochmeque/tauri-plugin-biometry-api)) | Tauri only; no Linux |
| [`tauri-plugin-secure-element`](https://docs.rs/crate/tauri-plugin-secure-element/latest/source/README.md) | macOS/iOS Secure Enclave, Android, Windows | Hardware keys, signing, biometric-only keys | Key-bound focus | Beta; Tauri only |
| [`hardware-enclave`](https://docs.rs/hardware-enclave/0.1.3/src/hardware_enclave/auth.rs.html) | macOS, Windows | Capabilities + presence gate | Small | Early (0.1.x) |
| [`kael`](https://docs.rs/crate/kael/0.1.2/source/src/platform/linux/biometric.rs) | Linux fprintd | Spawns `dbus-send` processes | — | Child processes: exactly what security tools flag |
| [`zbus_polkit`](https://docs.rs/zbus_polkit/) | Linux | Building block: pure-Rust polkit proxy over zbus | Stable | Not a biometrics API; blocking `CheckAuthorization` during interaction |

---

## 4. What "the best" means, by axis

| Axis | Best today | native-biometrics today | Gap |
|---|---|---|---|
| Windows prompt owned by the app window | electron-windows-hello, native-biometrics | Yes (Windows 11), unowned fallback on Windows 10 | — |
| Helper-process prompt in front | electron-windows-hello (`allowSetForegroundWindow`), tauri-plugin-biometry (auto focus) | E12 pending, focus assist v0.2 | **CP1** |
| One package for all Windows CPUs | electron-windows-hello | Three packages (x64, arm64, ia32) | **CP2** |
| macOS Touch ID with password fallback, real cancel | none complete | Planned (`docs/plans/MACOS.md`) | Execute plan |
| Linux | robius (incomplete), Bitwarden (manual policy) | Planned (`docs/plans/LINUX.md`) | Execute plan |
| Typed results, never throws on expected outcomes | native-biometrics | Yes | — |
| Isolation (helper process), mock, self-check, logger | native-biometrics | Yes | — |
| Secrets bound to biometrics | tauri-plugin-biometry, passport-desktop, KeePassXC | Research only (KB0) | **CP3** |
| Usable from Rust and Tauri | robius, tauri plugins | Core not published (GR4) | **CP4** |
| Drop-in NodeRT replacement | none | GR1 planned | **GR1** |
| Mobile (iOS, Android) | robius, Tauri plugins | Out of scope | Decide (CP7) |
| Signed binaries | unknown for most | Unsigned (SignPath declined) | **CP5** |

---

## 5. Backlog items this analysis adds

| ID | Item | Why | Check |
|---|---|---|---|
| CP1 | Helper-process foreground rights on Windows: the main process grants `AllowSetForegroundWindow(helperPid)` before an isolated prompt; expose a documented flow and a `prompt.behind` test | electron-windows-hello documents this as required for utility-process prompts | E12 passes with `isolation: "process"`; dialog in front when the window is focused |
| CP2 | One Windows binding package holding x64, arm64 and ia32, chosen at load time (decision 0003 follow-up), mirroring the macOS universal decision | Removes the cross-CPU trap that `verify-package` only detects | An x64 CI machine building an arm64 app ships a working binary with no flags |
| CP3 | Key-bound mode across Windows (KeyCredentialManager), macOS (Keychain + access control, entitlement-gated), Linux (decide: none, or Secret Service + polkit gate) | Password managers need it; three competitors have some form | KB0 deliverables, then an experimental entry point |
| CP4 | Publish `native-biometrics-core` on crates.io with an async-friendly API, window handle support and cancel, plus `tauri-plugin-native-biometrics` for desktop | robius lacks window ownership and cancel; Tauri's official plugin lacks Windows and Linux | GR4 checks; a Tauri example on Windows, macOS, Linux |
| CP5 | Revisit signing: Windows Authenticode through another programme or a paid certificate; Apple Developer ID optional | Enterprise antivirus and `load_blocked`; trust signal versus competitors | Decision record |
| CP6 | `reuseWithinMs` on macOS (allowable reuse duration), documented as off by default | node-mac-auth offers it; avoids double prompts in unlock-then-confirm flows | Option layer + docs |
| CP7 | Decide mobile scope (React Native / Capacitor / Tauri mobile) explicitly in the README | robius and Tauri cover it; avoid being judged on it | README section |
| CP8 | A comparison page in the docs (this table, kept current) and a "when to use passkeys instead" section | Electron devs land on WebAuthn first | README links |
