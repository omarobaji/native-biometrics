# native-biometrics: Linux support plan (polkit)

Written 2026-12-08 · @omarobaji · Tickets: [`LINUX-RUNBOOK.md`](LINUX-RUNBOOK.md) · Design: [`design/linux/`](../../design/linux/README.md) · Competitors: [`docs/research/COMPETITIVE.md`](../research/COMPETITIVE.md)

## Summary

Linux support uses **polkit**: the app asks polkit whether *this process* may perform the app's own action, polkit's desktop agent shows the system dialog, and through PAM the user answers with their password or, where the distro is set up for it, a fingerprint. It fits the existing `Authenticator` trait like Windows and macOS, adds one Rust module and one worker thread, and needs no root at runtime, no child processes and no writes outside the app's folders.

- **Why polkit:** it is the only Linux mechanism that gives a system-owned dialog with a password fallback, the same model as Windows Hello and Touch ID. Bitwarden ships it in production; `robius-authentication` uses it but calls its Linux support incomplete.
- **What makes it clean:** pure-Rust D-Bus (`zbus` + `zbus_polkit`) inside the core, typed results for every polkit state, and a pre-check that refuses an action configured to pass without asking.
- **What code cannot fix:** the action file must be installed in `/usr/share/polkit-1/actions/` by the app's own `.deb`/`.rpm` or by IT; the dialog text is fixed by that file (a per-call `reason` cannot be shown); some minimal desktops run no polkit agent; sandboxed builds (Flatpak, Snap) and AppImages cannot install the action.
- **Hard rules** (owner, 2026-12-07): no root at runtime; no child processes (`pkexec`, `sudo`, `dbus-send`, `pkcheck`, shells); no writes outside the app's folders; never see the user's password; no setuid binaries, no `/etc/shadow`, no `LD_PRELOAD` or ptrace.
- **Effort:** about 51–75 hours after the macOS restructure lands, plus Linux test machines (VMs with GNOME and KDE are enough to start).

## What polkit gives us (from its D-Bus API)

Source: [org.freedesktop.PolicyKit1.Authority](https://www.freedesktop.org/software/polkit/docs/latest/eggdbus-interface-org.freedesktop.PolicyKit1.Authority.html), [polkit(8)](https://manpages.ubuntu.com/manpages/focal/man8/polkit.8.html).

| Need | polkit answer | Consequence |
|---|---|---|
| Ask for consent | `CheckAuthorization(subject, action_id, details, flags, cancellation_id)` with `AllowUserInteraction = 0x1` | One D-Bus call; blocks while the user answers, so it runs on our own worker thread |
| Who is asking | Subject `unix-process` with `pid` and `start-time` (`zbus_polkit` also sends `uid`) | Read from `/proc/self` in-process; no child processes |
| Result | `is_authorized`, `is_challenge`, `details` (`polkit.dismissed`, `polkit.retains_authorization_after_challenge`) | Enough to tell verified, canceled and "no agent" apart |
| No agent running | `is_challenge` true: "no suitable authentication agent was available" | Typed `device_not_present` / `no_agent` instead of a hang (spike L3 measures timing) |
| Cancel | `CancelCheckAuthorization(cancellation_id)` | Whether the agent's dialog closes is spike L2 |
| Per-call message | `polkit.message` detail exists, but any `polkit.*` key fails "unless the process doing the check itself is sufficiently authorized (e.g. running as uid 0)" | **`reason` cannot be shown on Linux.** Text comes from the action file; apps that need several texts define several actions |
| Where actions live | XML files in `/usr/share/polkit-1/actions/` | Installed by packaging, never by this package |
| Defaults per action | `allow_any`, `allow_inactive`, `allow_active`: `no`, `yes`, `auth_self`, `auth_admin`, and `_keep` variants | We require `auth_self` (user proves it's them, no admin); `_keep` variants would skip the prompt on repeats and are refused |

## Architecture

```mermaid
flowchart LR
  A[client.verify] --> B[Driver]
  B --> C[napi startVerify]
  C --> D[LinuxAuthenticator]
  D --> E["polkit worker thread<br/>zbus blocking connection"]
  E -->|pre-check, flags 0| F{result}
  F -->|authorized without asking| X[refuse: insecure_action]
  F -->|not authorized, no challenge| Y[disabled_by_policy or no_ui]
  F -->|challenge| G["CheckAuthorization<br/>AllowUserInteraction"]
  G --> H[polkit agent dialog]
  H --> I[map result]
  I --> J[Completion → resolve]
  K[timeout / abort] --> L[CancelCheckAuthorization]
  L -.-> H
```

### crates/core: `platform/linux/`

- `mod.rs`: `LinuxAuthenticator` (availability, verify, cancel).
- `polkit_thread.rs`: one thread `native-biometrics-polkit` owning a `zbus::blocking::Connection` to the system bus, opened lazily on first use; jobs queued like the WinRT and LA threads.
- `subject.rs`: builds the `unix-process` subject for our own pid from `/proc/self/stat` (start time) and `getuid()`; spike L1 checks whether the installed polkit accepts a pidfd-based subject, which removes pid-reuse races.
- `session.rs`: reads our logind session over D-Bus (`org.freedesktop.login1`): `Active`, `Remote`, `LockedHint`; used to explain refusals (remote or inactive session) without guessing.
- `mapping.rs`: pure, OS-independent mapping from polkit results and D-Bus error names to `Outcome` / `Availability` / `SubReason`, tested on every CI OS.
- Dependencies: `zbus` (blocking API, default features off where possible) and `zbus_polkit`, both MIT. Binary size against the 1.5 MB budget is checked in spike L8; fallback is calling the two D-Bus methods through `zbus` directly without `zbus_polkit`.

### Verification flow

1. **Pre-check** (no interaction, flags `0`): `is_authorized` true means the action would pass without asking (`allow_active yes`, a `_keep` variant with a cached grant, or an admin rule). The package refuses: `not_configured` with `subReason: "insecure_action"`. A consent check that never asks is not consent.
2. Not authorized and not a challenge: an admin rule denies it, or the session is remote or inactive. `session.rs` decides: remote → `device_not_present` / `remote_session`; inactive → `device_not_present` / `inactive_session`; otherwise `disabled_by_policy`.
3. Challenge: call again with `AllowUserInteraction` and a unique `cancellation_id`. The agent shows the dialog.
4. Map the answer (table below) and deliver through the existing `Completion`.

### TypeScript and options

- Loader: `linux-x64` → `@native-biometrics/binding-linux-x64-gnu`, `linux-arm64` → `binding-linux-arm64-gnu`. musl (Alpine) returns `unsupported_platform` until there is demand.
- New option `polkitAction` (string): set in `platforms.linux` and overridable per call unless locked. Required on Linux: missing → `invalid_argument` at `createBiometrics()` only if Linux is the running platform; otherwise ignored.
- `reason` on Linux: accepted, not shown; logged once as `prompt.reason_ignored` (debug). The docs explain multiple actions for multiple texts.
- `allowDevicePassword: false` on Linux: polkit cannot restrict to fingerprint, so `onUnsupportedOption` decides (`"fail"` default). If the owner keeps fprintd (open decision D-L6), this setting routes to fprintd instead.
- Electron: `ifWindowHidden` and `window` are ignored natively; the helper still restores the window first. `isolation: "process"` works unchanged (a helper is just another process of the same user and session).
- CLI: `npx native-biometrics linux-policy --id com.example.app.unlock --message "Unlock Example" [--vendor ...]` prints a ready `.policy` file to stdout. It writes nothing.

## Error contract on Linux

No new `verify()` codes. Raw values go in `details.osDomain` (`org.freedesktop.PolicyKit1.Error` or the D-Bus error name) and `details.osMessage`.

| polkit state | When | Result code · details |
|---|---|---|
| Authorized after the dialog | User entered password or fingerprint | `verified` |
| Not authorized, `polkit.dismissed` = `true` | User closed or canceled the dialog | `canceled` |
| Not authorized after the dialog, not dismissed | Repeated wrong password; agent gave up (confirm in spike L5) | `retries_exhausted` · `lockedOut: false` |
| Challenge returned to an interactive call | No polkit agent in this session | `device_not_present` · `subReason: "no_agent"` |
| Authorized in the pre-check | Action configured to pass without asking | `not_configured` · `subReason: "insecure_action"` |
| Not authorized, no challenge, remote session | SSH, xrdp (logind `Remote`) | `device_not_present` · `subReason: "remote_session"` |
| Not authorized, no challenge, inactive session | Switched-away user | `device_not_present` · `subReason: "inactive_session"` |
| Not authorized, no challenge, local active session | Admin rule in `/etc/polkit-1/rules.d` denies | `disabled_by_policy` |
| Action id unknown to polkit | Policy file not installed | `not_configured` · `subReason: "action_missing"` |
| System bus or polkit service unavailable | Minimal systems, some containers | `not_configured` · `subReason: "polkit_missing"` |
| `Error.Cancelled` after our cancel | Timeout, AbortSignal, quit | none: TS already resolved `timeout` / `aborted` |
| `Error.Cancelled` not ours | Agent or system ended it | `canceled` · `canceledBy: "system"` |
| Any other D-Bus error | — | `unknown` with raw name and message |

Availability uses the pre-check and the same table; it answers `available` when the pre-check returns a challenge, because an agent's presence is only known at prompt time.

## Scenarios and limitations

### Hard limitations

| Limitation | Effect | What the package does |
|---|---|---|
| Action file needs root to install, once | npm cannot place it; AppImage, Flatpak and Snap usually cannot | Ships a template and a printing CLI; reports `action_missing` with the exact path and packaging snippet |
| Dialog text is fixed by the action | `reason` not shown | Docs + `polkitAction` per call for different texts |
| No owner window | Dialog placement is the agent's | Accept `window`, ignore natively; restore the window first in the Electron helper |
| Agent may be missing | Bare window managers, SSH | `no_agent` / `remote_session` typed results |
| Fingerprint depends on the distro's PAM stack for polkit | Some systems show password only | Documented; nothing to change in code |
| Flatpak/Snap sandboxes may block the system bus | Prompt never reaches polkit | Detect the D-Bus refusal → `not_configured` / `polkit_missing` with a sandbox-specific fix |

### Scenario list (IDs for `design/SCENARIOS.md`)

| ID | Scenario | Owner |
|---|---|---|
| LL1 | Prebuilt binary for linux x64 and arm64 (glibc) | Package |
| LL2 | musl / Alpine | Package (`unsupported_platform`) |
| LL3 | `.node` inside `app.asar` | Package |
| LL4 | glibc older than the binary's floor | OS (load error with version in `osMessage`) |
| LC1 | Action installed, agent running | Package |
| LC2 | Action missing | App (packaging) |
| LC3 | Action set to `yes` or `_keep` | App (fix the policy) |
| LC4 | Admin rule denies | OS |
| LC5 | Remote or inactive session | OS |
| LC6 | No system bus or polkit (container, minimal install) | OS |
| LR1 | Dialog shown, password accepted | Package |
| LR2 | Fingerprint accepted inside the dialog | OS (PAM) |
| LR3 | User cancels | App |
| LR4 | Wrong password repeatedly | OS |
| LR5 | No agent: challenge returned | OS |
| LR6 | Timeout / abort / quit: cancel sent | Package (spike L2 decides whether the dialog closes) |
| LR7 | Two prompts at once | Package (single flight) + spike L6 |
| LW1 | Screen locked while the dialog is open | Spike L6 |
| LW2 | Wayland vs X11 | Spike L5 (agent behaviour) |
| LW3 | GNOME, KDE, Xfce, Cinnamon agents | Spike L5 |
| LP1 | `.deb`/`.rpm` places the action as a static file | App, with our docs |
| LP2 | IT deploys the app on managed laptops | App |
| LP3 | AppImage | App (`action_missing` unless IT installs the file) |
| LP4 | Flatpak / Snap | App (sandbox permissions + host-installed action) |
| LP5 | Security agent (EDR) on a managed laptop | Package (no children, no root, no writes): spike L9 |

## Packaging, CI and release

- **Binaries:** `linux-x64-gnu` and `linux-arm64-gnu`, built against an old glibc floor (target: 2.28; spike L8 fixes the number) so one binary runs on current LTS distros. No `libdbus`: `zbus` speaks the protocol itself.
- **Gate `check-elf`:** `readelf -d` NEEDED allow-list (`libc.so.6`, `libm.so.6`, `libgcc_s.so.1`, `ld-linux*`), highest `GLIBC_` symbol version ≤ the floor, size ≤ 1.5 MB.
- **CI:** Linux jobs already exist; add release builds for both CPUs, the ELF gate, and a D-Bus integration test in a container with `dbus-daemon` + `polkitd` + a scripted test agent (`pkttyagent` is a child process, so it runs only in the test harness, never in the package).
- **Packaging docs:** `.deb`/`.rpm` snippets placing the action as a plain file (no post-install script); IT deployment notes; why AppImage, Flatpak and Snap report `action_missing`.
- **Release:** after macOS 1.0, as `1.1.0-beta.N` on `next`, then `1.1.0`.

## Phases

| Phase | Hours | Exit gate |
|---|---|---|
| L0 Decisions, feature file | 2–3 | Decision record 0024 (D-L1 to D-L8) accepted |
| L1 Spikes L1–L9 | 8–12 | L1–L3 answered on GNOME and KDE VMs |
| L2 Rust core | 10–14 | Mapping tests green on every OS; device runs recorded |
| L3 Bindings and build | 6–9 | x64 + arm64 binaries pass the ELF gate |
| L4 TypeScript | 5–8 | Loader, options, messages, mock outcomes green |
| L5 Electron, examples, policy CLI | 4–6 | Example `.deb` installs the action and unlocks |
| L6 CI, packaging, release | 8–10 | Container integration test green; `next` prerelease |
| L7 Device matrix, dogfood | 6–10 | Every scenario row recorded |
| L8 Docs | 2–3 | `docs/platforms/linux.md`, ERRORS.md, SCENARIOS rows |
| **Total** | **51–75** | |

## Spikes

| # | Question | Status |
|---|---|---|
| L1 | Subject: `unix-process` with pid + start-time works from a user process; is a pidfd subject supported by the polkit versions on Ubuntu LTS / Fedora / Debian / Arch? | Open |
| L2 | Does `CancelCheckAuthorization` close the agent dialog (GNOME, KDE)? | Open |
| L3 | No agent: how fast does the interactive call return the challenge? | Docs answer *what* (challenge); timing open |
| L4 | Per-call reason | **Answered by docs:** not possible without uid 0 |
| L5 | Fingerprint inside the dialog per distro; wrong-password result shape; Wayland vs X11; agent differences | Open |
| L6 | Screen lock, user switch, two prompts at once | Open |
| L7 | Packaging: placing the action as a static file with electron-builder / Forge makers, no scripts; AppImage, Flatpak, Snap behaviour | Open |
| L8 | Binary size with `zbus`; glibc floor | Open |
| L9 | Run the probe on a managed laptop with an EDR agent; confirm no alert | Open (needs a managed machine) |

## Risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| RL-1 | Adopters ship AppImage/Flatpak and never get the action installed | High | Medium | Clear `action_missing`; IT docs; optional fprintd (D-L6) |
| RL-2 | Agent behaviour differs by desktop (cancel, retries) | Medium | Medium | Spikes L2, L5; mapping keeps raw values |
| RL-3 | `zbus` pushes the binary over budget | Medium | Low | Drop `zbus_polkit`; minimal features |
| RL-4 | A misconfigured action passes without asking | Medium | High | Pre-check refuses `insecure_action` |
| RL-5 | pid reuse race in the subject | Low | Medium | pidfd subject where supported (L1); our own pid only |
| RL-6 | EDR flags D-Bus traffic | Low | Medium | Spike L9; no children, no root, no writes |

## Decisions

| # | Decision | Status |
|---|---|---|
| D-L1 | Backend: polkit | Owner, 2026-12-07 |
| D-L2 | Action defaults: `auth_self` for active sessions, `no` otherwise; never `auth_admin`, never `_keep` | Owner, 2026-12-07 |
| D-L3 | The package never installs anything; ships a template and a printing CLI | Owner, 2026-12-07 |
| D-L4 | Each app owns its action id (`platforms.linux.polkitAction`) | Owner, 2026-12-07 |
| D-L5 | Missing action or agent, denying rules: typed results, never a hang | Owner, 2026-12-07 |
| D-L6 | fprintd fallback for `allowDevicePassword: false` and action-less installs | **Open: ask the owner** |
| D-L7 | Pure-Rust D-Bus (`zbus`), blocking API on a dedicated thread; no `libdbus` | Proposed |
| D-L8 | glibc-only binaries (x64, arm64); musl later | Proposed |
