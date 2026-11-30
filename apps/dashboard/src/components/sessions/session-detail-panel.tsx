"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Brain,
  Calendar,
  Check,
  CheckCircle,
  Copy,
  FolderOpen,
  Globe,
  Hash,
  ShieldCheck,
  Stack,
  WarningCircle,
  X,
  XCircle,
} from "@phosphor-icons/react";
import type { IngestSession } from "@memcontext/types";
import { ApiError } from "@/lib/api";
import { sessionDetailQueryOptions } from "@/lib/queries/sessions";
import { getSessionClient } from "@/lib/session-clients";
import { cn, formatDateTime, formatRelativeTime } from "@/lib/utils";
import { useToast } from "@/providers/toast-provider";
import { SessionClientLogo } from "./session-client";
import { SessionStatusPill } from "./session-status-pill";

const categoryTone: Record<string, string> = {
  preference: "bg-accent/10 text-accent",
  fact: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  decision: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  context: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
};

export function memoriesForSessionHref(sessionId: string, scope?: string) {
  const params = new URLSearchParams({ session: sessionId });
  if (scope) params.set("scope", scope);
  return `/memories?${params.toString()}`;
}

function SectionLabel({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-foreground-muted [&_svg]:h-3.5 [&_svg]:w-3.5">
      {icon}
      {children}
    </div>
  );
}

function CopySessionKey({ value }: { value: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("Session id copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Failed to copy");
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label="Copy session id"
      className="group flex w-full min-w-0 items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-left transition-colors hover:border-border-hover hover:bg-surface-elevated cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
    >
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
        {value}
      </code>
      {copied ? (
        <Check className="h-3.5 w-3.5 shrink-0 text-success" weight="bold" />
      ) : (
        <Copy className="h-3.5 w-3.5 shrink-0 text-foreground-subtle transition-colors group-hover:text-foreground" />
      )}
    </button>
  );
}

function ChunkStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "blue" | "muted";
}) {
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2.5">
      <div
        className={cn(
          "text-lg font-semibold tabular-nums leading-none",
          tone === "blue" && value > 0 && "text-blue-600 dark:text-blue-400",
          tone === "muted" && "text-foreground-muted",
        )}
      >
        {value}
      </div>
      <div className="mt-1.5 text-[11px] text-foreground-muted">{label}</div>
    </div>
  );
}

const JOB_SEGMENTS: Array<{
  key: keyof IngestSession["jobs"];
  label: string;
  color: string;
}> = [
  { key: "completed", label: "Completed", color: "bg-emerald-500" },
  { key: "processing", label: "Processing", color: "bg-amber-500" },
  { key: "pending", label: "Pending", color: "bg-foreground-subtle/50" },
  { key: "failed", label: "Failed", color: "bg-red-500" },
];

function JobBreakdown({ jobs }: { jobs: IngestSession["jobs"] }) {
  const total = jobs.completed + jobs.processing + jobs.pending + jobs.failed;
  if (total === 0) {
    return (
      <p className="text-xs text-foreground-subtle">No extraction jobs yet.</p>
    );
  }
  return (
    <div className="space-y-2.5">
      <div
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated"
        role="img"
        aria-label={JOB_SEGMENTS.map((s) => `${jobs[s.key]} ${s.label.toLowerCase()}`).join(", ")}
      >
        {JOB_SEGMENTS.map((segment) =>
          jobs[segment.key] > 0 ? (
            <span
              key={segment.key}
              className={cn(
                "h-full transition-all duration-500",
                segment.color,
                segment.key === "processing" && "motion-safe:animate-pulse",
              )}
              style={{ width: `${(jobs[segment.key] / total) * 100}%` }}
            />
          ) : null,
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {JOB_SEGMENTS.map((segment) => (
          <span
            key={segment.key}
            className={cn(
              "inline-flex items-center gap-1.5 text-[11px]",
              jobs[segment.key] > 0 ? "text-foreground-muted" : "text-foreground-subtle/70",
            )}
          >
            <span className={cn("h-1.5 w-1.5 rounded-full", segment.color)} />
            <span className="tabular-nums font-medium text-foreground">
              {jobs[segment.key]}
            </span>
            {segment.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-5 w-24 rounded-full bg-surface-elevated" />
      <div className="grid grid-cols-2 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-2">
            <div className="h-3 w-16 rounded bg-surface-elevated" />
            <div className="h-4 w-28 rounded bg-surface-elevated" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-16 rounded-lg bg-surface-elevated" />
        ))}
      </div>
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-16 rounded-lg bg-surface-elevated" />
        ))}
      </div>
    </div>
  );
}

interface SessionDetailPanelProps {
  sessionId: string;
  workspaceId?: string;
  scope?: string;
  /** Row data from the list, shown instantly while the detail loads. */
  initialSession?: IngestSession;
  onClose: () => void;
}

export function SessionDetailPanel({
  sessionId,
  workspaceId,
  scope,
  initialSession,
  onClose,
}: SessionDetailPanelProps) {
  const [isClosing, setIsClosing] = useState(false);
  const { data, isLoading, error } = useQuery(
    sessionDetailQueryOptions({ id: sessionId, workspaceId, scope }),
  );

  const session = data?.session ?? initialSession;
  const memories = data?.memories ?? [];
  const client = getSessionClient(session?.client ?? null);
  const notFound = error instanceof ApiError && error.status === 404;

  function handleClose() {
    setIsClosing(true);
    setTimeout(onClose, 260);
  }

  return (
    <>
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/10 backdrop-blur-[2px]",
          isClosing ? "animate-backdrop-fade-out" : "animate-backdrop-fade-in",
        )}
        onClick={handleClose}
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Session details"
        onKeyDown={(event) => {
          if (event.key === "Escape") handleClose();
        }}
        className={cn(
          "fixed right-0 top-0 z-50 flex h-full w-full max-w-md flex-col border-l border-border bg-background shadow-2xl",
          isClosing ? "animate-panel-slide-out" : "animate-panel-slide-in",
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border p-4">
          <div className="flex min-w-0 items-center gap-3">
            <SessionClientLogo client={session?.client ?? null} size="md" />
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold">
                {session ? `${client.name} session` : "Session"}
              </h2>
              <p className="truncate text-[11px] text-foreground-subtle">
                {session
                  ? `Last synced ${formatRelativeTime(session.lastSeenAt)}`
                  : "Synced chat session"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            autoFocus
            aria-label="Close session details"
            className="rounded-md p-1.5 text-foreground-muted transition-colors hover:bg-surface hover:text-foreground cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-4 scrollbar-hide">
          {notFound ? (
            <div className="flex flex-col items-center py-16 text-center">
              <WarningCircle className="mb-3 h-10 w-10 text-foreground-subtle" weight="duotone" />
              <h3 className="text-sm font-semibold">Session not found</h3>
              <p className="mt-1 max-w-xs text-xs text-foreground-muted">
                It may belong to another workspace or scope, or it was removed.
              </p>
            </div>
          ) : !session ? (
            error ? (
              <div className="flex flex-col items-center py-16 text-center">
                <WarningCircle className="mb-3 h-10 w-10 text-error" weight="duotone" />
                <h3 className="text-sm font-semibold">Failed to load session</h3>
                <p className="mt-1 text-xs text-foreground-muted">Please try again later.</p>
              </div>
            ) : (
              <PanelSkeleton />
            )
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <SessionStatusPill status={session.status} />
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium",
                    session.finalReceived ? "text-foreground-muted" : "text-foreground-subtle",
                  )}
                >
                  {session.finalReceived ? (
                    <CheckCircle className="h-3 w-3 text-emerald-500" weight="fill" />
                  ) : (
                    <XCircle className="h-3 w-3" />
                  )}
                  {session.finalReceived ? "Session ended" : "Still open"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <SectionLabel icon={<FolderOpen />}>Project</SectionLabel>
                  {session.project ? (
                    <span className="block truncate text-sm">{session.project}</span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-sm text-foreground-subtle">
                      <Globe className="h-3.5 w-3.5" />
                      No project
                    </span>
                  )}
                </div>
                <div className="min-w-0 space-y-2">
                  <SectionLabel icon={<Hash />}>Session id</SectionLabel>
                  <CopySessionKey value={session.sessionKey} />
                </div>
                <div className="space-y-2">
                  <SectionLabel icon={<Calendar />}>First synced</SectionLabel>
                  <div className="text-sm">
                    <div>{formatDateTime(session.firstSeenAt).date}</div>
                    <div className="text-foreground-muted">
                      {formatDateTime(session.firstSeenAt).time}
                    </div>
                  </div>
                </div>
                <div className="space-y-2">
                  <SectionLabel icon={<Calendar />}>Last synced</SectionLabel>
                  <div className="text-sm">
                    <div>{formatDateTime(session.lastSeenAt).date}</div>
                    <div className="text-foreground-muted">
                      {formatDateTime(session.lastSeenAt).time}
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <SectionLabel icon={<Stack />}>Chunks</SectionLabel>
                <div className="grid grid-cols-3 gap-2">
                  <ChunkStat label="Sent" value={session.chunksQueued} />
                  <ChunkStat label="Skipped" value={session.chunksSkipped} tone="muted" />
                  <ChunkStat label="Held back" value={session.chunksDeferred} tone="blue" />
                </div>
                {session.chunksSkipped > 0 && (
                  <p className="text-[11px] text-foreground-subtle">
                    Skipped chunks were already synced before, so they were not processed again.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <SectionLabel icon={<Stack />}>Extraction jobs</SectionLabel>
                <JobBreakdown jobs={session.jobs} />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <SectionLabel icon={<Brain />}>
                    Memories learned
                    <span className="ml-0.5 tabular-nums text-foreground">
                      {data ? memories.length : session.memoryCount}
                    </span>
                  </SectionLabel>
                  {memories.length > 0 && (
                    <Link
                      href={memoriesForSessionHref(session.id, scope)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline underline-offset-4"
                    >
                      View in Memories
                      <ArrowRight className="h-3 w-3" weight="bold" />
                    </Link>
                  )}
                </div>

                {isLoading ? (
                  <div className="space-y-2 animate-pulse">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-16 rounded-lg border border-border bg-surface-elevated/40" />
                    ))}
                  </div>
                ) : memories.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center">
                    <p className="text-xs text-foreground-muted">
                      {session.status === "processing"
                        ? "Still extracting. New memories will show up here."
                        : "Nothing worth remembering came out of this session."}
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {memories.map((memory) => (
                      <li key={memory.id}>
                        <Link
                          href={memoriesForSessionHref(session.id, scope)}
                          className="group block rounded-lg border border-border bg-surface px-3 py-2.5 transition-colors hover:border-border-hover hover:bg-surface-elevated outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                        >
                          <p className="line-clamp-3 text-sm leading-relaxed text-foreground">
                            {memory.content}
                          </p>
                          <div className="mt-2 flex items-center gap-2 text-[11px] text-foreground-subtle">
                            {memory.category && (
                              <span
                                className={cn(
                                  "rounded px-1.5 py-0.5 font-medium capitalize",
                                  categoryTone[memory.category] ??
                                    "bg-surface-elevated text-foreground-muted",
                                )}
                              >
                                {memory.category}
                              </span>
                            )}
                            <span>{formatRelativeTime(memory.createdAt)}</span>
                            {memory.version > 1 && <span>· v{memory.version}</span>}
                            <ArrowRight
                              className="ml-auto h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100"
                              weight="bold"
                            />
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-start gap-2.5 border-t border-border bg-surface/60 px-4 py-3">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" weight="duotone" />
          <p className="text-[11px] leading-relaxed text-foreground-muted">
            Only sync details are kept. The conversation text was deleted right
            after memories were extracted.
          </p>
        </div>
      </aside>
    </>
  );
}
