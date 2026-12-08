# spikes/

Throwaway experiments that answer design questions on real hardware before clean code is written (PLAN.md Phase 1).

- Code here is **never** imported by `crates/` or `packages/`, never published, and may break the project rules for speed.
- Each spike records its results in the journal and in the experiment table in PLAN.md §1.2.
- Delete a spike once its findings are captured in a decision record or in the real implementation.

- `macos/`: the Touch ID probe `la-probe` and the step-by-step guide for spikes S1–S8 (MAC-007; `macos/README.md`). Built by `.github/workflows/spikes.yml`.

The Windows spikes planned here (`spikes/windows-hello/`, `spikes/electron/`) were answered on the real implementation instead (decision 0016, `docs/device-testing/windows.md`).
