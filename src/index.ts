#!/usr/bin/env node
/**
 * Notion MCP Server
 *
 * Drive Notion from Claude Desktop, Cursor, or any MCP-compatible client.
 *
 * Setup:
 *   1. Create an internal integration: https://www.notion.so/profile/integrations
 *   2. Copy the secret (starts with `secret_` or `ntn_`)
 *   3. Share the pages / databases you want exposed WITH the integration
 *      (in Notion: Page → ... menu → Add connections → your integration)
 *   4. Set NOTION_API_KEY in your MCP client config
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const KEY = process.env.NOTION_API_KEY;
if (!KEY) {
  console.error("NOTION_API_KEY env var is required");
  process.exit(1);
}

const BASE = "https://api.notion.com/v1";
const VERSION = "2022-06-28";

async function api(
  path: string,
  init: { method?: string; body?: unknown } = {}
): Promise<unknown> {
  const method = init.method ?? "GET";
  const headers: Record<string, string> = {
    Authorization: `Bearer ${KEY}`,
    "Notion-Version": VERSION,
    Accept: "application/json",
  };
  let body: BodyInit | undefined;
  if (init.body !== undefined) {
    body = JSON.stringify(init.body);
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${BASE}${path}`, { method, headers, body });
  const text = await res.text();
  if (!res.ok) throw new Error(`Notion ${method} ${path}: ${res.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

const ok = (p: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(p, null, 2) }] });

const server = new McpServer({ name: "notion-mcp-server", version: "0.1.0" });

server.registerTool(
  "search",
  {
    title: "Search workspace",
    description:
      "Search across pages + databases the integration has access to. Optional `filter_type='page'|'database'` to narrow.",
    inputSchema: {
      query: z.string(),
      filter_type: z.enum(["page", "database"]).optional(),
      page_size: z.number().int().min(1).max(100).optional(),
    },
  },
  async ({ query, filter_type, page_size }) => {
    const body: Record<string, unknown> = { query, page_size: page_size ?? 20 };
    if (filter_type) body.filter = { property: "object", value: filter_type };
    return ok(await api("/search", { method: "POST", body }));
  }
);

server.registerTool(
  "get_page",
  {
    title: "Get page metadata",
    description: "Retrieve a page's properties (title, etc). Does NOT return block content — use get_page_content for that.",
    inputSchema: { page_id: z.string() },
  },
  async ({ page_id }) => ok(await api(`/pages/${encodeURIComponent(page_id)}`))
);

server.registerTool(
  "get_page_content",
  {
    title: "Get page content (blocks)",
    description:
      "Retrieve the block children of a page. Returns up to 100 blocks per call. Use the `next_cursor` from the response to paginate longer pages.",
    inputSchema: {
      page_id: z.string(),
      start_cursor: z.string().optional(),
      page_size: z.number().int().min(1).max(100).optional(),
    },
  },
  async ({ page_id, start_cursor, page_size }) => {
    const qp = new URLSearchParams();
    if (start_cursor) qp.set("start_cursor", start_cursor);
    if (page_size) qp.set("page_size", String(page_size));
    const suffix = qp.toString() ? `?${qp}` : "";
    return ok(await api(`/blocks/${encodeURIComponent(page_id)}/children${suffix}`));
  }
);

server.registerTool(
  "create_page",
  {
    title: "Create a new page",
    description:
      "Create a page either as a child of another page (`parent_page_id`) or as a row in a database (`parent_database_id` + `properties` shaped to the database schema). Title required.",
    inputSchema: {
      title: z.string(),
      parent_page_id: z.string().optional(),
      parent_database_id: z.string().optional(),
      properties: z.record(z.unknown()).optional(),
      content_markdown: z.string().optional().describe("Optional body as plain markdown. Each paragraph becomes a paragraph block."),
    },
  },
  async (args) => {
    if (!args.parent_page_id && !args.parent_database_id) {
      throw new Error("Provide either parent_page_id or parent_database_id");
    }
    const parent = args.parent_page_id
      ? { type: "page_id" as const, page_id: args.parent_page_id }
      : { type: "database_id" as const, database_id: args.parent_database_id! };

    const properties: Record<string, unknown> = args.properties ?? {};
    if (args.parent_page_id) {
      // page parent: title goes in "title" property
      properties.title = [{ type: "text", text: { content: args.title } }];
    } else if (args.parent_database_id && !properties.Name && !properties.Title) {
      // database parent: title goes in the database's title property (often Name)
      properties.Name = { title: [{ type: "text", text: { content: args.title } }] };
    }

    const children: unknown[] = [];
    if (args.content_markdown) {
      for (const line of args.content_markdown.split(/\n\n+/)) {
        const text = line.trim();
        if (!text) continue;
        children.push({
          object: "block",
          type: "paragraph",
          paragraph: { rich_text: [{ type: "text", text: { content: text.slice(0, 2000) } }] },
        });
      }
    }

    return ok(await api("/pages", { method: "POST", body: { parent, properties, children } }));
  }
);

server.registerTool(
  "append_blocks",
  {
    title: "Append blocks to a page",
    description: "Append paragraph blocks (one per line) to an existing page. Useful for journaling, notes, append-only logs.",
    inputSchema: {
      page_id: z.string(),
      paragraphs: z.array(z.string()).describe("One string per paragraph block"),
    },
  },
  async ({ page_id, paragraphs }) => {
    const children = paragraphs.map((p) => ({
      object: "block",
      type: "paragraph",
      paragraph: { rich_text: [{ type: "text", text: { content: p.slice(0, 2000) } }] },
    }));
    return ok(
      await api(`/blocks/${encodeURIComponent(page_id)}/children`, {
        method: "PATCH",
        body: { children },
      })
    );
  }
);

server.registerTool(
  "query_database",
  {
    title: "Query a database",
    description:
      "Query a Notion database with optional filter + sort objects (use Notion's filter syntax). Returns up to 100 rows.",
    inputSchema: {
      database_id: z.string(),
      filter: z.record(z.unknown()).optional(),
      sorts: z.array(z.record(z.unknown())).optional(),
      page_size: z.number().int().min(1).max(100).optional(),
    },
  },
  async ({ database_id, filter, sorts, page_size }) => {
    const body: Record<string, unknown> = {};
    if (filter) body.filter = filter;
    if (sorts) body.sorts = sorts;
    if (page_size) body.page_size = page_size;
    return ok(await api(`/databases/${encodeURIComponent(database_id)}/query`, { method: "POST", body }));
  }
);

server.registerTool(
  "get_database",
  {
    title: "Get database schema",
    description: "Retrieve a database's properties (columns) and their types. Use this before query_database to know what filters are valid.",
    inputSchema: { database_id: z.string() },
  },
  async ({ database_id }) => ok(await api(`/databases/${encodeURIComponent(database_id)}`))
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("notion-mcp-server running on stdio");
