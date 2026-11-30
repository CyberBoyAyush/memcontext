"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useInView } from "@/lib/use-in-view";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { AppMarkIcon, InstallCommand, MARQUEE_APPS } from "./plugins";
import { SectionBadge } from "./plugins/section-badge";

function LogoTrack({ hidden }: { hidden?: boolean }) {
  return (
    <ul
      aria-hidden={hidden || undefined}
      className="flex shrink-0 items-center gap-3 pr-3"
    >
      {MARQUEE_APPS.map((app) => (
        <li
          key={app.name}
          className="flex shrink-0 items-center gap-2.5 rounded-full border border-white/[0.07] bg-surface/70 py-2 pl-2.5 pr-4"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-surface-elevated">
            <AppMarkIcon mark={app.mark} name={app.name} size={15} />
          </span>
          <span className="whitespace-nowrap text-sm text-foreground/85">
            {app.name}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function PluginsSection() {
  const { ref, isInView } = useInView<HTMLDivElement>({ threshold: 0.1 });
  const prefersReducedMotion = useReducedMotion();
  const shouldAnimate = isInView && !prefersReducedMotion;

  return (
    <section id="plugins" className="py-20 sm:py-28 px-4 sm:px-6">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-surface/30">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(800px 280px at 50% 0%, rgba(169,67,42,0.22), transparent 70%)",
            }}
          />
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-grid opacity-50 [mask-image:radial-gradient(ellipse_at_50%_0%,black_10%,transparent_60%)]" />

          <div className="relative px-6 pt-12 pb-10 sm:px-12 sm:pt-16 text-center">
            <SectionBadge>Plugins</SectionBadge>
            <h2 className="mx-auto max-w-3xl text-3xl sm:text-4xl lg:text-5xl font-display font-bold tracking-tight leading-[1.1] text-balance">
              One memory for every AI coding agent.
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-base sm:text-lg text-foreground-muted text-balance">
              Memory loads before the first token in Claude Code, Codex,
              Cursor, Gemini CLI and 20+ more. Start in one app, pick up in
              another.
            </p>

            <div className="mt-8 flex justify-center">
              <InstallCommand />
            </div>

            <Link
              href="/plugins"
              className="group mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:text-accent/80 transition-colors"
            >
              See all plugins
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </div>

          <div
            ref={ref}
            className="relative border-t border-white/[0.06] py-5"
            role="region"
            aria-label="Supported apps"
          >
            <div aria-hidden className="pointer-events-none absolute left-0 top-0 bottom-0 z-10 w-16 sm:w-28 bg-linear-to-r from-background to-transparent" />
            <div aria-hidden className="pointer-events-none absolute right-0 top-0 bottom-0 z-10 w-16 sm:w-28 bg-linear-to-l from-background to-transparent" />
            <div
              className="flex w-max will-change-transform"
              style={{
                animation: shouldAnimate ? "marquee 40s linear infinite" : "none",
              }}
            >
              <LogoTrack />
              <LogoTrack hidden />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
