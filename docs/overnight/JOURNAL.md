# Overnight journal

Newest entries at the bottom. Format is in [RUNBOOK.md](RUNBOOK.md).

## 2026-12-06 00:50 (Beirut) · run 0 (setup, interactive)
- Tasks: audit of commit 67d5948, wrote RUNBOOK, BACKLOG, MANUAL-WINDOWS-CHECKLIST, BLOCKED.
- CI: not yet run on this branch.
- Changed: docs only under `docs/overnight/`.
- Needs owner: yes, see BLOCKED.md (B-0).
- Next: SC1.

## 2026-12-06 (Beirut) · run 1
- Tasks: SC6 ✅ (b7ca7e1), SC2 ✅ (47b08cb), SC3 ✅ (e420218), SC1 ⚠ blocked (see BLOCKED.md B-1)
- CI: green on e420218 (TypeScript Node 22/24/26, Rust, cargo-deny, Windows)
- Changed: CODEOWNERS; workflows now `permissions: {}` with per-job `contents: read` and a `check:workflows` gate (scripts/check-workflows.mjs); `deny.toml` + cargo-deny CI job (validated locally with cargo-deny 0.22.3, all four checks ok).
- Needs owner: yes (SHAs for SC1, B-1)
- Next: SC4

## 2026-12-06 (Beirut) · run 2
- Tasks: SC4 ✅ (10d6a90), SC5 ✅ (2024f86), RC1 ✅ (5fd04e3)
- CI: green on 5fd04e3 (TypeScript 22/24/26, Rust, cargo-deny, cargo-audit, npm audit, CodeQL JS/TS and Rust, Windows)
- Changed: new `Audit` workflow (cargo-audit 0.23.0 pinned, `npm audit --omit=dev --audit-level=high`, `npm audit signatures`; PR on dependency files, weekly, manual); new `CodeQL` workflow (JS/TS + Rust, security-extended); CONTRIBUTING "Triaging an audit failure"; `clippy::undocumented_unsafe_blocks = "deny"` (all 7 blocks already documented).
- Needs owner: yes (B-2: confirm code-scanning alerts; make sure CodeQL default setup is off; B-1 still open)
- Next: RC2

## 2026-12-06 (Beirut) · run 3
- Tasks: RC2 ⚠ partial (47c397c, see BLOCKED.md B-3), RC3 ✅ (b8e5cce)
- CI: green on 47c397c and b8e5cce (TypeScript 22/24/26, Rust, cargo-deny, cargo-audit, npm audit, CodeQL, Windows)
- Changed: HRESULT classification now lives in a platform-independent `hresult` module with Linux tests; proptest (1024 cases) checks the completion primitive delivers at most once under random complete/cancel/drop interleavings.
- Needs owner: yes (B-3 decision; B-1, B-2 still open)
- Next: RC4

## 2026-12-06 (Beirut) · run 4
- Tasks: RC4 ✅ (85d7b9a), RC6 ✅ (f613b96)
- CI: green on f613b96 (TypeScript 22/24/26, Rust, cargo-deny, cargo-audit, npm audit, CodeQL, Windows)
- Changed: mock authenticator now exposes `active_workers()` and wakes its worker on cancel, so tests prove no thread is left after result, cancel or drop; CI runs `cargo doc` with `-D warnings` and core has `#![warn(missing_docs)]`.
- Needs owner: yes (B-1, B-2, B-3 still open)
- Next: RC5 (needs a scripted panic path through napi; larger, left for its own run)

## 2026-12-06 (Beirut) · run 5
- Tasks: RC7 ✅ (8951fc5), RC8 ✅ (8951fc5), RC5 ⚠ blocked (see BLOCKED.md B-4)
- CI: green on 8951fc5 (TypeScript 22/24/26, Rust, MSRV, cargo-machete, cargo-deny, cargo-audit, npm audit, CodeQL, Windows)
- Changed: new CI jobs `msrv` (`cargo +1.88 check --workspace --all-features --locked`, passes: the declared MSRV is real) and `machete` (cargo-machete 0.9.1, no unused dependencies).
- Needs owner: yes (B-4 decision; B-1, B-2, B-3 still open)
- Next: RC9 (needs the text of decision 0018, which is in the gitignored `local/` folder; the code comments only cite it), then TS1
