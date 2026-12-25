# AGENTS.md - MemContext Monorepo

Rules for the whole repo. Each app has its own `AGENTS.md`: read it before changing that app.

## Where things live

| Path                 | What                                                              |
| -------------------- | ----------------------------------------------------------------- |
| `apps/api`           | Hono backend: all business logic and the only database access     |
| `apps/mcp`           | MCP server: a thin wrapper that calls the API                     |
| `apps/dashboard`     | Next.js dashboard                                                 |
| `apps/website`       | Next.js landing page                                              |
| `packages/types`     | Shared types (`@memcontext/types`)                                |
| `packages/sdk`       | Published `memcontext-sdk`                                        |
| `docs/`              | Public Mintlify docs (`docs.json`, `openapi.yaml`)                |
| `internal-docs/`     | Planning and architecture notes (gitignored)                      |

The plugins for coding agents live in a separate repo, `memcontext-plugins`.

## Commands

```bash
pnpm install
pnpm verify                         # Types, lint and unit tests for everything: run before you finish
pnpm build                          # Production build
pnpm dev --filter=@memcontext/api   # One app (also mcp, dashboard, website)
```

Add dependencies with `pnpm add <pkg> --filter=@memcontext/api` (shared dev tools: `-D -w`).

## Rules

1. Business logic goes in `apps/api`. Code needed by two apps goes in `packages/`.
2. Never run `db:push`, `db:migrate`, `db:prod:migrate` or deploy unless the user asks for it. Never edit a migration that is already committed; make one new migration per change.
3. After a rename or removal, search the whole repo, including `docs/`, every `AGENTS.md` and `.env.example`.
4. Files are kebab-case, constants SCREAMING_SNAKE. No TypeScript `any`. Never commit `.env` files.
5. When behaviour or a public API changes, update `docs/` (and `docs/openapi.yaml`) in the same change.

## Memory isolation

Use a first-class optional `scope` field as the hard isolation boundary for memory operations. When a request provides `scope`, all save, search, list, profile, get, update, delete, and history queries must only operate within that scope. Context Vault search also accepts `scopes` (several lanes); it is ignored when `scope` is sent and must never widen it. Keep `project` as a soft grouping and filtering field, not a security boundary.

MCP tools intentionally do not expose `scope`; they operate on unscoped assistant memory with optional `project` grouping. Use `scope` only through REST/API/dashboard/SDK surfaces where the caller can provide a real tenant/user isolation key.

Normal member-memory REST, API-key, OAuth, and MCP operations must read only the caller's own member memories within the selected workspace, even when the caller is a workspace owner or admin. Workspace-wide member-memory visibility for owners/admins is reserved for dashboard-specific viewing surfaces, not standard tool/API memory calls.

## SDK types

The published `memcontext-sdk` package is self-contained and must not depend on workspace-only packages such as `@memcontext/types`. When changing public API request/response types in `packages/types` or API docs, also update the mirrored public SDK types in `packages/sdk/src/types.ts` and verify `pnpm --filter=memcontext-sdk check-types`, `pnpm --filter=memcontext-sdk build`, and `npm pack --dry-run` from `packages/sdk` before publishing.

## Context Vault naming

Use Context Vault as the canonical product, API, SDK, docs, and code vocabulary for workspace document/company knowledge. Public API routes use `/api/context-vault`; do not reintroduce `Company Brain`, `company-brain`, `CompanyBrain`, `companyBrain`, or `/api/company-brain` aliases unless explicitly adding a documented migration shim.
