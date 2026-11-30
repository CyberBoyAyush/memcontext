"use client";

import { Check, Minus, X } from "lucide-react";
import { useInView } from "@/lib/use-in-view";
import { SectionHeading } from "./section-badge";
import { APPS, AppMarkIcon, type PluginApp } from "./plugin-apps";

const TOTAL_QUESTIONS = 6;

type Mode = "plugin" | "mcp" | "none";

interface EvalRow {
  mode: Mode;
  score: number;
}

interface EvalResult {
  app: PluginApp;
  rows: EvalRow[];
}

const MODE_LABEL: Record<Mode, string> = {
  plugin: "With plugin",
  mcp: "MCP only",
  none: "No memory",
};

const EVALS: EvalResult[] = [
  {
    app: APPS.claudeCode,
    rows: [
      { mode: "plugin", score: 6 },
      { mode: "mcp", score: 4 },
      { mode: "none", score: 2 },
    ],
  },
  {
    app: APPS.codex,
    rows: [
      { mode: "plugin", score: 6 },
      { mode: "mcp", score: 2 },
    ],
  },
];

interface FlowStep {
  label: string;
  state: "ok" | "maybe" | "miss";
}

const MCP_FLOW: FlowStep[] = [
  { label: "You ask: “continue the auth refactor”", state: "ok" },
  { label: "Model decides whether to call search_memory", state: "maybe" },
  { label: "Often skips it and answers without your context", state: "miss" },
];

const PLUGIN_FLOW: FlowStep[] = [
  { label: "Session-start hook loads preferences, decisions and handoff", state: "ok" },
  { label: "Prompt hook injects relevant memories before the model runs", state: "ok" },
  { label: "First token already knows your project", state: "ok" },
];

function FlowIcon({ state }: { state: FlowStep["state"] }) {
  if (state === "ok") {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
        <Check className="h-3 w-3" aria-hidden />
      </span>
    );
  }
  if (state === "maybe") {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-warning-bg text-warning">
        <Minus className="h-3 w-3" aria-hidden />
      </span>
    );
  }
  return (
    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-foreground-subtle">
      <X className="h-3 w-3" aria-hidden />
    </span>
  );
}

function FlowCard({
  title,
  kicker,
  steps,
  highlight,
}: {
  title: string;
  kicker: string;
  steps: FlowStep[];
  highlight?: boolean;
}) {
  return (
    <div
      className={`relative rounded-2xl border p-6 sm:p-7 ${
        highlight
          ? "border-accent/30 bg-accent/[0.04]"
          : "border-white/[0.08] bg-surface/40"
      }`}
    >
      {highlight && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-8 top-0 h-px"
          style={{
            background:
              "linear-gradient(90deg, transparent, rgba(232,97,60,0.8), transparent)",
          }}
        />
      )}
      <p
        className={`font-mono text-[11px] uppercase tracking-[0.16em] ${
          highlight ? "text-accent" : "text-foreground-subtle"
        }`}
      >
        {kicker}
      </p>
      <h3 className="mt-2 font-display text-xl font-semibold tracking-tight">
        {title}
      </h3>
      <div className="relative mt-6">
      <div
        aria-hidden
        className={`absolute left-[9.5px] top-3 bottom-3 w-px ${
          highlight ? "bg-accent/25" : "bg-white/[0.08]"
        }`}
      />
      <ol className="relative space-y-4">
        {steps.map((step) => (
          <li key={step.label} className="relative flex items-start gap-3">
            <FlowIcon state={step.state} />
            <span
              className={`text-sm leading-snug ${
                step.state === "miss"
                  ? "text-foreground-subtle line-through decoration-white/20"
                  : "text-foreground-muted"
              }`}
            >
              {step.label}
            </span>
          </li>
        ))}
      </ol>
      </div>
    </div>
  );
}

function ScoreBar({
  row,
  animate,
  baseDelay,
}: {
  row: EvalRow;
  animate: boolean;
  baseDelay: number;
}) {
  const isPlugin = row.mode === "plugin";
  return (
    <div className="grid grid-cols-[88px_1fr_auto] sm:grid-cols-[104px_1fr_auto] items-center gap-3">
      <span
        className={`text-xs sm:text-sm ${
          isPlugin ? "font-medium text-foreground" : "text-foreground-muted"
        }`}
      >
        {MODE_LABEL[row.mode]}
      </span>
      <div
        className="grid grid-cols-6 gap-1"
        role="img"
        aria-label={`${MODE_LABEL[row.mode]}: ${row.score} of ${TOTAL_QUESTIONS} answered correctly`}
      >
        {Array.from({ length: TOTAL_QUESTIONS }, (_, i) => (
          <span
            key={i}
            className="relative h-2.5 sm:h-3 rounded-[3px] bg-white/[0.05] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]"
          >
            {i < row.score && animate && (
              <span
                className="animate-scale-in absolute inset-0 rounded-[3px] opacity-0"
                style={{
                  animationDelay: `${baseDelay + i * 70}ms`,
                  background: isPlugin
                    ? "linear-gradient(180deg, #F07650 0%, #D45632 100%)"
                    : "rgba(255,255,255,0.34)",
                  boxShadow: isPlugin
                    ? "0 0 12px rgba(232,97,60,0.45), inset 0 1px 0 rgba(255,255,255,0.3)"
                    : "inset 0 1px 0 rgba(255,255,255,0.15)",
                }}
              />
            )}
          </span>
        ))}
      </div>
      <span
        className={`w-9 text-right font-mono text-xs sm:text-sm tabular-nums ${
          isPlugin ? "text-accent font-semibold" : "text-foreground-subtle"
        }`}
      >
        {row.score}/{TOTAL_QUESTIONS}
      </span>
    </div>
  );
}

export function PluginsComparison() {
  const { ref, isInView } = useInView<HTMLDivElement>({
    threshold: 0.3,
    triggerOnce: true,
  });

  return (
    <section className="py-20 sm:py-28 px-4 sm:px-6">
      <div className="mx-auto max-w-6xl px-0 sm:px-6">
        <SectionHeading
          badge="Plugin vs MCP only"
          title={
            <>
              MCP waits to be asked.
              <br className="hidden sm:block" />{" "}
              <span className="text-foreground-muted">Plugins don&apos;t.</span>
            </>
          }
          description="With MCP alone, the model has to decide to search memory — and it often doesn't. Plugins use each app's lifecycle hooks to load memory before the first token."
        />

        <div className="grid gap-5 lg:grid-cols-[1fr_1fr_1.15fr] lg:gap-6">
          <FlowCard kicker="MCP only" title="Memory is optional" steps={MCP_FLOW} />
          <FlowCard
            kicker="With the plugin"
            title="Memory is guaranteed"
            steps={PLUGIN_FLOW}
            highlight
          />

          <div
            ref={ref}
            className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-surface/60 p-6 sm:p-7"
          >
            <div
              aria-hidden
              className="pointer-events-none absolute -bottom-20 -right-20 h-56 w-56 rounded-full blur-3xl"
              style={{ background: "rgba(169,67,42,0.18)" }}
            />
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-foreground-subtle">
              Our eval
            </p>
            <h3 className="mt-2 font-display text-xl font-semibold tracking-tight">
              Memory questions answered
            </h3>

            <div className="relative mt-6 space-y-6">
              {EVALS.map((result, groupIndex) => (
                <div key={result.app.name}>
                  <div className="mb-3 flex items-center gap-2">
                    <AppMarkIcon
                      mark={result.app.mark}
                      name={result.app.name}
                      size={16}
                    />
                    <span className="text-sm font-medium text-foreground">
                      {result.app.name}
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {result.rows.map((row, rowIndex) => (
                      <ScoreBar
                        key={row.mode}
                        row={row}
                        animate={isInView}
                        baseDelay={groupIndex * 500 + rowIndex * 160}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <p className="relative mt-6 border-t border-white/[0.06] pt-4 text-xs leading-relaxed text-foreground-subtle">
              MemContext internal eval: the same 6 memory questions for each
              agent, scored by correct answers.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
