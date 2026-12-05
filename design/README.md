# design/

The scenario map for the package, drawn as a Claude Design canvas and kept here so the repository holds everything.

| Path | What it is | Edit it? |
|---|---|---|
| [`SCENARIOS.md`](SCENARIOS.md) | **Markdown version of every board.** The source of truth if the canvas and this file disagree | Yes |
| `canvas/*.dc.html`, `canvas/canvas.json` | Source of the five boards, exported from the canvas | Only to re-import into a canvas |
| `snapshots/*.html` | Static renders of each board; open in any browser, offline | No, regenerate |
| `render.js` | Turns a `.dc.html` board into a static snapshot | When the board format needs it |

Live canvas (private to the owner until shared): https://claude.ai/artifact/RnVef8Z5wNXQd48GoMuSyS

## Boards

| Board | Snapshot | Covers |
|---|---|---|
| Overview: the auth pipeline | [snapshots/Main.html](snapshots/Main.html) | Five stages (load, check, prompt, result, act), owner of each scenario, four principles |
| Outcomes and error contract | [snapshots/Results.html](snapshots/Results.html) | Every result code, when it happens, owner, recommended app response |
| Prompt, window and UI scenarios | [snapshots/Prompt.html](snapshots/Prompt.html) | Unlock screen states, 12 window and session scenarios |
| Install, build, ship, run | [snapshots/Runtime.html](snapshots/Runtime.html) | Native-module failure modes, isolation modes, install/CI/packaging/runtime checks |
| Developer experience and platforms | [snapshots/Developer.html](snapshots/Developer.html) | Code example, platform plan, testing, migration, logging |

## Regenerating snapshots

```bash
cd design
npm install --no-save jsdom@24
node render.js canvas/Main.dc.html snapshots/Main.html
# repeat per board
```

Snapshots load Inter and JetBrains Mono from Google Fonts; offline they fall back to system fonts.

## Keeping things in sync

When a scenario changes, update `SCENARIOS.md` first, then the canvas, then re-export `canvas/` and regenerate `snapshots/`. Record the change in `local/journal/`.
