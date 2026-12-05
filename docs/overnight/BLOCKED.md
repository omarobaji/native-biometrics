# Blocked items and owner questions

Open items only; delete an item once resolved and note it in JOURNAL.md.
Format is in [RUNBOOK.md](RUNBOOK.md).

### B-0 · Sandbox cannot run the Windows target or the pinned Rust toolchain · 2026-12-06
- What I tried: `rustup` for 1.100.0, `rustup target add x86_64-pc-windows-msvc` in the cloud sandbox.
- What failed: `static.rust-lang.org` is not reachable from the sandbox (proxy refuses the tunnel).
- What I need from the owner: nothing. Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable` (1.97). A green sandbox check is not proof for `crates/core/src/windows_hello.rs`.
