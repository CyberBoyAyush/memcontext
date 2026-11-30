"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { SectionHeading } from "./section-badge";
import { CopyButton } from "./copy-button";
import { InstallCommand } from "./install-command";
import { APPS, AppMarkIcon, type PluginApp } from "./plugin-apps";

type InstallStep =
  | { kind: "command"; caption?: string; value: string }
  | { kind: "path"; caption: string; trail: string[]; value: string }
  | { kind: "code"; caption: string; value: string; note?: string };

interface InstallTarget {
  id: string;
  label: string;
  app: PluginApp;
  steps: InstallStep[];
}

const TARGETS: InstallTarget[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    app: APPS.claudeCode,
    steps: [
      {
        kind: "command",
        caption: "Add the marketplace",
        value: "/plugin marketplace add CyberBoyAyush/memcontext-plugins",
      },
      {
        kind: "command",
        caption: "Install the plugin",
        value: "/plugin install memcontext@memcontext",
      },
    ],
  },
  {
    id: "codex",
    label: "Codex",
    app: APPS.codex,
    steps: [
      {
        kind: "command",
        caption: "Add the marketplace",
        value: "codex plugin marketplace add CyberBoyAyush/memcontext-plugins",
      },
      {
        kind: "command",
        caption: "Install the plugin",
        value: "codex plugin add memcontext@memcontext",
      },
    ],
  },
  {
    id: "cursor",
    label: "Cursor",
    app: APPS.cursor,
    steps: [
      {
        kind: "path",
        caption: "Open the plugin installer",
        trail: ["Settings", "Plugins", "From GitHub repository"],
        value: "CyberBoyAyush/memcontext-plugins",
      },
    ],
  },
  {
    id: "gemini",
    label: "Gemini CLI",
    app: APPS.geminiCli,
    steps: [
      {
        kind: "command",
        caption: "Install the extension",
        value:
          "gemini extensions install https://github.com/CyberBoyAyush/memcontext-plugins --ref gemini",
      },
    ],
  },
  {
    id: "opencode",
    label: "OpenCode / Kilo",
    app: APPS.openCode,
    steps: [
      {
        kind: "code",
        caption: "Add the plugin to your config",
        value: `{\n  "plugins": ["opencode-memcontext@latest"]\n}`,
        note: "OpenCode 2.x uses plugins. On OpenCode 1.x and Kilo Code the key is plugin.",
      },
    ],
  },
  {
    id: "openclaw",
    label: "OpenClaw",
    app: APPS.openClaw,
    steps: [
      {
        kind: "command",
        caption: "Install the plugin",
        value: "openclaw plugins install openclaw-memcontext",
      },
      {
        kind: "command",
        caption: "Run setup",
        value: "openclaw memcontext setup",
      },
    ],
  },
];

const LOGIN_COMMAND = "npx memcontext-plugin login";

function StepBody({ step }: { step: InstallStep }) {
  if (step.kind === "command") {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-white/[0.07] bg-background/80 py-2 pl-4 pr-2">
        <span aria-hidden className="select-none font-mono text-sm text-accent">
          {step.value.startsWith("/") ? "›" : "$"}
        </span>
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap py-1 font-mono text-[13px] text-foreground [scrollbar-width:thin]">
          {step.value}
        </code>
        <CopyButton value={step.value} label={`Copy "${step.value}"`} />
      </div>
    );
  }

  if (step.kind === "path") {
    return (
      <div className="space-y-2.5">
        <p className="flex flex-wrap items-center gap-1.5 text-sm text-foreground-muted">
          {step.trail.map((crumb, i) => (
            <span key={crumb} className="inline-flex items-center gap-1.5">
              <span className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-foreground/90">
                {crumb}
              </span>
              {i < step.trail.length - 1 && (
                <span aria-hidden className="text-foreground-subtle">
                  →
                </span>
              )}
            </span>
          ))}
        </p>
        <div className="flex items-center gap-3 rounded-xl border border-white/[0.07] bg-background/80 py-2 pl-4 pr-2">
          <span className="font-mono text-xs text-foreground-subtle">repo</span>
          <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap py-1 font-mono text-[13px] text-foreground">
            {step.value}
          </code>
          <CopyButton value={step.value} label="Copy repository name" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="relative rounded-xl border border-white/[0.07] bg-background/80">
        <div className="flex items-center justify-between border-b border-white/[0.05] px-4 py-2">
          <span className="font-mono text-[11px] text-foreground-subtle">
            opencode.json
          </span>
          <CopyButton value={step.value} label="Copy config snippet" />
        </div>
        <pre className="overflow-x-auto px-4 py-3 font-mono text-[13px] leading-relaxed text-foreground">
          <code>{step.value}</code>
        </pre>
      </div>
      {step.note && (
        <p className="text-xs leading-relaxed text-foreground-subtle">
          {step.note}
        </p>
      )}
    </div>
  );
}

export function PluginsInstall() {
  const [activeId, setActiveId] = useState(TARGETS[0].id);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const baseId = useId();
  const activeIndex = TARGETS.findIndex((t) => t.id === activeId);
  const active = TARGETS[activeIndex];

  const focusTab = (index: number) => {
    const next = (index + TARGETS.length) % TARGETS.length;
    setActiveId(TARGETS[next].id);
    tabRefs.current[next]?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const keyMap: Record<string, number> = {
      ArrowRight: activeIndex + 1,
      ArrowDown: activeIndex + 1,
      ArrowLeft: activeIndex - 1,
      ArrowUp: activeIndex - 1,
      Home: 0,
      End: TARGETS.length - 1,
    };
    if (event.key in keyMap) {
      event.preventDefault();
      focusTab(keyMap[event.key]);
    }
  };

  return (
    <section id="install" className="py-20 sm:py-28 px-4 sm:px-6">
      <div className="mx-auto max-w-6xl px-0 sm:px-6">
        <SectionHeading
          badge="Prefer one app?"
          title="Install it where you work."
          description="The one-line installer covers everything, but every plugin also installs natively from its own app."
        />

        <div className="relative grid overflow-hidden rounded-2xl border border-white/[0.08] bg-surface/40 lg:grid-cols-[260px_1fr]">
          <div
            role="tablist"
            aria-label="Choose an app"
            className="flex min-w-0 gap-1 overflow-x-auto border-b border-white/[0.06] p-2 lg:flex-col lg:overflow-visible lg:border-b-0 lg:border-r lg:p-3 [scrollbar-width:none]"
          >
            {TARGETS.map((target, index) => {
              const selected = target.id === activeId;
              return (
                <button
                  key={target.id}
                  ref={(el) => {
                    tabRefs.current[index] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${baseId}-tab-${target.id}`}
                  aria-selected={selected}
                  aria-controls={`${baseId}-panel`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveId(target.id)}
                  onKeyDown={handleKeyDown}
                  className={`relative flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-all ${
                    selected
                      ? "bg-white/[0.06] text-foreground"
                      : "text-foreground-muted hover:bg-white/[0.03] hover:text-foreground"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`absolute rounded-full bg-accent transition-opacity lg:left-0 lg:top-2 lg:bottom-2 lg:w-[2px] left-3 right-3 bottom-0 h-[2px] lg:h-auto lg:right-auto ${
                      selected ? "opacity-100" : "opacity-0"
                    }`}
                  />
                  <AppMarkIcon
                    mark={target.app.mark}
                    name={target.app.name}
                    size={16}
                  />
                  <span className="whitespace-nowrap">{target.label}</span>
                </button>
              );
            })}
          </div>

          <div
            role="tabpanel"
            id={`${baseId}-panel`}
            aria-labelledby={`${baseId}-tab-${active.id}`}
            tabIndex={0}
            className="flex min-w-0 flex-col p-5 sm:p-8 focus-visible:outline-offset-[-2px]"
          >
            <ol key={active.id} className="space-y-6 animate-fade-in">
              {active.steps.map((step, i) => (
                <li key={`${active.id}-${i}`}>
                  <p className="mb-2.5 flex items-center gap-2 text-sm text-foreground-muted">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full border border-white/10 font-mono text-[10px] text-foreground">
                      {i + 1}
                    </span>
                    {step.caption}
                  </p>
                  <StepBody step={step} />
                </li>
              ))}
            </ol>

            <div className="mt-8 border-t border-dashed border-white/[0.08] pt-6">
              <p className="mb-3 flex items-center gap-2 text-sm text-foreground-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
                Then sign in once — every plugin on this machine shares it.
              </p>
              <InstallCommand command={LOGIN_COMMAND} size="md" className="max-w-none" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
