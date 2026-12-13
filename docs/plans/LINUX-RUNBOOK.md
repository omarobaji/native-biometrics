# Linux runbook: tickets from decision to release

Companion to [`LINUX.md`](LINUX.md). Same rules as [`MACOS-RUNBOOK.md`](MACOS-RUNBOOK.md): one ticket per PR, branch `linux/<ticket-id>-<slug>`, a **Check** that must pass, docs in the same PR. **Needs desktop** marks tickets that need a Linux desktop VM (GNOME and KDE); the Claude shell VM on the owner's machine has no desktop session or polkit agent.

**Prerequisites:** MAC-003 to MAC-005 (repo restructure) and MAC-010 (shared core types) are merged. The option layers (MAC-030 to MAC-036) are released. If Linux starts before macOS, do those tickets first; they are platform-neutral.

## Dependency graph

```mermaid
flowchart LR
  L0[LNX-001..002<br/>decisions] --> L1[LNX-003..005<br/>spikes]
  L1 --> L2[LNX-010..017<br/>Rust core]
  L2 --> L3[LNX-020..023<br/>bindings, build]
  L3 --> L4[LNX-030..035<br/>TypeScript]
  L3 --> L6[LNX-050..054<br/>CI, packaging]
  L4 --> L5[LNX-040..043<br/>Electron, CLI, examples]
  L5 --> L7[LNX-060<br/>device matrix]
  L6 --> L7 --> L8[LNX-070<br/>docs, release]
```

---

## L0 · Decisions

### LNX-001 · Decision record 0024 (Linux backend)
- `local/decisions/0024-linux-polkit.md`: D-L1 to D-L8 from `LINUX.md`, with the hard rules (no root, no child processes, no writes outside the app's folders, no password handling). Ask the owner for D-L6 (fprintd) before writing it; record the answer.
- Amend 0011 (platform scope) and 0014 (support matrix: Linux row, glibc floor after LNX-005).
- **Check:** ARCHITECTURE §13 row added.

### LNX-002 · Feature file and plan links
- `local/features/0005-linux-polkit.md`; `PLAN.md` Phase 13 replaced by links to `LINUX.md` and this file.

---

## L1 · Spikes (Needs desktop)

### LNX-003 · Probe harness
- `spikes/linux/polkit-probe/` (throwaway crate): `--precheck <action>`, `--verify <action> --cancel-after <ms>`, `--session` (logind properties), `--enumerate`; prints JSON `{ is_authorized, is_challenge, details, error_name, ms }`. Uses `zbus` blocking + `zbus_polkit`, exactly as LNX-012 will.
- Test action file `spikes/linux/org.nativebiometrics.probe.policy` with `allow_active auth_self`, installed by the tester with `sudo cp` on the test VM only.

### LNX-004 · Spikes L1–L6
Record in `docs/device-testing/linux.md`.

| Spike | Steps | Record |
|---|---|---|
| L1 subject | Run `--precheck` on Ubuntu LTS, Fedora, Debian, Arch; try a pidfd subject variant | Accepted subjects per polkit version |
| L2 cancel | `--verify --cancel-after 3000` on GNOME and KDE | Dialog closes? reply shape |
| L3 no agent | Stop the agent (or use a bare WM / `ssh -X`), run `--verify` | Time to challenge; exact result |
| L5 agents | Password ok, wrong ×3, cancel, Esc; fingerprint where PAM has `pam_fprintd`; Wayland and X11 sessions | Result + details per case |
| L6 session | Lock the screen mid-dialog; switch user; two probes at once | Results |

### LNX-005 · Spikes L7–L9 and decisions
- L7: build an Electron example `.deb` and `.rpm` that places the action as a plain file (no maintainer scripts); try electron-builder and Forge makers; note AppImage, Flatpak (with `--system-talk-name=org.freedesktop.PolicyKit1`) and Snap behaviour.
- L8: release build size with `zbus`; lowest glibc that builds and runs (target 2.28).
- L9: run the probe on a managed laptop with an EDR agent (if available); record alerts (expect none).
- Update `LINUX.md` mapping with confirmed shapes; record D-L7, D-L8 outcomes.
- **Check:** every spike row filled or marked "not available" with a reason.

---

## L2 · Rust core

### LNX-010 · Shared types
- `SubReason` gains `NoAgent`, `ActionMissing`, `InsecureAction`, `PolkitMissing`, `RemoteSession`, `InactiveSession`.
- `Policy` gains `polkit_action: Option<String>`.
- **Check:** all targets compile; mock updated.

### LNX-011 · Dependencies
```toml
[target.'cfg(target_os = "linux")'.dependencies]
zbus = { version = "5", default-features = false, features = ["blocking-api", "async-io"] }
zbus_polkit = { version = "5", default-features = false }
```
Pin current versions; confirm feature names on docs.rs. `deny.toml` graph targets add `x86_64-unknown-linux-gnu` (already) and `aarch64-unknown-linux-gnu`. If LNX-005 showed the size is over budget, drop `zbus_polkit` and call `CheckAuthorization` / `CancelCheckAuthorization` through a small `#[zbus::proxy]` in `polkit_proxy.rs`.

### LNX-012 · `platform/linux/mapping.rs` (pure, every OS)
```rust
pub(crate) struct PolkitAnswer { pub is_authorized: bool, pub is_challenge: bool, pub dismissed: bool }
pub(crate) enum SessionKind { LocalActive, Remote, Inactive, Unknown }
pub(crate) fn classify_precheck(a: &PolkitAnswer, s: SessionKind) -> Precheck; // Proceed | Refuse(Outcome/Availability, SubReason)
pub(crate) fn classify_interactive(a: &PolkitAnswer) -> Classified;           // same Classified as macOS
pub(crate) fn classify_dbus_error(name: &str, ours: bool) -> Classified;
```
- **Tests (Linux, Windows, macOS CI):** one per row of the `LINUX.md` error table: `authorized_after_dialog_is_verified`, `dismissed_is_canceled`, `not_dismissed_after_dialog_is_retries_exhausted`, `challenge_after_interactive_is_no_agent`, `authorized_precheck_is_insecure_action`, `denied_remote_is_remote_session`, `denied_inactive_is_inactive_session`, `denied_local_is_disabled_by_policy`, `unknown_action_error_is_action_missing`, `no_bus_is_polkit_missing`, `our_cancel_is_our_cancel`, `foreign_cancel_is_system_cancel`, `other_error_is_unknown`.

### LNX-013 · `polkit_thread.rs`
- `run_on_polkit_thread(job)`, thread `native-biometrics-polkit`, lazy `zbus::blocking::Connection::system()`; a failed connection is remembered as `PolkitMissing` until `reload()`.
- A second queue slot for cancels so `CancelCheckAuthorization` is not stuck behind a blocking `CheckAuthorization`: use two connections (one for checks, one for cancels) on two threads, or `zbus`'s async API driven by a small executor on one thread. Pick in this ticket; document why.
- **Tests:** start-up failure path with no bus (CI container without D-Bus).

### LNX-014 · `subject.rs` and `session.rs`
- Subject for `std::process::id()`: start time from `/proc/self/stat` field 22, uid from `libc::getuid()` (or `rustix`); pidfd variant behind the L1 result.
- Session via `org.freedesktop.login1.Manager.GetSessionByPID(our pid)` → `Session.Active`, `Remote`, `LockedHint`; any failure → `SessionKind::Unknown`.
- **Tests:** `/proc/self/stat` parser with fixtures (process names with spaces and parentheses).

### LNX-015 · `LinuxAuthenticator::availability`
- Requires `policy.polkit_action`; `None` → `CoreError::Internal("polkit action not set")` (TS validates first).
- `EnumerateActions` once per process (cache) → action missing → `ActionMissing`.
- Pre-check (flags 0) + session → `AvailabilityReport` (`biometry: None` unless spike L5 finds a reliable signal; `biometrics_only_supported: false`).
- **Check:** `#[ignore]` device test on the VM.

### LNX-016 · `LinuxAuthenticator::verify`
- Ignore owner and `if_hidden`. Pre-check; on `Proceed`, `CheckAuthorization` with `AllowUserInteraction` and a cancellation id `native-biometrics-<pid>-<counter>`; map with `classify_interactive`.
- Cancel: complete `Canceled` now, send `CancelCheckAuthorization(id)`; the late reply is dropped (existing `Completion`).
- **Tests:** `#[ignore]` device tests: verify, cancel, no-agent (run under `ssh`).

### LNX-017 · Dispatch, docs, review gate
`platform/mod.rs` Linux branch; crate docs; CONTRIBUTING rule 2 review (no `unwrap`, no child processes: add a test that greps the crate for `std::process::Command` and fails if found outside tests and spikes).

---

## L3 · Bindings and build

### LNX-020 · napi
`NativePolicy` gains `polkitAction`; result types already carry `subReason` (MAC-020). Mock names: `no_agent`, `action_missing`, `insecure_action`, `polkit_missing`, `remote_session`, `inactive_session`, `dismissed`.

### LNX-021 · Targets and build script
- `napi.targets` add `x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`; `build-native.mjs` folders `linux-x64-gnu`, `linux-arm64-gnu`; glibc floor via the method chosen in LNX-005 (napi-rs `--use-napi-cross` / zig / an old-glibc container).
- `npm/linux-x64-gnu/package.json`: `os: ["linux"]`, `cpu: ["x64"]`, `libc: ["glibc"]`; same for arm64.

### LNX-022 · Loader
`targets.ts`: `linux-x64` / `linux-arm64` → the gnu packages; detect musl (`process.report.getReport().header.glibcVersionRuntime` absent) → `unsupported_platform` with a musl-specific message. Tests in `test/loader/`.

### LNX-023 · Version and package scripts
Same as MAC-024 for the two Linux packages.

---

## L4 · TypeScript

### LNX-030 · Option `polkitAction`
`VerifyDefaults.polkitAction?: string` (reverse-DNS, `[a-z0-9.-]`, ≤ 255), lockable; resolved like other options; required when `process.platform === "linux"` at verify time → `invalid_argument` with the fix ("set `platforms.linux.polkitAction` to the id in your `.policy` file").

### LNX-031 · Reason handling
On Linux, `reason` is resolved and validated but not sent; one debug log `prompt.reason_ignored` per client.

### LNX-032 · `allowDevicePassword: false` on Linux
`onUnsupportedOption` path (MAC-032) with `unsupportedOption: "allowDevicePassword"`. If D-L6 keeps fprintd, this ticket instead routes to the fprintd backend (separate tickets LNX-F01…F05, written when D-L6 is decided).

### LNX-033 · Messages
`messages/linux.ts`: `not_configured` sub-reasons with exact fixes (path `/usr/share/polkit-1/actions/<id>.policy`, the CLI command, packaging docs link); `device_not_present` (`no_agent`: name common agents; `remote_session`); `disabled_by_policy` (admin rules in `/etc/polkit-1/rules.d`). ERRORS.md Linux rows; drift test.

### LNX-034 · Mock and testing entry point
`createMockBiometrics` accepts the Linux outcomes.

### LNX-035 · Self-check
Reports `polkitAction`, action installed (yes/no), session kind, polkit reachable; never the reason.

---

## L5 · Electron, CLI, examples

### LNX-040 · CLI `linux-policy`
`npx native-biometrics linux-policy --id <id> --message <text> [--vendor <name>] [--vendor-url <url>] [--icon <name>]` prints the XML (defaults: `allow_any no`, `allow_inactive no`, `allow_active auth_self`) to stdout. Refuses `--allow-active yes|auth_self_keep|auth_admin*`. Template file `assets/linux/action.policy.template` in the package.
- **Tests:** output validates against the polkit DTD shape; refused values exit non-zero with a message.

### LNX-041 · Electron helper
No API change; `registerBiometricsIpc` restores/shows the window first (already). Docs: the dialog is the desktop's, not attached to the window.

### LNX-042 · Example packaging
`examples/electron-unlock`: Linux build that places the action as a static file in the `.deb` and `.rpm` (method from LNX-005), `asarUnpack`, `platforms.linux.polkitAction`.

### LNX-043 · `verify-package --platform linux`
Finds the gnu binary outside the ASAR in an unpacked Linux build; optionally checks a `.deb` contains `/usr/share/polkit-1/actions/<id>.policy` (`--polkit-action <id>`).

---

## L6 · CI, packaging, release

### LNX-050 · `scripts/check/check-elf.mjs` (+ test)
NEEDED allow-list, max `GLIBC_` version ≤ floor, no `RPATH`/`RUNPATH`, size budget. Fixtures from `readelf -d` / `objdump -T` output.

### LNX-051 · `binaries.yml` Linux jobs
x64 on `ubuntu-latest`, arm64 on `ubuntu-24.04-arm` (or cross); ELF gate; load test with Node.

### LNX-052 · Integration test in a container
Docker image with `dbus-daemon`, `polkitd`, the probe action, a test user, and `pkttyagent` driven by the test (the harness may spawn it; the package never does). Tests: verified, dismissed (agent answers cancel), wrong password, no agent, action missing, insecure action (`allow_active yes`), admin rule deny.

### LNX-053 · Packaging docs
`docs/PACKAGING.md` Linux section: action file as a static file in `.deb`/`.rpm`; IT deployment; AppImage, Flatpak (`--system-talk-name=org.freedesktop.PolicyKit1` plus host-installed action), Snap; why the package never installs it.

### LNX-054 · Release
Packages in `inject-bindings`, release workflow and dry run; `1.1.0-beta.1` on `next`.

---

## L7 · Device matrix (Needs desktop)

### LNX-060
Ubuntu LTS (GNOME, Wayland and X11), Fedora (GNOME), Debian (Xfce or Cinnamon), Arch or openSUSE (KDE), a fingerprint laptop with `pam_fprintd` in the polkit PAM stack, SSH session, locked screen, user switch, Flatpak build, managed laptop with EDR (if available).
- **Check:** every `LINUX.md` scenario row recorded with its result.

---

## L8 · Docs and release

### LNX-070
`docs/platforms/linux.md` (architecture, flow, limitations), README platform table and Linux section, ERRORS.md, `design/SCENARIOS.md` L-prefixed rows with tests, PLAN.md traceability, CHANGELOG; release `1.1.0` per RELEASING.md after dogfood.
