# Packaging and shipping

How to ship `native-biometrics` inside an Electron app without "missing .node" surprises.

## What gets installed

`npm install native-biometrics` adds the JS package plus **one** binary package for the installing machine, for example `@native-biometrics/binding-win32-x64-msvc`, or on any Mac `@native-biometrics/binding-darwin-universal` (one file for both Mac CPUs). Nothing is compiled and no install script runs, so `--ignore-scripts` is safe.

## Keep the binary outside the ASAR

Windows and macOS cannot load a native library from inside `app.asar`. Electron may copy it to a temp folder as a workaround, which can fail randomly on locked-down machines (antivirus, temp cleanup, permissions). Unpack it instead.

**electron-builder**

```jsonc
// electron-builder config
{
  "asar": true,
  "asarUnpack": ["**/node_modules/@native-biometrics/**/*.node"]
}
```

**Electron Forge**: add `@electron-forge/plugin-auto-unpack-natives` to `plugins`. Forge 8 also unpacks `.node` files by itself when `packagerConfig.asar` is `true`, but not when you pass an options object (`asar: { … }`): that replaces the default, so keep the plugin, or add `unpack: "**/*.node"` to the object.

If the binary still ends up inside the archive, the package detects it and returns `native_load_failed` with `loadReason: "binary_in_asar"` instead of failing silently.

## Bundlers (webpack, Vite, esbuild)

Mark the package as external in the **main-process** bundle so its loader can find the binary at runtime:

```js
// vite.main.config.mjs (Electron Forge + Vite)
export default { build: { rollupOptions: { external: ["native-biometrics", /^@native-biometrics\//] } } };
```

```js
// webpack.main.config.js
module.exports = { externals: { "native-biometrics": "commonjs native-biometrics" } };
```

## Cross-CPU builds

npm installs only the binary matching the machine that runs `npm install`. If an x64 CI machine builds the **arm64** installer, the arm64 binary is missing unless you ask for it:

```bash
# npm 10+
npm install --os=win32 --cpu=arm64
```

The same applies to a 32-bit (ia32) build made on a 64-bit machine: `npm install --os=win32 --cpu=ia32`.

pnpm: `supportedArchitectures` in `.npmrc` / `pnpm-workspace.yaml`. Yarn Berry: `supportedArchitectures` in `.yarnrc.yml`.

Add a packaging check so this can never ship silently:

```bash
npx native-biometrics verify-package --platform win32 --arch arm64 ./dist/win-arm64-unpacked
```

It exits with an error if the matching binary is not in the packaged app.

## macOS

**What ships:** `@native-biometrics/binding-darwin-universal`, one universal `.node` file (x86_64 and arm64) that runs on macOS 11 or later. npm installs it on every Mac, whatever its CPU, so an Intel CI machine building an Apple silicon app needs no `--cpu` flag.

**ASAR:** unpack it exactly as on Windows (`asarUnpack: ["**/node_modules/@native-biometrics/**/*.node"]`, or Forge's auto-unpack-natives plugin).

**Universal apps:** electron-builder's `mac.target` with `arch: "universal"` builds the x64 and arm64 apps and merges them. The binary is already universal and identical in both, so the merge keeps it as it is: no `singleArchFiles` or `x64ArchFiles` setting is needed for it.

```jsonc
// electron-builder config
{
  "asarUnpack": ["**/node_modules/@native-biometrics/**/*.node"],
  "mac": {
    "target": [{ "target": "dmg", "arch": "universal" }],
    "hardenedRuntime": true
  }
}
```

**Signing and notarising:** the binary from npm is ad-hoc signed, which is all macOS needs to load it in an unsigned or locally run app. When you sign your app with a Developer ID, electron-builder and Electron Forge (`osxSign`) re-sign nested code, including `.node` files in `app.asar.unpacked`, with your Team ID; notarisation then accepts it. If they don't (a custom signing script), the hardened runtime's library validation refuses the binary and the package answers `native_load_failed` with `loadReason: "signature_rejected"`. Fix: sign the `.node` file with your identity as part of your signing step:

```bash
codesign --force --sign "Developer ID Application: Your Company (TEAMID)" --options runtime \
  "Vault.app/Contents/Resources/app.asar.unpacked/node_modules/@native-biometrics/binding-darwin-universal/native-biometrics.darwin-universal.node"
```

No entitlement is needed for Touch ID (`com.apple.security.cs.disable-library-validation` is not a fix to reach for: it weakens your app's protection against injected libraries). Mac App Store (sandboxed) builds are still being verified.

**Gatekeeper:** a binary copied from a download instead of installed from npm may carry the quarantine attribute and answer `load_blocked`. Install from npm, or check with `xattr -l <file.node>`.

**What the user sees:** the Touch ID dialog shows your app's name and icon (from its bundle), centred on screen, and "*Your App* is trying to *reason*." Write the macOS reason as a verb phrase without a final period, for example with `reason: { default: "Unlock your vault", macos: "unlock your vault" }`.

**Check a packaged build:**

```bash
npx native-biometrics verify-package --platform darwin --arch arm64 "./dist/mac-universal/Vault.app"
```

## Verifying attestations

Real releases (not dry runs) run an `attest` job in the protected `release` environment. It uses `actions/attest` to create a signed build-provenance attestation for the four `.node` files (Windows x64, arm64, ia32 and the macOS universal binary) and every npm tarball in the release. It is separate from npm's own provenance. To check a file you downloaded (for a tarball, `npm pack native-biometrics@<version>`; for a binary, the `.node` file from the binding package):

```bash
gh attestation verify <file> --repo omarobaji/native-biometrics
```

The command exits non-zero when no attestation matches the file's digest for this repository. The job needs `id-token: write` and `attestations: write`, which `scripts/check/check-workflows.mjs` allows only in a job of the `release` environment; a test checks that the job is skipped when `dry_run` is true. Releases before the first one with this job have no attestation.

## OpenSSF Scorecard

`.github/workflows/scorecard.yml` runs [OpenSSF Scorecard](https://github.com/ossf/scorecard) on pushes to `main`, weekly and by hand, and uploads the SARIF to Security > Code scanning (category `scorecard`). It does not publish to the Scorecard API (no `id-token`, `publish_results: false`) and there is no badge. Scorecard does not run on pull requests, so the first results appear after the workflow reaches `main`. No score is claimed here.

Checks that are likely to report findings, to confirm on the first run (not yet observed) and what would fix them:

| Check | Why it may fail | What would help |
|---|---|---|
| Code-Review | One maintainer, so changes are rarely approved by a second person | A second reviewer; nothing to do until then |
| Fuzzing | No OSS-Fuzz or cargo-fuzz integration (property tests exist, which Scorecard may not count) | A `cargo-fuzz` target or OSS-Fuzz enrolment |
| CII-Best-Practices | No OpenSSF Best Practices badge | Apply at bestpractices.dev (owner) |
| Signed-Releases | Windows binaries are unsigned; npm provenance and `gh attestation` may not be what the check looks for | SignPath signing once accepted; attach signed assets to GitHub releases |
| Branch-Protection | Scorecard may not see repository rulesets with the default token | Check the finding against the `main-protection` ruleset before acting |
| Maintained, Contributors | A young repository with one contributor | Time |

## Code signing and antivirus

The published Windows `.node` files are **not code-signed yet** (see the README's [Code signing policy](../README.md#code-signing-policy)). Enterprise antivirus is more likely to quarantine unsigned binaries, which shows up as `loadReason: "load_blocked"` on some customer machines only. Until they are signed:

- Every npm version carries a provenance attestation linking it to the GitHub Actions run that built it: `npm audit signatures`.
- Each GitHub release lists the SHA-256 of every binary in `SHA256SUMS`.
- If you sign your app, make your packager sign the `.node` file in `app.asar.unpacked` too: see [Signing your app](#signing-your-app-so-it-also-signs-our-binary).

## Signing your app so it also signs our binary

The `Fixtures` CI job (Windows) packages two apps with a throwaway self-signed code-signing certificate and reads `Get-AuthenticodeSignature` for every `.exe`, `.dll` and `.node` in the output. With the configs below, `NbFixture.exe` **and** the `.node` in `resources/app.asar.unpacked` carry the app's signature; the job fails otherwise. The self-signed certificate shows status `UnknownError` (untrusted root); a certificate from a trusted CA is what makes it `Valid`. What we did not test: timestamping, EV or cloud-HSM signing, installers (NSIS, MSI), and signing from `electron-builder` with `azureSignOptions`.

**electron-builder.** Config used in the job (we did not test what happens without `signExts`):

```json
{
  "asarUnpack": ["**/node_modules/@native-biometrics/**/*.node"],
  "win": {
    "signtoolOptions": {
      "certificateFile": "cert.pfx",
      "certificatePassword": "…",
      "signingHashAlgorithms": ["sha256"]
    },
    "signExts": [".node"]
  }
}
```

**Electron Forge** (`@electron/packager` with `@electron/windows-sign`), also used in the job:

```js
// forge.config.js
module.exports = {
  packagerConfig: {
    asar: true,
    windowsSign: { certificateFile: "cert.pfx", certificatePassword: "…", hashes: ["sha256"] },
  },
  plugins: [new AutoUnpackNativesPlugin({})],
};
```

Put the password in an environment variable or secret store, not in the file. Verify your own build with `Get-AuthenticodeSignature` on the `.node` in `resources\app.asar.unpacked`.

## Reproducible builds

The `Reproducible build` workflow (`.github/workflows/reproducible.yml`, informational, runs on `windows-latest`) builds the x64 release `.node` twice from the same checkout with a clean `target` directory in between, and prints both SHA-256 values in the job summary.

Result of the first run (2026-12-10, [run 48455423260](https://github.com/omarobaji/native-biometrics/actions/runs/48455423260)): **not bit-for-bit identical**. Both files are 561,664 bytes; 20 bytes differ, at file offsets `0x118`, `0x6ab94`, `0x6abb0`, `0x6abcc` and a run starting at `0x6af30`. We have not mapped these offsets to PE fields yet, so we do not claim what they are; the usual candidates for MSVC links are the header timestamp and debug-directory entries, which is a hypothesis to check with `dumpbin /headers` on the two uploaded artifacts (`reproducible-build-inputs`). Same-path, same-runner builds are the easy case; a different checkout path was not tested.

What this means for users: compare the published `SHA256SUMS` and the npm provenance attestation, not a local rebuild's hash.

## Auto-updates

Windows locks a loaded `.node` file. Before an update replaces files, quit all app processes. With `isolation: "process"`, call `await biometrics.shutdown()` first so the helper process exits and releases the file.

## Checking a packaged build

Run inside the packaged app (for example from a hidden diagnostics menu):

```ts
import { selfCheck } from "native-biometrics";
console.log(await selfCheck()); // platform, arch, binary path, load result, availability, isolation mode
```
