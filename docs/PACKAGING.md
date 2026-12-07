# Packaging and shipping

How to ship `native-biometrics` inside an Electron app without "missing .node" surprises.

## What gets installed

`npm install native-biometrics` adds the JS package plus **one** binary package for the installing machine, for example `@native-biometrics/binding-win32-x64-msvc`. Nothing is compiled and no install script runs, so `--ignore-scripts` is safe.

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

**Electron Forge**: add `@electron-forge/plugin-auto-unpack-natives` to `plugins`.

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

(planned) It fails the build if the matching binary is not in the packaged app.

## Code signing and antivirus

The published `.node` files are **not code-signed yet** (see the README's [Code signing policy](../README.md#code-signing-policy)). Enterprise antivirus is more likely to quarantine unsigned binaries, which shows up as `loadReason: "load_blocked"` on some customer machines only. Until they are signed:

- Every npm version carries a provenance attestation linking it to the GitHub Actions run that built it: `npm audit signatures`.
- Each GitHub release lists the SHA-256 of every binary in `SHA256SUMS`.
- If you sign your app, check whether your packager also signs `.node` files in `app.asar.unpacked`; a step-by-step guide for electron-builder and Electron Forge is planned.

## Auto-updates

Windows locks a loaded `.node` file. Before an update replaces files, quit all app processes. With `isolation: "process"`, call `await biometrics.shutdown()` first so the helper process exits and releases the file.

## Checking a packaged build

Run inside the packaged app (for example from a hidden diagnostics menu):

```ts
import { selfCheck } from "native-biometrics";
console.log(await selfCheck()); // platform, arch, binary path, load result, availability, isolation mode
```
