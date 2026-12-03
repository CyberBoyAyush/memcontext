# AGENTS.md - MemContext Monorepo

## Project Structure

```
memcontext/
├── apps/
│   ├── api/          # Hono backend (all business logic)
│   ├── mcp/          # MCP server (thin wrapper)
│   ├── dashboard/    # Next.js dashboard
│   └── website/      # Landing page
├── packages/
│   ├── types/        # Shared TypeScript types
│   └── sdk/          # Published TypeScript SDK
├── docs/             # Public Mintlify documentation
├── internal-docs/    # Internal planning docs (gitignored)
├── pnpm-workspace.yaml
└── turbo.json
```

## Commands

```bash
pnpm install                    # Install all dependencies
pnpm dev                        # Run all apps in dev mode
pnpm dev --filter=@memcontext/api   # Run only API
pnpm dev --filter=@memcontext/mcp   # Run only MCP
pnpm build                      # Build all packages
pnpm lint                       # Lint all packages
```

## Naming Conventions

| Type             | Convention      | Example                            |
| ---------------- | --------------- | ---------------------------------- |
| Files            | kebab-case      | `save-memory.ts`, `api-client.ts`  |
| Functions        | camelCase       | `saveMemory()`, `validateApiKey()` |
| Variables        | camelCase       | `memoryCount`, `isLoading`         |
| Types/Interfaces | PascalCase      | `Memory`, `ApiKeyResponse`         |
| Constants        | SCREAMING_SNAKE | `MAX_MEMORIES`, `API_BASE_URL`     |

## Package Names

- `@memcontext/api` - apps/api
- `@memcontext/mcp` - apps/mcp
- `@memcontext/dashboard` - apps/dashboard
- `@memcontext/website` - apps/website
- `@memcontext/types` - packages/types
- `memcontext-sdk` - packages/sdk

## Architecture Rules

1. **All business logic in apps/api** - MCP is a thin wrapper that calls API endpoints
2. **No database access outside apps/api** - Only the API touches Drizzle/Postgres
3. **Shared types in packages/types** - Import from `@memcontext/types`
4. **No code duplication** - If both apps need it, put it in packages/

## File Creation

When creating new files:

1. Use kebab-case for filenames: `memory-service.ts` not `memoryService.ts`
2. One export per file when possible
3. Index files for re-exports: `src/services/index.ts`

## Dependencies

- Add shared deps to root: `pnpm add -D typescript -w`
- Add app-specific deps: `pnpm add hono --filter=@memcontext/api`

## Environment Variables

- Root `.env` for shared variables
- App-specific `.env` in each app folder
- Never commit `.env` files

## Before Committing

1. Run `pnpm build` - ensure no type errors
2. Run `pnpm lint` - fix any issues
3. Test the specific app you changed

<!-- Added: 2026-04-11 -->

## Documentation

Use Mintlify for MemContext public documentation. The docs site lives in `docs/` with `docs/docs.json` as the Mintlify config and `docs/openapi.yaml` as the API reference source.

<!-- Added: 2026-04-11 -->

## Documentation Structure

Use `docs/` only for public Mintlify documentation. Store internal planning, architecture notes, and implementation references in `internal-docs/`.

<!-- Added: 2026-04-20 -->

## Website Security Headers

Configure baseline security headers for the public website in `apps/website/next.config.ts`. Disable Next.js `X-Powered-By` with `poweredByHeader: false` and set `Strict-Transport-Security`, `X-Frame-Options`, and `X-Content-Type-Options` alongside the existing CSP.

<!-- Added: 2026-04-22 -->

## Memory Isolation

Use a first-class optional `scope` field as the hard isolation boundary for memory operations. When a request provides `scope`, all save, search, list, profile, get, update, delete, and history queries must only operate within that scope. Keep `project` as a soft grouping and filtering field, not a security boundary.

MCP tools intentionally do not expose `scope`; they operate on unscoped assistant memory with optional `project` grouping. Use `scope` only through REST/API/dashboard/SDK surfaces where the caller can provide a real tenant/user isolation key.

<!-- Added: 2026-04-25 -->

## Dashboard Memory Hierarchy

Represent memories in the dashboard as a scope-first hierarchy: Global/unscoped memories first, then named scopes, with projects nested inside the selected scope. Treat `scope` as the hard isolation boundary and `project` as a soft grouping within that selected scope. Use a dedicated hierarchy endpoint rather than making global search mean all scopes.

<!-- Added: 2026-04-25 -->

## SDK Type Synchronization

The published `memcontext-sdk` package is self-contained and must not depend on workspace-only packages such as `@memcontext/types`. When changing public API request/response types in `packages/types` or API docs, also update the mirrored public SDK types in `packages/sdk/src/types.ts` and verify `pnpm --filter=memcontext-sdk check-types`, `pnpm --filter=memcontext-sdk build`, and `npm pack --dry-run` from `packages/sdk` before publishing.

<!-- Added: 2026-05-05 -->

## Authentication

Use Better Auth email/password alongside Google and GitHub OAuth. Keep dashboard auth flows on the single `apps/dashboard/src/app/(auth)/login/page.tsx` page, using modes for sign-in, sign-up, forgot password, and reset password. Verification and password reset emails are sent through Resend, and email auth endpoints use Cloudflare Turnstile CAPTCHA.

<!-- Added: 2026-05-05 -->

## Authentication Sessions

Use a 30-day Better Auth session lifetime for dashboard users with a 1-day `updateAge`. This keeps returning users signed in while avoiding session database refreshes on every request.

<!-- Added: 2026-05-15 -->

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

End-to-end verification against the dev DB with API + MCP running: `pnpm --filter=@memcontext/api test:mcp-oauth`.

<!-- Added: 2026-05-31 -->

## Context Vault / Workspaces UI

Workspace management (create workspace, invite members) lives in the Settings page via the `WorkspacesSection` component at `apps/dashboard/src/components/settings/workspaces-section.tsx`, NOT in the Context Vault (`/context-vault`) page. The Context Vault page stays focused on workspace selection, document ingestion, and search.

Workspace invite roles: the backend (`apps/api/src/routes/workspaces.ts`) only accepts `admin`, `member`, `viewer` for invites — `owner` is auto-assigned to the workspace creator and is NOT invitable. Only owners and admins can invite members.

<!-- Added: 2026-05-31 -->

<!-- Added: 2026-06-03 -->

<!-- Added: 2026-06-26 -->
## Workspace Management Location
Workspace management now lives in the dashboard Settings page as a dedicated Workspaces section (`apps/dashboard/src/app/(dashboard)/settings/page.tsx` using `WorkspacesSection`). Context Vault should stay focused on knowledge ingestion/search and should link to `/settings#workspaces` for creating/managing workspaces or teams instead of rendering `ManageWorkspacesDialog` inline.

In the Context Vault "Search knowledge" filters, both the scope filter and the project filter use the same rounded-full pill button style (active: `border-accent bg-accent/10 text-accent`; inactive: `border-border bg-surface text-foreground-muted hover:border-border-hover hover:text-foreground`) — do not use a native `<select>` for the project filter.

## Memories Page — Unified Source Switcher

The Memories page (`apps/dashboard/src/app/(dashboard)/memories/page.tsx`) is the single place to view both personal and workspace memories. A `MemorySourceSwitcher` (`apps/dashboard/src/components/memory-source-switcher.tsx`) toggles between "My memories" (User icon, personal) and each Workspace (Buildings icon, Context Vault). Within a source, the existing ScopePicker (scope) and ProjectFilter (project) apply.

Workspace memories are READ-ONLY on this page (no edit/delete/feedback/detail panel; delete column shows a Lock icon, content search is hidden, category filter becomes a static label). They are managed in the Context Vault. Personal memories keep full edit/delete behavior unchanged.

Backend: `GET /api/context-vault/memories` (list, supports scope + `projects` comma-separated multi-filter + limit/offset) and `GET /api/context-vault/hierarchy` (scope/project counts) both gate on `requireWorkspaceMember(userId, workspaceId)`. They query `memories` where `workspaceId = ? AND memoryType IN ('document','company') AND isCurrent AND deletedAt IS NULL`. Vault list pagination orders by `createdAt DESC, id DESC` for stable offset paging. Only "Workspace not found" maps to 404; other errors log and return 500.

<!-- Added: 2026-05-31 -->

## Context Vault Memory Detail + Feedback

Workspace (Context Vault) memories support a read-only detail sidebar with feedback via the shared component `apps/dashboard/src/components/vault-memory-detail-panel.tsx` (`VaultMemoryDetailPanel`). It is used in two places: the Memories page (workspace mode — clicking a row) and the Context Vault document-memories modal (clicking a memory card). It renders at z-index 70/71 to sit above the document modal (z-60). It shows content/category/project/created/source document and Helpful/Not helpful/Outdated/Wrong feedback. No edit/delete (those stay in Context Vault management).

Feedback backend: `POST /api/context-vault/memories/:memoryId/feedback` (body: workspaceId, type, context?). Gated by `requireWorkspaceMember` + the memory must match `workspaceId AND memoryType IN ('document','company') AND isCurrent AND not deleted`. Uses `rateLimitFeedback` middleware (parity with personal feedback). Frontend hook: `useSubmitVaultMemoryFeedback`.

The standalone "Extracted knowledge" browse panel was REMOVED from the Context Vault page. Instead, click a document's "N memories" count to open a spacious 2-column modal of that document's extracted memories (`GET /api/context-vault/documents/:documentId/memories`), and click any memory to open the detail sidebar.

In the Memories page workspace mode, each memory row shows its source document (file icon + title) under the content, and the Actions column shows a CaretRight (clickable to open details) instead of a Lock.

<!-- Added: 2026-06-01 -->

## Context Vault Plan Limits

Current Free/Hobby/Pro `PLAN_LIMITS` apply to each workspace's shared member-memory pool. Context Vault extracted document memories are saved with `memoryType = "document"` and do not increment `subscriptions.memory_count` during the beta. Public docs and pricing copy should describe the 300 / 2,000 / 10,000 limits as workspace member-memory limits until separate Context Vault limits for documents, storage, OCR/scraping, and extracted facts are implemented.

<!-- Added: 2026-06-05 -->
## Themed Dropdowns (Dashboard)

Do not use native `<select>` elements in the dashboard — they render OS-native menus that break the dark theme. Use the reusable `ThemedSelect` component at `apps/dashboard/src/components/ui/themed-select.tsx` instead. It matches the app dropdown aesthetic (button with border-border/bg-surface + CaretDown, absolute menu with bg-surface-elevated, animate-scale-in, Check marks, click-outside overlay), mirroring `scope-picker.tsx`. Props: value, options ({value,label,disabled?}), onChange, disabled, align ("left"|"right"), capitalize, className. The workspaces management UI (`components/settings/workspaces-section.tsx`) uses it for the workspace picker, billing-owner picker, and member-role picker.

The Manage Workspaces dialog (`ManageWorkspacesDialog` in `app/(dashboard)/context-vault/page.tsx`) uses a landscape width of `max-w-3xl`.

<!-- Added: 2026-06-09 -->
## Context Vault Ingestion UI

The Context Vault page (`apps/dashboard/src/app/(dashboard)/context-vault/page.tsx`) uses a single unified "Add knowledge" card with a 4-tab switcher: Upload / Paste / URL / Fact (the `addTabs` array, each with a `hint` shown as the card subtitle). The "Company facts" card is NOT a separate card — the Fact tab renders the curated company-fact form (companyFact textarea + scope/project + Save). State is `addMode: AddMode = "upload"|"paste"|"url"|"fact"`, and the document logic derives `const ingestMode: IngestMode = addMode === "fact" ? "upload" : addMode;`.

The Context Vault sidebar nav item uses the Phosphor `Vault` icon (NOT `Brain`, which is reserved for Memories). The page header pill also uses `Vault`.

<!-- Added: 2026-06-19 -->
## Dashboard Tab Switchers (AnimatedTabs)

All tab/segmented-control UI in the dashboard uses the shared `AnimatedTabs` component at `apps/dashboard/src/components/ui/animated-tabs.tsx`. It provides a sliding accent-colored pill indicator that smoothly animates between active tabs via absolutely-positioned div + transition-all. Do not implement ad-hoc tab styling with plain buttons; always use AnimatedTabs for consistency.

Usage: `<AnimatedTabs<T> value={value} onChange={setValue} tabs={[{value, label, icon?}]} size="md|sm" align="start|center" ariaLabel="..." capitalize? />`

Current consumers: MCP OAuth client picker and API-key agent picker, Memory Graph view-mode (full/focused), Context Vault search-mode (hybrid/documents/memories), Workspaces section (team/workspaces).

<!-- Added: 2026-06-19 -->
## Website Isometric Diagram Aesthetic

Isometric/layered SVG diagrams on the marketing website (e.g. `apps/website/components/context-vault.tsx`, `hero-memory-tower.tsx`) follow a shared visual language: a warm brand ramp (BRAND `#A9432A`, BRAND_HI `#D96B3F`, hot highlight `#FFE4D6`) with multi-tone per-face shading (top lightest / left darkest / right mid) so slabs read as solid 3D material rather than flat outlines. Faces must be opaque solid fills (not low-opacity tints) so stacked layers occlude what's behind them. Add bright accent micro-elements with the brand colors — glowing live core dots, expanding dashed pulse rings, brand-lit "active" signal paths/blocks, and animated opacity pulses — to give the scene life. Status pip colors: green `#22c55e`, amber `#f59e0b`, blue `#3b82f6`.

<!-- Added: 2026-06-27 -->
## Workspace Route Auth
Workspace management routes under `apps/api/src/routes/workspaces.ts` are dashboard/account-management endpoints and must use `sessionAuthMiddleware`, not `eitherAuthMiddleware`. API keys remain workspace-bound data-plane credentials for memories and Context Vault access; they must not create/list/manage workspaces or team/billing settings.

Context Vault document action routes that do not accept `workspaceId` in the request, such as cancel/delete by `documentId`, must still pin non-session auth to `auth.workspaceId` before acting on the document so API keys cannot operate on documents from another workspace by ID.

<!-- Added: 2026-06-28 -->
## Role-Aware Workspace Memory Visibility
Workspace member-memory quota is a shared workspace pool, but dashboard visibility is role-aware: workspace owners/admins can view workspace-wide member memories, while regular members should see only their own member memories within the mounted workspace. Viewers are read-only and should not create/update/delete workspace content.

<!-- Added: 2026-06-28 -->
## Memory API Visibility
Normal member-memory REST, API-key, OAuth, and MCP operations must read only the caller's own member memories within the selected workspace, even when the caller is a workspace owner or admin. Workspace-wide member-memory visibility for owners/admins is reserved for dashboard-specific viewing surfaces, not standard tool/API memory calls.

<!-- Added: 2026-06-28 -->
## Context Vault Naming
Use Context Vault as the canonical product, API, SDK, docs, and code vocabulary for workspace document/company knowledge. Public API routes use `/api/context-vault`; do not reintroduce `Company Brain`, `company-brain`, `CompanyBrain`, `companyBrain`, or `/api/company-brain` aliases unless explicitly adding a documented migration shim.

<!-- Added: 2026-10-17 -->
## Dashboard MCP Setup Pages

The dashboard MCP section is OAuth-first. `/mcp` is a landing page with a primary "Connect with OAuth" card (Recommended) and a secondary "Use an API key" card (Advanced), plus an OAuth vs API key comparison. `/mcp/oauth` has per-client OAuth setup for Claude.ai/Desktop, ChatGPT, Claude Code, Codex CLI, Cursor, VS Code, and OpenCode (no API key, sign-in via the client's own login flow), plus OAuth auto-configure prompts and agent instructions. `/mcp/api-key` keeps the API-key configs and prompts for CI/servers/scripts and clients without OAuth. Client data and prompt generators live in `apps/dashboard/src/lib/mcp-config.tsx` (`oauthClients`, `getOAuthAutoConfigPrompt`, and the API-key `agents`). The old `/mcp/claude` and `/mcp/cli` URLs redirect via `next.config.ts`.

The `/mcp` landing also has an "Active connections" manager (`components/mcp-connections.tsx`) backed by `GET/DELETE /api/mcp-connections?workspaceId=` (`apps/api/src/routes/mcp-connections.ts`, session auth). It lists OAuth consents bound to the workspace (`oauth_consent.reference_id`) with the client, member, connected time, and last activity (newest refresh token). Owners and admins see and disconnect everyone's connections; other members only their own. Disconnecting deletes the consent and its refresh tokens; outstanding access tokens then fail the API consent check immediately.

<!-- Added: 2026-11-17 -->
## Cross-App Memory APIs (plugins, hooks, chat apps)
Plugins should only need `GET /api/memories/context` (ready-to-inject block within `maxTokens`) and `POST /api/memories/ingest` (idempotent transcript ingest by `sessionId`, max 30 chunks per request, extra returned as `deferred`). In-progress work is a handoff note: `memories.kind = 'handoff'`, one open note per user/workspace/scope/project, newer note supersedes on the same chain, `done: true` expires it, 14-day TTL; `save_memory` content starting `In progress:`/`WIP:`/`Handoff:` routes to it (`GET/PUT /api/memories/handoff`). The writing app is stored in `memories.client` (from `X-MemContext-Client` / body `client`; MCP forwards clientInfo or User-Agent). All personal memory writes go through `lib/redact.ts` (secrets are never stored); exclude handoffs from duplicate matching. Context Vault workers must only claim `memory_sources` rows with `vault_id IS NOT NULL`. Eval agents and judges run through OpenCode on the user's own logins; the MemContext OpenRouter key is only for product pipeline calls.

<!-- Added: 2026-11-30 -->
## Transcript Memory Extraction and Plugin Session Rules
Synced chat transcripts (plugin ingest and chat-export import) are extracted with the strict transcript extractor in `apps/api/src/lib/transcript-extraction.ts` (durable preferences, decisions, facts and lasting context only; model returns content + category + importance; kept only at importance 4-5; deterministic filters for agent narration, task requests and credential ids; max 8 per chunk). Do not route transcripts back through the document extractor `extractAtomicMemories`. `/api/memories/context` "Recent memory" is limited to the current project plus unprojected memories, and query recall keeps another project's memory only in the top 3 (`preferProject`).
In the OpenCode plugin (memcontext-plugins), sub-agent sessions (parentID) and other apps' helper sessions (title starting "T3 Code") get no memory and are never captured (option `subagents: true` re-enables sub-agents); per-turn recall is appended to its own user message in the request, never to `system`, so the prompt cache survives; `search_memory` and `save_memory` are pinned in OpenCode Code Mode via `ctx.tool.transform`.

<!-- Added: 2026-11-30 -->
## Agent-Save Quality Gate and Generator Sessions
Agent-written saves (POST /api/memories with source "mcp", non-session auth) pass a quality gate (apps/api/src/lib/memory-gate.ts, Jev decisions model, keep threshold 0.35, fails open) that returns status "skipped" for non-durable notes; set userRequested: true (MCP save_memory, REST body, SDK types) when the user explicitly asked to remember something, which bypasses the gate. Long agent saves go to the strict extractor in "note" mode. One-shot generator sessions from other apps (T3 Code title/branch/commit/PR/review-guide prompts) are recognized only as a transcript with exactly one user message starting with a known template (apps/api/src/lib/automated-transcript.ts, mirrored in memcontext-plugins packages/core/src/automated.ts) and are never extracted or allowed to change the handoff. (Search thresholds: see "Search Defaults (round 5)".) MCP search_memory and save_memory carry _meta "anthropic/alwaysLoad" so Claude Code tool search does not hide them.

<!-- Added: 2026-12-03 -->
## Extraction Model and Project Cards
The API's extraction/rewrite/summary LLM is set in `apps/api/src/lib/openrouter.ts` (`llmModel()`): default `anthropic/claude-haiku-5.5`, overridable with `MEMCONTEXT_LLM_MODEL` (google/gemini-2.5-flash was retired from OpenRouter in Dec 2026 and returned 404). Chat-completion JSON is parsed with `parseJsonContent` (tolerates code fences). Reranking and the save quality gate use the Jev decisions model, not this LLM.

Project cards (`services/project-card.ts`, table `project_cards`, migration 0012): a short regenerated summary (max 8 bullets: stack, commands, conventions, decisions, gotchas) of a project's current durable member memories, shown by `GET /api/memories/context` at session start (no query + project) after the user's preferences and returned as `card`. The card is rebuilt when the md5 of its source memory ids changes (debounced 2 min, first build awaited up to 3 s, stale card served while rebuilding unless sources were removed). Requires at least 3 source memories.

<!-- Added: 2026-12-03 -->
## Search Defaults (round 5)
Reranked searches (REST/MCP `search_memory`, `/context` recall) use the memory reranker with cutoff 0.5, a loose vector distance net of 0.8, a 24-candidate pool and no LLM query variants (`expandVariants` defaults to `!rerank`). Non-reranked callers such as Context Vault keep the 0.6 threshold and query variants. REST search accepts `includeGlobal=true` with `project` (project + user-wide memories, project used as rerank hint); MCP `search_memory` sends it whenever the agent passes a project. Saving into a project dedupes against that project and user-wide memories; a cross-project match can never replace (update) or swallow (noop) a user-wide save. `apps/api/scripts/rebuild-memory-store.ts` is the reversible one-time store cleanup (dry run by default, `--apply`, `--revert <runId>`, logged in `memory_rebuild_log`).

<!-- Added: 2026-12-03 -->
## Rewrite Control, Combined Save Check and Fast Paths (Dec 2026)
- Save: one Jev decision request (`precheckMemory` in apps/api/src/lib/openrouter.ts) answers needs-rewrite, temporal class and, for agent saves, the quality gate (GATE_QUESTIONS); the Haiku rewrite runs only for unclear or time-bound notes that pass the gate. REST/SDK `rewrite: "auto" | "off"` (default auto; content over 800 chars is still split).
- Search: `rewrite` query param. Default "off" for reranked searches: measured on the std suite, the Jev-gated query rewrite added no answers, cut precision (82% -> 64%) and added ~3 s. "auto" runs `queryNeedsRewrite` (Jev) in parallel with the first retrieval and rewrites only vague or sparse queries. /context keeps expandVariants:false. Non-reranked callers keep the sparse-results variant fallback.
- Auth: API keys are validated with one joined query (api_keys + workspace_members + subscriptions); the Redis key cache is no longer read. Auth/rate limiting use `getPlanUsage` (plan, count, limit only), not `getSubscriptionData`.
- Context Vault memory search is intentionally NOT reranked (the personal-memory rubric and 0.5 cutoff could drop company facts on broad queries); only document chunks go through the vault reranker.
- Context Vault: hybrid search runs the document and memory branches in parallel, shares the cached query embedding (`cachedQueryEmbedding`), and document ingest embeds chunks in batches of 32 (`generateEmbeddings`).
- Workers poll adaptively (utils/adaptive-poll.ts): 1.5 s / 2.5 s while busy, backing off to 30 s idle.
