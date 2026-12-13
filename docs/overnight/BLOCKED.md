# Blocked items and owner questions

Open items only. Delete an item when it is resolved. Format is in
[RUNBOOK.md](RUNBOOK.md). Full history: `git show 133512c:docs/overnight/BLOCKED.md`.

### B-0 · The sandbox cannot run the Windows target or the pinned Rust toolchain
- `static.rust-lang.org` is unreachable (proxy refuses the tunnel). Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable`. A green sandbox check is not proof for `crates/core/src/platform/windows/hello.rs`.
- Needs from the owner: nothing.

### B-12 · Package size budget exceeded after merging main (key-bound mode) · 2026-12-13
- What I tried: merged `origin/main` (#35) into `overnight/hardening`, resolved the conflicts (keep both sides), built, ran every sandbox check. `main` alone measures 89 854 B packed / 316 940 B unpacked; this branch alone measured 94 725 / 331 657; together `scripts/check/check-package.mjs` reports 102 381 B packed (budget 100 000) and 359 988 B unpacked (budget 340 000).
- What failed: only the two size budgets in `check-package.mjs`. File list, DLL gate inputs, tests, typecheck, lint and typedoc pass.
- What I need from the owner: either raise the budgets deliberately (the comment above them says "raise only deliberately"; I may not weaken a gate) or say what to cut (the `native-biometrics/nodert` subpath is about 14 kB unpacked, the unlock session and experimental key-bound code are the other growth). Until then CI's package-shape check stays red; runs should not touch the budget.
