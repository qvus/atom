import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { rules } from "./schema.js";
const server = new McpServer({ name: "atom", version: "1.0.0" });
for (const [name, inputSchema] of Object.entries(rules))
  server.registerTool(
    name,
    {
      inputSchema,
      description:
        "Atom • " + name + " • world coordinates in px, colors #RRGGBB",
    },
    async (args) => {
      const r = await fetch(
        (process.env.ATOM_URL || "http://127.0.0.1:3210") + "/" + name,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(args),
        },
      );
      return {
        isError: !r.ok,
        content: [{ type: "text", text: await r.text() }],
      };
    },
  );
await server.connect(new StdioServerTransport());
