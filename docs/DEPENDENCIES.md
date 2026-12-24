# Dependency review (2026-12-24)

Goal: fewer things that can break or be compromised, and fewer update PRs.
Nothing below ships to users except where stated.

## What users install

`native-biometrics` has **no runtime npm dependencies**. The per-platform
packages contain one `.node` file each. The Rust side links only the OS
bindings (`windows`, `objc2*`, `block2`) plus `zeroize` (no dependencies of its
own). `proptest` is test-only; `napi*` and `embed-resource` are build-time.

## Repo-only npm tooling (root `package.json`, 350 locked packages)

| Package | Needed? | Notes |
|---|---|---|
| `@napi-rs/cli` | yes | builds the `.node`; 115 packages (prompt UI, LZMA, cross toolchain) we never use. Replacing it by `cargo build` + copy is possible but touches every build job: **owner decision** |
| `tsdown`, `typescript`, `vitest`, `@vitest/coverage-v8`, `@types/node`, `@biomejs/biome`, `fast-check` | yes | build, test, lint |
| `publint`, `@arethetypeswrong/cli` | yes | the package-shape gate (TS8) |
| `@changesets/cli` | **doubtful** | 40 packages; no workflow or script runs it; releases use `set-version`. Remove it unless you want changesets for the changelog: **owner decision** |

`tools/typedoc` (own lockfile, TypeScript 6) and the `examples/`, `templates/`
lockfiles are outside Dependabot; they only build in CI.

## GitHub Actions

All pinned to commit SHAs. First-party: checkout, setup-node, upload/download-artifact, attest, CodeQL. Third-party:
`Swatinem/rust-cache` (cache only, 16 uses), `lycheeverse/lychee-action`,
`ossf/scorecard-action`, `signpath/github-action-submit-signing-request`.
The SignPath step is gated by `SIGNPATH_ENABLED`, which is unset after the
2026-12-07 decision to stay unsigned, so it never runs but still produces
update PRs. Delete it (and its release.yml job) if signing is not coming back
soon: **owner decision**.

CI also `cargo install`s four tools at pinned versions with `--locked`
(`cargo-deny`, `cargo-audit`, `cargo-machete`, `cargo-cyclonedx`); each is a
supply-chain input, but each is a gate we want.

## Change made

`.github/dependabot.yml`: monthly instead of weekly, and a 7-day cooldown
(14 for majors) so a freshly published release is not taken at once.
Security updates are unaffected by both settings.
