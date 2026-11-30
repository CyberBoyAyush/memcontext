"use client";

import { ArrowUpRight } from "lucide-react";
import { BsGithub } from "react-icons/bs";
import { SiNpm } from "react-icons/si";
import { InstallCommand } from "./install-command";

const GITHUB_URL = "https://github.com/CyberBoyAyush/memcontext-plugins";
const NPM_URL = "https://www.npmjs.com/package/memcontext-plugin";

type TranscriptLine =
  | { kind: "found"; app: string; detail: string }
  | { kind: "note"; text: string; tone?: "accent" | "muted" | "success" };

const TRANSCRIPT: TranscriptLine[] = [
  { kind: "note", text: "◇  Scanning this machine for AI apps…", tone: "muted" },
  { kind: "found", app: "Claude Code", detail: "plugin" },
  { kind: "found", app: "Codex", detail: "plugin" },
  { kind: "found", app: "Cursor", detail: "plugin" },
  { kind: "found", app: "Gemini CLI", detail: "extension" },
  { kind: "found", app: "OpenCode", detail: "plugin" },
  { kind: "found", app: "Zed", detail: "MCP tools" },
  { kind: "note", text: "◆  Sign in → opening app.memcontext.in", tone: "accent" },
  { kind: "note", text: "✓  Signed in. 6 apps now share one memory.", tone: "success" },
];

const LINE_BASE_DELAY = 550;
const LINE_STEP = 230;

function Transcript() {
  return (
    <div className="relative w-full max-w-[520px]">
      <div
        aria-hidden
        className="absolute -inset-10 rounded-[40px] opacity-60 blur-3xl"
        style={{
          background:
            "radial-gradient(ellipse at 60% 40%, rgba(232,97,60,0.28) 0%, rgba(169,67,42,0.12) 40%, transparent 70%)",
        }}
      />
      <div
        aria-hidden
        className="absolute -top-px -left-px h-24 w-40 rounded-2xl"
        style={{
          background:
            "radial-gradient(ellipse at top left, rgba(255,255,255,0.45) 0%, rgba(255,255,255,0.12) 35%, transparent 65%)",
        }}
      />
      <figure
        className="relative overflow-hidden rounded-2xl border border-white/[0.08]"
        style={{
          background:
            "linear-gradient(180deg, rgba(20,20,20,0.96) 0%, rgba(11,11,11,0.98) 100%)",
          boxShadow:
            "inset 0 1px 0 rgba(255,255,255,0.06), 0 30px 80px -30px rgba(0,0,0,0.9)",
        }}
      >
        <figcaption className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-3">
          <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
          <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
          <span className="ml-3 font-mono text-[11px] text-foreground-subtle">
            ~/projects/api · zsh
          </span>
        </figcaption>

        <div className="px-4 py-5 sm:px-5 font-mono text-[12px] sm:text-[13px] leading-[1.9]">
          <p className="animate-fade-in opacity-0 animation-delay-300 text-foreground">
            <span className="text-accent">$</span> npx memcontext-plugin install
          </p>
          {TRANSCRIPT.map((line, i) => {
            const style = {
              animationDelay: `${LINE_BASE_DELAY + i * LINE_STEP}ms`,
            };
            if (line.kind === "found") {
              return (
                <p
                  key={line.app}
                  style={style}
                  className="animate-fade-in opacity-0 flex items-center gap-2"
                >
                  <span className="text-success">✓</span>
                  <span className="text-foreground/90 w-28 sm:w-32 shrink-0">
                    {line.app}
                  </span>
                  <span
                    aria-hidden
                    className="flex-1 border-b border-dashed border-white/[0.08] translate-y-[-3px]"
                  />
                  <span className="text-foreground-subtle">{line.detail}</span>
                </p>
              );
            }
            const tone =
              line.tone === "accent"
                ? "text-accent"
                : line.tone === "success"
                  ? "text-foreground"
                  : "text-foreground-subtle";
            return (
              <p
                key={line.text}
                style={style}
                className={`animate-fade-in opacity-0 ${tone} ${
                  i > 0 ? "mt-1" : "mb-1"
                }`}
              >
                {line.text}
              </p>
            );
          })}
          <p
            style={{
              animationDelay: `${LINE_BASE_DELAY + TRANSCRIPT.length * LINE_STEP}ms`,
            }}
            className="animate-fade-in opacity-0 mt-1 text-foreground"
          >
            <span className="text-accent">$</span>{" "}
            <span className="inline-block h-[1.05em] w-[0.55em] translate-y-[2px] bg-foreground/80 animate-pulse-subtle" />
          </p>
        </div>
      </figure>
    </div>
  );
}

export function PluginsHero() {
  return (
    <section className="relative pt-32 pb-16 sm:pt-40 sm:pb-24 px-4 sm:px-6">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-grid opacity-60 [mask-image:radial-gradient(ellipse_at_50%_30%,black_10%,transparent_65%)]" />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[70%]"
        style={{
          background:
            "radial-gradient(900px 380px at 70% 40%, rgba(169,67,42,0.22), transparent 70%)",
        }}
      />

      <div className="relative mx-auto max-w-6xl px-0 sm:px-6 grid lg:grid-cols-[1.05fr_1fr] gap-14 lg:gap-12 items-center">
        <div className="min-w-0 text-center lg:text-left">
          <div className="animate-fade-in opacity-0 inline-flex items-center gap-2 rounded-full border border-white/10 bg-surface/80 px-3 py-1.5 text-xs sm:text-sm text-foreground/90">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full rounded-full bg-accent opacity-60 animate-ping motion-reduce:animate-none" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
            </span>
            MemContext Plugins · 25+ AI apps
          </div>

          <h1 className="animate-fade-in opacity-0 animation-delay-100 mt-6 text-4xl sm:text-5xl lg:text-[4.1rem] font-display font-bold tracking-tight leading-[1.04] text-balance">
            One memory for every{" "}
            <span className="text-accent sm:whitespace-nowrap">
              AI coding agent.
            </span>
          </h1>

          <p className="animate-fade-in opacity-0 animation-delay-200 mt-6 text-sm sm:text-base lg:text-lg text-foreground-muted leading-relaxed max-w-xl mx-auto lg:mx-0">
            Plugins for Claude Code, Codex, Cursor, Gemini CLI, OpenCode,
            OpenClaw, Hermes, Amp and 20+ more remember your preferences, your
            project&apos;s decisions and where you left off — across apps and
            sessions.
          </p>

          <div className="animate-fade-in opacity-0 animation-delay-300 mt-8 flex justify-center lg:justify-start">
            <InstallCommand />
          </div>

          <div className="animate-fade-in opacity-0 animation-delay-400 mt-5 flex flex-wrap items-center justify-center lg:justify-start gap-x-5 gap-y-2 text-sm">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-center gap-2 text-foreground-muted hover:text-foreground transition-colors"
            >
              <BsGithub className="h-4 w-4" aria-hidden />
              View on GitHub
              <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
            </a>
            <span aria-hidden className="h-3 w-px bg-white/10" />
            <a
              href={NPM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-center gap-2 text-foreground-muted hover:text-foreground transition-colors"
            >
              <SiNpm className="h-4 w-4" aria-hidden />
              memcontext-plugin on npm
              <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
            </a>
          </div>
        </div>

        <div className="flex min-w-0 justify-center lg:justify-end">
          <Transcript />
        </div>
      </div>
    </section>
  );
}
