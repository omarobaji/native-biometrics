# Device testing (macOS)

The checks no CI can do: a real Touch ID prompt on a real Mac. Until the macOS backend exists they run with the throwaway probe in [`spikes/macos/`](../../spikes/macos/README.md) (spikes S1–S8, docs/plans/MACOS.md). From MAC-020 on, the same rows run through the package, and this file gets the package steps the way [windows.md](windows.md) has them. Run them before every minor release and whenever `crates/core/src/platform/macos/` changes.

Record each run in the tables at the end (copy them into the journal), with the macOS version and build (`sw_vers`) and the Mac model. Keep the probe's raw JSON lines with the run (`local/spikes/macos/`): the tables quote them, and a code that was only reported by hand is marked as such.

## 0. Get the probe

Download the `la-probe-universal` artifact from the latest `spikes` workflow run (built on `macos-26`, both architectures, ad-hoc signed), unzip it to `~/la-probe`, then:

```sh
chmod +x ~/la-probe
~/la-probe info          # macOS version, model, binaryArch, rosetta
```

To build it yourself instead: `cd spikes/macos/la-probe && cargo build --release`.

Run every probe command with `| tee -a ~/la-probe-results.jsonl`, so the results file holds the exact lines. Never retype results by hand.

## 1. Steps

The exact steps for S1–S8, with the expected answer for each row, are in [spikes/macos/README.md](../../spikes/macos/README.md). Gates:

- **M2 gate (start the backend):** S1 and S2.
- **S3** (prompt from an Electron helper process) needs the real binding, so it runs after MAC-020.
- **S7–S8** are MAC-009.

## 2. What the results mean for the backend

Rules taken from the first run, each with the row that shows it. MAC-012 (`laerror.rs`) and MAC-015 follow these.

- **Map by code, never by description.** Cancel (−2) and an app cancel (−9) both read "Authentication canceled."; "Use Password…" (−3) reads "Authentication failure." (S1.5, S1.7, S1.14). The package's messages own the text; `description` goes into `details` only.
- **Timeout and abort end the prompt.** `invalidate()` closed the dialog with no user action and the reply came 11 ms later with −9 `appCancel` (S1.14). So on macOS a timeout or an `AbortSignal` closes the dialog and the promise resolves at once; there is no `prompt_still_open` case, unlike Windows (decision 0018).
- **The OS never times out by itself.** A prompt stayed open for 146 s until the user canceled (S2.3). `timeoutMs` is the only limit.
- **A success doesn't say how.** With the default policy (`deviceOwnerAuthentication`), a touch and a typed password both reply `ok` (S1.3, S1.4). An app that must know a finger was used sets `allowDevicePassword: false`.
- **The dialog names the executable that calls LocalAuthentication,** not its parent process and not the terminal (S2.1, S2.3). A bare executable gets its file name and a generic executable icon; the name and icon come from the calling app's bundle. The package has no way to set them.
- **The reason fits.** 250 characters are shown in full (S1.13), so the 250-character cap (decision 0019) holds on macOS. macOS puts the app name in front and a period after it, so a reason should not end with its own period.
- **Settings link** for `not_configured`: `x-apple.systempreferences:com.apple.Touch-ID-Settings.extension` opens "Touch ID & Password" (S1.17).

## 3. Results

| Date | macOS | Mac | S1 | S2 | S3 | S4 | S5 | S6 | S7 | S8 | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-08 | 27.0.1 (26A434) | MacBookPro18,1 (M1 Pro), arm64 native, Touch ID enrolled | ◐ codes as planned (table below); S1.15 clamshell and S1.16 no fingerprints not run | ◐ S2.1 and S2.3 ✓ (name = executable); S2.4 reported as planned; S2.2 iTerm / VS Code not run | after MAC-020 | pending | pending | pending | pending (MAC-009) | pending (MAC-009) | Probe from CI (`la-probe-universal`), run from Terminal/zsh by the owner. Raw lines: `local/spikes/macos/la-probe-results-2026-12-08.jsonl`; dialog photo: `S1-touch-S2.1-terminal.jpg`. |

### Codes per case (2026-12-08)

Domain is `com.apple.LocalAuthentication` for every failure. "File" means the line is in the results file; "reported" means the owner reported it (and reconfirmed it the same day) but the line is not in the file, so rerun it with `tee` on the next run.

| Row | Case | Policy | Result | Source |
|---|---|---|---|---|
| S1.2 | Availability, enrolled | both | `ok`, `touch_id` (19 ms / 6 ms) | file |
| S1.3 | Touch the sensor | any | `ok` (4.9 s, 10.1 s) | file |
| S1.4 | "Use Password…", type the password | any | `ok` (24.5 s); the reply doesn't say which was used | file |
| S1.5 | Cancel button | any | −2 `userCancel`, "Authentication canceled." | file |
| S1.6 | Esc | any | −2 `userCancel` | file (twice) |
| S1.7 | "Use Password…" | biometrics | −3 `userFallback`, "Authentication failure." | file |
| S1.8 | Wrong finger until the dialog gives up | biometrics | −1 `authenticationFailed` | reported |
| S1.9 | Lockout after repeated wrong fingers | biometrics / any | −8 `biometryLockout` / still `ok` | reported |
| S1.10 | Password after lockout | any | `ok`, Touch ID back | reported |
| S1.11 | `fallbackTitle: ""` | biometrics | no "Use Password…" button; touch → `ok`, Cancel → −2 | file + reported (button) |
| S1.12 | Custom fallback and cancel titles | any | both titles shown | reported |
| S1.13 | 250-character reason | any | shown in full, no truncation; Cancel → −2 | file + reported (text) |
| S1.14 | `invalidate()` after 3 s, no user action | any | dialog closes; −9 `appCancel`, "Authentication canceled.", reply 11 ms after `invalidate()` | file |
| S1.17 | Settings URL | — | `com.apple.Touch-ID-Settings.extension` opens "Touch ID & Password" | reported |
| S2.1 | From Terminal | any | dialog centred on screen; title "la-probe is trying to …."; fingerprint with a generic executable badge | photo |
| S2.3 | Child of `node` | any | still "la-probe is trying to …"; open 146 s with no OS timeout; Cancel → −2 | file + reported (text) |
| S2.4 | Over `ssh localhost` | any | as planned (−1004 `notInteractive` expected) | reported |

**Gate:** S1 and S2 pass for M2: every code the backend maps in M2 was seen as planned, and S1.14 settles how timeout and abort work on macOS. Before the macOS release (Phase 10, decision 0022 D-M12), rerun the rows marked "reported" so their lines are in a results file, and run S1.15, S1.16, S2.2 and S4–S8.
