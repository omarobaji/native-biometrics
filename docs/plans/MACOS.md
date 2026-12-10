# native-biometrics: macOS Touch ID support plan

Written 2026-12-07 · @omarobaji · Saved from the Claude Doc; this file is now the source of truth.

## Summary

Clean macOS support is feasible and mostly additive: one new `MacAuthenticator` in `crates/core` behind the existing `Authenticator` trait, a universal macOS binary package, and small additive changes to options, messages and the loader. No public API breaks, and no existing result code changes meaning.

- **Why it fits:** LocalAuthentication is asynchronous and callback-based, like the WinRT path. The client, single flight, timeouts, isolation modes, Electron helpers and mock all sit above the trait and keep working.
- **Where macOS is better:** `LAContext.invalidate()` closes an open prompt, so `timeout` and `aborted` really end the dialog and `prompt_still_open` never happens on a Mac.
- **What code cannot fix:** there is no owner-window parameter (the system places the dialog); no hosted or cloud Mac has a Touch ID sensor; and key-bound secrets (v1.x) need keychain entitlements that only a signed app with a provisioning profile has.
- **Biggest prerequisite:** a Mac with Touch ID on your desk. CI can build and gate the binary, but eight hardware spikes (S1–S8) decide details before the code depends on them; S1–S2 gate the Rust core (S3 runs after the binding exists, MAC-020).
- **Effort:** about 60–85 hours to a releasable macOS build, against the 30–45 hours PLAN.md Phase 11 estimates today; the difference is spikes, the universal package and platform-aware docs.

Design (six boards: overview, runtime flow, error mapping, scenarios, shipping, options and repo layout): [`design/macos/`](../../design/macos/README.md). Open the static snapshots in `design/macos/snapshots/` in any browser. Ticket-level steps: [`MACOS-RUNBOOK.md`](MACOS-RUNBOOK.md). How this compares to Electron's built-in Touch ID and every other package: [`docs/research/COMPETITIVE.md`](../research/COMPETITIVE.md).

## What the repository already has for macOS

The whole repo was read (Rust crates, TS package, tests, scripts, workflows, docs, `local/` decisions and journals). macOS was anticipated from Phase 0, so most of the work is filling in seams that already exist.

| Where | What is already there | What it means for macOS |
| --- | --- | --- |
| `crates/core/src/authenticator.rs` | `Authenticator` trait: non-blocking `availability()` and `verify()`, one result per call, `PendingVerification::cancel()` | `MacAuthenticator` implements it; no trait change |
| `crates/core/src/completion.rs` | Exactly-once `Completion` with property tests for complete / cancel / drop races | Reused as is for the LAContext reply block |
| `crates/core/src/types.rs` | `OsError.code` documented as "Windows HRESULT, macOS LAError code"; `Outcome` and `Availability` enums | Add an error domain; no new variants needed for consent mode |
| `crates/core/src/lib.rs` | `system_authenticator()` returns `UnsupportedAuthenticator` on every non-Windows OS; `windows_hello` module behind `cfg(windows)` | Add `cfg(target_os = "macos")` branch and a `local_authentication` module |
| `crates/node/src/lib.rs` | Thin napi layer, `catch_unwind` on every export, env cleanup hook cancels pending prompts, owner passed as a decimal string | Works unchanged; add a policy argument and `osDomain` |
| `crates/node/build.rs` | VERSIONINFO only when the target OS is Windows | Nothing to change for macOS |
| `packages/.../loader.ts` | `SUPPORTED_TARGETS` lists only `win32-*`; mac `wrong_arch` message ("incompatible architecture") already classified; ASAR check covers macOS | Add darwin entries pointing to the universal package; new signature-rejected reason |
| `packages/.../validate.ts` | `toOwnerHandle()` reads 4- or 8-byte handle buffers | macOS `getNativeWindowHandle()` is an 8-byte `NSView*`: parses fine, must be ignored natively |
| `packages/.../messages.ts` + `docs/ERRORS.md` | One message set per code; `not_configured` and `retries_exhausted` already mention macOS; `load_blocked` says "Windows refused" | Needs platform-aware text and macOS rows; the drift test keeps them in sync |
| `packages/.../electron/index.ts` | Restores windows with Electron's own API, aborts on close, quit, suspend and lock-screen | Reused; on macOS abort now closes the dialog |
| `test/loader.test.ts` | A row expects `darwin/arm64` to be `unsupported_platform` | That row changes (use another platform) |
| `package.json` `napi.targets`, `scripts/build-native.mjs`, `rust-toolchain.toml`, `deny.toml` | Windows targets only; the build script skips the native step on macOS | Add Apple targets everywhere; deny.toml must check Apple dependency graphs |
| `.github/workflows/*.yml` | Ubuntu + Windows jobs, all actions pinned to SHAs | Add macOS jobs (pinned the same way) |
| `PLAN.md` Phase 11, decisions 0003/0011/0013 | Rough macOS outline: `objc2`, `allowDevicePassword`, a draft LAError table, `darwin-x64`/`darwin-arm64` packages | This plan refines it; the draft table maps `systemCancel` to `aborted`, which this plan changes (see error contract) |

## Target architecture

Everything above the napi boundary stays as it is; macOS adds one Rust module and one worker thread. The runtime flow is drawn on the canvas board "verify() on macOS".

### crates/core: `MacAuthenticator`

- **Bindings:** `objc2-local-authentication` 0.3.x with the `block2` feature, plus `objc2` and `objc2-foundation`, all as `[target.'cfg(target_os = "macos")'.dependencies]`. No Swift, no C shim, no build-time SDK headers. These crates are licensed Zlib OR Apache-2.0 OR MIT, which the current `deny.toml` allow-list accepts through MIT.
- **Threading:** one dedicated thread, `native-biometrics-la`, owns every `LAContext` call (create, `canEvaluatePolicy`, `evaluatePolicy`, `invalidate`). It mirrors the WinRT thread in `windows_hello.rs` (`run_on_la_thread(job)`, `OnceLock<Sender<Job>>`). Each job runs inside `objc2::rc::autoreleasepool`, because the thread has no run loop to drain autoreleased objects. This avoids claiming `Send`/`Sync` for `LAContext`, which Apple does not document as thread-safe.
- **verify():** create a fresh `LAContext` per request; set `localizedCancelTitle` / `localizedFallbackTitle` when given; call `evaluatePolicy(policy, reason, reply)`. Keep the context in an `Arc<Mutex<Option<Retained<LAContext>>>>` owned by the job so `cancel()` can post `invalidate()` to the same thread.
- **Reply block:** runs on a private framework queue. Its body is wrapped in `catch_unwind` (a Rust panic must never unwind into Objective-C), maps `(success, NSError)` to `Result<Verification, CoreError>` and delivers through `Completion`. After our own `invalidate()` the reply is `appCancel`; the caller already received `Canceled`, so it is dropped exactly as on Windows.
- **Defensive argument checks in Rust:** reject an empty reason before calling Objective-C. Electron's own `promptTouchID` crashed with `NSInvalidArgumentException` on an empty or non-UTF-8 reason; an Objective-C exception crossing into Rust aborts the process, so the core must never pass such a value.
- **Owner window:** ignored. `VerifyRequest.owner` is accepted for API parity, never dereferenced (from a helper process it is a pointer into another process). `Verification.owned` is `false`, `owner_in_background` is `false`, `window_restored` is `false`.
- **Types:** `OsError` gains `domain: Option<String>` (`"com.apple.LocalAuthentication"` for LAError, otherwise the NSError domain). `VerifyRequest` and `availability()` gain a `policy: Policy { allow_device_password: bool, fallback_title: Option<String>, cancel_title: Option<String> }`; Windows ignores the fields it cannot honour and reports that (see API changes). `Availability` stays as is; a separate `biometry: BiometryKind { None, TouchId }` travels next to it.

### crates/node

- `availability(policy)` and `startVerify(owner, message, ifHidden, policy)` take a small policy object; TS always passes it, so there is no compatibility shim.
- `NativeError` gains `osCode` and `osDomain`; `hresult` stays for Windows. `NativeInfo.crtStatic` is `false` on macOS, which self-check must report as expected, not as a problem.
- `catch_unwind`, the env cleanup hook and the `mock` feature are unchanged; the mock gains macOS outcomes (`user_fallback`, `system_cancel`, `lockout`, `not_interactive`) so TS tests can drive them on Linux.

### packages/native-biometrics

- **Loader:** `darwin-x64` and `darwin-arm64` both map to `@native-biometrics/binding-darwin-universal` and `native-biometrics.darwin-universal.node`. A dlopen message containing "different Team IDs" or "code signature" maps to a new `loadReason: "signature_rejected"`.
- **Client:** unchanged policy logic. On macOS a passed `window` logs `prompt.system_placed` at debug, not `prompt.owner_ignored` at warn (it would fire on every Mac prompt).
- **Messages:** `MESSAGES` gets a per-platform override map (`PLATFORM_MESSAGES.darwin`), and `errorFor()` picks by `process.platform`. `docs/ERRORS.md` gets macOS sub-rows; `test/messages.test.ts` parses both.

### Electron helpers

No API change. `registerBiometricsIpc` still restores and shows the window first (useful on macOS so the user sees the app the dialog names), passes it along (ignored natively) and aborts on close, quit, suspend and lock-screen. On macOS those aborts now close the dialog. Whether to recommend `isolation: "process"` on macOS waits for spike S3.

## Public API changes

All changes are additive, so existing Windows callers compile and behave the same. The package is still 0.x, but none of these needs a breaking release.

| Surface | Change | Default | Windows behaviour |
| --- | --- | --- | --- |
| `createBiometrics({ defaults, platforms, lock, onUnsupportedOption })` | The integrating app sets every verify option once, per platform if needed, and can lock it (see Options and who controls them) | Built-in defaults below | Same |
| `verify({ allowDevicePassword })` | `true` → `LAPolicy.deviceOwnerAuthentication` (Touch ID, Mac password, Apple Watch where enabled); `false` → `.deviceOwnerAuthenticationWithBiometrics` (Touch ID only) | From client config; built-in `true` (D-M1) | Hello always offers the PIN, so `false` cannot be enforced: `onUnsupportedOption` decides (`"fail"` → `unsupported_platform`, `"warn"` → prompt and log) (D-M2, D-M9) |
| `isAvailable({ allowDevicePassword })` | Uses the client's resolved policy; a per-call override is allowed unless locked | From client config | Same rule as `verify()` |
| `Availability` (available) | Adds `biometryType: "touch_id" \| "windows_hello" \| "none"` and `biometricsOnly: boolean` | — | `"windows_hello"`, `biometricsOnly: false` |
| `UnavailableReason` | Adds `retries_exhausted` (Touch ID locked out, Touch ID-only policy) | — | Never returned |
| `verify({ reason })` | `string` or `{ default: string; macos?: string; windows?: string }`; may come from `defaults`; the 250-code-point cap applies to each string | Required in the call or in `defaults` | Uses `windows ?? default` |
| `verify({ fallbackTitle, cancelTitle })` | macOS button titles; `fallbackTitle: ""` hides "Use Password…" in Touch ID-only mode | system titles | Ignored, logged at debug |
| `error.details` | Adds `osDomain`, `subReason`, `userFallback`, `canceledBy`, `lockedOut`, `unsupportedOption`; `osCode` already documented | — | `hresult` unchanged |
| `LoadReason` | Adds `signature_rejected` | — | Not produced |
| `window`, `ifWindowHidden`, `focusAssist` | Accepted on macOS; `window` ignored natively; `ifWindowHidden` honoured by the Electron helper only | unchanged | unchanged |
| `registerBiometricsIpc({ rendererOptions, resolveOptions })` | Allow-list of renderer keys (default `reason`, `timeoutMs`) and per-window options from the main process | — | Same |
| `client.options`, `selfCheck()` | Resolved, frozen config (no reason text); self-check adds it plus `runtime.osVersion` and `availability.biometryType`; `crtStatic: false` is normal on macOS | — | Same |

Why the reason object: macOS renders the text as ““AppName” is trying to \<reason>”, while Windows shows it as given. "Unlock your workspace" therefore reads badly on a Mac; "unlock your workspace" reads oddly on Windows. Apps that ship one string get docs guidance (write a verb phrase); apps that care pass both.

Example in an Electron main process:

```ts
const result = await biometrics.verify({
  reason: { default: "Unlock your workspace", macos: "unlock your workspace" },
  window: BrowserWindow.fromWebContents(event.sender) ?? undefined, // owner on Windows, ignored on macOS
  allowDevicePassword: true, // Touch ID or Mac password; Hello PIN on Windows
});
if (!result.ok && result.code === "canceled" && result.error.details.userFallback) {
  showPasswordField(); // user chose "Use Password…" in Touch ID-only mode
}
```

## Options and who controls them

The app that installs the package decides every policy once, in `createBiometrics()`; individual calls may adjust only what the app leaves open, and the renderer never sets a security option. Today `createBiometrics()` takes only `isolation`, `logger` and `helperStartupTimeoutMs`, and every `verify()` option is per call; this adds three config keys and a resolution order, all additive.

### Resolution order

Each `verify()` and `isAvailable()` resolves its options from four layers; a later layer wins unless the option is locked.

| # | Layer | Set by | Example |
| --- | --- | --- | --- |
| 1 | Built-in defaults | The package | `allowDevicePassword: true`, `ifWindowHidden: "restore"`, no timeout |
| 2 | `defaults` | The integrating app, in `createBiometrics()` | `allowDevicePassword: false` |
| 3 | `platforms.win32` / `platforms.darwin` | The integrating app | `darwin: { fallbackTitle: "" }`, `win32: { focusAssist: true }` |
| 4 | Per call | Code calling `verify()` | `timeoutMs: 30_000` |
| — | `lock` | The integrating app | `lock: ["allowDevicePassword"]`: a call that passes a different value throws `invalid_argument` (through Electron IPC it resolves `invalid_argument`) |

```ts
// main.ts: the app decides policy once
export const biometrics = createBiometrics({
  isolation: "process",
  defaults: {
    allowDevicePassword: false, // Touch ID / Hello biometrics only
    reason: { default: "Unlock your vault", macos: "unlock your vault" },
  },
  platforms: {
    darwin: { fallbackTitle: "" }, // no "Use Password…" button
    win32: { focusAssist: true },
  },
  lock: ["allowDevicePassword"],
  onUnsupportedOption: "fail", // Windows cannot enforce biometrics-only
});

await biometrics.verify({ timeoutMs: 60_000 });                 // ok
await biometrics.verify({ allowDevicePassword: true });         // throws invalid_argument (locked)
```

### Which options can be set where

| Option | `defaults` / `platforms` | Lockable | Per call | Renderer (Electron IPC) |
| --- | --- | --- | --- | --- |
| `allowDevicePassword` | Yes | Yes | Yes, unless locked | No |
| `reason` (string or per-platform object) | Yes | Yes | Yes; required somewhere | Yes |
| `timeoutMs` | Yes | Yes | Yes | Yes, if allow-listed (default list) |
| `ifWindowHidden` | Yes | Yes | Yes | No |
| `fallbackTitle`, `cancelTitle` (macOS) | Yes | No | Yes | No |
| `focusAssist` (Windows) | Yes | Yes | Yes | No |
| `isolation`, `logger`, `helperStartupTimeoutMs` | Client config only | — | No | No |
| `onUnsupportedOption` | Client config only | — | No | No |

**Options a platform cannot honour.** `onUnsupportedOption` decides what happens when the resolved options ask for something this OS cannot do, today only `allowDevicePassword: false` on Windows (Hello always offers the PIN). `"fail"` (recommended default, D-M9): `isAvailable()` answers `unsupported_platform` with `details.unsupportedOption: "allowDevicePassword"`, and `verify()` resolves the same without prompting. `"warn"`: prompt anyway and log `option.unsupported`. A stricter policy the app asked for is never weakened silently.

**Electron.** `registerBiometricsIpc()` gains `rendererOptions` (default `["reason", "timeoutMs"]`), the only keys a renderer request may carry; anything else is refused with `invalid_argument`. It also gains `resolveOptions(webContents)`, so the main process can choose options per window (a settings window stricter than the main one). Locks apply to both.

**Inspection.** `client.options` exposes the resolved, frozen config (no reason text), and `selfCheck()` includes it, so a support log shows which policy was in force.

**Why code-only config.** No `package.json` field and no environment variable sets policy: bundled apps lose `package.json` lookups, several clients in one app need different policies, tests need isolation, and an environment variable could be changed on a user's machine to weaken the check. `NATIVE_BIOMETRICS_DEBUG=1` stays the only variable, and it only affects logging.

The exported `biometrics` default client keeps the built-in defaults; apps that want a policy create their own client (the README says so).

## Error contract on macOS

No new `verify()` code is needed: every LAError lands on a code the package already ships, with the raw `osCode` and `osDomain` kept (principle 3 of `docs/ERRORS.md`). Numeric values below are from LAError.h and must be confirmed on a device in spike S1 before the mapping table is frozen in a unit test.

| LAError (code) | When it happens on a Mac | Result code · details | Owner |
| --- | --- | --- | --- |
| success | Touch ID, password or Watch accepted | `verified` | App |
| userCancel (−2) | Cancel or Esc | `canceled` | App |
| userFallback (−3) | Touch ID-only policy, user clicked the fallback button | `canceled` · `userFallback: true` | App |
| systemCancel (−4) | System ended it (another system prompt took over; sleep and user switch untested). Not a screen lock: the dialog stays open (S7.1, 2026-12-10) | `canceled` · `canceledBy: "system"` | OS |
| appCancel (−9) | Our own `invalidate()` after timeout, abort or quit | none: TS already resolved `timeout` / `aborted`; late reply logged at debug | Package |
| authenticationFailed (−1) | Repeated wrong fingerprint or password; the dialog gave up | `retries_exhausted` · `lockedOut: false` | OS |
| biometryLockout (−8) | Too many failures across prompts; Touch ID locked until the password is used | `retries_exhausted` · `lockedOut: true` | OS |
| biometryNotEnrolled (−7) | Sensor present, no fingerprints | `not_configured` · `subReason: "no_fingerprints"` | OS |
| passcodeNotSet (−5) | Account has no login password | `not_configured` · `subReason: "no_password"` | OS |
| biometryNotAvailable (−6) | No sensor, lid closed on an external display, VM or CI Mac, possibly MDM | `device_not_present` | OS |
| biometryNotPaired (−12) | Desktop Mac, no Touch ID keyboard paired | `device_not_present` · `subReason: "keyboard_not_paired"` | OS |
| biometryDisconnected (−13) | Touch ID keyboard off or disconnected | `device_not_present` · `subReason: "keyboard_disconnected"` | OS |
| companionNotAvailable (−11) | Watch / companion policy, none nearby | `device_not_present` | OS |
| notInteractive (−1004) | No UI possible: SSH, launch agent, no GUI session | `device_not_present` · `subReason: "no_ui"` | OS |
| invalidContext (−10), invalidDimensions (−14) | Reused or invalidated context: a bug here | `unknown` | Package |
| any other NSError | Other domain, or a code from a newer macOS | `unknown` with raw domain, code, message | Package |

**Availability** uses `canEvaluatePolicy(policy)` with the same table. Lockout in Touch ID-only mode answers the new `retries_exhausted` reason. With the default policy, lockout and clamshell still answer `available` (password), with `biometryType` saying whether Touch ID is usable.

**Changes from the draft in PLAN.md Phase 11:** `systemCancel` maps to `canceled` with `canceledBy: "system"`, not `aborted`, because `docs/ERRORS.md` defines `aborted` as the app's own AbortSignal and its UX ("nothing to show") would hide a prompt the user never finished. `authenticationFailed` maps to `retries_exhausted`, matching Windows' `RetriesExhausted` (the dialog gave up after failed attempts); the old "decide after testing" note is closed by `lockedOut` telling the two apart.

**Message changes** (kept in sync by `test/messages.test.ts` and `test/error-contract.test.ts`):

- `not_configured.fix`: add the macOS Touch ID settings link next to `ms-settings:signinoptions` (exact URL scheme confirmed in spike S1).
- `retries_exhausted.why`: drop "PIN" wording on macOS ("until the Mac password is used").
- `device_not_present.why`: add clamshell and Touch ID keyboards.
- `timeout` and `aborted`: the "Windows keeps its dialog open" sentence becomes Windows-only; on macOS the dialog closes.
- `prompt_still_open`: documented as Windows-only (already true in code).
- `load_blocked`: "The OS refused to load the native binary"; macOS fix mentions Gatekeeper quarantine.
- New `signature_rejected` load reason: "The app's code-signing rules rejected the native binary"; fix: sign the app so nested code is re-signed with the app's Team ID (electron-builder and Forge do this when signing is configured).

## Scenarios and limitations

Thirty-three macOS scenarios are mapped on the canvas board "macOS scenarios and limitations" with an owner each; they go into `design/SCENARIOS.md` as M-prefixed rows next to the Windows ones. The rows below are the ones that shape the design or limit it.

### Hard limitations (no code fixes these)

| Limitation | Effect | What the package does |
| --- | --- | --- |
| No owner-window parameter in LocalAuthentication | The dialog is placed by the system; W1, W5 and "owned" have no macOS meaning | Accept `window`, ignore it natively, document it; Electron helper still restores and shows the window |
| Touch ID only from a standard app context (Apple DTS) | Launch agents, daemons, the lock screen and authorization plug-ins cannot prompt | `notInteractive` → `device_not_present` / `no_ui`; documented as unsupported |
| No Touch ID on GitHub runners, VMs or cloud Macs | CI can never show or answer a real prompt | CI tests availability and loading only; prompts are tested by hand |
| Data-protection keychain needs restricted entitlements authorised by a provisioning profile | Key-bound mode (v1.x) cannot work in plain Node, an unsigned app or a CLI; `-34018` (errSecMissingEntitlement) | Typed `needs_entitlement` error; consent mode unaffected (D-M8) |
| `biometryCurrentSet` items are invalidated when fingerprints change | A stored key-bound secret disappears after enrolling a finger | Documented; app re-enrols; domain state lets it detect the change first |
| macOS shows ““App” is trying to \<reason>” | One reason string cannot read well on both OSes | Reason object (`{ default, macos }`) plus docs guidance |
| Remote control (Screen Sharing) | With the password allowed, a remote user who knows the password passes the check | Documented trade-off; apps that need presence use `allowDevicePassword: false` |

### Open behaviour (answered by spikes before code depends on it)

- **Plain Node CLI (MR2):** whether the dialog shows, and with which name and icon, when no app bundle owns the process. `node-mac-auth` warns that without an app bundle the API may appear not to run; Rust CLIs using `objc2-local-authentication` report working prompts. Spike S2.
- **Helper process (MR3):** with `isolation: "process"` the prompt comes from an Electron Helper bundle; the name or icon may be the Helper's. Spike S3 decides whether macOS docs recommend `"none"`.
- **Background app and Spaces (MR4):** password managers report Touch ID dialogs losing focus with full-screen Spaces. Spike S4.
- **Concurrent prompts (MR7):** two clients or two apps at once: queued, or the first ends with `systemCancel`. Spike S5.
- **First call after login (MC7):** Apple's forums report the first evaluation after logon failing. Spike S6; if real, retry availability once.

### Scenarios that behave better than on Windows

- Timeout, abort, window close, app quit, sleep and lock all close the dialog (`invalidate()`); no stale modal dialog, no `prompt_still_open`.
- Clamshell mode, lockout and unpaired keyboards still allow the Mac password under the default policy, so an "Unlock with Touch ID" button rarely dead-ends.

## Packaging, signing, CI and release

Ship one universal macOS package, built and gated on GitHub's macOS runners, ad-hoc signed, with a macOS 11.0 floor.

**Package (D-M3).** `@native-biometrics/binding-darwin-universal` with `os: ["darwin"]` and no `cpu` field, holding `native-biometrics.darwin-universal.node` (arm64 + x86\_64 slices). npm installs it on every Mac, so an Intel machine building an arm64 app needs no `--cpu` flag. In a universal Electron build the identical, already-universal file is kept as it is by the merge step, so apps need no `singleArchFiles` setting. The alternative, per-arch `darwin-x64` / `darwin-arm64` packages (decision 0013's wording and the napi-rs default), brings back the cross-CPU trap and forces `singleArchFiles`, as Bitwarden's config does. Decisions 0003 and 0013 get an amendment.

**Minimum macOS (D-M6).** `MACOSX_DEPLOYMENT_TARGET=11.0`, the floor of Node 22's official binaries. Electron 38–43 need macOS 12 and Electron 44+ needs macOS 13, so Electron apps already require more. Every LocalAuthentication API used here predates 11.0.

**Signing (D-M4).** v1 ships ad-hoc signed: the arm64 linker signs ad hoc, and the merged universal file is re-signed with `codesign -s -` and checked with `codesign -v`. Electron apps re-sign nested code with their own Team ID when they sign and notarise, which hardened-runtime library validation requires anyway. There is no free macOS equivalent of SignPath; a Developer ID certificate costs a yearly Apple Developer membership. Revisit only if `signature_rejected` shows up in real reports.

**Build and gates (new `scripts/check-macho.mjs`, mirroring `check-deps.mjs`):**

1. Build `aarch64-apple-darwin` and `x86_64-apple-darwin` in release on an arm64 runner (`napi_build::setup()` already adds `-undefined dynamic_lookup`).
2. Merge with `lipo -create` (or the napi-rs universal step), ad-hoc sign, verify.
3. `otool -L` allow-list: `libSystem.B.dylib`, `libobjc.A.dylib`, Foundation, CoreFoundation, LocalAuthentication (Security added with key-bound mode). Anything else fails.
4. `vtool -show-build` (or `otool -l`): `minos 11.0` on both slices; `lipo -info` shows both architectures.
5. Size budget per slice (the existing 1.5 MB rule), not per universal file.
6. Load under arm64 Node and under x64 Node, run `self-check`; availability must resolve and must never prompt.

**CI jobs (all actions pinned to SHAs like today; `check-workflows.mjs` covers them):**

| Job | Runner | Proves |
| --- | --- | --- |
| Rust · Apple compile check | `ubuntu-latest` | `cargo check` + clippy for both Apple triples without linking (objc2 is plain Rust; confirm in M3) |
| cargo-deny | `ubuntu-latest` | `deny.toml` `[graph] targets` gain both Apple triples, so objc2 crates are licence- and advisory-checked |
| macOS · build and gates | `macos-26` (arm64) | Release build, universal merge, Mach-O gates, Rust core tests incl. mapping tables, real binding with the mock authenticator |
| macOS · availability smoke | `macos-26` (arm64) | Real binary answers `isAvailable()` without a sensor (`device_not_present` or `not_configured`), never hangs |
| macOS · x64 load | `macos-15-intel` | x86\_64 slice under x64 Node; GitHub calls this the last Intel image, supported to August 2027 |
| TypeScript | `ubuntu-latest` | Mock suite, darwin loader rows, macOS message rows, ERRORS.md drift |

**Release.** `binding-darwin-universal` joins the optional dependencies injected at publish (`scripts/inject-bindings.mjs`), versioned with the Windows bindings (`check-versions.mjs`), published with provenance. `verify-package --platform darwin` checks a packaged `.app` contains the binary outside `app.asar`. `docs/PACKAGING.md` gains a macOS section: `asarUnpack`, universal builds, signing and notarising.

## Repository layout

Platform code moves under one `platform/<os>/` folder per layer before any macOS code lands, in a moves-only PR (part of M0) so history stays readable and behaviour does not change. Today Windows code sits next to shared code (`crates/core/src/windows_hello.rs`, `hresult.rs`), messages and loader targets are one file each, tests and scripts are flat folders, and docs mix Windows-only and shared topics.

### Target tree

```text
native-biometrics/
├─ crates/
│  ├─ core/                           Rust, no Node dependency
│  │  └─ src/
│  │     ├─ lib.rs                    system_authenticator(), build_info()
│  │     ├─ authenticator.rs          Authenticator trait, PendingVerification
│  │     ├─ types.rs                  Availability, Outcome, Policy, OsError (+ domain)
│  │     ├─ completion.rs             exactly-once delivery
│  │     ├─ mock.rs                   MockAuthenticator (feature mock)
│  │     └─ platform/
│  │        ├─ mod.rs                 cfg dispatch, the only place with target_os checks
│  │        ├─ unsupported.rs
│  │        ├─ windows/
│  │        │  ├─ mod.rs              module wiring; hresult on every OS in tests
│  │        │  ├─ hello.rs            WindowsAuthenticator (was windows_hello.rs)
│  │        │  ├─ winrt_thread.rs     MTA worker thread
│  │        │  ├─ window.rs           owner checks, Hello dialog detection
│  │        │  └─ hresult.rs          pure mapping, tested on every OS
│  │        └─ macos/
│  │           ├─ mod.rs              module wiring; laerror on every OS in tests
│  │           ├─ local_authentication.rs  MacAuthenticator
│  │           ├─ la_thread.rs        LocalAuthentication worker + autorelease pools
│  │           └─ laerror.rs          pure mapping, tested on every OS
│  └─ node/                           napi-rs binding (unchanged shape)
│     ├─ build.rs                     Windows VERSIONINFO only
│     └─ src/lib.rs
├─ packages/native-biometrics/        the npm package users install
│  ├─ src/
│  │  ├─ index.ts  client.ts  codes.ts  driver.ts  errors.ts  make-error.ts  logger.ts
│  │  ├─ options/                     validate.ts, resolve.ts (layers, locks, platforms)
│  │  ├─ loader/                      index.ts, targets.ts (platform table), classify.ts
│  │  ├─ messages/                    index.ts, common.ts, win32.ts, darwin.ts
│  │  ├─ isolation/                   helper, protocol, process driver
│  │  ├─ electron/                    IPC handler, preload bridge
│  │  ├─ cli.ts  self-check.ts  testing.ts  native.d.ts
│  └─ test/
│     ├─ unit/                        client, options, errors, messages, logging
│     ├─ loader/  isolation/  electron/
│     ├─ platform/win32/  platform/darwin/   platform-specific mapping and message rows
│     └─ types/                       public-api.test-d.ts, exports
├─ npm/                               generated platform packages
│  ├─ win32-x64-msvc/  win32-arm64-msvc/  win32-ia32-msvc/
│  └─ darwin-universal/
├─ scripts/
│  ├─ build/                           build-native, inject-bindings, sync-package-docs
│  ├─ check/                           check-pe (was check-deps), check-macho, check-size,
│  │                                   check-versions, check-workflows, check-package (+ tests)
│  ├─ device/                          smoke-native, probe-cancel, la-probe
│  └─ setup/                           check-prereqs.ps1, check-prereqs-macos.sh
├─ docs/
│  ├─ ERRORS.md  PACKAGING.md  MIGRATING-FROM-NODERT.md  INTEGRATION-TESTING.md
│  ├─ platforms/                       windows.md, macos.md (from ARCHITECTURE §10–§11)
│  └─ device-testing/                  windows.md, macos.md (DEVICE-TESTING.md split)
├─ examples/                          unchanged; electron-unlock becomes platform-aware
├─ spikes/                            windows/, macos/ (throwaway, never imported)
├─ design/                            scenario canvas exports, snapshots
├─ .github/workflows/                 ci.yml, binaries.yml (Windows + macOS matrix), audit, codeql
└─ local/                             private log (gitignored)
```

### Layout rules

1. OS-specific code lives only under `platform/<os>/` (Rust) or a file named for the OS (`messages/darwin.ts`, `test/platform/darwin/`). Shared files contain no OS checks except `platform/mod.rs` and `loader/targets.ts`.
2. Pure mapping tables (HRESULT, LAError) are OS-independent files, so Linux CI tests them.
3. Tests mirror `src/` folders; a new source folder gets a matching test folder.
4. Scripts are grouped by purpose; each `check/*.mjs` keeps its `*.test.mjs` beside it.
5. A future Linux backend adds `platform/linux/`, `messages/linux.ts`, `npm/linux-*` and `docs/platforms/linux.md`, nothing else.

### Moves (one PR, no behaviour change)

| From | To |
| --- | --- |
| `crates/core/src/windows_hello.rs` | `crates/core/src/platform/windows/{mod,winrt_thread,window}.rs` |
| `crates/core/src/hresult.rs` | `crates/core/src/platform/windows/hresult.rs` |
| `crates/core/src/unsupported.rs` | `crates/core/src/platform/unsupported.rs` |
| `packages/.../src/validate.ts` | `src/options/validate.ts` (+ new `resolve.ts` in M4) |
| `packages/.../src/loader.ts` | `src/loader/{index,targets,classify}.ts` |
| `packages/.../src/messages.ts` | `src/messages/{index,common,win32}.ts` |
| `packages/.../test/*.test.ts` (24 files at `601ced8`; exact list in decision 0023 and MAC-003) | `test/{unit,loader,isolation,electron,platform/win32,types}/` |
| `scripts/*.mjs`, `check-prereqs.ps1` | `scripts/{build,check,device,setup}/` |
| `docs/DEVICE-TESTING.md` | `docs/device-testing/windows.md` |
| ARCHITECTURE.md §10 | `docs/platforms/windows.md` (ARCHITECTURE keeps a short link) |

Everything that names these paths is updated in the same PR: root and package `package.json` scripts, `tsdown.config.ts`, `vitest.config.ts`, both workflows, `check-workflows.mjs`, `check-package.mjs` (exact tarball list), CONTRIBUTING, SETUP, ARCHITECTURE §3, README links. Use `git mv` so history follows. Decision record 0023 amends 0013 (repo layout). Note: the folder-access shell used for this review cannot delete files, so the move runs on your machine (or after granting delete permission).

## Phased plan

Nine steps, M0–M8, replace the task list of PLAN.md Phase 11. Hardware spikes (M1) come before the core is frozen; CI work (M6) can run in parallel with M4–M5. Each step follows the repo's rules: feature file first, journal per session, docs in the same PR, CI green.

```mermaid
flowchart LR
  M0["M0 Decisions, restructure<br/>6–9 h"] --> M1["M1 Hardware spikes<br/>8–10 h · gate: S1–S2"]
  M1 --> M2["M2 Rust core<br/>12–16 h"] --> M3["M3 Bindings, build<br/>5–7 h"]
  M3 --> M4["M4 TypeScript<br/>10–15 h"] --> M5["M5 Electron<br/>3–5 h"] --> M7["M7 Device matrix<br/>6–10 h"] --> M8["M8 Docs, 1.0<br/>2–3 h"]
  M6["M6 CI, packaging, release<br/>8–10 h, alongside M4–M5"] --> M7
```

M1's spikes gate the Rust core; CI and release work (M6) runs alongside the TypeScript and Electron steps and feeds the device matrix.

### M0 · Prerequisites, decisions and repo restructure (6–9 h)

- [ ] Secure a Mac with Touch ID (Apple silicon MacBook, or a desktop Mac with a Magic Keyboard with Touch ID); note what is missing (Intel, desktop keyboard) as untested.
- [ ] Record decision `local/decisions/0022-macos-platform.md` covering D-M1–D-M10 and D-M12; amend 0003, 0011, 0013 (universal package name), 0014 (macOS row of the support matrix).
- [ ] Feature file `local/features/0004-macos-touch-id.md` from the template; point PLAN.md Phase 11 at it.

* [ ] Moves-only restructure PR to the tree in Repository layout, with every path reference updated; decision 0023 amends 0013.
* [ ] Options design (layers, `lock`, `onUnsupportedOption`, `rendererOptions`) written into the feature file, since M4 implements it.

**Exit gate:** decisions accepted by the owner; the restructure PR merged with CI green and no behaviour change; a Mac available for M1.

### M1 · Hardware spikes (8–10 h)

- [ ] Throwaway probe in `spikes/macos/la-probe/` (Rust binary on `objc2-local-authentication`, plus a Node script loading a debug build) to run S1–S8 (next section).
- [ ] Results table in `docs/device-testing/macos.md` (after the 0023 restructure), journal entry per session.

**Exit gate:** S1 (codes and messages) and S2 (CLI attribution) answered; anything that contradicts this plan gets a decision record before M2. S3 (helper attribution) needs the real binding and runs after MAC-020; it decides D-M7 only.

### M2 · Rust core (12–16 h)

- [ ] `crates/core/Cargo.toml`: macOS-only deps (`objc2`, `objc2-foundation`, `objc2-local-authentication` with `block2`, `block2`).
- [ ] `platform/macos/laerror.rs`: platform-independent mapping (`i64` code + domain → `Outcome` / `Availability` / sub-reason), unit-tested on every OS like `hresult.rs`.
- [ ] `platform/macos/local_authentication.rs` (+ `la_thread.rs`): `MacAuthenticator`, the `native-biometrics-la` thread with autorelease pools, `verify`, `availability`, `cancel` → `invalidate()`, `catch_unwind` in the reply block, non-empty reason check.
- [ ] `src/types.rs`: `OsError.domain`, `Policy`, `BiometryKind`; `src/lib.rs`: `cfg(target_os = "macos")` in `system_authenticator()`; crate description and `categories` mention macOS.
- [ ] `src/mock.rs`: scripts for the new outcomes and sub-reasons.
- [ ] Tests: mapping table, exactly-once under cancel races (existing proptest reused), LA thread start-up failure path, `#[ignore]` device tests for availability, verify and invalidate.

**Exit gate:** `cargo test` green on Linux and on the Mac; manual device run of availability, verify, timeout-cancel recorded in the journal.

### M3 · Bindings and build (5–7 h)

- [ ] `crates/node/src/lib.rs`: policy argument, `osCode` / `osDomain`, mock names; regenerate `src/native.d.ts`.
- [ ] `rust-toolchain.toml` targets, `package.json` `napi.targets`, `scripts/build-native.mjs` (`TARGETS`, `HOST_DEFAULTS`, universal merge step), `npm/darwin-universal/package.json`.
- [ ] `deny.toml` graph targets; confirm `cargo check --target aarch64-apple-darwin` works on Linux.

**Exit gate:** `npm run build` on the Mac produces the universal file; `smoke-native` and `self-check` pass on both slices (Rosetta for x86\_64).

### M4 · TypeScript layer (10–14 h)

- [ ] `loader.ts` (darwin targets, `signature_rejected`), `codes.ts` (new reasons), `validate.ts` (`allowDevicePassword`, reason object, titles, 250-cap per string), `client.ts` (policy pass-through, macOS logging), `make-error.ts` / `errors.ts` (`osCode`, `osDomain`, new details), `messages.ts` (per-platform overrides), `self-check.ts`, `testing.ts`, `electron/index.ts` + `preload.ts`.
- [ ] `docs/ERRORS.md` macOS rows; README options and platform tables.
- [ ] Tests: darwin loader matrix (replacing the `darwin` = unsupported row), message drift per platform, fuzzing of the reason object, public API type tests, mock outcomes, IPC validation of the new options.

**Exit gate:** all TS tests green on Linux; `examples/handling-every-result` handles every macOS outcome through the mock.

### M5 · Electron and examples (3–5 h)

- [ ] `examples/electron-unlock`: platform-aware button text ("Unlock with Touch ID"), reason object, electron-builder mac config with `asarUnpack`.
- [ ] Example READMEs and `docs/PACKAGING.md` macOS section.

**Exit gate:** the example, packaged and signed on the Mac, unlocks with Touch ID; quitting mid-prompt closes the dialog.

### M6 · CI, packaging and release (8–10 h, parallel with M4–M5)

- [ ] macOS jobs in `ci.yml` / `binaries.yml`, Linux Apple compile check, `scripts/check-macho.mjs` + tests, size budget per slice.
- [ ] `inject-bindings.mjs`, `check-versions.mjs`, `check-package.mjs`, `verify-package --platform darwin` updated; release workflow publishes the universal package.

**Exit gate:** CI green on a PR; a `next`-tag prerelease installs on a clean Mac with no Xcode tools.

### M7 · Device matrix and dogfood (6–10 h plus calendar time)

- [ ] Run the macOS device matrix (testing section); fix every surprise as issue + test + docs.
- [ ] Use the reference app daily on the Mac for an agreed period; collect `self-check` output from macOS early adopters.

**Exit gate:** no crash or freeze attributable to the package; every observed failure maps to a documented code.

### M8 · Docs and 1.0 criteria (2–4 h)

- [ ] ARCHITECTURE §4 and §11 rewritten from what was built; §13 rows for 0022; `design/SCENARIOS.md` M rows with their tests; PLAN.md §21 traceability; README status line.

**Exit gate:** PLAN.md 1.0 criteria for macOS met (both CPU types tested, examples updated, docs complete).

## Hardware spikes

Eight spikes run on a real Mac in M1 and land as rows in `docs/device-testing/macos.md`, the same way E1–E19 did on Windows (`docs/device-testing/windows.md` after 0023). The first three gate M2.

| # | Question | How | Changes if the answer surprises |
| --- | --- | --- | --- |
| S1 | Exact LAError codes and messages for cancel, fallback, failed attempts, lockout, no fingerprints, clamshell; where long reasons truncate; the Touch ID settings URL | Probe each state; record code, domain, `localizedDescription`; reason at 50 / 100 / 250 characters | Mapping table, `subReason` values, `MAX_REASON_LENGTH` note |
| S2 | Plain Node CLI: does the dialog show, with which name and icon? | `node probe.mjs` from Terminal, iTerm and VS Code's terminal; also over SSH (expect `notInteractive`) | CLI example and README; possibly `device_not_present` / `no_ui` in more cases |
| S3 | `utilityProcess` helper and `child_process.fork`: name, icon, focus | `examples/electron-unlock` with `EXAMPLE_ISOLATION=process`, packaged | Recommended isolation on macOS (D-M7) |
| S4 | Background app, another Space, full-screen app, second display | Prompt from a timer while another app is frontmost | Electron helper focus step; `isWindowReadyForPrompt` guidance |
| S5 | Two prompts at once (two clients, two apps) | Two probes started together | Whether a second LAContext queues or cancels the first; doc text |
| S6 | First evaluation right after login | Log out and in, run availability then verify at once | Retry-once in `availability()` |
| S7 | Session events with the dialog open: lock, sleep, fast user switch, Screen Sharing | Electron example with `powerMonitor` aborts disabled, then enabled | `canceledBy` values; Screen Sharing note |
| S8 | Rosetta and Intel: x86\_64 slice under x64 Node; Intel Mac without Touch ID | Universal debug build | Loader and availability wording |

## Testing strategy

The existing layers of PLAN.md §19 extend to macOS; only real prompts stay manual.

| Layer | macOS additions | Runs on | When |
| --- | --- | --- | --- |
| Rust unit | LAError mapping table (pure function, any OS), Completion races, LA thread start-up failure | Ubuntu + macOS CI | Every PR |
| Rust device (`--ignored`) | Real availability, verify, invalidate-closes-dialog | Your Mac | Each core change, before release |
| TS unit | Darwin loader matrix, per-platform messages, reason object, new options through IPC, mock macOS outcomes | Ubuntu CI | Every PR |
| Binding with mock authenticator | New outcomes and `osCode` / `osDomain` through the real napi layer | Ubuntu + macOS CI | Every PR |
| Mach-O gates | Link allow-list, `minos`, both slices, size per slice, signature valid | macOS CI | Every PR touching native code |
| Availability smoke | Real binary resolves without a sensor, never prompts | macOS CI (arm64, Intel) | Every PR |
| Packaged fixtures | electron-builder universal build with `asarUnpack`; negative fixture inside ASAR | macOS CI | Release candidates |
| Manual device matrix | Apple silicon MacBook (Touch ID, password, lockout, no fingerprints, clamshell); desktop Mac + Touch ID keyboard (unpaired, off, unplugged mid-prompt); Intel Mac; Rosetta; signed and notarised universal app; helper and CLI; Spaces and full screen; lock, sleep, user switch, Screen Sharing; Mac App Store sandbox build | By hand, checklist in `docs/device-testing/macos.md` | Every minor release |

No CI job may ever show a real prompt: the availability smoke test asserts the call resolves within 10 s and the result is one of the documented reasons.

## Risks

| # | Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- | --- |
| RM-1 | No Mac with Touch ID available to the owner (development is on Windows) | High | High | Borrow or buy one before M1; cloud Macs only cover availability and loading |
| RM-2 | Dialog shows a wrong or blank name from a CLI or helper process | Medium | Medium | Spikes S2–S3 before docs commit to a recommendation; fall back to `isolation: "none"` on macOS |
| RM-3 | An Objective-C exception or a panic crossing the FFI boundary aborts the host | Low | High | Validate in Rust before calling; `catch_unwind` in every block; no API that throws on documented inputs |
| RM-4 | LAError codes or behaviour change in a macOS release (Apple added `companionNotAvailable` and companion policies in macOS 15, next to the older `watchNotAvailable`) | Medium | Low | Unknown codes pass through as `unknown` with raw values; test each macOS beta yearly |
| RM-5 | Universal package size or a tool that mishandles fat binaries | Low | Low | Size gate per slice; per-arch packages stay documented as the fallback |
| RM-6 | Library validation rejects the ad-hoc-signed binary in some host | Medium | Medium | `signature_rejected` with a precise fix; revisit Developer ID signing if reports appear |
| RM-7 | Intel coverage disappears (last Intel runner image supported to August 2027) | High (in 2027) | Low | Rosetta load test on arm64; decide on Intel support when the runner goes |
| RM-8 | Key-bound mode is unusable for most adopters on macOS (entitlements) | High | Medium | Ship consent mode first; key-bound macOS clearly marked "signed apps with a provisioning profile only" |
| RM-9 | Scope creep from macOS while v0.1 Windows is still unreleased | High | Medium | Start M0–M1 only after the Windows hardware gate; M2+ after 0.1.0, as PLAN.md orders |

## Decisions needed

Twelve owner decisions, each with a recommendation; D-M1–D-M10 and D-M12 are recorded in decision 0022 and D-M11 in 0023 (both accepted 2026-12-08; D-M7 open until S3).

| # | Decision | Recommendation | Why |
| --- | --- | --- | --- |
| D-M1 | `allowDevicePassword` built-in default | `true`, overridable and lockable by the app in `createBiometrics()` | Matches Windows (Hello always offers the PIN); the app, not the package, decides whether a password is acceptable |
| D-M2 | `allowDevicePassword: false` on Windows | Governed by `onUnsupportedOption` (D-M9); `isAvailable()` reports `biometricsOnly: false` | Hello cannot be forced to biometrics |
| D-M3 | macOS package shape | One `binding-darwin-universal` package | No cross-CPU trap, universal Electron builds need no extra config; cost is about twice one slice |
| D-M4 | Developer ID signing of the `.node` | Not for v1 (ad-hoc) | Apps re-sign nested code when they notarise; no free signing programme for macOS |
| D-M5 | Reason text per platform | `reason: string \| { default, macos?, windows? }`, settable in `defaults` | macOS wraps the text in ““App” is trying to …” |
| D-M6 | Minimum macOS | 11.0 | Node 22's floor; Electron apps already need 12 or 13 |
| D-M7 | Recommended isolation on macOS | Decide after S3 | Helper attribution is unknown |
| D-M8 | Key-bound mode on macOS (v1.x) | Signed apps with a provisioning profile only; typed `needs_entitlement` elsewhere | The data-protection keychain requires restricted entitlements |
| D-M9 | `onUnsupportedOption` default | `"fail"` | A stricter policy the app asked for is never weakened silently; cross-platform apps opt into `"warn"` |
| D-M10 | Option configuration channel | Code only (`createBiometrics()`, per call, IPC allow-list); no `package.json` field or environment variable | Works with bundlers and several clients; a user cannot weaken policy through the environment |
| D-M11 | Repository layout | Restructure to `platform/<os>/` before macOS code, as a moves-only PR (decision 0023) | Keeps Windows and macOS code apart and makes a later Linux backend a pure addition |
| D-M12 | Release placement | Option layers in `0.2.0` with PLAN.md Phase 10; macOS `0.3.0-beta.N` on `next` after `0.1.0` and `0.2.0` are on `latest`; then `1.0.0` (no `0.3.0` stable); switch-on tickets merge after `0.2.0` is cut (`MACOS-RUNBOOK.md` §Release placement) | Owner, 2026-12-08 |

**Open questions** (added to PLAN.md §23):

- Q11 · Does the dialog show, and with which name, from a plain Node CLI? (S2)
- Q12 · Does a `utilityProcess` prompt show the app's or the Helper's name? (S3)
- Q13 · Does `LARightStore` (macOS 13+) need the same entitlements as a keychain item with `biometryCurrentSet`? (Phase 12 research)
- Q14 · Should `timeoutMs` get a macOS-only default, now that cancel works there? Recommendation: no; keep one behaviour across platforms.

## Effort estimate

About 60–85 hours of focused work to a releasable macOS build, roughly 6–9 weeks at the 10 hours a week PLAN.md §24 assumes, plus dogfood calendar time. Key-bound mode on macOS is not included (PLAN.md Phase 12).

| Step | Hours |
| --- | --- |
| M0 Prerequisites, decisions, repo restructure | 6–9 |
| M1 Hardware spikes | 8–10 |
| M2 Rust core | 12–16 |
| M3 Bindings and build | 5–7 |
| M4 TypeScript layer, incl. option layers and locks | 10–15 |
| M5 Electron and examples | 3–5 |
| M6 CI, packaging, release | 8–10 |
| M7 Device matrix and dogfood | 6–10 |
| M8 Docs and 1.0 criteria | 2–3 |
| **Total** | **60–85** |

Biggest uncertainties: spike S2–S3 results (could add helper-specific work) and how long it takes to get Mac hardware.

## Sources

Repository: `C:\Users\obaji\Development\native-biometrics` at commit `dbfb636` (README, ARCHITECTURE, PLAN, SETUP, docs/, design/, crates/, packages/, scripts/, .github/, local/decisions and journals).

- [LAError.Code — Apple Developer](https://developer.apple.com/documentation/localauthentication/laerror-swift.struct/code.md)
- [LAError.Code.appCancel: returned when invalidate() is called during authentication](https://developer.apple.com/tutorials/data/documentation/localauthentication/laerror-swift.struct/code/appcancel.md)
- [LAPolicy.deviceOwnerAuthenticationWithBiometrics: lockout and fallback button behaviour](https://developer.apple.com/tutorials/data/documentation/localauthentication/lapolicy/deviceownerauthenticationwithbiometrics.md)
- [Apple forums: the ““App” is trying to \<reason>” format](https://developer.apple.com/forums/thread/773693)
- [Apple forums: Touch ID only from a standard app context](https://developer.apple.com/forums/thread/672162)
- [Apple forums: Touch ID dialog sometimes shown behind the app](https://developer.apple.com/forums/thread/118331)
- [Apple forums: first evaluatePolicy after logon fails](https://developer.apple.com/forums/thread/131437)
- [Apple forums: data-protection keychain from a command-line tool (−34018)](https://developer.apple.com/forums/thread/759481)
- [Apple forums: Touch ID keychain items need a provisioning profile](https://developer.apple.com/forums/thread/113232)
- [LARightStore — Apple Developer](https://developer.apple.com/documentation/localauthentication/larightstore.md)
- [objc2-local-authentication on docs.rs](https://docs.rs/crate/objc2-local-authentication/latest)
- kovra-native-macos: LAContext through objc2-local-authentication 0.3.2 (docs.rs source page, link no longer resolves as of 2026-12-09)
- [node-mac-auth: needs an app bundle to own the prompt](https://socket.dev/npm/package/node-mac-auth/overview/0.1.0)
- [Electron PR 52764: promptTouchID crash on an empty or non-UTF-8 reason](https://releases.electronjs.org/pr/52764)
- [Electron breaking changes: macOS 13 required from Electron 44](https://electronjs.org/docs/latest/breaking-changes)
- [Obsidian forum: Electron 38 dropped macOS 11](https://forum.obsidian.md/t/obsidian-1-14-5-no-longer-runs-on-macos-11/119797)
- [Node.js 22 to 24 migration: macOS 13.5 minimum for Node 24 binaries](https://nodejs.org/en/blog/migrations/v22-to-v24)
- [electron-builder: universal builds and native modules](https://www.electron.build/docs/architecture)
- [@electron/universal](https://packages.electronjs.org/universal)
- [GitHub: macOS 26 runners](https://github.blog/changelog/2026-02-26-macos-26-is-now-generally-available-for-github-hosted-runners/)
- [WordPress Trac: macos-15-intel is the last x86\_64 image, supported to August 2027](https://core.trac.wordpress.org/changeset/61241)
- [Apple: Disable Library Validation entitlement](https://developer.apple.com/tutorials/data/documentation/bundleresources/entitlements/com.apple.security.cs.disable-library-validation.md)
- 1Password community: Touch ID prompt not focused (link no longer resolves as of 2026-12-09)
