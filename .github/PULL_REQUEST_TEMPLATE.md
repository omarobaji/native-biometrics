## What and why

<!-- One or two sentences from the user's point of view. Link the issue if there is one. -->

## Checklist

The full list with the reasons is in [CONTRIBUTING.md](../CONTRIBUTING.md#pull-request-checklist). Tick what applies; delete what does not.

- [ ] `npm run check` passes (lint, types, Rust clippy, tests).
- [ ] A test covers the failure path, not just the happy path. Failures return a typed result or a `BiometricError`; no `unwrap()` / `expect()` in non-test Rust.
- [ ] Docs updated in the same PR (README, ARCHITECTURE, SETUP, `docs/`, `design/SCENARIOS.md`).
- [ ] Published package changed: a changeset is added (`npm run changeset`) and `npm run build:ts && npm run check:package` passes.
- [ ] Windows code changed: I say below whether it was tested on a real device, or that only CI ran it.
- [ ] Examples still run (`npm run build:ts && npm run check:examples`).

## Tested on

<!-- Device, Windows build, authenticator, or "CI only". Output of `npx native-biometrics self-check` if behaviour changed. -->
