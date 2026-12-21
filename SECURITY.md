# Security policy

## Reporting a vulnerability

**Please do not open a public issue.** Use GitHub's private vulnerability reporting instead:
[Report a vulnerability](https://github.com/omarobaji/native-biometrics/security/advisories/new) (repository → Security → Report a vulnerability).

Include what you found, the versions involved (`npx native-biometrics self-check` output once available, or Node.js, Electron, Windows/macOS versions), and steps to reproduce. You will get a first answer within **72 hours**. Fixes are released as a patch version with a GitHub security advisory and credit, unless you prefer to stay anonymous.

## Supported versions

| Version | Supported |
|---|---|
| `0.2.0-beta.x` (npm `next`) | Latest beta only: fixes ship as the next beta, older betas are not patched |
| `0.1.0-beta.x` | No: update to the latest beta |

The support policy for stable versions will be published with `0.1.0` (PLAN.md Phase 9). Supported Node.js, Electron, Windows and macOS versions and how to ask for help: [SUPPORT.md](SUPPORT.md).

## Scope: what counts as a vulnerability

In scope, for example:
- The package reporting `verified` when the OS did not verify the user.
- The `reason` text, user data or secrets appearing in errors or logs.
- The Electron IPC helper accepting calls from a `webContents` the app did not mark as trusted.
- A published binary or npm package that does not match the tagged source (supply chain).

Known limits, **not** vulnerabilities (see [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) and [ARCHITECTURE.md §9](ARCHITECTURE.md#9-security-model)):
- **Consent mode is a UI gate.** Code that can already modify your app (patched JavaScript, malware running as the user) can skip the prompt. Key-bound mode (`native-biometrics/experimental`, Windows) ties a key to the prompt; its own limits are in the security model.
- Windows Hello or Touch ID behaviour that comes from the OS itself (for example the PIN fallback offered by Windows Hello).

## How releases are protected

Since `0.1.0-beta.1`: binaries built only in CI from tagged commits, npm trusted publishing with provenance (`npm audit signatures`), `SHA256SUMS` and an SBOM on each GitHub release, no install scripts and a minimal dependency tree. The `.node` files are **not code-signed yet** (SignPath Foundation declined the first application; signing will be added when a certificate is available). Who builds and approves releases, and what will be signed: [Code signing policy](README.md#code-signing-policy).
