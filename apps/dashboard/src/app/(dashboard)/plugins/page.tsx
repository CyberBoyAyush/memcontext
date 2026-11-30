"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowRightLeft,
  ArrowUpRight,
  BookOpen,
  Brain,
  Check,
  Copy,
  EyeOff,
  Github,
  Info,
  KeyRound,
  Lock,
  PenLine,
  Puzzle,
  ScanSearch,
  ShieldCheck,
  Terminal,
  UserCheck,
  Wrench,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import { AnimatedTabs } from "@/components/ui/animated-tabs";
import { McpSetupBadge } from "@/components/mcp-setup-badge";
import { cn } from "@/lib/utils";
import { useToast } from "@/providers/toast-provider";
import {
  PLUGIN_API_KEY_COMMAND,
  PLUGIN_INSTALL_COMMAND,
  PLUGIN_LOGIN_COMMAND,
  PLUGIN_LOGOS,
  PLUGIN_STATUS_COMMAND,
  PLUGINS_DOCS_URL,
  PLUGINS_GITHUB_URL,
  pluginApps,
  pluginCommands,
  supportedAppGroups,
  type PluginApp,
  type PluginAppId,
  type SupportedApp,
} from "@/lib/plugins-config";

const PLUGIN_FEATURES = [
  {
    icon: Brain,
    title: "Starts with context",
    description:
      "Every session opens with your preferences, project decisions and the latest in-progress note.",
  },
  {
    icon: ScanSearch,
    title: "Recalls on every prompt",
    description: "Each prompt pulls in only the memories relevant to it.",
  },
  {
    icon: PenLine,
    title: "Captures automatically",
    description:
      "Finished turns become lasting facts in the background. Secrets are redacted.",
  },
  {
    icon: ArrowRightLeft,
    title: "Hands off unfinished work",
    description: "The next session picks up where you left off, in any app.",
  },
  {
    icon: Wrench,
    title: "Skills included",
    description: "Search, save, handoff and repo indexing skills, plus MCP tools.",
  },
];

const EVAL_RESULTS = [
  { app: "Claude Code", logo: PLUGIN_LOGOS.claude, plugin: 6, mcp: 4 },
  { app: "Codex", logo: PLUGIN_LOGOS.codex, plugin: 6, mcp: 2 },
];
const EVAL_TOTAL = 6;

const PRIVACY_POINTS = [
  {
    icon: Lock,
    title: "Your opt-out always wins",
    description: (
      <>
        Turn capture off globally in{" "}
        <InlineCode>~/.memcontext/settings.json</InlineCode>, per repo in{" "}
        <InlineCode>.memcontext/config.json</InlineCode>, or with{" "}
        <InlineCode>MEMCONTEXT_CAPTURE=0</InlineCode>. No other setting can turn
        it back on.
      </>
    ),
  },
  {
    icon: EyeOff,
    title: "Private text stays local",
    description: (
      <>
        Anything inside <InlineCode>{"<private>…</private>"}</InlineCode> is
        removed before upload.
      </>
    ),
  },
  {
    icon: UserCheck,
    title: "One conversation, one account",
    description:
      "Each conversation stays with the account that started it. Switching accounts never mixes memories.",
  },
];

function InlineCode({ children }: { children: ReactNode }) {
  return (
    <code className="px-1.5 py-0.5 rounded bg-surface-elevated font-mono text-[11px] text-foreground break-all">
      {children}
    </code>
  );
}

function Reveal({
  delay,
  className,
  children,
}: {
  delay: number;
  className?: string;
  children: ReactNode;
}) {
  const style: CSSProperties = { animationDelay: `${delay}ms` };
  return (
    <div
      style={style}
      className={cn(
        "animate-fade-in-up [animation-fill-mode:both] motion-reduce:animate-none",
        className,
      )}
    >
      {children}
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="text-[11px] font-medium uppercase tracking-wider text-foreground-subtle">
      {children}
    </p>
  );
}

function AppLogo({
  logo,
  name,
  className,
}: {
  logo?: ReactNode;
  name: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-background-secondary [&_svg]:h-4 [&_svg]:w-4",
        className,
      )}
      aria-hidden
    >
      {logo ?? (
        <span className="text-[10px] font-bold uppercase text-foreground-muted">
          {name.charAt(0)}
        </span>
      )}
    </span>
  );
}

interface TimelineItem {
  title: string;
  description: ReactNode;
  content?: ReactNode;
}

function StepTimeline({ items }: { items: TimelineItem[] }) {
  return (
    <ol>
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <li key={item.title} className="flex gap-3">
            <div className="flex flex-col items-center">
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-accent-foreground text-[11px] font-semibold shrink-0">
                {idx + 1}
              </div>
              {!isLast && (
                <div className="w-px flex-1 border-l border-dashed border-border mt-1.5" />
              )}
            </div>
            <div
              className={cn(
                "flex-1 min-w-0 space-y-3",
                isLast ? "pb-0" : "pb-5",
              )}
            >
              <div>
                <h3 className="text-sm font-semibold leading-tight">
                  {item.title}
                </h3>
                <p className="text-xs text-foreground-muted mt-1 leading-relaxed">
                  {item.description}
                </p>
              </div>
              {item.content}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function InstallEverywhereCard() {
  return (
    <section
      aria-labelledby="install-everywhere"
      className="relative flex flex-col overflow-hidden rounded-2xl border border-accent/30 bg-surface p-5 sm:p-7 shadow-sm"
    >
      <div
        className="pointer-events-none absolute inset-0 bg-linear-to-br from-accent/[0.07] via-transparent to-transparent"
        aria-hidden
      />
      <div
        className="pointer-events-none absolute -top-24 -right-20 h-56 w-56 rounded-full bg-accent/10 blur-3xl opacity-80"
        aria-hidden
      />

      <div className="relative flex items-start justify-between gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-accent/25 bg-accent/10">
          <Terminal className="h-5 w-5 text-accent" />
        </div>
        <McpSetupBadge variant="recommended" />
      </div>

      <h2
        id="install-everywhere"
        className="relative mt-5 text-lg font-semibold tracking-tight text-foreground"
      >
        Install everywhere
      </h2>
      <p className="relative mt-1 text-sm text-foreground-muted">
        One command sets up every AI app on this machine.
      </p>

      <div className="relative mt-6">
        <StepTimeline
          items={[
            {
              title: "Run the installer",
              description:
                "Finds every AI app on this machine, lets you pick which ones, installs the right plugin into each, and signs you in once in the browser.",
              content: <CodeBlock code={PLUGIN_INSTALL_COMMAND} language="bash" />,
            },
            {
              title: "Restart your apps",
              description:
                "Quit and reopen your AI apps, then start a new chat. Memory loads on its own.",
            },
            {
              title: "Check the connection",
              description: "Shows your account, the plugins installed and the current project.",
              content: <CodeBlock code={PLUGIN_STATUS_COMMAND} language="bash" />,
            },
          ]}
        />
      </div>

      <p className="relative mt-6 flex items-center gap-2 text-[11px] text-foreground-subtle">
        <Info className="h-3 w-3 shrink-0" />
        Requires Node.js 18 or newer.
      </p>
    </section>
  );
}

function EvalPips({ score, highlight }: { score: number; highlight: boolean }) {
  return (
    <span className="flex gap-1" aria-hidden>
      {Array.from({ length: EVAL_TOTAL }, (_, i) => (
        <span
          key={i}
          className={cn(
            "h-2 flex-1 min-w-3 rounded-[3px]",
            i < score
              ? highlight
                ? "bg-accent"
                : "bg-foreground-subtle"
              : "bg-border",
          )}
        />
      ))}
    </span>
  );
}

function WhyPluginCard() {
  return (
    <section
      aria-labelledby="why-plugin"
      className="flex flex-col rounded-2xl border border-border bg-surface p-5 sm:p-7"
    >
      <h2
        id="why-plugin"
        className="text-lg font-semibold tracking-tight text-foreground"
      >
        What the plugin adds over MCP
      </h2>
      <p className="mt-1 text-sm text-foreground-muted">
        With MCP alone, the model has to decide to search memory, and it often
        doesn&apos;t. Plugins load the right memory before the first token.
      </p>

      <ul className="mt-5 space-y-3">
        {PLUGIN_FEATURES.map(({ icon: Icon, title, description }) => (
          <li key={title} className="flex items-start gap-3">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent/10">
              <Icon className="h-3.5 w-3.5 text-accent" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium leading-tight text-foreground">
                {title}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-foreground-muted">
                {description}
              </p>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-auto pt-6">
        <div className="rounded-xl border border-border bg-background-secondary/60 p-4">
          <div className="flex items-center justify-between gap-3">
            <SectionLabel>Memory questions answered</SectionLabel>
            <div className="flex items-center gap-3 text-[10px] text-foreground-subtle">
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-[2px] bg-accent" />
                Plugin
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-[2px] bg-foreground-subtle" />
                MCP only
              </span>
            </div>
          </div>
          <dl className="mt-3 space-y-3.5">
            {EVAL_RESULTS.map((result) => (
              <div key={result.app}>
                <dt className="flex items-center gap-2 text-xs font-medium text-foreground">
                  <span className="flex h-4 w-4 items-center justify-center [&_svg]:h-3.5 [&_svg]:w-3.5">
                    {result.logo}
                  </span>
                  {result.app}
                </dt>
                <dd className="mt-1.5 grid grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-x-3 gap-y-1.5">
                  <EvalPips score={result.plugin} highlight />
                  <span className="text-right font-mono text-xs font-semibold tabular-nums text-accent">
                    {result.plugin}/{EVAL_TOTAL}
                    <span className="sr-only"> with the plugin</span>
                  </span>
                  <EvalPips score={result.mcp} highlight={false} />
                  <span className="text-right font-mono text-xs tabular-nums text-foreground-muted">
                    {result.mcp}/{EVAL_TOTAL}
                    <span className="sr-only"> with MCP only</span>
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

function buildAppTimeline(app: PluginApp): TimelineItem[] {
  const items: TimelineItem[] = app.steps.map((step) => ({
    title: step.title,
    description: step.description,
    content: step.code ? (
      <div className="space-y-2">
        {step.code.map((snippet) => (
          <CodeBlock
            key={snippet.code}
            code={snippet.code}
            language={snippet.language}
            filename={snippet.filename}
          />
        ))}
      </div>
    ) : undefined,
  }));

  if (!app.signsInItself) {
    items.push({
      title: "Sign in once",
      description:
        "Opens a browser sign-in. Every MemContext plugin on this machine shares it.",
      content: <CodeBlock code={PLUGIN_LOGIN_COMMAND} language="bash" />,
    });
  }

  return items;
}

function PerAppInstall() {
  const [selectedId, setSelectedId] = useState<PluginAppId>("claude-code");
  const app = pluginApps.find((a) => a.id === selectedId) ?? pluginApps[0];

  return (
    <section aria-labelledby="per-app" className="space-y-4">
      <div>
        <h2 id="per-app" className="text-base font-semibold tracking-tight">
          Install inside a single app
        </h2>
        <p className="text-xs text-foreground-muted mt-0.5">
          Prefer the app&apos;s own plugin manager? Use these instead of the
          installer.
        </p>
      </div>

      <div className="overflow-x-auto pb-0.5">
        <AnimatedTabs<PluginAppId>
          className="flex w-max"
          ariaLabel="AI app"
          value={selectedId}
          onChange={setSelectedId}
          tabs={pluginApps.map((a) => ({
            value: a.id,
            label: <span className="sr-only lg:not-sr-only">{a.tabLabel}</span>,
            icon: a.icon,
          }))}
        />
      </div>

      <Card className="overflow-hidden shadow-none">
        <CardContent className="p-4 sm:p-6">
          <div key={app.id} className="space-y-5 animate-fade-in">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-background-secondary shrink-0 [&_svg]:h-5 [&_svg]:w-5">
                {app.icon}
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold leading-tight">
                  {app.name}
                </h3>
                <p className="text-xs text-foreground-muted mt-0.5">
                  {app.summary}
                </p>
              </div>
            </div>

            <StepTimeline items={buildAppTimeline(app)} />

            {app.note && (
              <div className="rounded-lg border border-warning/25 bg-warning-bg p-3 flex items-start gap-2.5">
                <Info className="h-3.5 w-3.5 text-warning mt-0.5 shrink-0" />
                <p className="text-xs text-foreground-muted leading-relaxed">
                  {app.note}
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

function ApiKeyCard() {
  return (
    <section
      aria-labelledby="api-key-login"
      className="flex flex-col rounded-2xl border border-border bg-surface p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-background-secondary">
          <KeyRound className="h-4.5 w-4.5 text-foreground-muted" />
        </div>
        <McpSetupBadge variant="advanced" />
      </div>
      <h2
        id="api-key-login"
        className="mt-4 text-base font-semibold tracking-tight"
      >
        Using an API key instead
      </h2>
      <p className="mt-1 text-xs text-foreground-muted leading-relaxed">
        For CI, servers and machines without a browser. You can also set{" "}
        <InlineCode>MEMCONTEXT_API_KEY</InlineCode>.
      </p>
      <div className="mt-4">
        <CodeBlock code={PLUGIN_API_KEY_COMMAND} language="bash" />
      </div>
      <div className="mt-auto pt-4">
        <Link
          href="/api-keys"
          className="group inline-flex items-center gap-1.5 rounded text-sm font-medium text-foreground-muted transition-colors hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          Create an API key
          <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
        </Link>
      </div>
    </section>
  );
}

function PrivacyCard() {
  return (
    <section
      aria-labelledby="privacy"
      className="rounded-2xl border border-border bg-surface p-5 sm:p-6"
    >
      <div className="flex items-center gap-2.5">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/20 bg-accent/10">
          <ShieldCheck className="h-4.5 w-4.5 text-accent" />
        </div>
        <h2 id="privacy" className="text-base font-semibold tracking-tight">
          Privacy and control
        </h2>
      </div>
      <ul className="mt-4 space-y-3.5">
        {PRIVACY_POINTS.map(({ icon: Icon, title, description }) => (
          <li key={title} className="flex items-start gap-3">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-foreground-subtle" />
            <div className="min-w-0">
              <p className="text-sm font-medium leading-tight">{title}</p>
              <p className="mt-1 text-xs leading-relaxed text-foreground-muted">
                {description}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SupportedAppChip({ app }: { app: SupportedApp }) {
  return (
    <li className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-elevated/50 py-1 pl-1 pr-2.5 text-xs font-medium text-foreground">
      <AppLogo logo={app.logo} name={app.name} className="h-6 w-6 [&_svg]:h-3.5 [&_svg]:w-3.5" />
      {app.name}
    </li>
  );
}

function SupportedApps() {
  return (
    <section
      aria-labelledby="supported-apps"
      className="rounded-2xl border border-border bg-surface p-5 sm:p-6"
    >
      <h2 id="supported-apps" className="text-base font-semibold tracking-tight">
        Supported apps
      </h2>
      <p className="mt-0.5 text-xs text-foreground-muted">
        Run <InlineCode>npx memcontext-plugin list</InlineCode> to see what is
        on this machine.
      </p>
      <div className="mt-5 space-y-5">
        {supportedAppGroups.map((group, idx) => (
          <div key={group.title}>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h3
                className={cn(
                  "text-[11px] font-semibold uppercase tracking-wider",
                  idx === 0 ? "text-accent" : "text-foreground-muted",
                )}
              >
                {group.title}
              </h3>
              <span className="text-[11px] text-foreground-subtle">
                {group.description}
              </span>
            </div>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {group.apps.map((app) => (
                <SupportedAppChip key={app.name} app={app} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function CommandRow({
  command,
  description,
}: {
  command: string;
  description: string;
}) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      toast.success("Command copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Failed to copy");
    }
  }

  return (
    <li>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={`Copy ${command}`}
        className="group flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-hover cursor-pointer outline-none focus-visible:bg-surface-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50"
      >
        <span className="min-w-0 flex-1">
          <code className="block truncate font-mono text-xs text-foreground">
            <span className="text-foreground-subtle">npx memcontext-plugin </span>
            {command.replace("npx memcontext-plugin ", "")}
          </code>
          <span className="mt-0.5 block text-[11px] text-foreground-muted">
            {description}
          </span>
        </span>
        {copied ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-success" />
        ) : (
          <Copy className="h-3.5 w-3.5 shrink-0 text-foreground-subtle opacity-60 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
        )}
      </button>
    </li>
  );
}

function UsefulCommands() {
  return (
    <section
      aria-labelledby="commands"
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <div className="border-b border-border px-4 py-3 sm:px-5">
        <h2 id="commands" className="text-base font-semibold tracking-tight">
          Useful commands
        </h2>
        <p className="mt-0.5 text-xs text-foreground-muted">Click to copy.</p>
      </div>
      <ul className="divide-y divide-border">
        {pluginCommands.map((item) => (
          <CommandRow key={item.command} {...item} />
        ))}
      </ul>
    </section>
  );
}

function ExternalButton({
  href,
  icon,
  children,
}: {
  href: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground-muted transition-colors hover:border-border-hover hover:bg-surface-hover hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent/50 [&_svg]:h-3.5 [&_svg]:w-3.5"
    >
      {icon}
      {children}
      <ArrowUpRight className="opacity-60" />
    </a>
  );
}

export default function PluginsPage() {
  return (
    <div className="min-h-[calc(100vh-48px)] animate-fade-in py-1">
      <div className="mx-auto w-full max-w-5xl space-y-8">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent/10 border border-accent/20 shrink-0">
              <Puzzle className="w-5 h-5 text-accent" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight">Plugins</h1>
              <p className="text-sm text-foreground-muted mt-0.5">
                Give every AI coding agent your MemContext memory.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <ExternalButton href={PLUGINS_GITHUB_URL} icon={<Github />}>
              GitHub
            </ExternalButton>
            <ExternalButton href={PLUGINS_DOCS_URL} icon={<BookOpen />}>
              Docs
            </ExternalButton>
          </div>
        </header>

        <Reveal
          delay={0}
          className="grid items-stretch gap-4 lg:grid-cols-[1.3fr_1fr]"
        >
          <InstallEverywhereCard />
          <WhyPluginCard />
        </Reveal>

        <Reveal delay={80}>
          <PerAppInstall />
        </Reveal>

        <Reveal delay={140} className="grid gap-4 md:grid-cols-2">
          <ApiKeyCard />
          <PrivacyCard />
        </Reveal>

        <Reveal
          delay={200}
          className="grid items-start gap-4 lg:grid-cols-[1.3fr_1fr]"
        >
          <SupportedApps />
          <UsefulCommands />
        </Reveal>

        <footer className="flex flex-col gap-3 border-t border-border pt-5 pb-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-foreground-muted">
            Need a chat app like Claude.ai or ChatGPT?{" "}
            <Link
              href="/mcp/oauth"
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              Connect with OAuth
            </Link>
            .
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <a
              href={PLUGINS_GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground-muted hover:text-foreground"
            >
              github.com/CyberBoyAyush/memcontext-plugins
            </a>
            <a
              href={PLUGINS_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground-muted hover:text-foreground"
            >
              docs.memcontext.in/guides/plugins
            </a>
          </div>
        </footer>
      </div>
    </div>
  );
}
