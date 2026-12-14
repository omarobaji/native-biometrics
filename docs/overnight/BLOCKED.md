# Blocked items and owner questions

Open items only. Delete an item when it is resolved. Format is in
[RUNBOOK.md](RUNBOOK.md). Full history: `git show 133512c:docs/overnight/BLOCKED.md`.

### B-0 · The sandbox cannot run the Windows target or the pinned Rust toolchain
- `static.rust-lang.org` is unreachable (proxy refuses the tunnel). Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable`. A green sandbox check is not proof for `crates/core/src/platform/windows/hello.rs`.
- Needs from the owner: nothing.
