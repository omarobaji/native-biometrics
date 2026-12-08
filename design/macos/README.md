# design/macos/

The macOS (Touch ID) design, drawn as a Claude Design canvas and saved here so the repository holds everything. The cloud canvas was deleted on 2026-12-07; these files are the only copy. The plan it belongs to is [`docs/plans/MACOS.md`](../../docs/plans/MACOS.md), which wins if the two disagree.

| Path | What it is | Edit it? |
|---|---|---|
| `canvas/*.dc.html`, `canvas/canvas.json` | Source of the six boards, exported from the canvas | Only to re-import into a canvas |
| `snapshots/*.html` | Static renders of each board; open in any browser, offline | No, regenerate |

## Boards

| Board | Snapshot | Covers |
|---|---|---|
| Overview | [snapshots/Main.html](snapshots/Main.html) | Feasibility verdict, what changes per layer, owner decisions |
| verify() on macOS | [snapshots/Flow.html](snapshots/Flow.html) | Runtime flow across threads, cancel path with `invalidate()` |
| Outcomes and policies | [snapshots/Outcomes.html](snapshots/Outcomes.html) | LAError → result codes, `allowDevicePassword` policies, Windows vs macOS behaviour |
| Scenarios and limitations | [snapshots/Scenarios.html](snapshots/Scenarios.html) | 33 macOS scenarios (ML, MC, MR, MW, MK) with owners and spikes |
| Build, package, sign, test | [snapshots/Ship.html](snapshots/Ship.html) | Universal package, release pipeline, CI jobs, device matrix |
| Options and repository layout | [snapshots/Options.html](snapshots/Options.html) | Option layers and locks, renderer allow-list, target folder tree |

## Regenerating snapshots

```bash
cd design
npm install --no-save jsdom@24
node render.js macos/canvas/Main.dc.html macos/snapshots/Main.html
# repeat per board
```
