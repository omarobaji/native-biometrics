# Blocked items and owner questions

Open items only; delete an item once resolved and note it in JOURNAL.md.
Format is in [RUNBOOK.md](RUNBOOK.md).

### B-0 · Sandbox cannot run the Windows target or the pinned Rust toolchain · 2026-12-06
- What I tried: `rustup` for 1.100.0, `rustup target add x86_64-pc-windows-msvc` in the cloud sandbox.
- What failed: `static.rust-lang.org` is not reachable from the sandbox (proxy refuses the tunnel).
- What I need from the owner: nothing. Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable` (1.97). A green sandbox check is not proof for `crates/core/src/windows_hello.rs`.



### B-6 · RC2b needs HRESULTs observed on a real device · 2026-12-07
- What I tried: nothing; the owner decided (B-3) that specific HRESULTs get named codes.
- Update 2026-12-07: device A (Windows 11 26300, PIN only) ran M3, M4, M10, M11, M13, M14 and saw no `unknown` result, so there are no HRESULTs yet. The remaining scenarios (not enrolled, lockout, RDP, VM, policy-disabled, reader unplugged) need other setups.
- What I need from the owner: either run the open M15 scenarios, or decide that named HRESULT codes are not needed (the observed paths all returned typed results), then RC2 is closed as done.

### B-7 · Owner decisions waiting (not blocking runs) · 2026-12-07
- PK2: the main package has no `optionalDependencies` on the platform bindings, so an install would not pull a binary. Needs the owner's choice before RE4 (release workflow).
- RC10: whether to act on the orphaned-dialog finding depends on M18.
- Glance in review: the three runtime fixes from TS5 (sub-millisecond timeouts now throw `invalid_argument`; `spawn_failed` instead of `unknown`; retry after a spawn failure) and PK1 (README copied into the tarball at pack time).

