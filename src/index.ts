import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// --- Config from environment ---
const BASE_URL = process.env.DHIS2_BASE_URL ?? "https://play.dhis2.org/stable-2-43-1";
const USERNAME = process.env.DHIS2_USERNAME ?? "admin";
const PASSWORD = process.env.DHIS2_PASSWORD ?? "district";

if (!BASE_URL) {
  console.error("Error: set DHIS2_BASE_URL (example: https://play.dhis2.org/stable-2-43-1)");
  process.exit(1);
}

// --- Minimal DHIS2 client ---
async function dhis2Get(
  path: string,
  params: Record<string, string>
): Promise<unknown> {
  const base = BASE_URL.endsWith("/") ? BASE_URL : BASE_URL + "/";
  const url = new URL("api/" + path, base);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  const auth = Buffer.from(`${USERNAME}:${PASSWORD}`).toString("base64");
  const res = await fetch(url, {
    headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 200);
    throw new Error(`DHIS2 returned ${res.status}: ${body}`);
  }
  return res.json();
}

// --- Server and tools ---
const server = new McpServer({ name: "dhis2-mcp", version: "0.1.0" });

server.registerTool(
  "search_indicators",
  {
    title: "Search DHIS2 indicators",
    description:
      "Search DHIS2 indicators by name. Returns id, name, and description for each match.",
    inputSchema: {
      query: z.string().describe("Search text, for example 'ANC'"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(10)
        .describe("Maximum results to return"),
    },
  },
  async ({ query, limit }) => {
    try {
      const data = (await dhis2Get("indicators.json", {
        filter: `name:ilike:${query}`,
        fields: "id,name,description",
        pageSize: String(limit),
        page: "1",
      })) as { indicators?: Array<{ id: string; name: string; description?: string }> };

      const rows = (data.indicators ?? []).map((i) => ({
        id: i.id,
        name: i.name,
        description: i.description ?? "",
      }));

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ count: rows.length, indicators: rows }, null, 2),
          },
        ],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: "text" as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  }
);

// --- Start (stdout is the protocol channel; log to stderr only) ---
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("dhis2-mcp running on stdio");