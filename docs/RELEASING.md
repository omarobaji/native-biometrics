# Releasing

How a version of `native-biometrics` gets from a commit to npm, and how to take a bad one back. The workflow is [`.github/workflows/release.yml`](../.github/workflows/release.yml) (decision 0021). It never runs on its own: an owner starts it by hand.

## What gets published

| npm package | Contents |
|---|---|
| `@native-biometrics/binding-win32-x64-msvc` | `native-biometrics.win32-x64-msvc.node` |
| `@native-biometrics/binding-win32-arm64-msvc` | `native-biometrics.win32-arm64-msvc.node` |
| `@native-biometrics/binding-win32-ia32-msvc` | `native-biometrics.win32-ia32-msvc.node` |
| `@native-biometrics/binding-darwin-universal` | `native-biometrics.darwin-universal.node` (x86_64 + arm64 in one file, ad-hoc signed) |
| `native-biometrics` | The TypeScript package, with the four bindings as `optionalDependencies` at exactly the same version, so npm installs only the one matching the user's OS and CPU (every Mac gets the universal one) |

All five always carry the same version, and so does `@native-biometrics/nodert-compat` (see below). So do the Rust crates, and the Windows version resource inside each binary (decision 0020).

## What the workflow does

1. **guard:** checks that the version is a real SemVer version (not the `0.0.0` placeholder), that a pre-release goes to the `next` dist-tag and never to `latest`, and, for a real publish, that the run started from the tag `v<version>`. Also checks that versions agree everywhere and that the workflows are least-privilege and SHA-pinned.
2. **test:** lint, typecheck, all TypeScript tests with the Rust mock binary, Rust core tests.
3. **build:** calls [`binaries.yml`](../.github/workflows/binaries.yml), the same workflow that runs on every push to `main`: release builds for x64, arm64 and ia32 on GitHub-hosted Windows runners, then the DLL allow-list, the 1.5 MB size budget, the version resource check and a load test.
   **build-macos:** calls [`binaries-macos.yml`](../.github/workflows/binaries-macos.yml): both Apple slices merged with `lipo` and ad-hoc signed on a `macos-26` runner, then the Mach-O gate (slices, linked libraries, minimum macOS 11.0), the size budget per slice, and a load test on Apple silicon and on Intel.
4. **collect:** puts the three Windows binaries into one artifact, so signing is one request and one approval per release, and checks that the macOS binary is there. The macOS binary is never sent to SignPath (Authenticode is Windows-only; it is ad-hoc signed, 0022 D-M4), so the README never calls it "signed".
5. **sign:** only when the repository variable `SIGNPATH_ENABLED` is `true` (after SignPath Foundation accepts the project). Submits the artifact to SignPath and waits up to 110 minutes for the approver to approve it.
6. **pack:** copies each binary into its binding package, removes `"private": true` from the main package, injects the `optionalDependencies`, packs the five tarballs plus the nodert-compat one, checks the main tarball's exact file list, writes CycloneDX SBOMs (`sbom.cdx.json` for the npm package, `sbom-cargo-<target>.cdx.json` for the crates compiled into each binary, from a pinned `cargo-cyclonedx`) and `SHA256SUMS`. Everything is uploaded as the `release-packages` artifact. The job summary says whether the binaries are signed.
7. **publish:** real runs only. Runs in the protected `release` environment, so it waits for an owner's approval. Checks the guard again and the checksums, then publishes the bindings first and the main package last, with npm trusted publishing and provenance. No npm token exists anywhere. A version that is already on npm is skipped, so a run that failed half-way can be re-run.

A **dry run** (the default) does steps 1–6 from any branch and publishes nothing. Download `release-packages` from the run to inspect exactly what would be published.

## One-time setup (owner)

Done once, before the first real release:

1. **Environment `release`** (done 2026-12-07): required reviewer = owner; deployments only from `main` and `v*` tags.
2. **Binding package names on npm.** npm trusted publishing is configured per package, and a package must exist first. Publish a code-free placeholder for each binding, the same way as for `native-biometrics` (`local/npm-reservation/`), as `0.0.0-reserved.0` with the dist-tag `reserved`.
   **New package `@native-biometrics/binding-darwin-universal`** (macOS): it needs the same placeholder before its first release, or the publish job fails for it. npm has no "pending publisher"; trusted publishing can only be configured once the package exists.
   **`@native-biometrics/nodert-compat`** (the NodeRT drop-in, published after the main package): it needs the same placeholder (`0.0.0-reserved.0`, dist-tag `reserved`) before the first release, or the publish job fails for it after the bindings and the main package are already out.
3. **Trusted publishing** for each of the six packages (the five above and `@native-biometrics/nodert-compat`) on npmjs.com (package → Settings → Trusted publishing → GitHub Actions): organization/user `omarobaji`, repository `native-biometrics`, workflow `release.yml`, environment `release`.
4. **Rulesets** for `main` and for tags matching `v*` (require pull requests on `main`, block force pushes and deletion of `v*` tags). SignPath reads rulesets, not classic branch protection.
5. **After SignPath accepts the project:** repository secret `SIGNPATH_API_TOKEN`; repository variables `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_SIGNING_POLICY_SLUG`; then `SIGNPATH_ENABLED=true`. Update the "Code signing policy" status in README.md with the first signed version.

## Cutting a release

1. **Release PR.** On a branch:
   ```bash
   node scripts/build/set-version.mjs 0.1.0-beta.0
   node scripts/check/check-versions.mjs
   ```
   This sets the version in the main package, the four binding packages, `Cargo.toml` and `Cargo.lock`. Add the changelog entry, open the PR, wait for CI, merge.
2. **Dry run from `main`:** Actions → Release → Run workflow → branch `main`, dry run checked. Inspect the `release-packages` artifact and the job summary.
3. **Tag the merged commit** and push the tag:
   ```bash
   git switch main && git pull
   git tag -a v0.1.0-beta.0 -m "v0.1.0-beta.0"
   git push origin v0.1.0-beta.0
   ```
4. **Real run from the tag:** Actions → Release → Run workflow → use workflow from **tag** `v0.1.0-beta.0`, dry run **unchecked**, npm tag `next` for a pre-release. If signing is on, approve the signing request in SignPath. Then approve the `release` deployment in GitHub.
5. **Check the result:**
   ```bash
   npm view native-biometrics@0.1.0-beta.0
   npm install native-biometrics@next   # in a scratch Electron app on Windows
   npx native-biometrics self-check
   ```
   npmjs.com shows a provenance badge linking the version to the workflow run.
6. **GitHub release:** `gh release create v0.1.0-beta.0 --prerelease --notes-file <changelog excerpt>`, attaching `SHA256SUMS` and the `sbom*.cdx.json` files from the run's artifact.

## Pre-releases and `latest`

Alpha, beta and release-candidate versions (`0.1.0-beta.0`) always go to `next`; the guard refuses them on `latest`. Users only get them with `npm install native-biometrics@next`. A stable version (`0.1.0`) may go to `latest`.

**Exception until the first stable release.** Before `0.1.0`, `latest` would otherwise point at the code-free name placeholder `0.0.0-reserved.0`, so a plain `npm install native-biometrics` and the npmjs.com page would serve an empty package. So after each pre-release, an owner moves `latest` by hand on the **main package only**:

```bash
npm dist-tag add native-biometrics@0.1.0-beta.1 latest
```

The binding packages need no `latest`: the main package pins their exact version. The workflow still publishes to `next` only; this is a manual step, needs the owner's npm two-factor approval, and stops once a stable version is on `latest`. Done for `0.1.0-beta.1` on 2026-12-07.

## Rollback

npm versions are permanent: a version number can never be published twice, even after unpublishing. So never unpublish. Instead:

1. **Deprecate** the bad version, all six packages (the five and `@native-biometrics/nodert-compat`):
   ```bash
   npm deprecate native-biometrics@0.1.1 "Broken on Windows 10, use 0.1.2"
   npm deprecate @native-biometrics/binding-win32-x64-msvc@0.1.1 "Use 0.1.2"
   # same for arm64, ia32 and darwin-universal
   ```
2. **Move `latest` back** if the bad version was on it: `npm dist-tag add native-biometrics@0.1.0 latest`.
3. **Cut a patch** (`0.1.2`) through the normal release steps.
4. If the problem is a security issue, publish a GitHub security advisory (SECURITY.md).

## If a credential or the pipeline is compromised

- **npm:** remove the trusted publisher entry from each package's settings (that alone stops the workflow from publishing), deprecate any version published by the attacker, then re-add the entry once the workflow is clean.
- **SignPath:** revoke the API token in SignPath and delete `SIGNPATH_API_TOKEN`; set `SIGNPATH_ENABLED` to `false`. Tell SignPath Foundation, as their terms require helping with investigations.
- **GitHub:** review the `release` environment's deployment history and the audit log.
