import {
  ArrowRightLeft,
  BookmarkCheck,
  Blocks,
  ScanSearch,
  ShieldCheck,
  Sunrise,
  type LucideIcon,
} from "lucide-react";
import { GrTopCorner } from "react-icons/gr";
import { SectionHeading } from "./section-badge";

interface Feature {
  icon: LucideIcon;
  title: string;
  description: string;
  chips: string[];
}

const FEATURES: Feature[] = [
  {
    icon: Sunrise,
    title: "Starts with context",
    description:
      "Every session opens with your preferences, the project's decisions and the latest “In progress” note — even one written in another app.",
    chips: ["preferences", "decisions", "handoff"],
  },
  {
    icon: ScanSearch,
    title: "Recalls as you type",
    description:
      "Each prompt pulls only the memories that matter for it, never repeats what's already in context, and works inside a 4-second budget so it never slows you down.",
    chips: ["relevant only", "no repeats", "≤ 4s"],
  },
  {
    icon: BookmarkCheck,
    title: "Remembers automatically",
    description:
      "Finished turns are sent to MemContext, which extracts the facts worth keeping. Secrets are redacted before anything is stored.",
    chips: ["auto-capture", "fact extraction", "secrets redacted"],
  },
  {
    icon: ArrowRightLeft,
    title: "Hands off unfinished work",
    description:
      "Compaction summaries and “In progress:” notes become the next session's starting point — in whichever app you open next.",
    chips: ["Claude Code → Codex", "compaction", "cross-app"],
  },
  {
    icon: Blocks,
    title: "Skills + MCP tools",
    description:
      "A memory skill teaches the agent when to save and search, and the MemContext MCP tools are there whenever it wants to go deeper.",
    chips: ["save_memory", "search_memory", "skill"],
  },
  {
    icon: ShieldCheck,
    title: "You stay in control",
    description:
      "Turn capture off globally or per repo. Text inside <private> is never uploaded, opt-outs always win, and group chats stay private.",
    chips: ["per-repo opt-out", "<private>", "group chats private"],
  },
];

function FeatureCard({ feature }: { feature: Feature }) {
  const Icon = feature.icon;
  return (
    <div className="group relative h-full rounded-xl border border-white/10 bg-border-hover/30 overflow-hidden">
      <div className="absolute inset-0 pointer-events-none m-2 rounded-xl border border-white/10 bg-background/80 transition-colors group-hover:bg-background/70">
        <GrTopCorner className="absolute top-2 left-2 w-3.5 h-3.5 text-foreground-subtle" />
        <GrTopCorner className="absolute top-2 right-2 w-3.5 h-3.5 text-foreground-subtle rotate-90" />
        <GrTopCorner className="absolute bottom-2 right-2 w-3.5 h-3.5 text-foreground-subtle rotate-180" />
        <GrTopCorner className="absolute bottom-2 left-2 w-3.5 h-3.5 text-foreground-subtle -rotate-90" />
      </div>

      <div
        aria-hidden
        className="pointer-events-none absolute -top-16 -right-16 h-40 w-40 rounded-full opacity-0 blur-3xl transition-opacity duration-500 group-hover:opacity-100"
        style={{ background: "rgba(232,97,60,0.16)" }}
      />

      <div className="relative flex h-full flex-col p-7 sm:p-8">
        <div className="mb-6 flex h-10 w-10 items-center justify-center rounded-lg border border-accent/25 bg-accent/10">
          <Icon className="h-5 w-5 text-accent" aria-hidden />
        </div>
        <h3 className="font-display text-lg font-semibold tracking-tight text-foreground">
          {feature.title}
        </h3>
        <p className="mt-2 flex-1 text-sm leading-relaxed text-foreground-muted">
          {feature.description}
        </p>
        <ul className="mt-6 flex flex-wrap gap-1.5" aria-label="Highlights">
          {feature.chips.map((chip) => (
            <li
              key={chip}
              className="rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-1 font-mono text-[11px] text-foreground-subtle"
            >
              {chip}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function PluginsFeatures() {
  return (
    <section className="py-20 sm:py-28 px-4 sm:px-6">
      <div className="mx-auto max-w-6xl px-0 sm:px-6">
        <SectionHeading
          badge="What you get"
          title="Your agent shows up already briefed."
          description="The plugin does the remembering, so you can stop re-explaining your stack, your conventions and what you were halfway through."
        />
        <div className="grid gap-5 sm:gap-6 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature) => (
            <FeatureCard key={feature.title} feature={feature} />
          ))}
        </div>
      </div>
    </section>
  );
}
