// dhis2-mcp — read-only MCP server for DHIS2 (stdio).
// Env: DHIS2_BASE_URL, DHIS2_USERNAME, DHIS2_PASSWORD (defaults to the public play demo).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE_URL = process.env.DHIS2_BASE_URL ?? "https://play.im.dhis2.org/stable-2-43-1";
const USERNAME = process.env.DHIS2_USERNAME ?? "admin";
const PASSWORD = process.env.DHIS2_PASSWORD ?? "district";

if (!BASE_URL) {
  console.error("Error: set DHIS2_BASE_URL (example: https://play.dhis2.org/<instance>)");
  process.exit(1);
}

async function dhis2Get(path: string, params: Array<[string, string]>): Promise<unknown> {
  const base = BASE_URL.endsWith("/") ? BASE_URL : BASE_URL + "/";
  const url = new URL("api/" + path, base);
  for (const [key, value] of params) {
    url.searchParams.append(key, value);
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

function toolError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    content: [{ type: "text" as const, text: `Error: ${message}` }],
    isError: true,
  };
}

const server = new McpServer({ name: "dhis2-mcp", version: "0.2.0" });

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
      const data = (await dhis2Get("indicators.json", [
        ["filter", `name:ilike:${query}`],
        ["fields", "id,name,description"],
        ["pageSize", String(limit)],
        ["page", "1"],
      ])) as { indicators?: Array<{ id: string; name: string; description?: string }> };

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
      return toolError(err);
    }
  }
);

type AnalyticsResponse = {
  headers?: Array<{ name: string }>;
  metaData?: { items?: Record<string, { name?: string }> };
  rows?: string[][];
};

server.registerTool(
  "query_analytics",
  {
    title: "Query DHIS2 analytics",
    description:
      "Get aggregated values for one indicator, split by period, for one organisation unit. Run search_indicators first to get the indicator id.",
    inputSchema: {
      indicator_id: z.string().describe("Indicator id, from search_indicators"),
      period: z
        .string()
        .default("LAST_12_MONTHS")
        .describe("DHIS2 period: 'LAST_12_MONTHS', 'THIS_YEAR', '2025', or '202501'"),
      org_unit: z
        .string()
        .default("USER_ORGUNIT")
        .describe("Organisation unit id. 'USER_ORGUNIT' means the account's root unit"),
    },
  },
  async ({ indicator_id, period, org_unit }) => {
    try {
      const data = (await dhis2Get("analytics.json", [
        ["dimension", `dx:${indicator_id}`],
        ["dimension", `pe:${period}`],
        ["dimension", `ou:${org_unit}`],
      ])) as AnalyticsResponse;

      const headers = data.headers ?? [];
      const col = (name: string) => headers.findIndex((h) => h.name === name);
      const dx = col("dx");
      const pe = col("pe");
      const ou = col("ou");
      const value = col("value");
      if (dx < 0 || pe < 0 || ou < 0 || value < 0) {
        throw new Error("Unexpected analytics response: missing dx/pe/ou/value headers");
      }

      // Analytics rows use UIDs. Resolve them to names so the output reads clean.
      const names = data.metaData?.items ?? {};
      const label = (id: string) => names[id]?.name ?? id;

      const rows = (data.rows ?? []).map((r) => ({
        indicator: label(r[dx]),
        period: label(r[pe]),
        org_unit: label(r[ou]),
        value: r[value] ?? null,
      }));

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ count: rows.length, rows }, null, 2),
          },
        ],
      };
    } catch (err) {
      return toolError(err);
    }
  }
);

// stdout is the MCP protocol channel; log to stderr only
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("dhis2-mcp 0.2.0 running on stdio (2 tools)");
