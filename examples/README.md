# Examples

> Written against the **planned v0.1 API**. They become runnable with the first release; until then they are the reference for how the API should feel. If an example and the README disagree, fix one of them in the same PR.

| Example | Real-world situation | Shows |
|---|---|---|
| [`electron-unlock/`](electron-unlock/) | Desktop app with a local vault, unlocked with Windows Hello or a password | Main-process handler, preload bridge, renderer UI states, fallback |
| [`electron-isolation/`](electron-isolation/) | Production app that must never freeze or crash because of native code | `isolation: "process"`, logging into your log file, shutting the helper down before auto-update |
| [`handling-every-result/`](handling-every-result/) | Support team needs a precise message for every outcome | Exhaustive `switch` over result codes, type-checked |
| [`node-cli-deploy-guard/`](node-cli-deploy-guard/) | Internal CLI that must confirm the operator before deploying to production | Plain Node, no window, timeout, clear exit codes |
| [`electron-safe-storage-vault/`](electron-safe-storage-vault/) | Small secret store (API token) that an app shows only after the user is verified | `safeStorage` + `verify()`; plainly a UI gate, not a biometric-bound key |
| [`unlock-session/`](unlock-session/) | Several protected screens; prompting on every click is tiring | `createUnlockSession` (experimental): grace period, re-lock on lock/suspend/idle, shared prompt |
| [`key-bound-vault/`](key-bound-vault/) | Password manager whose vault must stay closed even if the prompt is skipped | Experimental key-bound mode, with a master password as the second way in |
| [`mcp-tool-approval/`](mcp-tool-approval/) | MCP server whose sensitive tool (a deploy) must be approved by the person at the keyboard | `verify()` before a tool runs, refusal messages for the agent, a test with the mock |

## Running an example against your local build

```bash
# from the repository root
npm install
npm run build

cd examples/electron-unlock
npm install      # uses "native-biometrics": "file:../../packages/native-biometrics"
npm start
```

CI builds and typechecks every example against the built package (`npm run check:examples`), so they cannot drift from the API. Electron itself is not started there (no display, no Hello); the apps run only on a real machine.

Every example logs `error.toString()` on failure, so you can see the error format from [docs/ERRORS.md](../docs/ERRORS.md) in practice.
