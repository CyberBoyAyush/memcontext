# AGENTS.md - Hono API (apps/api)

## Where to look

| Task                                        | File (under `src/`)                                                                    |
| ------------------------------------------- | -------------------------------------------------------------------------------------- |
| Save a memory (entry, long notes)           | `services/memory-save.ts`                                                              |
| Pre-check, rewrite, dedupe, insert          | `services/memory-store.ts`                                                             |
| Background split and transcript jobs        | `services/memory-queue.ts`                                                             |
| Search, rerank, similar memories            | `services/memory-search.ts`                                                            |
| Update, delete, feedback                    | `services/memory-edit.ts`                                                              |
| List, get, profile, history, graph          | `services/memory-read.ts`                                                              |
| Session start block, ingest, handoff        | `services/memory-context.ts`, `services/project-card.ts`                               |
| Context Vault ingest worker / chunking      | `services/context-vault-processor.ts` / `context-vault-chunking.ts`                    |
| Context Vault search                        | `services/context-vault-search.ts`                                                     |
| Context Vault documents / facts             | `services/context-vault-documents.ts` / `context-vault-memories.ts`                    |
| Every model call and prompt                 | `lib/openrouter.ts`, `lib/decisions.ts`, `lib/transcript-extraction.ts`                |
| Login, OAuth for MCP clients                | `lib/auth.ts`, `lib/mcp-oauth.ts`, `lib/mcp-token-refresh.ts`                          |
| Request auth, rate limits                   | `middleware/`                                                                          |
| Plans, limits, billing                      | `services/subscription.ts`, `services/dodo-webhooks.ts`                                |
| Tables / migrations                         | `db/schema.ts`, `db/auth-schema.ts` / `drizzle/`                                       |

`services/memory.ts` and `services/context-vault.ts` only re-export: import from them, edit the files above. Routes validate with Zod and call one service; mount new ones in `index.ts`.

## Commands

```bash
pnpm dev                      # Start dev server
pnpm build                    # Build for production
pnpm test                     # Unit tests (no database needed)
pnpm test:mcp-oauth           # OAuth end to end, needs db:up plus the API and MCP running
pnpm db:up                    # Start local PG18 + pgvector, bootstrap schema and migrate
pnpm db:shell                 # Local psql; use pnpm db:studio for the GUI
pnpm db:generate              # Generate SQL from the managed Drizzle schema
pnpm db:migrate               # Apply to the local development database only
pnpm db:prod:status           # Read-only comparison with Apex over SSH
pnpm db:stop                  # Stop local PostgreSQL while keeping its volume
```

Run these commands in `apps/api`. For a new checkout, copy `.env.example` to `.env` if absent. Leave `DATABASE_URL` blank on first setup; `db:up` generates a local password. Keep `.env` private and retain it with the volume. Development connects to `127.0.0.1:55438/memcontext_dev`, with no customer data. The initial schema and migration history through 0012 live in `scripts/baseline-0012.sql` because migration 0000 assumes preexisting tables. Keep that baseline fixed. Never use `db:push` for releases: it can drop legacy tables outside the managed schema.

For production, set `APEX_SSH_HOST` to the SSH alias and `APEX_DB_CONTAINER` to the Coolify database UUID in `.env`. Keep production passwords on Apex. Review the generated SQL, migrate and test locally, verify a recent backup, and run `pnpm db:prod:status`. Only after explicit approval, use the exact `pnpm db:prod:migrate --apply=…` command it prints. This applies the pending batch as `memcontext_owner` in one transaction with a 5-second lock timeout and 2-minute statement timeout. Use a separate reviewed maintenance plan for nontransactional SQL such as `CREATE INDEX CONCURRENTLY`. Recheck status before deploying dependent code.

## Scope Rules

- Treat `scope` as the hard isolation boundary for REST, SDK, and dashboard callers.
- Every scoped memory operation must filter by `userId` and the exact `scope`; do not let global/unscoped queries read named scopes.
- Treat `project` only as a grouping/filter inside the selected scope.
- MCP requests intentionally arrive without `scope` and should stay unscoped.

## Authentication

Use Better Auth email/password alongside Google and GitHub OAuth. Keep dashboard auth flows on the single `apps/dashboard/src/app/(auth)/login/page.tsx` page, using modes for sign-in, sign-up, forgot password, and reset password. Verification and password reset emails are sent through Resend, and email auth endpoints use Cloudflare Turnstile CAPTCHA.

## Authentication Sessions

Use a 30-day Better Auth session lifetime for dashboard users with a 1-day `updateAge`. This keeps returning users signed in while avoiding session database refreshes on every request.

## Remote MCP OAuth (MCP 2026-07-28, Better Auth 1.7)

`apps/api` is the OAuth 2.1 authorization server, built from `jwt()`, `mcp()` from `@better-auth/mcp`, and `cimd()` from `@better-auth/cimd` with `metadataProfile: "mcp-2026-07-28"`. The `resource` is `MCP_SERVER_URL`, scopes are `mcp:memories` and `offline_access`, and both unauthenticated DCR and CIMD are enabled. Discovery is served at the domain root via `app.get("/.well-known/*", auth.handler)`. The issuer is `<BETTER_AUTH_URL>/api/auth`.

`apps/api/src/lib/mcp-oauth.ts`:
- `normalizeMcpOAuthRequest` adds a missing `resource` and adds `offline_access` for refresh-capable clients on the initial (unsigned) authorize request. It also widens DCR registration scopes. Together these give persistent auth via refresh tokens.
- `verifyMcpAccessToken` verifies the access-token JWT (issuer, audience = MCP URL, `mcp:memories`, DPoP proof for `cnf`-bound tokens), checks the consent row (revocation), and checks workspace membership.

Grants are bound to a workspace at consent time. `postLogin.consentReferenceId` reads `mcp_workspace_selections`, and the `workspace_id` claim is set via `customAccessTokenClaims`.

`apps/mcp` uses `@modelcontextprotocol/server` v2:
- HTTP is `createMcpHandler(..., { legacy: "stateless" })` with `toNodeHandler`, so it serves both 2026-07-28 and 2025-era clients. stdio is `serveStdio`.
- The HTTP server accepts API-key headers (precedence) or Bearer/DPoP tokens, verified with jose against the AS JWKS. DPoP proofs are forwarded to the API, which verifies them.
- It returns a 401 `WWW-Authenticate` with `scope="mcp:memories"` (never `offline_access`).
- It proxies the protected-resource metadata from the API.

The dashboard consent UI is `/oauth/consent`. It uses `authClient.oauth2.consent`/`publicClient` via `oauthProviderClient()`, and shows client branding from `components/oauth/client-brand.tsx`, where web redirects are only branded when on the brand's official domains. The login page continues signed `sig` queries to the consent page.

`apps/api/src/lib/mcp-token-refresh.ts` wraps `/oauth2/token` so clients are not signed out by normal accidents. A refresh token works once, but:
- Refreshes with the same token within 5 minutes all get the first one's answer (503 with Retry-After while it is not stored yet).
- A client that lost the answer can retry for 72 h, as long as the new access token was never used (`rotation_answer_used_at`, set in `verifyMcpAccessToken`) and the new refresh token is still the active one. At most 5 such late retries per sign-in and week, counted in `rate_limits` (retries within the same minute count once).
- Any other reuse ends that one grant, not the user's other devices on the same client.

End-to-end verification against the dev DB with API + MCP running: `pnpm --filter=@memcontext/api test:mcp-oauth`.

## Workspace Route Auth
Workspace management routes under `apps/api/src/routes/workspaces.ts` are dashboard/account-management endpoints and must use `sessionAuthMiddleware`, not `eitherAuthMiddleware`. API keys remain workspace-bound data-plane credentials for memories and Context Vault access; they must not create/list/manage workspaces or team/billing settings.

Context Vault document action routes that do not accept `workspaceId` in the request, such as cancel/delete by `documentId`, must still pin non-session auth to `auth.workspaceId` before acting on the document so API keys cannot operate on documents from another workspace by ID.

## Role-Aware Workspace Memory Visibility
Workspace member-memory quota is a shared workspace pool, but dashboard visibility is role-aware: workspace owners/admins can view workspace-wide member memories, while regular members should see only their own member memories within the mounted workspace. Viewers are read-only and should not create/update/delete workspace content.

## Context Vault Plan Limits

Current Free/Hobby/Pro `PLAN_LIMITS` apply to each workspace's shared member-memory pool. Context Vault extracted document memories are saved with `memoryType = "document"` and do not increment `subscriptions.memory_count` during the beta. Public docs and pricing copy should describe the 300 / 2,000 / 10,000 limits as workspace member-memory limits until separate Context Vault limits for documents, storage, OCR/scraping, and extracted facts are implemented.

## Cross-App Memory APIs (plugins, hooks, chat apps)
Plugins should only need `GET /api/memories/context` (ready-to-inject block within `maxTokens`) and `POST /api/memories/ingest` (idempotent transcript ingest by `sessionId`, max 30 chunks per request, extra returned as `deferred`). In-progress work is a handoff note: `memories.kind = 'handoff'`, one open note per user/workspace/scope/project, newer note supersedes on the same chain, `done: true` expires it, 14-day TTL; `save_memory` content starting `In progress:`/`WIP:`/`Handoff:` routes to it (`GET/PUT /api/memories/handoff`). The writing app is stored in `memories.client` (from `X-MemContext-Client` / body `client`; MCP forwards clientInfo or User-Agent). All personal memory writes go through `lib/redact.ts` (secrets are never stored); exclude handoffs from duplicate matching. Context Vault workers must only claim `memory_sources` rows with `vault_id IS NOT NULL`. Eval agents and judges run through OpenCode on the user's own logins; the MemContext OpenRouter key is only for product pipeline calls.

## Transcript Memory Extraction and Plugin Session Rules
Synced chat transcripts (plugin ingest and chat-export import) are extracted with the strict transcript extractor in `apps/api/src/lib/transcript-extraction.ts` (durable preferences, decisions, facts and lasting context only; model returns content + category + importance; kept only at importance 4-5; deterministic filters for agent narration, task requests and credential ids; max 8 per chunk). Do not route transcripts back through the document extractor `extractAtomicMemories`. `/api/memories/context` "Recent memory" is limited to the current project plus unprojected memories, and query recall keeps another project's memory only in the top 3 (`preferProject`).
In the OpenCode plugin (memcontext-plugins), sub-agent sessions (parentID) and other apps' helper sessions (title starting "T3 Code") get no memory and are never captured (option `subagents: true` re-enables sub-agents); per-turn recall is appended to its own user message in the request, never to `system`, so the prompt cache survives; `search_memory` and `save_memory` are pinned in OpenCode Code Mode via `ctx.tool.transform`.

## Agent-Save Quality Gate and Generator Sessions
Agent-written saves (POST /api/memories with source "mcp", non-session auth) pass a quality gate (apps/api/src/lib/memory-gate.ts, Jev decisions model, keep threshold 0.35, fails open) that returns status "skipped" for non-durable notes; set userRequested: true (MCP save_memory, REST body, SDK types) when the user explicitly asked to remember something, which bypasses the gate. Long agent saves go to the strict extractor in "note" mode. One-shot generator sessions from other apps (T3 Code title/branch/commit/PR/review-guide prompts) are recognized only as a transcript with exactly one user message starting with a known template (apps/api/src/lib/automated-transcript.ts, mirrored in memcontext-plugins packages/core/src/automated.ts) and are never extracted or allowed to change the handoff. (Search thresholds: see "Search Defaults (round 5)".) MCP search_memory and save_memory carry _meta "anthropic/alwaysLoad" so Claude Code tool search does not hide them.

## Extraction Model and Project Cards
The API's extraction/rewrite/summary LLM is set in `apps/api/src/lib/openrouter.ts` (`llmModel()`): default `anthropic/claude-haiku-5.5`, overridable with `MEMCONTEXT_LLM_MODEL` (google/gemini-2.5-flash was retired from OpenRouter in Dec 2026 and returned 404). Chat-completion JSON is parsed with `parseJsonContent` (tolerates code fences). Reranking and the save quality gate use the Jev decisions model, not this LLM.

Project cards (`services/project-card.ts`, table `project_cards`, migration 0012): a short regenerated summary (max 8 bullets: stack, commands, conventions, decisions, gotchas) of a project's current durable member memories, shown by `GET /api/memories/context` at session start (no query + project) after the user's preferences and returned as `card`. The card is rebuilt when the md5 of its source memory ids changes (debounced 2 min, first build awaited up to 3 s, stale card served while rebuilding unless sources were removed). Requires at least 3 source memories.

## Search Defaults (round 5)
Reranked searches (REST/MCP `search_memory`, `/context` recall) use the memory reranker with cutoff 0.5, a loose vector distance net of 0.8, a 24-candidate pool and no LLM query variants (`expandVariants` defaults to `!rerank`). Non-reranked callers such as Context Vault keep the 0.6 threshold and query variants. REST search accepts `includeGlobal=true` with `project` (project + user-wide memories, project used as rerank hint); MCP `search_memory` sends it whenever the agent passes a project. Saving into a project dedupes against that project and user-wide memories; a cross-project match can never replace (update) or swallow (noop) a user-wide save. `apps/api/scripts/rebuild-memory-store.ts` is the reversible one-time store cleanup (dry run by default, `--apply`, `--revert <runId>`, logged in `memory_rebuild_log`).

## Rewrite Control, Combined Save Check and Fast Paths (Dec 2026)
- Save: one Jev decision request (`precheckMemory` in apps/api/src/lib/openrouter.ts) answers needs-rewrite, temporal class and, for agent saves, the quality gate (GATE_QUESTIONS); the Haiku rewrite runs only for unclear or time-bound notes that pass the gate. REST/SDK `rewrite: "auto" | "off"` (default auto; content over 800 chars is still split).
- Search: `rewrite` query param. Default "off" for reranked searches: measured on the std suite, the Jev-gated query rewrite added no answers, cut precision (82% -> 64%) and added ~3 s. "auto" runs `queryNeedsRewrite` (Jev) in parallel with the first retrieval and rewrites only vague or sparse queries. /context keeps expandVariants:false. Non-reranked callers keep the sparse-results variant fallback.
- Auth: API keys are validated with one joined query (api_keys + workspace_members + subscriptions), without a cache. Auth/rate limiting use `getPlanUsage` (plan, count, limit only), not `getSubscriptionData`.
- Context Vault memory search is intentionally NOT reranked (the personal-memory rubric and 0.5 cutoff could drop company facts on broad queries); only document chunks go through the vault reranker.
- Context Vault: hybrid search runs the document and memory branches in parallel, shares the cached query embedding (`cachedQueryEmbedding`), and document ingest embeds chunks in batches of 32 (`generateEmbeddings`).
- Workers poll adaptively (utils/adaptive-poll.ts): 1.5 s / 2.5 s while busy, backing off to 30 s idle.

## Rate limits and caching

PostgreSQL is the only datastore; there is no Redis. Rate limits are one atomic upsert per request in the UNLOGGED table `rate_limits` (`middleware/rate-limit.ts`) and let requests through if the database call fails. Expired rows are removed by a timer. Query embeddings and query rewrites are cached per workspace in process memory (`services/memory-search.ts`).

## Overlapping model calls

Model calls are the slow part of every path, so start independent ones together. Saves embed the text while the pre-check runs. Background batches and document extraction use `utils/lookahead.ts`: model work runs ahead for the next few items, while duplicate checks and inserts stay strictly in order.

## Search order

Results that pass the 0.5 rerank cutoff are ordered by rerank score + `0.3 / (rank + 1)` + `0.2 × best-pick probability`; the best pick is one extra question in the same rerank request. On 340 questions over 2,292 real memories this put the right memory first 83% of the time instead of 76-77%. Tried and rejected: skipping the embedding for small stores (precision fell from 71% to 53%), OR-word full-text search, a deeper rerank pool, Voyage embeddings.
