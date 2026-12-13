# Blocked items and owner questions

Open items only. Delete an item when it is resolved. Format is in
[RUNBOOK.md](RUNBOOK.md). Full history: `git show 133512c:docs/overnight/BLOCKED.md`.

### B-0 · The sandbox cannot run the Windows target or the pinned Rust toolchain
- `static.rust-lang.org` is unreachable (proxy refuses the tunnel). Windows-only code is verified by CI only; sandbox checks use `RUSTUP_TOOLCHAIN=stable`. A green sandbox check is not proof for `crates/core/src/platform/windows/hello.rs`.
- Needs from the owner: nothing.

### B-11 · Reserve `@native-biometrics/nodert-compat` on npm and set its trusted publisher · 2026-12-13
- What I tried: nothing on npm (hard limit: no registry writes). docs/RELEASING.md now lists the package in the one-time setup.
- What failed: nothing yet; `release.yml` publishes the package last, so without a placeholder and a trusted publisher the first real release would publish the bindings and the main package and then fail on this one.
- What I need from the owner: publish a `0.0.0-reserved.0` placeholder (dist-tag `reserved`) for `@native-biometrics/nodert-compat`, then configure trusted publishing for it (repository `omarobaji/native-biometrics`, workflow `release.yml`, environment `release`).
