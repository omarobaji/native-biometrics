# Support

`native-biometrics` is pre-release (`npm install native-biometrics@next`). This page says what is supported, for how long, and how to ask for help in a way that gets an answer. Security problems go through [SECURITY.md](SECURITY.md), never a public issue.

## Supported environments

The support matrix is decision 0014 (summarised in [ARCHITECTURE.md](ARCHITECTURE.md) and [PLAN.md §0.5](PLAN.md)). "Supported" means we fix bugs found there. "Tested in CI" is a narrower claim and is listed separately so neither is overstated.

| What | Supported | Tested in CI |
|---|---|---|
| Node.js | 22, 24, 26 | 22, 24, 26 (mock driver on Linux, load check on Windows and macOS) |
| Electron | the majors Electron itself supports plus one older (42 to 45 at the time of writing) | the packaged-app fixtures use one current Electron; CI also packages and runs the electron-builder fixture on the current major and the two before it (backlog EL2) |
| Windows | 11, and 10 22H2 / LTSC while Microsoft ships security updates; x64 and arm64 | Windows x64 builds, load and smoke test; arm64 is cross-checked, not run |
| macOS (beta) | 11 or later, Apple silicon and Intel (one universal binary) | build, Rust tests and an availability smoke test on a macOS runner |
| Linux | not supported yet (polkit / fprintd is planned); the mock driver in `native-biometrics/testing` works everywhere | TypeScript tests and mock core tests |

Older versions are not blocked: nothing checks the Electron or Node.js version at install or at runtime, and the binary only needs Node-API 8. An older Electron (for example 30) may well work, but it is untested and outside the table, so bugs that only appear there are not fixed. Upgrading to a supported Electron is the answer to those reports.

What has been tried on real hardware is listed in [Tested on](README.md#tested-on). Anything not in that table is supported by design but unverified; a [device report](https://github.com/omarobaji/native-biometrics/issues/new?template=device-report.yml) helps.

## How long fixes are provided

While the package is `0.x`, only the **latest release** (`npm` tag `next` during the beta) gets fixes. A fix ships as the next beta or patch version; older `0.x` versions are not patched. The policy for stable versions will be published with `0.1.0`, as stated in [SECURITY.md](SECURITY.md#supported-versions). Node.js, Electron and Windows versions are meant to leave the table above when their own vendor ends support (decision 0014).

## Getting help

1. Look up your result code in [docs/ERRORS.md](docs/ERRORS.md) and [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).
2. Run the diagnostic report. It shows no prompt and sends nothing anywhere:

   ```
   npx native-biometrics self-check
   ```

3. Open a [bug report](https://github.com/omarobaji/native-biometrics/issues/new?template=bug_report.yml) and paste the report in full. A useful issue also has: what you called (`verify()` options, with the `reason` text removed if it is private), what you expected, the result code you got, whether the app is packaged, and whether it also happens from `npx native-biometrics verify`.
4. For a working or failing device, use the [device report](https://github.com/omarobaji/native-biometrics/issues/new?template=device-report.yml) form.

Feature ideas go through the feature request form. Questions about how to use the package are welcome as issues too, until there is a better place for them.
