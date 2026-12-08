# spikes/macos/: Touch ID hardware spikes

Throwaway probes that answer the macOS questions the Rust core depends on, on a real Mac, before that core is written (`docs/plans/MACOS.md` §Hardware spikes, `docs/plans/MACOS-RUNBOOK.md` MAC-007 to MAC-009). Nothing here is imported or published (see `../README.md`).

| Folder | What it is |
|---|---|
| `la-probe/` | A small Rust command-line tool on `objc2-local-authentication` (the crates MAC-011 adds to the core). Each run asks LocalAuthentication one thing and prints one JSON line. |

The Node probe for S3 (a prompt from Electron's helper process) needs the real binding, so it comes with MAC-020; S3 is run then.

## 1. What you need

- A Mac with Touch ID (Apple silicon MacBook, or a Mac with a Magic Keyboard with Touch ID). Write down the model.
- Admin rights, and the Mac password.
- For S1 "no fingerprints": a **second macOS user account** with no fingerprints (System Settings → Users & Groups → Add User). Fingerprints belong to a user, so a fresh user has none, and yours stay untouched.
- For S1 "clamshell" and S4 "second display": an external display and keyboard (optional; skip the rows otherwise).
- For S8 on Apple silicon: Rosetta (`softwareupdate --install-rosetta --agree-to-license`).

## 2. Get the probe

Pick one.

**A. Build it on the Mac** (needs about 1 GB for the tools):

```sh
xcode-select --install                                   # Apple's compiler and linker
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
git clone https://github.com/omarobaji/native-biometrics.git
cd native-biometrics
git switch <the branch with spikes/macos>                # until it is merged to main
cd spikes/macos/la-probe
cargo build --release                                    # rust-toolchain.toml installs the pinned Rust
cp target/release/la-probe ~/la-probe
```

**B. Download it from CI** (nothing to install): on GitHub open Actions → "Spikes · macOS probe" → Run workflow (or open the run of the pull request), download the artifact `la-probe-universal`, unzip it, then:

```sh
cd ~/Downloads/la-probe-universal
xattr -d com.apple.quarantine la-probe                   # downloaded files are quarantined
chmod +x la-probe
cp la-probe ~/la-probe
```

Check it runs: `~/la-probe info`.

## 3. How to record

Run every command with `| tee -a ~/la-probe-results.jsonl`, so all answers land in one file. `--label` tags the line with the scenario. When the step says *screenshot*, press Cmd+Shift+4, then Space, and click the dialog (files go to the Desktop).

```sh
alias probe='~/la-probe'
probe info | tee -a ~/la-probe-results.jsonl
```

At the end, send back `~/la-probe-results.jsonl` and the screenshots; MAC-008 turns them into `docs/device-testing/macos.md`.

## 4. The spikes

### S1 · Codes, messages, titles, reason length (gates the core)

| # | Run | Do | Expect (to confirm) |
|---|---|---|---|
| S1.1 | `probe info` | — | macOS version, model, `rosetta` 0 |
| S1.2 | `probe availability --label "S1 enrolled"` | — | both policies `ok: true`, `biometryType` `touch_id` |
| S1.3 | `probe verify --label "S1 touch"` | Touch the sensor | `ok: true` |
| S1.4 | `probe verify --label "S1 password"` | Choose the password, type it | `ok: true` |
| S1.5 | `probe verify --label "S1 cancel"` | Click Cancel | code −2 `userCancel` |
| S1.6 | `probe verify --label "S1 esc"` | Press Esc | code −2 |
| S1.7 | `probe verify --policy biometrics --label "S1 fallback"` | Click "Use Password…" | code −3 `userFallback` |
| S1.8 | `probe verify --policy biometrics --label "S1 wrong fingers"` | Touch with a finger that is **not** enrolled until the dialog gives up | code −1 `authenticationFailed` |
| S1.9 | repeat S1.8, then `probe availability --label "S1 lockout"` | Keep using a wrong finger until Touch ID locks | code −8 `biometryLockout` for `biometrics`; `any` still `ok` |
| S1.10 | `probe verify --label "S1 unlock after lockout"` | Type the Mac password | `ok: true`; then `probe availability` → Touch ID back |
| S1.11 | `probe verify --policy biometrics --fallback-title "" --label "S1 no fallback button"` | screenshot, then Cancel | no "Use Password…" button |
| S1.12 | `probe verify --fallback-title "Use vault password" --cancel-title "Not now" --label "S1 titles"` | screenshot, then Cancel | both titles shown |
| S1.13 | `probe verify --reason-length 50 --label "S1 reason 50"`, then `100`, then `250` | screenshot each, Cancel | where the ruler text is cut, if at all; full dialog text `"<name>" is trying to …` |
| S1.14 | `probe verify --cancel-after 3000 --label "S1 invalidate"` | Do nothing | the dialog **closes by itself**; code −9 `appCancel`; `replyAfterInvalidateMs` small |
| S1.15 | Close the lid with an external display and keyboard attached, then `probe availability --label "S1 clamshell"` and `probe verify --label "S1 clamshell"` | Use the password | `biometrics` fails (record the code); `any` works with the password |
| S1.16 | Log in as the **second user**, build or copy the probe, `probe availability --label "S1 no fingerprints"` | — | `biometrics`: code −7 `biometryNotEnrolled`; `any`: `ok`, `biometryType` reported |
| S1.17 | `open "x-apple.systempreferences:com.apple.Touch-ID-Settings.extension"`, then `open "x-apple.systempreferences:com.apple.preferences.TouchID"` | — | which one opens "Touch ID & Password" (the `not_configured` fix link) |

### S2 · A prompt from a plain command-line process (gates the core)

| # | Run | Do | Record |
|---|---|---|---|
| S2.1 | `probe verify --label "S2 Terminal"` in Terminal.app | screenshot, then answer | does the dialog show? which name and icon? |
| S2.2 | the same in iTerm2 and in VS Code's terminal (`--label "S2 iTerm"` / `"S2 VS Code"`) | screenshot | name and icon per host |
| S2.3 | `node -e "require('child_process').spawnSync(process.env.HOME + '/la-probe', ['verify', '--label', 'S2 child of node'], { stdio: 'inherit' })"` | screenshot | name and icon when Node is the parent (closest to a Node CLI before MAC-020) |
| S2.4 | Turn on System Settings → General → Sharing → Remote Login, then `ssh localhost` and run `probe availability --label "S2 ssh"` and `probe verify --label "S2 ssh"` | — | expected code −1004 `notInteractive`; does any dialog appear on the screen? Turn Remote Login off again |

### S4 · Background app, Spaces, second display

| # | Run | Do | Record |
|---|---|---|---|
| S4.1 | `sleep 5; probe verify --label "S4 background"` | Within 5 s click another app (Finder) | is the dialog in front, or behind? does it take focus? |
| S4.2 | the same, then switch to a full-screen app within 5 s | — | which Space shows the dialog |
| S4.3 | with a second display, start it from a Terminal on that display | — | which display shows the dialog |

### S5 · Two prompts at once

```sh
(probe verify --label "S5 first" & sleep 0.1; probe verify --label "S5 second"; wait) | tee -a ~/la-probe-results.jsonl
```

Answer whatever appears. Record: one dialog after the other (queued), or the first ends with −4 `systemCancel` when the second starts, or both at once.

### S6 · First call right after login

Log out, log in, open Terminal at once and run `probe availability --label "S6 first"; probe verify --label "S6 first"`. Record any error on the first call that a second run does not show.

### S7 · Session events with the dialog open

Each run starts a prompt that waits up to 10 minutes: `probe verify --wait 600000 --label "S7 <event>"`.

| # | Event while the dialog is open | Record |
|---|---|---|
| S7.1 | Lock the screen (Ctrl+Cmd+Q), then unlock | code (expected −4 `systemCancel`), and whether the dialog is still there after unlocking |
| S7.2 | Sleep (Apple menu → Sleep), then wake | code |
| S7.3 | Fast user switch to the second user and back | code |
| S7.4 | Optional: Screen Sharing from another Mac; answer with the password remotely | does the remote viewer see and answer the dialog? |

### S8 · Rosetta and Intel

| # | Run | Record |
|---|---|---|
| S8.1 | Build A: `cargo build --release --target x86_64-apple-darwin` then `arch -x86_64 ./target/x86_64-apple-darwin/release/la-probe info`. Download B: `arch -x86_64 ~/la-probe info` | `binaryArch` `x86_64`, `rosetta` `1` |
| S8.2 | the same binary: `availability` and `verify --label "S8 rosetta"` | same answers as native? |
| S8.3 | Intel Mac (with or without Touch ID), if one is available | `info`, `availability`, `verify` |

## 5. Safety notes

- S1.9 locks Touch ID until the Mac password is entered (S1.10). That is the normal lockout, nothing else changes.
- The probe never sees your fingerprint or password; it only gets yes, no, or an error code from macOS.
- Delete the second user, and turn Remote Login off, when you are done.
