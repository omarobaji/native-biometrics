# Blocked items and owner questions

Open items only; delete an item once resolved and note it in JOURNAL.md.
Format is in [RUNBOOK.md](RUNBOOK.md).

### B-0 · Sandbox cannot run the Windows target or the pinned Rust toolchain · 2026-12-06
- What I tried: `rustup` for 1.100.0, `rustup target add x86_64-pc-windows-msvc` in the cloud sandbox.
- What failed: `static.rust-lang.org` is not reachable from the sandbox (proxy refuses the tunnel).
- What I need from the owner: nothing. Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable` (1.97). A green sandbox check is not proof for `crates/core/src/windows_hello.rs`.

### B-1 · SC1 cannot resolve action tags to SHAs · 2026-12-06
- What I tried: `gh api repos/{actions/checkout,actions/setup-node,actions/upload-artifact,Swatinem/rust-cache}/git/matching-refs/tags/...` to find the commit SHAs.
- What failed: HTTP 403, GitHub access in a scheduled run is scoped to omarobaji/native-biometrics only; other repositories are not readable.
- What I need from the owner: either run `gh api` for those four tags yourself (or in an interactive session) and paste the SHAs, or add a scheduled-task environment that can read public repos. SC1 is otherwise a mechanical edit plus the Check grep.

### B-2 · Cannot read code-scanning alerts to confirm "no unresolved alerts at medium+" (SC5) · 2026-12-06
- What I tried: `gh api repos/omarobaji/native-biometrics/code-scanning/alerts`.
- What failed: HTTP 403 "Resource not accessible by integration".
- What I need from the owner: glance at Security > Code scanning on the PR; both CodeQL jobs ran green. If the repo has CodeQL "default setup" enabled, disable it, since the advanced workflow `codeql.yml` conflicts with it.

### B-6 · RC2b needs HRESULTs observed on a real device · 2026-12-07
- What I tried: nothing; the owner decided (B-3) that specific HRESULTs get named codes.
- What failed: nothing. RUNBOOK rule 7 forbids guessing which HRESULT a Windows scenario returns.
- What I need from the owner: run row M15 of MANUAL-WINDOWS-CHECKLIST.md and paste the scenario → HRESULT → OS message table into the journal. Then RC2b is mechanical.

