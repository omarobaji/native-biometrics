# Local development setup

> Keep this file in sync with `package.json`, `scripts/` and CI. Scripts marked **(planned)** do not exist yet; the phase that adds them is named.

This is for **working on** the package. Apps that **use** it need none of this: `npm install native-biometrics` downloads a prebuilt binary.

## 1. Prerequisites

| Tool | Version | Why |
|---|---|---|
| Node.js | **26 LTS (recommended, pinned in `.nvmrc`)**; `^22.18` and `^24.11` still work | TypeScript build, tests, napi-rs CLI. Node 26 is the Active LTS (since 2026-10-28). Users of the package only need Node ≥ 22 (decision 0014) |
| npm | ≥ 11 (ships with Node 24 and 26; on Node 22 run `npm install -g npm@11`) | npm 10 crashes when it regenerates this lockfile. `npm install` fails fast on npm 10 (`engine-strict`) |
| Rust (via [rustup](https://rustup.rs)) | pinned in `rust-toolchain.toml` (1.100.0) | Builds `crates/core` and `crates/node`. Run `rustup toolchain install` once in the repo: it installs the pinned toolchain, clippy, rustfmt, the three Windows targets (x64, arm64, ia32) and the two Apple targets (arm64, x64), which a Mac uses for `npm run build:universal` |
| git | latest | Source control |
| **Windows only:** Visual Studio 2022 or 2026 Build Tools: workload "Desktop development with C++" **plus** the component "MSVC ARM64/ARM64EC build tools" | latest | Microsoft's linker and the Windows SDK for Rust's MSVC targets; the ARM64 component is needed for `npm run build:arm64`. Only contributors need this; users never do |
| **macOS only:** Xcode Command Line Tools (`xcode-select --install`) | latest | Apple linker and SDK, plus `lipo` and `codesign` for the universal binary. Only contributors need this; users never do |

### Windows: check everything in one go

From the repository root in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup\check-prereqs.ps1
```

It only reads; for each missing item it prints the install command, for example:

```powershell
winget install --id OpenJS.NodeJS.LTS --source winget     # Node 26 LTS + npm 11
winget install --id Rustlang.Rustup --source winget
winget install --id Microsoft.VisualStudio.BuildTools --source winget --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended --add Microsoft.VisualStudio.Component.VC.Tools.ARM64"
```

Open a **new** terminal after installing anything, so `PATH` is refreshed.

Version managers (fnm, nvm, nvm-windows, Volta) and CI read the development Node version from `.nvmrc` (`26`). There is no LTS channel for Rust, TypeScript, Electron or Visual Studio Build Tools: the repository pins the latest stable Rust in `rust-toolchain.toml`, npm dependencies are kept current by Dependabot, and `@types/node` deliberately stays on 22, the oldest Node the package supports, so the compiler rejects APIs Node 22 users do not have.

## 2. First build

```bash
git clone https://github.com/omarobaji/native-biometrics.git
cd native-biometrics
rustup toolchain install   # once: pinned Rust + Windows and Apple targets (reads rust-toolchain.toml)
npm install                # JS dev dependencies only; compiles nothing
npm run build              # Windows: release .node into npm/<platform>/ + TypeScript. Linux/macOS: TypeScript only
npm test                   # Rust core tests + TypeScript tests (mock driver); any OS
```

The first native build compiles napi-rs and takes a few minutes. Later builds are incremental.

On Linux and macOS the native step prints `Skipping the native build: … has no implementation yet` and exits successfully: Windows ships in v0.1, macOS in v1, Linux later (decision 0011).

## 3. Scripts

| Script | What it does |
|---|---|
| `npm run build` | Release build of the native binary for this machine (Windows, or this Mac's CPU into the universal file name), then the TypeScript package |
| `npm run build:debug` | Same with a faster debug native build |
| `npm run build:arm64` | Windows: release build for `aarch64-pc-windows-msvc` into `npm/win32-arm64-msvc/` |
| `npm run build:ia32` | Windows: release build for 32-bit `i686-pc-windows-msvc` into `npm/win32-ia32-msvc/` (the x86 compiler comes with the C++ workload) |
| `npm run build:universal` | macOS: both Apple slices merged with `lipo` into `npm/darwin-universal/native-biometrics.darwin-universal.node`, ad-hoc signed and checked (`codesign -v`), minimum macOS 11.0 |
| `npm run build:native` | Native build only. Accepts `-- --release`, `-- --target <rust-triple>` and (macOS) `-- --universal` |
| `npm run build:ts` | TypeScript only: ESM + CJS + type declarations into `packages/native-biometrics/dist/` |
| `npm test` | `test:rust` (`cargo test` for the core crate) + `test:ts` (TS build + Vitest); runs on any OS |
| `npm run build:mock-native` | Builds the real napi binding with the `mock` feature for **this** host (Linux too) into `packages/native-biometrics/test/.native/` |
| `npm run test:native-mock` | `build:mock-native` + TS tests, so the end-to-end tests through the real binding run (they skip otherwise) |
| `npm run lint` | Biome lint + format check (CI mode, writes nothing) |
| `npm run format` | Biome: apply formatting and safe fixes |
| `npm run typecheck` | `tsc --noEmit` on the TypeScript package |
| `npm run check:rust` | `cargo fmt --check` + `cargo clippy -- -D warnings` |
| `npm run check` | lint + typecheck + check:rust + tests: run before every PR |
| `npm run check:package` | publint + are-the-types-wrong on the package (needs `build:ts` first) |
| `npm run smoke:native` | Loads the locally built `.node`, prints its build facts and **fails if the C runtime is not static**. Interim until `self-check` |
| `npm run changeset` | Describe a change for the changelog (see `.changeset/README.md`) |
| `npm run test:device` | Release build, then a **real** Windows Hello prompt (unowned) through the package; prints the result or the full error. Needs a human. See [docs/device-testing/windows.md](docs/device-testing/windows.md) |
| `npm run test:device:process` | Same through isolation `"process"` (helper process) |
| `npm run check:release` | Unit tests for `scripts/build/set-version.mjs` (one version across packages, bindings and crates) and `scripts/check/release-guard.mjs` (release preconditions). Release steps: [docs/RELEASING.md](docs/RELEASING.md) |
| `npm run check:gates` | Unit tests for the release gates `scripts/check/check-pe.mjs` (DLL import allow-list) and `scripts/check/check-size.mjs` (1.5 MB budget). Run on a Windows binary by hand: `dumpbin /dependents <file>.node \| node scripts/check/check-pe.mjs -` and `node scripts/check/check-size.mjs <file>.node` |
| `npm run self-check` | Loads the binary through the package loader and prints the diagnostic report (JSON) |
| `npm run example:electron` | Installs and starts `examples/electron-unlock` against your local build (run `npm run build` first; Windows) |

## 4. Static C runtime (Windows)

`.cargo/config.toml` contains (decision 0004):

```toml
[target.x86_64-pc-windows-msvc]
rustflags = ["-C", "target-feature=+crt-static"]

[target.aarch64-pc-windows-msvc]
rustflags = ["-C", "target-feature=+crt-static"]
```

Three ways to verify it, from quickest to most thorough:

1. `npm run smoke:native` prints `"crtStatic": true` (and exits 2 if not).
2. `npm run test:rust` on Windows runs `windows_builds_link_the_c_runtime_statically`.
3. By hand, from a "Developer PowerShell for VS":

   ```powershell
   dumpbin /dependents .\npm\win32-x64-msvc\native-biometrics.win32-x64-msvc.node
   ```

   Expected: only the Windows system DLLs on the allow-list in `scripts/check/check-pe.mjs` (pipe the output into `node scripts/check/check-pe.mjs -` to check it). Any `VCRUNTIME140.dll`, `MSVCP140.dll` or `VCCORLIB140.DLL` means the setting is missing. Without the setting, the binary fails to load on any machine that lacks the Visual C++ redistributable.

## 5. Testing on a clean Windows machine

GitHub's Windows runners and most dev machines **already have** the Visual C++ runtime installed, so a missing-DLL bug passes there and fails on customers' machines. Before each release:

1. Open Windows Sandbox (or a fresh VM) without the VC++ redistributable.
2. Copy in the `.node` file and a portable Node.
3. Run `node -e "console.log(require('./native-biometrics.win32-x64-msvc.node').nativeInfo())"`, then `npm run self-check` once it exists.

CI does the same automatically on a clean image (planned, Phase 7).

## 6. Running against a real Electron app (from Phase 5)

```bash
npm run build
cd examples/electron-unlock
npm install            # links ../../packages/native-biometrics
npm start
```

To test packaging (ASAR, unpacking, signing), see [docs/PACKAGING.md](docs/PACKAGING.md).

## 7. Troubleshooting dev builds

| Symptom | Likely cause | Fix |
|---|---|---|
| `npm error engine Unsupported engine … "npm":">=11"` | npm 10 (Node 22's default) | `npm install -g npm@11` |
| `[build-native] Rust is not installed or cargo is not on PATH` | rustup missing, or terminal opened before installing | Install rustup, open a new terminal, run `rustup toolchain install` |
| `error: toolchain '1.100.0-…' is not installed` | Pinned toolchain not installed yet | `rustup toolchain install` in the repo root |
| `link.exe not found` / `LINK : fatal error LNK1181` | C++ workload or Windows SDK missing | Run `scripts\setup\check-prereqs.ps1` and follow its fix lines |
| `build:arm64` fails to link | ARM64 compiler component missing | Visual Studio Installer → Modify → Individual components → "MSVC … ARM64/ARM64EC build tools (Latest)" |
| `cannot find Windows.Security.Credentials.UI` types | `windows` crate feature not enabled | Add the feature in `crates/core/Cargo.toml` |
| Example loads an old binary | Stale build in `npm/` | `npm run build` again; check `smoke:native` / `self-check` output path |
| Prompt never appears in the example | Window not passed or minimized | Pass `BrowserWindow`; see `ifWindowHidden` |
| Biome reports formatting errors | Editor not using Biome | `npm run format`; install the recommended VS Code extensions (`.vscode/extensions.json`) |

## 8. Documentation duty

After every session, update `local/journal/` and any decision or feature file you touched. If you changed a public behaviour, update the public docs in the same commit. See [CONTRIBUTING.md](CONTRIBUTING.md#rule-3--document-every-step).
