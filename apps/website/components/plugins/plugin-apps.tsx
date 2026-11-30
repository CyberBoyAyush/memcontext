"use client";

import type { ComponentType } from "react";
import Image from "next/image";
import {
  Claude,
  Cline,
  Cursor,
  Gemini,
  GithubCopilot,
  Goose,
  Grok,
  NousResearch,
  OpenAI,
  Qwen,
  Windsurf,
} from "@lobehub/icons";
import { VscVscode } from "react-icons/vsc";

type LogoComponent = ComponentType<{ size?: number | string; className?: string }>;

export type AppMark =
  | { kind: "icon"; Icon: LogoComponent }
  | { kind: "image"; src: string }
  | { kind: "monogram"; text: string };

export interface PluginApp {
  name: string;
  mark: AppMark;
}

export interface PluginAppGroup {
  id: string;
  label: string;
  description: string;
  apps: PluginApp[];
}

const OpenCodeLogo: LogoComponent = ({ size = 24, className }) => (
  <svg
    viewBox="0 0 240 300"
    fill="none"
    width={size}
    height={size}
    className={className}
    aria-hidden
  >
    <path d="M180 240H60V120H180V240Z" fill="#4B4646" />
    <path
      d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z"
      fill="currentColor"
    />
  </svg>
);

const VsCodeLogo: LogoComponent = ({ size = 24, className }) => (
  <VscVscode size={size} className={className} aria-hidden />
);

const icon = (Icon: LogoComponent): AppMark => ({ kind: "icon", Icon });
const mono = (text: string): AppMark => ({ kind: "monogram", text });

export const APPS = {
  claudeCode: { name: "Claude Code", mark: icon(Claude) },
  codex: { name: "Codex", mark: icon(OpenAI) },
  cursor: { name: "Cursor", mark: icon(Cursor) },
  geminiCli: { name: "Gemini CLI", mark: icon(Gemini) },
  antigravity: { name: "Antigravity", mark: mono("Ag") },
  openCode: { name: "OpenCode", mark: icon(OpenCodeLogo) },
  kiloCode: { name: "Kilo Code", mark: mono("Ki") },
  openClaw: { name: "OpenClaw", mark: mono("Oc") },
  hermes: { name: "Hermes Agent", mark: icon(NousResearch) },
  amp: { name: "Amp", mark: mono("Am") },
  grokBuild: { name: "Grok Build", mark: icon(Grok) },
  factoryDroid: { name: "Factory Droid", mark: mono("Fd") },
  devin: { name: "Devin", mark: mono("Dv") },
  augment: { name: "Augment", mark: mono("Au") },
  copilotCli: { name: "GitHub Copilot CLI", mark: icon(GithubCopilot) },
  qwenCode: { name: "Qwen Code", mark: icon(Qwen) },
  kiro: { name: "Kiro", mark: mono("Kr") },
  vsCode: { name: "VS Code", mark: icon(VsCodeLogo) },
  zed: { name: "Zed", mark: { kind: "image", src: "/zed.png" } },
  warp: { name: "Warp", mark: mono("Wp") },
  cline: { name: "Cline", mark: icon(Cline) },
  windsurf: { name: "Windsurf", mark: icon(Windsurf) },
  goose: { name: "Goose", mark: icon(Goose) },
  claudeAi: { name: "Claude.ai", mark: icon(Claude) },
  chatGpt: { name: "ChatGPT", mark: icon(OpenAI) },
  gemini: { name: "Gemini", mark: icon(Gemini) },
} satisfies Record<string, PluginApp>;

export const APP_GROUPS: PluginAppGroup[] = [
  {
    id: "full",
    label: "Full plugins",
    description:
      "Lifecycle hooks load memory at session start, recall on every prompt and capture finished turns automatically.",
    apps: [
      APPS.claudeCode,
      APPS.codex,
      APPS.cursor,
      APPS.geminiCli,
      APPS.antigravity,
      APPS.openCode,
      APPS.kiloCode,
      APPS.openClaw,
      APPS.hermes,
      APPS.amp,
      APPS.grokBuild,
      APPS.factoryDroid,
      APPS.devin,
      APPS.augment,
      APPS.copilotCli,
    ],
  },
  {
    id: "skills",
    label: "Skills + MCP",
    description:
      "A memory skill teaches the agent when to recall and save, backed by MemContext MCP tools.",
    apps: [APPS.qwenCode, APPS.kiro],
  },
  {
    id: "mcp",
    label: "MCP tools",
    description:
      "save_memory and search_memory wired in over MCP, configured for you by the installer.",
    apps: [
      APPS.vsCode,
      APPS.zed,
      APPS.warp,
      APPS.cline,
      APPS.windsurf,
      APPS.goose,
    ],
  },
  {
    id: "web",
    label: "Web connectors",
    description:
      "Remote MCP with OAuth. Add MemContext as a connector and sign in from the browser.",
    apps: [APPS.claudeAi, APPS.chatGpt, APPS.gemini],
  },
];

export const MARQUEE_APPS: PluginApp[] = [
  APPS.claudeCode,
  APPS.codex,
  APPS.cursor,
  APPS.geminiCli,
  APPS.openCode,
  APPS.openClaw,
  APPS.hermes,
  APPS.amp,
  APPS.copilotCli,
  APPS.grokBuild,
  APPS.qwenCode,
  APPS.windsurf,
  APPS.cline,
  APPS.zed,
];

interface AppMarkIconProps {
  mark: AppMark;
  name: string;
  size?: number;
  className?: string;
}

export function AppMarkIcon({
  mark,
  name,
  size = 22,
  className = "",
}: AppMarkIconProps) {
  if (mark.kind === "icon") {
    const { Icon } = mark;
    return (
      <span className={`text-foreground ${className}`} aria-hidden>
        <Icon size={size} />
      </span>
    );
  }

  if (mark.kind === "image") {
    return (
      <Image
        src={mark.src}
        alt=""
        aria-hidden
        width={size}
        height={size}
        className={className}
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <span
      aria-hidden
      title={name}
      className={`relative inline-flex items-center justify-center rounded-md font-mono font-semibold tracking-tight text-foreground/90 ${className}`}
      style={{
        width: size + 4,
        height: size + 4,
        fontSize: Math.round(size * 0.5),
        background:
          "linear-gradient(145deg, rgba(232,97,60,0.22) 0%, rgba(232,97,60,0.06) 55%, rgba(255,255,255,0.02) 100%)",
        boxShadow:
          "inset 0 1px 0 rgba(255,255,255,0.12), inset 0 0 0 1px rgba(232,97,60,0.28)",
      }}
    >
      {mark.text}
    </span>
  );
}
