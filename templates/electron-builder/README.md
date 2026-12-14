# Starter: Electron + electron-builder

A minimal Electron app that unlocks with Windows Hello and falls back to a password form.
Copy this folder, then:

```
npm install
npm start          # esbuild bundles the preload, then Electron opens
npm run dist       # Windows x64 installer in dist/
npx native-biometrics verify-package --platform win32 --arch x64 dist/win-unpacked
```

What to look at:

| File | Why |
|---|---|
| `main.js` | `createBiometrics`, and `registerBiometricsIpc` with `isTrustedSender` and `onVerified`. The prompt is owned by the window that asked. |
| `preload.src.js` | `exposeBiometrics`. Bundled by `npm run build` because a sandboxed preload cannot `require` from `node_modules`. |
| `renderer.js` | Hello first; the password form whenever Hello is unavailable or does not unlock. |
| `electron-builder.yml` | `asarUnpack` keeps the `.node` file outside `app.asar`. Without it the app cannot load the binary. |

Replace the password check in `renderer.js` with your own (in the main process) and open your vault in `onVerified`.
See [docs/PACKAGING.md](../../docs/PACKAGING.md) for signing and other CPUs.
