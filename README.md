# Notion MCP Server

Drive Notion from Claude Desktop, Cursor, Cline, or any MCP-compatible client. Seven tools cover the daily workflow: search workspace, read pages + blocks, create pages (in another page OR as a database row), append to existing pages, query + inspect databases.

Built for teams running their notes / docs / project tracking in Notion who want a conversational interface to it.

## What you get

- 7 production-ready MCP tools
- Single-file TypeScript source (`src/index.ts`) you can fork, audit, or extend
- Install snippets for Claude Desktop, Cursor, and Cline
- MIT licensed - use commercially, no attribution required

## Tools

| Tool | Purpose |
|---|---|
| `search` | Search workspace; optionally narrow to page or database |
| `get_page` | Page metadata (title, properties) |
| `get_page_content` | Block children (paginated) |
| `create_page` | New page as child of another OR as database row; optional markdown body |
| `append_blocks` | Append paragraphs to an existing page |
| `query_database` | Filter + sort a database (Notion filter syntax) |
| `get_database` | Schema (columns + types) — use before query_database |

## Install

### 1. Build

```bash
npm install
npm run build
```

### 2. Create a Notion integration

1. Go to `https://www.notion.so/profile/integrations`
2. Click "New integration"
3. Name it (e.g. "Claude Desktop")
4. Copy the secret (starts with `secret_` or `ntn_`)
5. **Important**: in Notion, open each page/database you want exposed → `...` menu → "Add connections" → select your integration

The integration only sees what you explicitly share with it. This is good for scoping.

### 3. Wire it in

#### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "notion": {
      "command": "node",
      "args": ["/absolute/path/to/notion-mcp-server/build/index.js"],
      "env": {
        "NOTION_API_KEY": "secret_your_key_here"
      }
    }
  }
}
```

#### Cursor

`~/.cursor/mcp.json` or `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "notion": {
      "command": "node",
      "args": ["/absolute/path/to/notion-mcp-server/build/index.js"],
      "env": {
        "NOTION_API_KEY": "secret_your_key_here"
      }
    }
  }
}
```

#### Cline

Same JSON shape - paste into Cline's MCP Servers settings.

## Usage examples

> "Search my workspace for pages about 'Q2 planning'."
> Calls `search` with query="Q2 planning".

> "Create a new page 'Meeting notes 2026-05-25' as a child of the Team Notes page. Body: 'Discussed the new pricing model. Action items: ...'"
> Calls `create_page` with parent_page_id + content_markdown.

> "Add a row to my Tasks database with title 'Investigate the queue timeout' and priority High."
> Calls `get_database` (to know property shape) → `create_page` with parent_database_id.

> "Append 'Decision: ship Friday' to the May 25 planning page."
> Calls `append_blocks`.

> "Query my Tasks database for all rows where Status is 'In Progress' and assigned to me."
> Calls `get_database` (schema lookup) → `query_database` with filter.

## Notion API gotchas this server handles

- **Notion-Version header** required on every request — included
- **Page vs database parents** require different property shapes — auto-shaped based on which parent you pass
- **Title goes in a property** (not the body) — handled
- **Blocks paginate at 100** — exposed via the next_cursor in get_page_content
- **Filter syntax is JSON** matching Notion's spec — passed through as-is, see https://developers.notion.com/reference/post-database-query-filter for shape

## License

MIT. Modify, redistribute, embed in your own product, no attribution required.
