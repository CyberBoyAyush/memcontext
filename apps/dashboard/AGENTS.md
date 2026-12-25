# AGENTS.md - Dashboard (apps/dashboard)

## Structure

```
apps/dashboard/
├── src/
│   ├── app/
│   │   ├── (auth)/
│   │   │   └── login/page.tsx      # Sign in, sign up and password reset
│   │   ├── (dashboard)/
│   │   │   ├── layout.tsx          # Dashboard layout with sidebar
│   │   │   ├── page.tsx            # Dashboard overview
│   │   │   ├── memories/page.tsx   # Memories list
│   │   │   ├── memories/graph/     # Memory graph
│   │   │   ├── api-keys/page.tsx   # API keys management
│   │   │   ├── mcp/page.tsx        # MCP setup guide
│   │   │   ├── subscription/page.tsx # Plans + billing
│   │   │   └── settings/page.tsx   # User settings
│   │   ├── (legend)/               # Admin-only pages
│   │   ├── layout.tsx              # Root layout
│   │   ├── page.tsx                # Redirect to /dashboard
│   │   └── globals.css             # Design system CSS
│   ├── components/
│   │   ├── ui/                     # Base UI components
│   │   │   ├── button.tsx
│   │   │   ├── card.tsx
│   │   │   ├── input.tsx
│   │   │   └── label.tsx
│   │   └── sidebar.tsx             # Dashboard sidebar
│   ├── lib/
│   │   ├── queries/                # TanStack Query definitions
│   │   │   ├── memories.ts
│   │   │   └── api-keys.ts
│   │   ├── api.ts                  # API client
│   │   ├── auth-client.ts          # Better Auth client
│   │   ├── dal.ts                  # Data Access Layer
│   │   └── utils.ts                # Utility functions
│   ├── providers/
│   │   └── query-provider.tsx      # TanStack Query provider
│   └── middleware.ts               # Route protection
├── components.json                 # shadcn/ui config
├── next.config.ts
└── package.json
```

## Commands

```bash
pnpm dev                            # Start dev server (port 3020)
pnpm build                          # Build for production
pnpm lint                           # Run ESLint (pnpm lint:fix to apply fixes)
```

## Architecture

### Data Fetching Pattern

All data fetching uses TanStack Query:

```typescript
// Define query options
export const memoriesQueryOptions = queryOptions({
  queryKey: ["memories"],
  queryFn: () => api.get<MemoriesResponse>("/api/memories"),
});

// Use in components
const { data, isLoading } = useQuery(memoriesQueryOptions);
```

### Mutations

```typescript
export function useDeleteMemory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, scope }: { id: string; scope?: string }) =>
      api.delete(`/api/memories/${id}${scope ? `?scope=${scope}` : ""}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["memories"] });
    },
  });
}
```

### API Client

```typescript
// lib/api.ts - handles credentials automatically
export const api = {
  get: <T>(path: string) =>
    fetch(API_URL + path, { credentials: "include" }).then((r) =>
      r.json(),
    ) as Promise<T>,
  post: <T>(path: string, data: unknown) =>
    fetch(API_URL + path, {
      method: "POST",
      body: JSON.stringify(data),
      credentials: "include",
    }).then((r) => r.json()) as Promise<T>,
  // ...
};
```

### Authentication

Uses Better Auth client:

```typescript
import { signIn, signOut, signUp, useSession } from "@/lib/auth-client";

// In components
const { data: session } = useSession();

// Login
await signIn.email({ email, password });

// Signup
await signUp.email({ email, password, name });

// Logout
await signOut();
```

## Route Protection

Middleware protects dashboard routes:

```typescript
// middleware.ts
const protectedRoutes = [
  "/dashboard",
  "/memories",
  "/api-keys",
  "/mcp",
  "/subscription",
  "/settings",
];
const authRoutes = ["/login", "/signup"];

// Redirects unauthenticated users to /login
// Redirects authenticated users away from auth pages
```

## UI Components

All components use CSS variables from globals.css:

- `--background`, `--foreground`
- `--surface`, `--surface-elevated`
- `--border`, `--ring`
- `--foreground-muted`, `--foreground-subtle`

### Creating New Components

```typescript
import { cn } from "@/lib/utils";

interface Props {
  className?: string;
  children: React.ReactNode;
}

export function MyComponent({ className, children }: Props) {
  return (
    <div className={cn("base-styles", className)}>
      {children}
    </div>
  );
}
```

## Page Patterns

### Dashboard Page

```typescript
"use client";

import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";

export default function Page() {
  const { data, isLoading } = useQuery({
    queryKey: ["key"],
    queryFn: () => api.get<Response>("/api/endpoint"),
  });

  if (isLoading) return <Loading />;

  return (
    <div className="space-y-8 animate-fade-in">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Title</h1>
        <p className="text-foreground-muted mt-1">Description</p>
      </div>
      {/* Content */}
    </div>
  );
}
```

## Environment Variables

```
NEXT_PUBLIC_API_URL=http://localhost:3000
NEXT_PUBLIC_APP_URL=http://localhost:3020
```

## Design System

- Supports light, dark, and system theme modes through `next-themes`
- Uses custom CSS variables matching website aesthetic
- Animations: `animate-fade-in`, `animate-slide-up`
- Rounded corners: `rounded-xl` for cards, `rounded-lg` for inputs
- Mobile-first with responsive breakpoints

## Common Imports

```typescript
// UI Components
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// Utils
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";

// TanStack Query
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

// Icons (lucide-react)
import { Loader2, Plus, Trash2 } from "lucide-react";
```

## v2 Features

The memories page includes these v2 enhancements:

- **Scope picker**: Global/unscoped memories first, then named scopes, with projects filtered inside the selected scope
- **Temporal badges**: Memories with `validUntil` show colored expiry badges (green=valid, yellow=expiring soon, red=expired)
- **Feedback buttons**: Detail panel has Helpful / Not helpful / Outdated / Wrong buttons that call `POST /api/memories/:id/feedback`
- **Version history**: Detail panel shows previous versions of a memory via `GET /api/memories/:id/history`
- **Memory graph**: Graph page reads `GET /api/memories/graph` and supports relation filters, derived-link toggles, and focused/full modes
- **Docs link**: Sidebar Developer section links to `https://docs.memcontext.in` (external, opens in new tab)

### Query Hooks (lib/queries/memories.ts)

```typescript
memoriesQueryOptions(params); // List memories
memoryHierarchyQueryOptions(); // Scope/project tree
memoryGraphQueryOptions(params); // Graph data
memoryHistoryQueryOptions({ id, scope }); // Get version history
useUpdateMemory(); // PATCH /:id
useDeleteMemory(); // DELETE /:id with optional scope
useSubmitFeedback(); // POST /:id/feedback with optional scope
useForgetMemory(); // POST /:id/forget with optional scope
```

## Dashboard Memory Hierarchy

Represent memories in the dashboard as a scope-first hierarchy: Global/unscoped memories first, then named scopes, with projects nested inside the selected scope. Treat `scope` as the hard isolation boundary and `project` as a soft grouping within that selected scope. Use a dedicated hierarchy endpoint rather than making global search mean all scopes.

## Context Vault / Workspaces UI

Workspace management (create workspace, invite members) lives in the Settings page via the `WorkspacesSection` component at `apps/dashboard/src/components/settings/workspaces-section.tsx`, NOT in the Context Vault (`/context-vault`) page. The Context Vault page stays focused on workspace selection, document ingestion, and search.

Workspace invite roles: the backend (`apps/api/src/routes/workspaces.ts`) only accepts `admin`, `member`, `viewer` for invites — `owner` is auto-assigned to the workspace creator and is NOT invitable. Only owners and admins can invite members.

## Workspace Management Location
Workspace management now lives in the dashboard Settings page as a dedicated Workspaces section (`apps/dashboard/src/app/(dashboard)/settings/page.tsx` using `WorkspacesSection`). Context Vault should stay focused on knowledge ingestion/search and should link to `/settings#workspaces` for creating/managing workspaces or teams instead of rendering `ManageWorkspacesDialog` inline.

In the Context Vault "Search knowledge" filters, both the scope filter and the project filter use the same rounded-full pill button style (active: `border-accent bg-accent/10 text-accent`; inactive: `border-border bg-surface text-foreground-muted hover:border-border-hover hover:text-foreground`) — do not use a native `<select>` for the project filter.

## Memories Page — Unified Source Switcher

The Memories page (`apps/dashboard/src/app/(dashboard)/memories/page.tsx`) is the single place to view both personal and workspace memories. A `MemorySourceSwitcher` (`apps/dashboard/src/components/memory-source-switcher.tsx`) toggles between "My memories" (User icon, personal) and each Workspace (Buildings icon, Context Vault). Within a source, the existing ScopePicker (scope) and ProjectFilter (project) apply.

Workspace memories are READ-ONLY on this page (no edit/delete/feedback/detail panel; delete column shows a Lock icon, content search is hidden, category filter becomes a static label). They are managed in the Context Vault. Personal memories keep full edit/delete behavior unchanged.

Backend: `GET /api/context-vault/memories` (list, supports scope + `projects` comma-separated multi-filter + limit/offset) and `GET /api/context-vault/hierarchy` (scope/project counts) both gate on `requireWorkspaceMember(userId, workspaceId)`. They query `memories` where `workspaceId = ? AND memoryType IN ('document','company') AND isCurrent AND deletedAt IS NULL`. Vault list pagination orders by `createdAt DESC, id DESC` for stable offset paging. Only "Workspace not found" maps to 404; other errors log and return 500.

## Context Vault Memory Detail + Feedback

Workspace (Context Vault) memories support a read-only detail sidebar with feedback via the shared component `apps/dashboard/src/components/vault-memory-detail-panel.tsx` (`VaultMemoryDetailPanel`). It is used in two places: the Memories page (workspace mode — clicking a row) and the Context Vault document-memories modal (clicking a memory card). It renders at z-index 70/71 to sit above the document modal (z-60). It shows content/category/project/created/source document and Helpful/Not helpful/Outdated/Wrong feedback. No edit/delete (those stay in Context Vault management).

Feedback backend: `POST /api/context-vault/memories/:memoryId/feedback` (body: workspaceId, type, context?). Gated by `requireWorkspaceMember` + the memory must match `workspaceId AND memoryType IN ('document','company') AND isCurrent AND not deleted`. Uses `rateLimitFeedback` middleware (parity with personal feedback). Frontend hook: `useSubmitVaultMemoryFeedback`.

The standalone "Extracted knowledge" browse panel was REMOVED from the Context Vault page. Instead, click a document's "N memories" count to open a spacious 2-column modal of that document's extracted memories (`GET /api/context-vault/documents/:documentId/memories`), and click any memory to open the detail sidebar.

In the Memories page workspace mode, each memory row shows its source document (file icon + title) under the content, and the Actions column shows a CaretRight (clickable to open details) instead of a Lock.

## Themed Dropdowns (Dashboard)

Do not use native `<select>` elements in the dashboard — they render OS-native menus that break the dark theme. Use the reusable `ThemedSelect` component at `apps/dashboard/src/components/ui/themed-select.tsx` instead. It matches the app dropdown aesthetic (button with border-border/bg-surface + CaretDown, absolute menu with bg-surface-elevated, animate-scale-in, Check marks, click-outside overlay), mirroring `scope-picker.tsx`. Props: value, options ({value,label,disabled?}), onChange, disabled, align ("left"|"right"), capitalize, className. The workspaces management UI (`components/settings/workspaces-section.tsx`) uses it for the workspace picker, billing-owner picker, and member-role picker.

The Manage Workspaces dialog (`ManageWorkspacesDialog` in `app/(dashboard)/context-vault/page.tsx`) uses a landscape width of `max-w-3xl`.

## Context Vault Ingestion UI

The Context Vault page (`apps/dashboard/src/app/(dashboard)/context-vault/page.tsx`) uses a single unified "Add knowledge" card with a 4-tab switcher: Upload / Paste / URL / Fact (the `addTabs` array, each with a `hint` shown as the card subtitle). The "Company facts" card is NOT a separate card — the Fact tab renders the curated company-fact form (companyFact textarea + scope/project + Save). State is `addMode: AddMode = "upload"|"paste"|"url"|"fact"`, and the document logic derives `const ingestMode: IngestMode = addMode === "fact" ? "upload" : addMode;`.

The Context Vault sidebar nav item uses the Phosphor `Vault` icon (NOT `Brain`, which is reserved for Memories). The page header pill also uses `Vault`.

## Dashboard Tab Switchers (AnimatedTabs)

All tab/segmented-control UI in the dashboard uses the shared `AnimatedTabs` component at `apps/dashboard/src/components/ui/animated-tabs.tsx`. It provides a sliding accent-colored pill indicator that smoothly animates between active tabs via absolutely-positioned div + transition-all. Do not implement ad-hoc tab styling with plain buttons; always use AnimatedTabs for consistency.

Usage: `<AnimatedTabs<T> value={value} onChange={setValue} tabs={[{value, label, icon?}]} size="md|sm" align="start|center" ariaLabel="..." capitalize? />`

Current consumers: MCP OAuth client picker and API-key agent picker, Memory Graph view-mode (full/focused), Context Vault search-mode (hybrid/documents/memories), Workspaces section (team/workspaces).

## Dashboard MCP Setup Pages

The dashboard MCP section is OAuth-first. `/mcp` is a landing page with a primary "Connect with OAuth" card (Recommended) and a secondary "Use an API key" card (Advanced), plus an OAuth vs API key comparison. `/mcp/oauth` has per-client OAuth setup for Claude.ai/Desktop, ChatGPT, Claude Code, Codex CLI, Cursor, VS Code, and OpenCode (no API key, sign-in via the client's own login flow), plus OAuth auto-configure prompts and agent instructions. `/mcp/api-key` keeps the API-key configs and prompts for CI/servers/scripts and clients without OAuth. Client data and prompt generators live in `apps/dashboard/src/lib/mcp-config.tsx` (`oauthClients`, `getOAuthAutoConfigPrompt`, and the API-key `agents`). The old `/mcp/claude` and `/mcp/cli` URLs redirect via `next.config.ts`.

The `/mcp` landing also has an "Active connections" manager (`components/mcp-connections.tsx`) backed by `GET/DELETE /api/mcp-connections?workspaceId=` (`apps/api/src/routes/mcp-connections.ts`, session auth). It lists OAuth consents bound to the workspace (`oauth_consent.reference_id`) with the client, member, connected time, and last activity (newest refresh token). Owners and admins see and disconnect everyone's connections; other members only their own. Disconnecting deletes the consent and its refresh tokens; outstanding access tokens then fail the API consent check immediately.
