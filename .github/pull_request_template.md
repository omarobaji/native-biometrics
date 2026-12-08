## What and why

<!-- What changes, and the real situation it fixes or enables. Link the issue, scenario ID (design/SCENARIOS.md) or PLAN.md task. -->

## Checklist (CONTRIBUTING.md)

- [ ] **Rule 1, clear errors:** every new failure is a `BiometricError` with code, message, why, fix, docsUrl and details, and is documented in `docs/ERRORS.md`.
- [ ] **Rule 2, graceful failure:** expected outcomes resolve; only invalid arguments throw; no `unwrap()`/`expect()` outside tests; new async work is cancellable and covered by the timeout; a test covers the failure path.
- [ ] **Rule 3, docs:** public docs updated in this PR (README, ARCHITECTURE, SETUP, docs/, examples, design/SCENARIOS) as needed.
- [ ] `npm run check` passes (lint, types, Rust fmt/clippy, tests).
- [ ] Windows changes: `dumpbin /dependents <binary>.node | node scripts/check/check-pe.mjs -` passes (no `vcruntime*`, `msvcp*`, `vccorlib*` or other DLL outside the allow-list), and `npm run smoke:native` reports `crtStatic: true`.
- [ ] Examples still match the API.
- [ ] A changeset is added (`npm run changeset`) if this changes the published package.
- [ ] No code copied from GPL projects.
