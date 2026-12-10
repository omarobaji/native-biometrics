# MCP server: a sensitive tool that needs the user's approval

**Situation:** you give an AI agent tools through an [MCP](https://modelcontextprotocol.io) server. Reading is fine, but "run a deploy" or "delete files" should not happen just because the agent decided to call it. The person at the keyboard approves it with Windows Hello or Touch ID first.

## What it shows

- `list_deploys` is read-only and never prompts.
- `run_deploy` calls `verify()` before it does anything. Only `ok` lets it run.
- On `canceled`, `timeout`, `retries_exhausted`, `not_configured`, `device_not_present` or any other failure it returns an MCP tool error (`isError: true`) with a plain message the agent can pass on to the user. Nothing throws for an expected outcome.
- The gate is in [`guard.ts`](guard.ts), apart from the MCP code, and takes the client as a parameter. [`guard.test.ts`](guard.test.ts) runs it against the mock from `native-biometrics/testing`: the tool runs after `verified` and refuses on `canceled` and `not_configured`.
- stdout belongs to the MCP protocol on stdio, so the server logs to stderr only.

## What it protects against, and what it does not

- **It addresses an agent acting on its own.** A model that calls a sensitive tool, whether by a mistake or because text it read told it to, cannot finish the call without the person at the keyboard approving it.
- **It does not address malware running as the same user.** Anything with your user's rights can skip this server, run the deploy itself, or edit the server. This is a consent prompt in your app's flow, not a lock on the action. See [SECURITY.md](../../SECURITY.md) and [docs/SECURITY-MODEL.md](../../docs/SECURITY-MODEL.md).
- **The prompt is unowned**: a server started by an MCP client has no window to attach it to, so the package logs a warning about that, as in the [CLI example](../node-cli-deploy-guard/). How the prompt shows up when your MCP client launches the server is not tested here; try it with your client.

## Running it

```bash
# from the repository root: npm install && npm run build
cd examples/mcp-tool-approval
npm install
npm test        # the gate, against the mock (any OS)
npm start       # stdio MCP server; point your MCP client at it
```

Your MCP client starts the server itself, for example with the command `node dist/server.mjs` in this folder after `npm run build`. CI only typechecks, builds and runs the mock test (`npm run check:examples`); the real prompt is a device test.
