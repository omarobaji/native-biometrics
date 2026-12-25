# Blocked items and owner questions

Open items only. Delete an item when it is resolved. Format is in
[RUNBOOK.md](RUNBOOK.md). Full history: `git show 133512c:docs/overnight/BLOCKED.md`.

### B-0 · The sandbox cannot run the Windows target or the pinned Rust toolchain
- `static.rust-lang.org` is unreachable (proxy refuses the tunnel). Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable`. A green sandbox check is not proof for `crates/core/src/platform/windows/hello.rs`.
- Needs from the owner: nothing.

### B-13 · GR2 outreach candidates could not be verified unattended · 2026-12-15
- What I tried: WebSearch for Stack Overflow questions, NodeRT issues and Electron apps using `@nodert-*/windows.security.credentials.ui`. Search found only one directly relevant page: NodeRT/NodeRT#144 (Bitwarden desktop crash "specified module could not be found", fetched and read). Related, not fetched: NodeRT#87, #146, #58, #124, #88.
- What failed: WebFetch of URLs not returned by a search needs a permission prompt nobody answers in a scheduled run (`PROVENANCE_REQUIRED`); the sandbox cannot reach other sites, and GitHub search is limited to this repo. No Stack Overflow question or app with stars/usage could be verified, so the Check (10 verified links) cannot be met.
- What I need from the owner: run GR2 in a live session (fetches can be approved), or accept a candidates list with only the links you confirm. Never post anything.

### B-14 · macOS CI jobs wait for a runner (`macos-26`) · 2026-12-25
- What I tried: PR #46. Re-ran the cancelled job on `4bab325`: it got a runner and passed. On `6e3806f` (docs only) the macOS job and the macOS fixtures job were still queued after 10 min; the other 20 checks are green.
- What failed: infrastructure (runner queue), not code.
- What I need from the owner: re-run the macOS jobs later; if `macos-26` stays unavailable, decide whether to change the label (I may not).
