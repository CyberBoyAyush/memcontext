# AGENTS.md - Hono API (apps/api)

## Structure

```
apps/api/
├── src/
│   ├── db/
│   │   ├── index.ts          # Drizzle connection
│   │   └── schema.ts         # All table definitions
│   ├── routes/
│   │   ├── memories.ts       # /api/memories/*
│   │   ├── api-keys.ts       # /api/api-keys/*
│   │   ├── user.ts           # /api/user/*
│   │   ├── subscription.ts   # /api/subscription/*
│   │   ├── admin.ts          # /api/admin/*
│   │   └── waitlist.ts       # /api/waitlist/*
│   ├── services/
│   │   ├── embedding.ts      # Embedding calls
│   │   ├── memory.ts         # CRUD + search
│   │   └── subscription.ts   # Plan limits + billing state
│   ├── middleware/
│   │   ├── auth.ts           # API key validation
│   │   ├── session-auth.ts   # Dashboard session validation
│   │   └── either-auth.ts    # API key or session validation
│   └── index.ts              # Hono app entry
├── drizzle.config.ts
└── package.json
```

## Commands

```bash
pnpm dev                      # Start dev server
pnpm build                    # Build for production
pnpm db:up                    # Start local PG18 + pgvector, bootstrap schema and migrate
pnpm db:shell                 # Local psql; use pnpm db:studio for the GUI
pnpm db:generate              # Generate SQL from the managed Drizzle schema
pnpm db:migrate               # Apply to the local development database only
pnpm db:prod:status           # Read-only comparison with Apex over SSH
pnpm db:stop                  # Stop local PostgreSQL while keeping its volume
```

Run these commands in `apps/api`. For a new checkout, copy `.env.example` to `.env` if absent. Leave `DATABASE_URL` blank on first setup; `db:up` generates a local password. Keep `.env` private and retain it with the volume. Development connects to `127.0.0.1:55438/memcontext_dev`, with no customer data. The initial schema and migration history through 0012 live in `scripts/baseline-0012.sql` because migration 0000 assumes preexisting tables. Keep that baseline fixed. Never use `db:push` for releases: it can drop legacy tables outside the managed schema.

For production, set `APEX_SSH_HOST` to the SSH alias and `APEX_DB_CONTAINER` to the Coolify database UUID in `.env`. Keep production passwords on Apex. Review the generated SQL, migrate and test locally, verify a recent backup, and run `pnpm db:prod:status`. Only after explicit approval, use the exact `pnpm db:prod:migrate --apply=…` command it prints. This applies the pending batch as `memcontext_owner` in one transaction with a 5-second lock timeout and 2-minute statement timeout. Use a separate reviewed maintenance plan for nontransactional SQL such as `CREATE INDEX CONCURRENTLY`. Recheck status before deploying dependent code.

## Hono Patterns

### Route Files

```typescript
// src/routes/memories.ts
import { Hono } from "hono";

const app = new Hono();

app.get("/", async (c) => {
  return c.json({ memories: [] });
});

app.post("/", async (c) => {
  const body = await c.req.json();
  return c.json({ id: "mem_123" }, 201);
});

export default app;
```

### Mount Routes

```typescript
// src/index.ts
import { Hono } from "hono";
import memories from "./routes/memories";
import apiKeys from "./routes/api-keys";

const app = new Hono();

app.route("/api/memories", memories);
app.route("/api/api-keys", apiKeys);

export default app;
```

### Middleware

```typescript
// src/middleware/auth.ts
import { createMiddleware } from "hono/factory";

export const authMiddleware = createMiddleware(async (c, next) => {
  const apiKey = c.req.header("X-API-Key");
  // validate...
  c.set("user", user);
  await next();
});
```

## Drizzle Patterns

### Schema Definition

```typescript
// src/db/schema.ts
import {
  pgTable,
  uuid,
  text,
  vector,
  boolean,
  timestamp,
} from "drizzle-orm/pg-core";

export const memories = pgTable("memories", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").notNull(),
  scope: text("scope"),
  content: text("content").notNull(),
  embedding: vector("embedding", { dimensions: 1536 }).notNull(),
  isCurrent: boolean("is_current").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
```

### Vector Search

```typescript
import { cosineDistance, lt, and, eq, asc } from "drizzle-orm";

const results = await db
  .select()
  .from(memories)
  .where(and(eq(memories.userId, userId), eq(memories.isCurrent, true)))
  .orderBy(asc(cosineDistance(memories.embedding, queryEmbedding)))
  .limit(5);
```

## Services Pattern

```typescript
// src/services/memory.ts
import { db } from "../db";
import { memories } from "../db/schema";

export async function saveMemory(userId: string, content: string) {
  // 1. Generate embedding
  // 2. Check for similar memories
  // 3. If similar > 0.80, ask Jev to classify the relationship
  // 4. Insert/update based on classification
}

export async function searchMemories(userId: string, query: string) {
  // 1. Generate query variants + embedding
  // 2. Run vector and full-text search
  // 3. Merge with RRF and feedback scoring
  // 4. Respect scope/project filters and exclude expired/deleted memories
}
```

## Scope Rules

- Treat `scope` as the hard isolation boundary for REST, SDK, and dashboard callers.
- Every scoped memory operation must filter by `userId` and the exact `scope`; do not let global/unscoped queries read named scopes.
- Treat `project` only as a grouping/filter inside the selected scope.
- MCP requests intentionally arrive without `scope` and should stay unscoped.

## Environment Variables

```
DATABASE_URL=postgres://...
OPENROUTER_API_KEY=sk-or-...
UPSTASH_REDIS_REST_URL=https://...
UPSTASH_REDIS_REST_TOKEN=...
BETTER_AUTH_SECRET=...
```

## Validation

Use Zod for request validation:

```typescript
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";

const schema = z.object({
  content: z.string().min(1),
  category: z.enum(["preference", "fact", "decision", "context"]).optional(),
});

app.post("/", zValidator("json", schema), async (c) => {
  const { content, category } = c.req.valid("json");
});
```

## Error Handling

```typescript
import { HTTPException } from "hono/http-exception";

// In routes
throw new HTTPException(401, { message: "Invalid API key" });
throw new HTTPException(404, { message: "Memory not found" });
```
