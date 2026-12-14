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
9. **Never leave CI red.** A run may not end, and may not report itself done or
   idle, while the latest commit on `overnight/hardening` has a failing check.
   Red CI is always the first task. Fix the cause; if the only fix is a
   deliberate budget or policy change you may not make, and the owner is not
   reachable in this run, record it in `BLOCKED.md`, send a notification, and say
   in the final reply that CI is red. The owner's explicit instruction in a live
   session authorises such a change (note it in the commit).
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
   and read this file, `BACKLOG.md`, `JOURNAL.md` and `BLOCKED.md` (all four are
   kept small on purpose, see "Keeping these files small"). Do not read other
   documents (PLAN.md, `docs/plans/`, `design/`) unless the task you picked needs
   them, and then only the relevant part.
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
8. Move the task from "Open" to "Done" in `BACKLOG.md` (one line, short sha).
   Append a short `JOURNAL.md` entry (format below). Push. Stop.

**Idle runs.** If nothing in the backlog is doable (everything open is under
"Waiting on the owner", blocked, or needs a device) and CI on the branch is
green, do **not** commit, push or open a PR. Give a 3-line final reply saying
nothing was doable and which BLOCKED.md items are still open, then stop. An idle
run must not touch `JOURNAL.md`. A "Not started, look doable" item is not idle:
either start it, or move it to BLOCKED.md with the concrete reason it cannot be
done unattended. Do not invent extra work, do not refactor for taste, do not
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

## Keeping these files small

Every run reads all of `docs/overnight/` except the checklist, so size is cost.
Limits: `BACKLOG.md` under ~20 KB, `JOURNAL.md` under ~6 KB (about 40 lines),
`BLOCKED.md` under ~4 KB, this file under ~10 KB.

- **BACKLOG:** when you finish a task, delete it from "Open" and add one line to
  "Done" (`ID short title (short sha)`). No CI URLs, no review notes, no
  multi-sentence status. A fact a future run must know goes into "Caveats" as one
  line. Do not rewrite or reflow items you did not touch.
- **JOURNAL:** one entry per run that changed something, at most 5 lines. When
  the file passes ~40 lines, fold the oldest entries into the "Summary" in
  2–3 lines per day and delete them. Never append for an idle run.
- **BLOCKED:** open items only, at most 6 lines each. Delete an item the moment
  it is resolved (the journal summary may mention it).
- Details that do not need to be read every run belong in the commit message or
  PR description, not in these files.

## JOURNAL.md entry format

```
### YYYY-MM-DD · run N
- Done: task ids with short sha and CI result, one line
- Changed: user-visible effect first, one line
- Needs owner: yes/no (what)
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
