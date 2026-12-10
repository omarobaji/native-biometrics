// A stdio MCP server whose sensitive tool asks the person at the keyboard first.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { biometrics } from "native-biometrics";
import { z } from "zod";
import { approve } from "./guard.ts";

const server = new McpServer({ name: "approval-example", version: "0.0.0" });

// Read-only: never prompts.
server.registerTool(
  "list_deploys",
  { description: "List recent deploys (read-only)." },
  async () => ({ content: [{ type: "text", text: "deploy-41 ok\ndeploy-42 ok" }] }),
);

// Sensitive: runs only after the user approves with Windows Hello or Touch ID.
server.registerTool(
  "run_deploy",
  {
    description: "Deploy to production. Needs the user's approval on this computer.",
    inputSchema: { service: z.string().min(1).max(64) },
  },
  async ({ service }) => {
    const approval = await approve(biometrics, `Allow the agent to deploy ${service}`);
    if (!approval.approved) {
      return { isError: true, content: [{ type: "text", text: approval.message }] };
    }
    // The real deploy goes here.
    return { content: [{ type: "text", text: `Deployed ${service}.` }] };
  },
);

// stdout belongs to the MCP protocol: log to stderr only.
await server.connect(new StdioServerTransport());
console.error("approval-example: ready");
