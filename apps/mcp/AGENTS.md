# AGENTS.md - MCP Server (apps/mcp)

## Structure

```
apps/mcp/
├── src/
│   ├── tools.ts              # Tool schemas + handlers
│   ├── http.ts               # Streamable HTTP transport
│   ├── lib/
│   │   └── api-client.ts
│   ├── env.ts
│   └── index.ts              # Stdio transport
├── package.json
└── tsconfig.json
```

## Commands

```bash
pnpm dev          # Start MCP server (stdio)
pnpm build        # Build for distribution
pnpm inspect      # MCP Inspector against the stdio server
```

## MCP SDK Patterns

### Server Setup

```typescript
// src/index.ts — @modelcontextprotocol/server v2 (MCP 2026-07-28 + 2025-era clients)
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

serveStdio(() => {
  const server = new McpServer({ name: "memcontext", version: "1.0.0" });
  // Tools use registerTool with a z.object(...) input schema (zod 4).
  registerTools(server, apiClient);
  return server;
});

// src/http.ts — stateless per-request servers for both protocol eras:
// createMcpHandler(factory, { legacy: "stateless" }) + toNodeHandler from
// @modelcontextprotocol/node. Auth: API-key headers, or OAuth Bearer/DPoP JWTs.
```

### Tools and API client

All tools are registered in `src/tools.ts` and call the API through `src/lib/api-client.ts`, which forwards the caller's API key or OAuth token and client name. Tool descriptions are what agents read to decide when to save and search: change them deliberately.

## Tool Descriptions (Guardrails)

Include project naming rules in tool descriptions:

```typescript
const saveMemorySchema = z.object({
  content: z.string(),
  project: z
    .string()
    .optional()
    .describe(
      "Project name. RULES: lowercase, no spaces, no special characters. " +
        "Examples: 'capychat', 'memcontext'. If user says 'Capy Chat' use 'capychat'.",
    ),
});
```

Do not expose `scope` in MCP tools. MCP is for unscoped assistant memory with optional `project` grouping; REST, SDK, and dashboard callers provide real tenant/user scopes when isolation is required.

Do not expose `validUntil` in MCP tool schemas. MCP memories use API auto-TTL; exact expiry belongs to REST, SDK, or dashboard surfaces.

## Environment Variables

```
MEMCONTEXT_API_URL=http://localhost:3000
MEMCONTEXT_API_KEY=mc_...
```

## Claude Desktop Config

User adds to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "memcontext": {
      "command": "npx",
      "args": ["@memcontext/mcp"],
      "env": {
        "MEMCONTEXT_API_KEY": "mc_..."
      }
    }
  }
}
```

## Testing

`pnpm inspect` for manual checks. The API's `pnpm test:mcp-oauth` covers sign-in, refresh and tool calls end to end.

## Key Rules

1. **Thin wrapper only** - All logic in apps/api
2. **No database access** - Only HTTP calls to API
3. **Validate inputs** - Use Zod schemas
4. **Handle errors** - Return user-friendly messages
5. **Normalize project names** - Lowercase before sending to API
6. **Do not add scope to MCP schemas** - Scope belongs to REST/SDK/dashboard callers only
