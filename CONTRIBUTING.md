# Contributing

These rules apply to every change, from a typo fix to a new platform. A pull request that breaks one of them is not ready, however good the code is.

## Rule 1 — Errors are VERY clear

A developer reading an error from this package at 2 a.m., in a customer's log file, must be able to tell **what happened, why, and what to do**, without reading our source.

Every failure the package produces is a `BiometricError` with:

| Field | Required | Example |
|---|---|---|
| `code` | yes | `native_load_failed` |
| `message` | yes — one sentence, what happened | `The native binary for win32-arm64 could not be found.` |
| `why` | yes — the most likely cause, in plain words | `npm only installs the binary for the machine that ran npm install. This build machine is x64.` |
| `fix` | yes — a concrete next step | `Run "npm install --os=win32 --cpu=arm64" before packaging. See docs/PACKAGING.md#cross-cpu-builds.` |
| `docsUrl` | yes | link to the matching section of `docs/ERRORS.md` |
| `details` | when available | `{ platform, arch, hresult, osMessage, pathsTried, durationMs, loadReason, helperReason }` |

`error.toString()` prints all of it on separate lines. The format is fixed in [`docs/ERRORS.md`](docs/ERRORS.md#message-format).

Checklist for any new error:
- [ ] The code is added to `docs/ERRORS.md` with cause, owner and recommended UX, and to `docs/TROUBLESHOOTING.md` (a test requires both).
- [ ] `why` and `fix` are written for the app developer, not for us. No internal function names.
- [ ] Raw OS information (HRESULT, OS message) is kept in `details`, never thrown away.
- [ ] No secrets, user names or the `reason` text appear in the message or details.
- [ ] A test asserts the code, and that `why` and `fix` are non-empty.

## Rule 2 — Failures are handled gracefully

The package must never take the host app down with it.

- **Expected outcomes resolve, they do not throw.** Canceled, not set up, locked out, timed out, binary missing: all come back as `{ ok: false, code, error }` or `{ available: false, reason, error }`.
- **The only thing that throws is a programming mistake**: invalid arguments or config, as `invalid_argument`. That surfaces in development, not in production.
- **Importing never throws.** The native binary loads lazily on first use, inside a guard.
- **Nothing blocks the JS thread.** Every native call is async and has a timeout.
- **No panic or OS exception crosses into JS unhandled.** Rust panics are caught at the napi boundary; every WinRT async result handles success, error and cancellation.
- **Shutdown is clean.** A prompt open during app quit is cancelled and resolves `aborted`.

Checklist:
- [ ] Every new code path that can fail returns a typed result or a `BiometricError`.
- [ ] No `unwrap()` / `expect()` in non-test Rust code. Use `?` and map the error.
- [ ] New async work is cancellable and covered by the timeout.
- [ ] A test covers the failure path, not just the happy path.

## Rule 3 — Document every step

We keep two layers of documentation.

### Public docs (committed)

Markdown is the source of truth. If it is not in a `.md` file, it does not exist.

| File | Update it when |
|---|---|
| `README.md` | The public API, options, platforms or install steps change |
| `ARCHITECTURE.md` | A layer, process, thread, loading step or data flow changes |
| `SETUP.md` | A prerequisite, script or build step changes |
| `docs/ERRORS.md` | Any error code, message, cause or fix changes |
| `docs/PACKAGING.md` | Anything affecting how apps package or ship the binary |
| `examples/` | The API changes. Every example must keep working |

### Local working log (`./local/`, gitignored)

For every work session, decision and feature, write it down in `local/` **as you go**:

- `local/journal/` — what was done, in order, and why. One file per session.
- `local/decisions/` — one file per decision: context, options, choice, trade-offs, consequences.
- `local/features/` — one file per feature: goal, design, scenarios covered, open questions, test plan.

Templates live in `local/templates/`. Conventions in `local/README.md`.

Because `local/` is never committed, **anything other contributors need must also land in the public docs.** Decisions that shape the public API or architecture get a summary in `ARCHITECTURE.md` (Decision summary section).

## Triaging an audit failure

Two things scan dependencies: `cargo-deny` (in `ci.yml`, every PR) and the
`Audit` workflow (`audit.yml`: `cargo audit`, `npm audit --omit=dev
--audit-level=high`, `npm audit signatures`; on dependency-file PRs, weekly,
and on demand).

1. Read the advisory ID (`RUSTSEC-…` or `GHSA-…`) and whether the crate or
   package ships in the published binary or only in dev tooling.
2. Prefer fixing the cause: update the dependency (`cargo update -p <crate>` /
   `npm update <pkg>`), or replace it. Dependabot PRs usually do this.
3. If no fixed version exists, open an issue naming the advisory, why it does
   not apply (or how it is mitigated), and what would let us drop the
   exception. Never weaken the check to get green; an `ignore` entry in
   `deny.toml` needs a comment with the issue link and needs owner review.
4. `npm audit signatures` failures mean a package lacks a valid registry
   signature; treat that as a supply-chain incident and do not merge.

## Pull request checklist

- [ ] Rules 1–3 above are met.
- [ ] `npm run check` passes (lint, types, Rust clippy, tests).
- [ ] If you change what gets published (`files`, `exports`, build outputs): `npm run build:ts && npm run check:package` passes. It lints the package (publint), checks type resolution (are-the-types-wrong) and asserts the exact tarball file list and size budget in `scripts/check/check-package.mjs`; a new output file needs a deliberate edit to `EXPECTED_FILES` there.
- [ ] If you change the README's TypeScript examples or the public API: `npm run build:ts && npm run check:readme` passes. It extracts every `ts` block from the README and typechecks it against the built package (`electron` and the app's `vault` are small stubs in `scripts/check/check-readme-snippets.mjs`). Mark a block that is deliberately not compilable with `<!-- snippet: skip -->` on the line above its fence.
- [ ] If you change packaging, the loader's asar handling or `docs/PACKAGING.md`: the `Fixtures` workflow (`.github/workflows/fixtures.yml`, Windows and macOS) packages tiny apps with electron-builder and Electron Forge and runs them with the mock binding. Locally on Windows x64 or a Mac: `npm run build:mock-native && npm run build:ts && npm ci --prefix fixtures/packaged --ignore-scripts && npm run test:fixtures`.
- [ ] If you add a scenario to `design/SCENARIOS.md`: it also gets a row in PLAN.md §21 and a test that names its ID (or an entry in `design/scenario-status.json` as `manual`, `future` or, for a known gap, `untraced`). `npm run check:scenarios` enforces it; `node scripts/check/check-scenarios.mjs --report` lists the gaps.
- [ ] If you change the supported Node versions: `SUPPORT.md`, the CI matrix and `engines.node` agree (`npm run check:support`).
- [ ] If you add or change anything in `examples/`: `npm run build:ts && npm run check:examples` passes. It typechecks the plain Node examples (listed in `examples/tsconfig.plain.json`) and, for each example with its own `package.json`, runs `npm ci --ignore-scripts`, `typecheck` and `build` against the built package. A new example folder must be one or the other, have a README, and every `npm start` / `npm run <script>` its README mentions must exist.
- [ ] On Windows changes: `dumpbin /dependents <file>.node | node scripts/check/check-pe.mjs -` shows no `vcruntime*`, `msvcp*` or `vccorlib*` (CI runs it in `binaries.yml`).
- [ ] Docs updated in the same PR.
- [ ] Examples still run.

### Changesets and the changelog

A pull request that changes the published package adds a changeset (`npm run changeset`, pick the bump, write one or two sentences for app developers; see `.changeset/README.md`). `npx changeset status` lists the pending bumps and works without any setup.

What the changesets do and do not do here:

- The pending `.changeset/*.md` files are the raw material for the release notes. The owner copies them into the root `CHANGELOG.md` (Keep a Changelog format) in the release PR.
- Versions are **not** set by `changeset version`. The main package and the four binding packages share one version, and `node scripts/build/set-version.mjs <version>` moves all of them plus `Cargo.toml` and `Cargo.lock` together ([docs/RELEASING.md](docs/RELEASING.md)). Running `changeset version` would bump only `packages/native-biometrics/package.json`, delete the changeset files and write a second `CHANGELOG.md` under `packages/native-biometrics/`. Do not run it in the release PR.
- The config (`.changeset/config.json`) is valid for this layout: the private root is not a workspace package, `packages/native-biometrics` is the only package changesets sees.

Releases are cut by an owner with the release workflow; the steps, the one-time setup and the rollback procedure are in [docs/RELEASING.md](docs/RELEASING.md).

## Licensing of contributions

This project is MIT. **Do not copy code from GPL projects** (including Bitwarden's `desktop_native`). Reading them to understand a problem is fine; the implementation must be written from Microsoft's and Apple's documentation.
