"use client";

import type { IngestSessionStatus } from "@memcontext/types";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const STATUS_CONFIG: Record<
  IngestSessionStatus,
  { label: string; pill: string; dot: string; hint: string }
> = {
  processing: {
    label: "Processing",
    pill: "bg-amber-500/10 text-amber-500 dark:text-amber-400 border-amber-500/20",
    dot: "bg-amber-500",
    hint: "Memories are still being extracted from this session.",
  },
  synced: {
    label: "Synced",
    pill: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
    dot: "bg-emerald-500",
    hint: "Every chunk sent so far has been processed.",
  },
  deferred: {
    label: "Held back",
    pill: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
    dot: "bg-blue-500",
    hint: "Some chunks were held back (per-request cap or plan limit); the plugin resends them later.",
  },
  failed: {
    label: "Failed",
    pill: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20",
    dot: "bg-red-500",
    hint: "Extraction failed for at least one chunk of this session.",
  },
};

export function SessionStatusPill({
  status,
  className,
}: {
  status: IngestSessionStatus;
  className?: string;
}) {
  const config = STATUS_CONFIG[status];
  return (
    <Tooltip content={<span className="block max-w-[240px]">{config.hint}</span>}>
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
          config.pill,
          className,
        )}
      >
        <span className="relative flex h-1.5 w-1.5">
          {status === "processing" && (
            <span
              className={cn(
                "absolute inline-flex h-full w-full rounded-full opacity-75 motion-safe:animate-ping",
                config.dot,
              )}
            />
          )}
          <span
            className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", config.dot)}
          />
        </span>
        {config.label}
      </span>
    </Tooltip>
  );
}
