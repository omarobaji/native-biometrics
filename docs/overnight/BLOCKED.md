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


### B-14 · macOS CI job never gets a runner · 2026-12-25
- What I tried: PR #46 head `1f66085` (merge of main, no code change). Job "macOS · debug build, Rust tests, availability smoke" was cancelled at its 15 min timeout with no runner assigned (label `macos-26`, no steps). Re-ran failed jobs once; same result (attempt 2). The sibling macOS fixtures job did get a runner on the re-run and passed.
- What failed: infrastructure (runner queue), not code. All other 21 checks are green.
- What I need from the owner: re-run the job later; if `macos-26` stays unavailable, decide whether to change the label (I may not).
