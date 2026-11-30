import type { ReactNode } from "react";
import { SectionHeading } from "./section-badge";

interface Step {
  title: string;
  description: string;
  artifact: ReactNode;
}

const STEPS: Step[] = [
  {
    title: "Run the installer",
    description:
      "It finds every AI app on your machine, lets you pick which ones, and adds the right plugin, extension or MCP config to each.",
    artifact: (
      <>
        <span className="text-accent">$</span> npx memcontext-plugin install
      </>
    ),
  },
  {
    title: "Sign in once in the browser",
    description:
      "One OAuth sign-in at app.memcontext.in. Every plugin on the machine shares it — no API keys to paste.",
    artifact: (
      <>
        <span className="text-success">✓</span> signed in · shared by 6 apps
      </>
    ),
  },
  {
    title: "Start a new chat",
    description:
      "Memory loads automatically before the first token. Nothing to call, nothing to remember to ask for.",
    artifact: (
      <>
        <span className="text-accent">▸</span> loaded 14 memories · 1 handoff
      </>
    ),
  },
];

export function PluginsSteps() {
  return (
    <section id="how-it-works" className="py-20 sm:py-28 px-4 sm:px-6">
      <div className="mx-auto max-w-6xl px-0 sm:px-6">
        <SectionHeading
          badge="How it works"
          title="Three steps. Then it just remembers."
          description="No per-app setup, no prompts to copy. Install once and every agent you open already knows you."
        />

        <ol className="relative grid gap-5 md:grid-cols-3 md:gap-6">
          {STEPS.map((step, index) => (
            <li key={step.title} className="relative">
              {index < STEPS.length - 1 && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute -right-6 top-12 hidden h-px w-6 md:block"
                  style={{
                    background:
                      "repeating-linear-gradient(90deg, rgba(232,97,60,0.7) 0 4px, transparent 4px 7px)",
                  }}
                />
              )}
              <div className="relative flex h-full flex-col rounded-2xl border border-white/[0.08] bg-surface/50 p-6 sm:p-7 backdrop-blur-sm transition-colors hover:border-white/15">
                <div
                  aria-hidden
                  className="absolute inset-0 rounded-2xl bg-gradient-to-br from-white/[0.03] via-transparent to-transparent pointer-events-none"
                />
                <div className="relative mb-6 flex items-center gap-3">
                  <span
                    className="relative flex h-10 w-10 items-center justify-center rounded-xl font-mono text-sm font-semibold text-white"
                    style={{
                      background:
                        "linear-gradient(135deg, rgba(232,97,60,0.95) 0%, rgba(169,67,42,0.9) 100%)",
                      boxShadow:
                        "inset 0 1px 0 rgba(255,255,255,0.35), 0 0 0 4px var(--background), 0 8px 24px -6px rgba(232,97,60,0.55)",
                    }}
                  >
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-foreground-subtle">
                    Step {index + 1}
                  </span>
                </div>

                <h3 className="relative font-display text-xl font-semibold tracking-tight text-foreground">
                  {step.title}
                </h3>
                <p className="relative mt-2 flex-1 text-sm leading-relaxed text-foreground-muted">
                  {step.description}
                </p>

                <div className="relative mt-6 overflow-x-auto whitespace-nowrap rounded-lg border border-white/[0.06] bg-background/70 px-3 py-2.5 font-mono text-xs text-foreground/85">
                  {step.artifact}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
