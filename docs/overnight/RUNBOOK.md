# Overnight hardening runbook

This file tells an unattended Claude session how to work on `native-biometrics`
without the owner watching. Every scheduled run is a **fresh session with no
memory**: the only state is what is committed to the `overnight/hardening`
branch. Read this file, then `BACKLOG.md`, then the last entries of `JOURNAL.md`
and any open items in `BLOCKED.md`.

The owner reviews **one pull request** (`overnight/hardening` → `main`) in the
morning. Everything below exists to make that review short and safe. After the
owner merges it, the next run starts the cycle again: the branch is first
brought back in line with `main` (step 1 below) and a new draft PR is opened
if none exists.

## Hard limits (never break these, even if a task seems to need it)

1. Work only on branch `overnight/hardening`. Never push to `main`. Never merge
   the PR. Never force-push. Never delete branches or tags.
2. Never run `npm publish`, `npm deprecate`, `npm owner`, or anything that
   reserves a name or talks to the npm registry with write intent. Release
   workflows may be written, but real publishing steps must be gated behind
   `workflow_dispatch` input `dry_run: true` by default, and be tested only
   with `--dry-run`.
3. Never change repo visibility, branch protection, secrets, environments or
   any GitHub setting. Those are "owner actions": record them in `BLOCKED.md`.
4. Never overturn a settled decision (Rust + napi-rs, per-platform packages,
   static CRT, typed results instead of throwing, isolation modes, HWND-owned
   prompt, MIT, Windows first). If one looks wrong, write a proposal in
   `docs/overnight/proposed-decisions/` and move on.
5. Never copy code from GPL projects (for example Bitwarden `desktop_native`).
   Implement from Microsoft's and Apple's documentation.
6. Never add `unwrap()`, `expect()`, `panic!`, `todo!` outside tests. Never
   weaken a lint, a test, a CI gate or a size/DLL budget to make something pass.
   Fixing the cause is the only way to turn a check green.
7. Do not invent facts about Windows behaviour. If a claim needs a real device
   (Hello prompt behaviour, focus, RDP, lockout), do not assert it in docs or
   code comments: add it to `MANUAL-WINDOWS-CHECKLIST.md` as something to
   verify, and mark the related backlog item `needs-device`.
8. Keep each run small. At most **3 backlog tasks** or about 45 minutes,
   whichever comes first. Stop cleanly; the next run continues.

## What this sandbox can and cannot verify

| Check | Where it runs | Notes |
|---|---|---|
| Biome lint, `tsc`, Vitest (mock driver) | sandbox (Linux) | `npm i -g npm@11` first, then `npm ci` |
| `cargo fmt`, `clippy`, core tests with `mock` | sandbox | the pinned toolchain 1.100.0 cannot be downloaded here; use `RUSTUP_TOOLCHAIN=stable cargo ...`. CI uses the pinned one, so a stable-only pass is not proof |
| Windows target compile (`--target *-windows-msvc`) | **CI only** | the Windows std cannot be downloaded in the sandbox |
| Linking, `.node` build, DLL imports, size budget | **CI only** (windows-latest) | |
| Real Windows Hello prompt | **owner only** | see `MANUAL-WINDOWS-CHECKLIST.md` |

CI on the draft PR is the oracle for anything the sandbox cannot run. After
every push, wait for the checks and read them (PR check runs). A task is **done**
only when CI is green for the commit that contains it.

## Procedure for each run

1. Get write access and clone (see "Getting access" below). **First thing,
   before reading or changing anything**, sync the branch with `main`:
   `git fetch origin && git push origin origin/main:refs/heads/overnight/hardening`.
   This is a fast-forward, never a force-push. If it is rejected as
   non-fast-forward (the branch holds commits `main` does not, for example after
   a squash merge), do not force: check out the branch, `git merge origin/main`,
   and push the merge commit normally; if the merge conflicts, abort it, record
   the conflict in `BLOCKED.md` and stop. Then check out `overnight/hardening`
   and read this file, `BACKLOG.md`, the last ~80 lines of `JOURNAL.md`, and
   `BLOCKED.md`.
2. If a draft PR from the branch is open, check its CI for the latest commit. If it is **red**, fixing it
   is the only task for this run (unless the failure is flaky infrastructure:
   re-run once, then record it in `BLOCKED.md`).
3. Pick the next unchecked task in `BACKLOG.md` in priority order (P0 before
   P1 before P2), skipping tasks that are `blocked` or `owner` or `needs-device`
   unless only their code/tests/docs parts are doable.
4. Do the task. Prefer the smallest change that satisfies the task's **Check**.
   Update the public docs in the same change as behaviour they describe
   (README, ARCHITECTURE, SETUP, `docs/`, `design/SCENARIOS.md`, PLAN.md boxes).
5. Run the sandbox checks that apply (lint, typecheck, tests, clippy, core
   tests). Do not push something that fails them.
6. Commit with a conventional, specific message (one task per commit where
   possible). Push to `overnight/hardening`. If no open PR from the branch into `main`
   exists yet (it does not right after a merge), open one with the REST API as
   a **draft** (`gh api -X POST repos/<owner>/<repo>/pulls`, base `main`, head
   `overnight/hardening`, `draft: true`, a body that points to this runbook,
   `BACKLOG.md`, `JOURNAL.md` and `BLOCKED.md`). CI only runs on pull requests
   and pushes to `main`, so without the PR there is nothing to wait for. Never
   mark it ready for review and never merge it.
7. Wait for CI. If red, fix and push again, at most **3 attempts per task**.
   After 3 failed attempts, revert the task's commits on the branch (new revert
   commit, not a force-push), mark the task `blocked` in `BACKLOG.md`, and
   write what you learned in `BLOCKED.md`.
8. Tick the task's box with the commit SHA and the CI run it was verified on.
   Append a `JOURNAL.md` entry (format below). Push. Stop.

If nothing in the backlog is doable, write a final `JOURNAL.md` entry saying so
and stop. Do not invent extra work, do not refactor for taste, do not
"improve" things that are not in the backlog. If you find a real problem that
is not in the backlog, add it to the backlog (priority and Check included) and
do not fix it in the same run unless it is P0.

## Getting access

1. Try `add_repo` for `omarobaji/native-biometrics` with `access: "push"` and
   work in a normal clone on `overnight/hardening`.
2. If that is refused (GitHub not linked to the sandbox), clone read-only and
   publish changes with the GitHub tools instead (`create_branch` if needed,
   then `push_files` to `overnight/hardening`). Never target `main`.
3. If neither can write, do the analysis, write findings to the final reply,
   and stop. Do not look for other ways to push.

## JOURNAL.md entry format

```
## YYYY-MM-DD HH:MM (Beirut) · run N
- Tasks: B1 ✅ (sha), C2 ⚠ blocked (see BLOCKED.md)
- CI: green on <sha> / red on <sha> (job names)
- Changed: 1–3 bullets, user-visible effect first
- Needs owner: yes/no (what)
- Next: the next task id
```

## BLOCKED.md entry format

```
### <task id> · <short title> · <date>
- What I tried: ...
- What failed (exact error / CI job): ...
- What I need from the owner (decision, device test, setting): ...
```

## Style rules inherited from CONTRIBUTING.md

- Every failure is a `BiometricError` with `code`, `message`, `why`, `fix`,
  `docsUrl`, `details` (see `docs/ERRORS.md`). Expected outcomes resolve; only
  invalid arguments throw. Importing never throws. Nothing blocks the JS thread.
- Decisions: write proposals to `docs/overnight/proposed-decisions/NNNN-*.md`
  (the real `local/` folder is gitignored and not visible to this session; the
  owner copies accepted ones into `local/decisions/`).
