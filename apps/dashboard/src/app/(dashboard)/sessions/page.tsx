"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowsClockwise,
  CaretLeft,
  CaretRight,
  ChatsCircle,
  Check,
  Copy,
  FolderOpen,
  ShieldCheck,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import type { IngestSession } from "@memcontext/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ThemedSelect } from "@/components/ui/themed-select";
import { Tooltip } from "@/components/ui/tooltip";
import { SessionClientLogo } from "@/components/sessions/session-client";
import { SessionStatusPill } from "@/components/sessions/session-status-pill";
import { SessionDetailPanel } from "@/components/sessions/session-detail-panel";
import { sessionsQueryOptions } from "@/lib/queries/sessions";
import { getSessionClient, shortSessionKey } from "@/lib/session-clients";
import { PLUGIN_INSTALL_COMMAND } from "@/lib/plugins-config";
import { cn, formatDateTime, formatRelativeTime } from "@/lib/utils";
import { useToast } from "@/providers/toast-provider";
import { useWorkspace } from "@/providers/workspace-provider";

const DEFAULT_PAGE_SIZE = 25;
const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

const ROW_GRID =
  "grid grid-cols-[minmax(190px,1.5fr)_minmax(130px,1fr)_130px_150px_96px_80px_116px_32px] items-center";

const HEADERS = [
  "App",
  "Project",
  "Session",
  "Last synced",
  "Memories",
  "Chunks",
  "Status",
];

const pillBase =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent/40";
const pillActive = "border-accent bg-accent/10 text-accent";
const pillInactive =
  "border-border bg-surface text-foreground-muted hover:border-border-hover hover:text-foreground";

function AppFilter({
  clients,
  value,
  onChange,
}: {
  clients: string[];
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  if (clients.length === 0) return null;
  return (
    <div
      role="radiogroup"
      aria-label="Filter by app"
      className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-0.5"
    >
      <button
        type="button"
        role="radio"
        aria-checked={value === null}
        onClick={() => onChange(null)}
        className={cn(pillBase, value === null ? pillActive : pillInactive)}
      >
        All apps
      </button>
      {clients.map((client) => {
        const active = value === client;
        return (
          <button
            key={client}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(active ? null : client)}
            className={cn(pillBase, "pl-1.5", active ? pillActive : pillInactive)}
          >
            <SessionClientLogo
              client={client}
              size="xs"
              className="rounded-full bg-surface-elevated h-5 w-5 [&_svg]:h-3 [&_svg]:w-3"
            />
            {getSessionClient(client).name}
          </button>
        );
      })}
    </div>
  );
}

function ListSkeleton({ rows }: { rows: number }) {
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto scrollbar-hide">
        <div className="min-w-[980px]">
          <div className={cn(ROW_GRID, "h-11 border-b border-border bg-surface-elevated px-4 gap-4")}>
            {HEADERS.map((h) => (
              <span key={h} className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
                {h}
              </span>
            ))}
          </div>
          {Array.from({ length: Math.min(rows, 10) }).map((_, i) => (
            <div
              key={i}
              className={cn(ROW_GRID, "h-14 gap-4 border-b border-border px-4 last:border-b-0 animate-pulse")}
              style={{ animationDelay: `${i * 60}ms` }}
            >
              <div className="flex items-center gap-2.5">
                <div className="h-7 w-7 rounded-lg bg-surface-elevated" />
                <div className="h-3.5 w-24 rounded bg-surface-elevated" />
              </div>
              <div className="h-3.5 w-20 rounded bg-surface-elevated" />
              <div className="h-3.5 w-20 rounded bg-surface-elevated" />
              <div className="h-3.5 w-24 rounded bg-surface-elevated" />
              <div className="h-3.5 w-8 rounded bg-surface-elevated" />
              <div className="h-3.5 w-8 rounded bg-surface-elevated" />
              <div className="h-5 w-20 rounded-full bg-surface-elevated" />
              <div />
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

function InstallCommand() {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(PLUGIN_INSTALL_COMMAND);
      setCopied(true);
      toast.success("Command copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Failed to copy");
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={`Copy ${PLUGIN_INSTALL_COMMAND}`}
      className="group inline-flex w-full max-w-sm items-center gap-3 rounded-xl border border-border bg-background px-4 py-2.5 text-left transition-colors hover:border-border-hover cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
    >
      <span className="font-mono text-xs text-foreground-subtle">$</span>
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
        {PLUGIN_INSTALL_COMMAND}
      </code>
      {copied ? (
        <Check className="h-3.5 w-3.5 shrink-0 text-success" weight="bold" />
      ) : (
        <Copy className="h-3.5 w-3.5 shrink-0 text-foreground-subtle transition-colors group-hover:text-foreground" />
      )}
    </button>
  );
}

const EMPTY_STATE_CLIENTS = ["claude-code", "codex", "cursor", "gemini-cli", "opencode"];

function EmptyState() {
  return (
    <Card className="flex-1">
      <CardContent className="flex flex-col items-center px-6 py-16 text-center">
        <div className="mb-6 flex items-center" aria-hidden>
          {EMPTY_STATE_CLIENTS.map((client, i) => (
            <span
              key={client}
              className="-ml-2 first:ml-0 rounded-full ring-4 ring-surface motion-safe:animate-fade-in-up"
              style={{ animationDelay: `${i * 70}ms`, animationFillMode: "both" }}
            >
              <SessionClientLogo
                client={client}
                size="md"
                className="rounded-full bg-surface-elevated"
              />
            </span>
          ))}
        </div>
        <h3 className="text-xl font-semibold">No synced sessions yet</h3>
        <p className="mt-2 max-w-md text-sm text-foreground-muted">
          Install the MemContext plugin in your coding agents. Each chat they
          sync shows up here with the memories learned from it.
        </p>
        <div className="mt-6 flex w-full flex-col items-center gap-3">
          <InstallCommand />
          <Link
            href="/plugins"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-accent underline-offset-4 hover:underline"
          >
            Install plugins
            <ArrowRight className="h-3.5 w-3.5" weight="bold" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

function SessionRow({
  session,
  selected,
  onOpen,
  onFilterProject,
}: {
  session: IngestSession;
  selected: boolean;
  onOpen: () => void;
  onFilterProject: (project: string) => void;
}) {
  const client = getSessionClient(session.client);
  const started = formatDateTime(session.firstSeenAt);
  const last = formatDateTime(session.lastSeenAt);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      aria-label={`Open ${client.name} session ${session.sessionKey}`}
      className={cn(
        ROW_GRID,
        "group h-14 gap-4 border-b border-border px-4 last:border-b-0 cursor-pointer transition-colors hover:bg-surface/50 outline-none focus-visible:bg-surface/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40",
        selected && "bg-surface/60",
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <SessionClientLogo client={session.client} />
        <span
          className={cn(
            "truncate text-sm font-medium",
            !session.client && "text-foreground-muted",
          )}
        >
          {client.name}
        </span>
      </div>

      <div className="min-w-0">
        {session.project ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onFilterProject(session.project as string);
            }}
            title={`Show only ${session.project}`}
            className="inline-flex max-w-full items-center gap-1.5 rounded-md px-1 -mx-1 py-0.5 text-sm text-foreground-muted transition-colors hover:bg-surface-elevated hover:text-foreground cursor-pointer"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-foreground-subtle" />
            <span className="truncate">{session.project}</span>
          </button>
        ) : (
          <span className="text-sm text-foreground-subtle">No project</span>
        )}
      </div>

      <code
        className="truncate font-mono text-xs text-foreground-muted"
        title={session.sessionKey}
      >
        {shortSessionKey(session.sessionKey)}
      </code>

      <div className="min-w-0 leading-tight">
        <Tooltip content={`${last.date}, ${last.time}`}>
          <span className="block text-sm text-foreground">
            {formatRelativeTime(session.lastSeenAt)}
          </span>
        </Tooltip>
        <span className="block truncate text-[11px] text-foreground-subtle">
          Started {started.date === last.date ? started.time : started.date}
        </span>
      </div>

      <span
        className={cn(
          "text-sm tabular-nums",
          session.memoryCount > 0 ? "font-semibold text-foreground" : "text-foreground-subtle",
        )}
      >
        {session.memoryCount}
      </span>

      <span className="text-sm tabular-nums text-foreground-muted">
        {session.chunksQueued}
      </span>

      <div>
        <SessionStatusPill status={session.status} />
      </div>

      <CaretRight
        className="h-3.5 w-3.5 justify-self-center text-foreground-subtle transition-all group-hover:translate-x-0.5 group-hover:text-foreground-muted"
        weight="bold"
      />
    </div>
  );
}

function SessionsPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();

  const openSessionId = searchParams.get("id");
  const scope = searchParams.get("scope") ?? undefined;

  const [client, setClient] = useState<string | null>(null);
  const [project, setProject] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const offset = page * pageSize;

  const { data, isLoading, error, isFetching } = useQuery(
    sessionsQueryOptions({
      workspaceId: activeWorkspaceId,
      scope,
      client: client ?? undefined,
      project: project ?? undefined,
      limit: pageSize,
      offset,
    }),
  );

  function setOpenSession(id: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (id) params.set("id", id);
    else params.delete("id");
    const query = params.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
  }

  function handleClientChange(next: string | null) {
    setClient(next);
    setPage(0);
  }

  function handleProjectChange(next: string | null) {
    setProject(next);
    setPage(0);
  }

  function handlePageSizeChange(value: string) {
    const next = Number(value);
    if (!PAGE_SIZE_OPTIONS.includes(next as (typeof PAGE_SIZE_OPTIONS)[number])) return;
    setPageSize(next);
    setPage(0);
  }

  const sessions = data?.sessions ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / pageSize);
  const hasMore = offset + pageSize < total;
  const hasFilters = client !== null || project !== null;
  const showingFrom = total > 0 ? offset + 1 : 0;
  const showingTo = Math.min(offset + pageSize, total);
  const selectedRow = sessions.find((s) => s.id === openSessionId);
  const isEmpty = !isLoading && !error && total === 0 && !hasFilters;

  return (
    <div className="flex h-full flex-col animate-fade-in">
      <header className="flex shrink-0 flex-col gap-4 px-1 pt-1 pb-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3 sm:items-center">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/10">
            <ChatsCircle className="h-5 w-5 text-accent" weight="duotone" />
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <h1 className="text-xl font-bold tracking-tight">Sessions</h1>
              {typeof data?.total === "number" && (
                <span className="text-sm font-medium tabular-nums text-foreground-muted">
                  ({data.total})
                </span>
              )}
            </div>
            <p className="mt-0.5 text-sm text-foreground-muted">
              Chats your plugins synced. Only sync details are kept, never the
              conversation text.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Tooltip content="Conversation text is deleted right after memories are extracted.">
            <span className="hidden md:inline-flex h-10 items-center gap-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-4 w-4" weight="duotone" />
              No chat text stored
            </span>
          </Tooltip>
          <Tooltip content={isFetching ? "Refreshing…" : "Refresh sessions"}>
            <Button
              variant="outline"
              size="icon"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["ingest-sessions"] })}
              disabled={isFetching}
              aria-label={isFetching ? "Refreshing sessions" : "Refresh sessions"}
              className="h-10 w-10 shrink-0 cursor-pointer"
            >
              <ArrowsClockwise
                className={cn("h-4 w-4", isFetching && "animate-spin")}
                weight="bold"
              />
            </Button>
          </Tooltip>
        </div>
      </header>

      {!isEmpty && (data?.clients.length || project) ? (
        <div className="mb-4 flex shrink-0 flex-col gap-2 px-1 sm:flex-row sm:items-center">
          <AppFilter
            clients={data?.clients ?? []}
            value={client}
            onChange={handleClientChange}
          />
          {project && (
            <span className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-full border border-accent bg-accent/10 pl-3 pr-1 text-xs font-medium text-accent sm:ml-auto sm:self-auto">
              <FolderOpen className="h-3.5 w-3.5" />
              <span className="max-w-[180px] truncate">{project}</span>
              <button
                type="button"
                onClick={() => handleProjectChange(null)}
                aria-label="Clear project filter"
                className="flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-accent/15 cursor-pointer"
              >
                <X className="h-3 w-3" weight="bold" />
              </button>
            </span>
          )}
        </div>
      ) : null}

      {isLoading || !activeWorkspaceId ? (
        <ListSkeleton rows={pageSize} />
      ) : error ? (
        <Card className="flex-1">
          <CardContent className="p-8 text-center">
            <WarningCircle className="mx-auto mb-3 h-10 w-10 text-error" weight="duotone" />
            <div className="mb-2 text-error">Failed to load sessions</div>
            <p className="mb-4 text-sm text-foreground-muted">Please try again later.</p>
            <Button
              variant="outline"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["ingest-sessions"] })}
              className="cursor-pointer hover:translate-y-0 hover:shadow-none"
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : isEmpty ? (
        <EmptyState />
      ) : sessions.length === 0 ? (
        <Card className="flex-1">
          <CardContent className="p-16 text-center">
            <ChatsCircle className="mx-auto mb-4 h-14 w-14 text-foreground-subtle opacity-50" />
            <h3 className="mb-2 text-xl font-semibold">No sessions match these filters</h3>
            <p className="mx-auto mb-5 max-w-sm text-foreground-muted">
              Try another app or clear the project filter.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setClient(null);
                setProject(null);
                setPage(0);
              }}
              className="cursor-pointer hover:translate-y-0 hover:shadow-none"
            >
              Reset filters
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          <Card className="overflow-hidden">
            <div className="overflow-x-auto scrollbar-hide">
              <div className="min-w-[980px]" role="list" aria-label="Synced sessions">
                <div
                  className={cn(
                    ROW_GRID,
                    "sticky top-0 z-10 h-11 gap-4 border-b border-border bg-surface-elevated px-4",
                  )}
                >
                  {HEADERS.map((h) => (
                    <span
                      key={h}
                      className="text-xs font-semibold uppercase tracking-wider text-foreground-muted"
                    >
                      {h}
                    </span>
                  ))}
                  <span className="sr-only">Open</span>
                </div>
                {sessions.map((session) => (
                  <div role="listitem" key={session.id}>
                    <SessionRow
                      session={session}
                      selected={session.id === openSessionId}
                      onOpen={() => setOpenSession(session.id)}
                      onFilterProject={handleProjectChange}
                    />
                  </div>
                ))}
              </div>
            </div>
          </Card>

          {total > 0 && (
            <div className="flex flex-col items-center justify-between gap-4 px-1 sm:flex-row">
              <div className="order-2 flex items-center gap-3 sm:order-1">
                <p className="text-sm text-foreground-muted">
                  Showing <span className="font-medium text-foreground">{showingFrom}</span>
                  {" to "}
                  <span className="font-medium text-foreground">{showingTo}</span>
                  {" of "}
                  <span className="font-medium text-foreground">{total}</span>
                </p>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-foreground-subtle">Rows</span>
                  <ThemedSelect
                    value={String(pageSize)}
                    options={PAGE_SIZE_OPTIONS.map((value) => ({
                      value: String(value),
                      label: String(value),
                    }))}
                    onChange={handlePageSizeChange}
                    disabled={isFetching}
                    align="left"
                    className="w-20"
                    buttonClassName="h-8"
                  />
                </div>
              </div>

              <div className="order-1 flex items-center gap-1.5 sm:order-2">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={page === 0 || isFetching}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 text-sm font-medium transition-colors cursor-pointer",
                    page === 0 || isFetching
                      ? "opacity-50 !cursor-not-allowed"
                      : "hover:border-border-hover hover:bg-surface-hover",
                  )}
                >
                  <CaretLeft className="h-4 w-4" weight="bold" />
                  <span className="hidden sm:inline">Previous</span>
                </button>

                <div className="flex items-center gap-1 rounded-lg border border-border bg-surface-elevated p-1">
                  {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
                    let pageNum: number;
                    if (totalPages <= 5 || page < 3) pageNum = i;
                    else if (page > totalPages - 4) pageNum = totalPages - 5 + i;
                    else pageNum = page - 2 + i;

                    return (
                      <button
                        type="button"
                        key={pageNum}
                        onClick={() => setPage(pageNum)}
                        disabled={isFetching}
                        aria-current={page === pageNum ? "page" : undefined}
                        className={cn(
                          "h-8 w-8 rounded-md text-sm font-medium transition-colors cursor-pointer",
                          page === pageNum
                            ? "bg-accent text-white"
                            : "text-foreground-muted hover:bg-surface hover:text-foreground",
                          isFetching && "opacity-50 !cursor-not-allowed",
                        )}
                      >
                        {pageNum + 1}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => setPage((p) => p + 1)}
                  disabled={!hasMore || isFetching}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 text-sm font-medium transition-colors cursor-pointer",
                    !hasMore || isFetching
                      ? "opacity-50 !cursor-not-allowed"
                      : "hover:border-border-hover hover:bg-surface-hover",
                  )}
                >
                  <span className="hidden sm:inline">Next</span>
                  <CaretRight className="h-4 w-4" weight="bold" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {openSessionId && (
        <SessionDetailPanel
          key={openSessionId}
          sessionId={openSessionId}
          workspaceId={activeWorkspaceId}
          scope={scope}
          initialSession={selectedRow}
          onClose={() => setOpenSession(null)}
        />
      )}
    </div>
  );
}

export default function SessionsPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={10} />}>
      <SessionsPageContent />
    </Suspense>
  );
}
