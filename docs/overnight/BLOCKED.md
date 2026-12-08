# Blocked items and owner questions

Open items only; delete an item once resolved and note it in JOURNAL.md.
Format is in [RUNBOOK.md](RUNBOOK.md).

### B-0 · Sandbox cannot run the Windows target or the pinned Rust toolchain · 2026-12-06
- What I tried: `rustup` for 1.100.0, `rustup target add x86_64-pc-windows-msvc` in the cloud sandbox.
- What failed: `static.rust-lang.org` is not reachable from the sandbox (proxy refuses the tunnel).
- What I need from the owner: nothing. Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable` (1.97). A green sandbox check is not proof for `crates/core/src/platform/windows/hello.rs`.


### B-7 · Owner decisions waiting (not blocking runs) · 2026-12-07
- RC10: whether to act on the orphaned-dialog finding depends on M18.
- Glance in review: the three runtime fixes from TS5 (sub-millisecond timeouts now throw `invalid_argument`; `spawn_failed` instead of `unknown`; retry after a spawn failure) and PK1 (README copied into the tarball at pack time).

### B-8 · DOC3 needs a pinned lychee action SHA · 2026-12-08
- What I tried: planned the link-check job; check-workflows enforces full-SHA pins (SC1).
- What failed: finding the SHA means reading `lycheeverse/lychee-action`, outside this session's repository scope.
- What I need from the owner: the commit SHA and version of `lycheeverse/lychee-action` to pin.
- Resolved 2026-12-08 (owner): `e7477775783ea5526144ba13e8db5eec57747ce8` = v2.9.0 (latest release; lightweight tag, points at the commit). Recorded on DOC3.

