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
| M1 | Fingerprint match | Verify with an enrolled finger | `verified` | |
| M2 | Wrong finger, then PIN | Fail biometric, then use PIN | `verified` (or documented result) | |
| M3 | User cancels | Close the Hello dialog | `canceled`, app responsive | |
| M4 | Nobody answers | Leave the dialog open for several minutes | Dialog stays open; `prompt_still_open` behaviour per decision 0018; no freeze | |
| M5 | Not enrolled | Account with no PIN/biometric | Documented `not_enrolled` / `unavailable` result with `fix` text | |
| M6 | Lockout | Fail repeatedly until locked | Documented lockout result | |
| M7 | Remote Desktop | Verify from inside an RDP session | Documented result; no crash | |
| M8 | Virtual machine | Verify in a VM without a TPM/Hello | Documented result | |
| M9 | arm64 device | Run `self-check` and `verify` natively | Loads, verifies | |
| M10 | Window minimized | Start the prompt, minimize the app | Dialog still reachable; document focus behaviour (PLAN E12) | |
| M11 | Sleep/lock mid-prompt | Lock the PC while the prompt is open | Typed result, no hang | |
| M12 | Packaged app, clean machine | Install the packaged build on a machine with no VC++ redistributable | Loads (static CRT) | |
| M13 | Process isolation | `--isolation process`, kill the helper mid-prompt | Typed `helper_*` result, app survives | |
| M14 | Antivirus | Run on a machine with Defender real-time protection | Binary loads; no quarantine | |
| M15 | Collect raw HRESULTs (decision B-3: named codes) | On each failing scenario (M5 not enrolled, M6 lockout, M7 RDP, M8 VM, M11 lock mid-prompt, Hello disabled by policy, fingerprint reader unplugged mid-prompt) run `npm run test:device` and record `details.hresult` and `details.osMessage` from the `unknown` result | A table of scenario → HRESULT → OS message. Do not guess values; RC2b maps only what is observed here | |
| M16 | What Windows and Node actually report for a broken `.node` | On a real Windows machine: (a) truncate the `.node` file to a few bytes, (b) copy the arm64 binary onto an x64 machine (or the reverse), (c) load a binary built for another Node ABI, (d) block the file with Defender or an AppLocker rule. Run `npx native-biometrics self-check` for each | Paste each `details.osMessage` and the `loadReason` we gave it. `classifyLoadError` in `src/loader.ts` maps by message text today; the injected messages in `loader.test.ts` are stand-ins, not observed Windows text. If a real message lands in the wrong reason, add it as a test row | |
