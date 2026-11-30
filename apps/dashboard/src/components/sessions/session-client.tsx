"use client";

import { getSessionClient } from "@/lib/session-clients";
import { cn } from "@/lib/utils";

const sizes = {
  xs: "h-4 w-4 rounded [&_svg]:h-3 [&_svg]:w-3 text-[7px]",
  sm: "h-7 w-7 rounded-lg [&_svg]:h-4 [&_svg]:w-4 text-[9px]",
  md: "h-9 w-9 rounded-xl [&_svg]:h-5 [&_svg]:w-5 text-[10px]",
} as const;

export function SessionClientLogo({
  client,
  size = "sm",
  className,
}: {
  client: string | null;
  size?: keyof typeof sizes;
  className?: string;
}) {
  const info = getSessionClient(client);
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden",
        size !== "xs" && "border border-border bg-surface-elevated",
        sizes[size],
        className,
      )}
    >
      {info.logo ?? (
        <span className="font-bold uppercase tracking-tight text-foreground-muted">
          {info.monogram}
        </span>
      )}
    </span>
  );
}
