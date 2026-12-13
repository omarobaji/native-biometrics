# Starter: Electron Forge + Vite

A minimal Electron Forge (Vite) app that unlocks with Windows Hello and falls back to a password
form. Copy this folder, then:

```
npm install
npm start          # Forge dev server
npm run package    # app folder in out/
npx native-biometrics verify-package --platform win32 --arch x64 "out/Biometrics Starter-win32-x64"
```

What to look at:

| File | Why |
|---|---|
| `src/main.js` | `createBiometrics`, and `registerBiometricsIpc` with `isTrustedSender` and `onVerified`. The prompt is owned by the window that asked. |
| `src/preload.js` | `exposeBiometrics`. Vite bundles it, so the sandboxed preload works. |
| `vite.main.config.mjs` | Marks `native-biometrics` as external: Vite must not bundle a native binary. |
| `forge.config.mjs` | `AutoUnpackNativesPlugin` keeps the `.node` file outside `app.asar`. `packagerConfig.ignore` keeps `node_modules/native-biometrics` and `node_modules/@native-biometrics` in the package, because the Vite plugin otherwise packs only `.vite/`. |

Replace the password check in `src/renderer.js` with your own (in the main process) and open your vault in `onVerified`.
See [docs/PACKAGING.md](../../docs/PACKAGING.md) for signing and other CPUs.
