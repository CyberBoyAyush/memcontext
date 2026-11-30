"use client";

import Link from "next/link";
import { ArrowUpRight } from "@phosphor-icons/react";
import { getSessionClient } from "@/lib/session-clients";
import { cn } from "@/lib/utils";
import { SessionClientLogo } from "./session-client";

export function sessionHref(sessionId: string, scope?: string | null) {
  const params = new URLSearchParams({ id: sessionId });
  if (scope) params.set("scope", scope);
  return `/sessions?${params.toString()}`;
}

/** Links a memory to the synced session it was learned from. */
export function LearnedFromChip({
  sessionId,
  client,
  scope,
  className,
}: {
  sessionId: string;
  client: string | null;
  scope?: string | null;
  className?: string;
}) {
  const { name } = getSessionClient(client);
  return (
    <Link
      href={sessionHref(sessionId, scope)}
      onClick={(event) => event.stopPropagation()}
      title={`Open the ${name} session this memory was learned from`}
      className={cn(
        "group/chip inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-surface-elevated/60 px-1.5 py-0.5 text-[11px] text-foreground-muted transition-colors",
        "hover:border-accent/30 hover:bg-accent/5 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent/40",
        className,
      )}
    >
      <span className="text-foreground-subtle">Learned from</span>
      <SessionClientLogo client={client} size="xs" />
      <span className="truncate font-medium">{name}</span>
      <span className="text-foreground-subtle">session</span>
      <ArrowUpRight
        className="h-3 w-3 shrink-0 text-foreground-subtle transition-colors group-hover/chip:text-accent"
        weight="bold"
      />
    </Link>
  );
}

export function ViaClientLabel({ client }: { client: string }) {
  const { name } = getSessionClient(client);
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-foreground-subtle">
      via
      <SessionClientLogo client={client} size="xs" />
      {name}
    </span>
  );
}
