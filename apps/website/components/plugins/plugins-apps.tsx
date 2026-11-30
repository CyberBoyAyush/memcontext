"use client";

import { SectionHeading } from "./section-badge";
import { APP_GROUPS, AppMarkIcon, type PluginAppGroup } from "./plugin-apps";

const GROUP_TONE: Record<string, { dot: string; ring: string }> = {
  full: { dot: "bg-accent", ring: "border-accent/30 text-accent" },
  skills: { dot: "bg-warning", ring: "border-warning/30 text-warning" },
  mcp: { dot: "bg-info", ring: "border-info/30 text-info" },
  web: { dot: "bg-success", ring: "border-success/30 text-success" },
};

const byId = (id: string): PluginAppGroup => {
  const group = APP_GROUPS.find((g) => g.id === id);
  if (!group) throw new Error(`Unknown app group: ${id}`);
  return group;
};

function AppGroup({
  group,
  className = "",
  listClassName = "sm:grid-cols-3",
}: {
  group: PluginAppGroup;
  className?: string;
  listClassName?: string;
}) {
  const tone = GROUP_TONE[group.id] ?? GROUP_TONE.full;

  return (
    <div
      className={`relative rounded-2xl border border-white/[0.08] bg-surface/40 p-5 sm:p-7 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h3 className="flex items-center gap-2.5 font-display text-lg font-semibold tracking-tight">
            <span className={`h-2 w-2 rounded-full ${tone.dot}`} aria-hidden />
            {group.label}
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-foreground-muted">
            {group.description}
          </p>
        </div>
        <span
          className={`rounded-full border px-2.5 py-0.5 font-mono text-xs ${tone.ring}`}
        >
          {group.apps.length} {group.apps.length === 1 ? "app" : "apps"}
        </span>
      </div>

      <ul
        className={`mt-6 grid content-start gap-2.5 grid-cols-2 ${listClassName}`}
      >
        {group.apps.map((app) => (
          <li
            key={app.name}
            className="group flex min-w-0 items-center gap-3 rounded-xl border border-white/[0.06] bg-background/60 px-3 py-2.5 transition-colors hover:border-white/15 hover:bg-surface-hover"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.06] bg-surface-elevated">
              <AppMarkIcon mark={app.mark} name={app.name} size={18} />
            </span>
            <span className="min-w-0 text-sm leading-tight text-foreground/90">
              {app.name}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PluginsApps() {
  return (
    <section id="apps" className="py-20 sm:py-28 px-4 sm:px-6">
      <div className="mx-auto max-w-6xl px-0 sm:px-6">
        <SectionHeading
          badge="Supported apps"
          title="Wherever you code, it remembers."
          description="The installer picks the deepest integration each app supports — a full plugin where hooks exist, skills and MCP tools everywhere else."
        />
        <div className="space-y-5 lg:space-y-6">
          <AppGroup
            group={byId("full")}
            listClassName="sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
          />
          <div className="grid gap-5 lg:grid-cols-2 lg:gap-6">
            <AppGroup
              group={byId("mcp")}
              listClassName="sm:grid-cols-3 lg:grid-cols-2"
            />
            <div className="grid gap-5 lg:gap-6">
              <AppGroup group={byId("skills")} />
              <AppGroup group={byId("web")} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
