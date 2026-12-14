# Manual Windows checklist (owner, real hardware)

CI uses a mock authenticator; it cannot prove the real Hello behaviour. Run this
on real machines before tagging `0.1.0-beta`. Use the packaged example
(`examples/electron-unlock`) and `npm run test:device` /
`npm run test:device:process`. For each row, record: result code returned,
whether the app stayed responsive, and `self-check` output on failure.

Overnight runs add rows here whenever a claim needs a device. Each row says what
to check and why it matters.

| # | Scenario | What to do | Expect (from docs/ERRORS.md and decision 0018) | Result |
|---|---|---|---|---|
| M1 | Fingerprint match | Verify with an enrolled finger | `verified` | Not run on device A (no fingerprint reader). Closest: PIN unlock in the example app → `verified`, 3.4 s, `owned: true` |
| M2 | Wrong finger, then PIN | Fail biometric, then use PIN | `verified` (or documented result) | Not run on device A (no biometric to fail) |
| M3 | User cancels | Close the Hello dialog | `canceled`, app responsive | ✅ device A: `canceled` from CLI (237 s) and in the example app (password field shown); responsive |
| M4 | Nobody answers | Leave the dialog open for several minutes | Dialog stays open; `prompt_still_open` behaviour per decision 0018; no freeze | ✅ device A: dialog left open 148 s in the example app, then canceled → `canceled`; no freeze, password field shown |
| M5 | Not enrolled | Account with no PIN/biometric | `not_configured` (availability `NotConfiguredForUser`) with its `fix` text | Not run. Owner decision 2026-12-07: assume `not_configured`, no HRESULT path. This is an unmeasured assumption until it is run on an account with no PIN or biometric |
| M6 | Lockout | Fail repeatedly until locked | Documented lockout result | Not run on device A (would lock out the owner's real PIN) |
| M7 | Remote Desktop | Verify from inside an RDP session | Documented result; no crash | Not run (needs an RDP session) |
| M8 | Virtual machine | Verify in a VM without a TPM/Hello | Documented result | Not run (needs a VM) |
| M9 | arm64 device | Run `self-check` and `verify` natively | Loads, verifies | Not run (needs arm64 hardware) |
| M10 | Window minimized | Start the prompt, minimize the app | Dialog still reachable; document focus behaviour (PLAN E12) | ✅ device A: `EXAMPLE_PROMPT_AFTER_MS=8000`, window minimized before the prompt → window restored, dialog on top with keyboard focus (`ifWindowHidden: restore`, `owned: true`). No result code: app was force-closed before the dialog was answered |
| M11 | Sleep/lock mid-prompt | Lock the PC while the prompt is open | Typed result, no hang | ✅ device A: Win+L with the prompt open → `aborted` at 2.7 s (`powerMonitor` `lock-screen`); app responsive and draggable. Windows' dialog stays open after unlock and a PIN entered there is ignored, as documented for `aborted` |
| M12 | Packaged app, clean machine | Install the packaged build on a machine with no VC++ redistributable | Loads (static CRT) | Not run (needs a clean machine) |
| M13 | Process isolation | `--isolation process`, kill the helper mid-prompt | Typed `helper_*` result, app survives | ✅ device A, 3/3 runs (CLI, `--isolation process`, helper killed at 4.5 s, 10.4 s, 20.4 s) → `helper_failed`, `helperReason=crashed`, `osMessage=helper exited with code 4294967295`; parent exits cleanly at once. **Finding:** the Windows Hello dialog (`CredentialUIBroker.exe`) is orphaned: it stays open until the user closes it, and with no owner window it opened behind other windows, never in front |
| M14 | Antivirus | Run on a machine with Defender real-time protection | Binary loads; no quarantine | ✅ device A: Defender real-time protection on; binary loads (`self-check` `loaded: true`), no detection |
| M15 | Collect raw HRESULTs (decision B-3: named codes) | On each failing scenario (M5 not enrolled, M6 lockout, M7 RDP, M8 VM, M11 lock mid-prompt, Hello disabled by policy, fingerprint reader unplugged mid-prompt) run `npm run test:device` and record `details.hresult` and `details.osMessage` from the `unknown` result | A table of scenario → HRESULT → OS message. Do not guess values; RC2b maps only what is observed here | Device A: no `unknown` result observed in any scenario run, so no HRESULTs to record. The device-dependent scenarios remain open |
| M16 | What Windows and Node actually report for a broken `.node` | On a real Windows machine: (a) truncate the `.node` file to a few bytes, (b) copy the arm64 binary onto an x64 machine (or the reverse), (c) load a binary built for another Node ABI, (d) block the file with Defender or an AppLocker rule. Run `npx native-biometrics self-check` for each | Paste each `details.osMessage` and the `loadReason` we gave it. `classifyLoadError` in `src/loader/index.ts` maps by message text today; the injected messages in `loader.test.ts` are stand-ins, not observed Windows text. If a real message lands in the wrong reason, add it as a test row | |
| M17 | Second prompt while an old dialog is open | Start a prompt, let it time out or abort (`timeoutMs` or Cancel in the example), leave the Hello dialog open, then call `verify()` again. Command: see docs/device-testing/windows.md §2b (`EXAMPLE_PROMPT_AGAIN_MS`). | `prompt_still_open`, no second dialog (decision 0018). Record the result code and whether a second dialog appeared | ✅ device A 2026-12-07: example app, main-process prompts, `EXAMPLE_TIMEOUT_MS=5000` + `EXAMPLE_PROMPT_AGAIN_MS=5000` → `#1 timeout`, `#2 prompt_still_open` (1 ms), one dialog. Found and fixed: a spurious `prompt.behind` warning on that answer |
| M18 | New helper after a killed helper (M13 finding: the dialog is orphaned) | With `--isolation process`, start a prompt, kill the helper, leave the orphaned dialog open, then call `verify()` again (a fresh helper starts). Command: `node scripts/device/probe-helper-restart.mjs`. | Unknown: the new helper has no record of the old dialog. Record whether it returns `prompt_still_open` or stacks a second dialog. Feeds backlog RC10 | ⚠ device A 2026-12-07: `probe-helper-restart.mjs` → step 1 `helper_failed`, step 2 opened a **second** dialog (unowned prompt, fresh helper). Expected limit; documented in ERRORS.md; owned prompts are covered by the window check |
| M19 | Unlock session re-lock signals (GR3, experimental) | In an Electron app with `createUnlockSession({ powerEvents: electronPowerEvents(), relockOnIdleMs: 60000 })`: unlock, then (a) lock the screen with Win+L, (b) put the PC to sleep and wake it, (c) leave it idle past the threshold. After each, call `session.isUnlocked()` and `unlock()`. | Unknown: whether Electron's `lock-screen`, `suspend` events and `getSystemIdleTime()` fire as the session expects on Windows. Record each | not run |

## Run log

**Device A, 2026-12-07** (owner at the keyboard, Claude driving): Lenovo 83JC laptop, x64,
Windows 11 10.0.26300, Windows Hello **PIN only** (no fingerprint reader or IR camera),
not admin, Defender on. Node 26.14.0, Electron 45.6.1. Branch `overnight/hardening`
at `7c7c3f5`. Binary: the x64 `.node` from Binaries run 47755478273 (built from
`75d568b`; no `crates/`, `Cargo.toml` or `Cargo.lock` change since), because this
machine has no MSVC build tools, so `npm run build` cannot run here; the CLI's
`verify` step of `test:device` was run directly. App rows used `examples/electron-unlock`
unpackaged (`electron .`), not a packaged build.

Coverage limits of this run, so nobody reads more into it than it shows: one
Windows build (10.0.26300), x64 only, PIN-only (no biometric), unpackaged app,
Node 26 / Electron 45 only, binary from `75d568b` rather than the branch head.
Not covered: Windows 10 and builds below 22000 (the README's unowned-dialog /
`prompt.owner_ignored` claim is unverified), arm64, a packaged ASAR build, other
Node and Electron versions. M4 and M11 showed the dialog staying open but did
not call `verify()` again while it was open (M17 covers that).


## KB · Key-bound mode (experimental)

Needs Windows Hello and a full build. `scripts/device/key-bound.mjs` never prints
the key, only a fingerprint of it.

- [x] **KB1** `node scripts/device/key-bound.mjs`: every line says `ok`, and Windows asked **three** times. If prompt 3 did not appear, Windows reuses a recent prompt: record it, the docs must say so. *2026-12-11, device A: all `ok`, three prompts, same fingerprint twice. Also passed in an Electron 45 window (create, unlock ×3, 5 s timeout, minimized window, exists, delete).*
- [x] **KB2** While a prompt is up: did it open in front, and did it take the keyboard focus? Cancel one: `canceled`. *2026-12-11, device A: in front with focus, also from a minimized Electron window; Cancel → `canceled`.*
- [ ] **KB3** `--keep`, note the fingerprint, reboot, `--unlock`: same fingerprint. Repeat after the next Windows update, then `--delete`. *2026-12-11, device A: reboot ✓, same fingerprint. Windows update: pending.*
- [ ] **KB4** `--keep`, then remove and set up the Hello PIN again (**this destroys other Hello credentials too, such as passkeys; use a test account**), `--unlock`: expect `key_not_found`.
- [ ] **KB5** Over Remote Desktop, and on a PC without a TPM: note each answer.
- [ ] **KB6** An unpackaged and an MSIX build of one app: can one unlock a key made by the other?
- [ ] **KB7** `--race`: `verify()` and two `unlock()` calls (two clients) start at once. Exactly **one** dialog opens; after you answer it, the script reports two `prompt_still_open`.
