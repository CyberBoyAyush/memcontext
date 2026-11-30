import type { ReactNode } from "react";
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
import { OpenCodeIcon, VSCodeIcon } from "@/lib/mcp-config";

export const PLUGINS_GITHUB_URL =
  "https://github.com/CyberBoyAyush/memcontext-plugins";
export const PLUGINS_DOCS_URL = "https://docs.memcontext.in/guides/plugins";

export const PLUGIN_INSTALL_COMMAND = "npx memcontext-plugin install";
export const PLUGIN_STATUS_COMMAND = "npx memcontext-plugin status";
export const PLUGIN_LOGIN_COMMAND = "npx memcontext-plugin login";
export const PLUGIN_API_KEY_COMMAND = "npx memcontext-plugin login --api-key mc_...";

function Monogram({ text }: { text: string }) {
  return (
    <span className="flex h-full w-full items-center justify-center text-[9px] font-bold uppercase tracking-tight text-foreground-muted">
      {text}
    </span>
  );
}

export const PLUGIN_LOGOS = {
  claude: <Claude.Color className="w-6 h-6" />,
  codex: <OpenAI className="w-6 h-6" />,
  cursor: <Cursor className="w-6 h-6" />,
  gemini: <Gemini.Color className="w-6 h-6" />,
  opencode: <OpenCodeIcon />,
  hermes: <NousResearch className="w-6 h-6" />,
  grok: <Grok className="w-6 h-6" />,
  copilot: <GithubCopilot className="w-6 h-6" />,
  qwen: <Qwen.Color className="w-6 h-6" />,
  vscode: <VSCodeIcon />,
  cline: <Cline className="w-6 h-6" />,
  windsurf: <Windsurf className="w-6 h-6" />,
  goose: <Goose className="w-6 h-6" />,
} satisfies Record<string, ReactNode>;

export interface PluginStep {
  title: string;
  description: ReactNode;
  code?: { code: string; language: string; filename?: string }[];
}

export type PluginAppId =
  | "claude-code"
  | "codex"
  | "cursor"
  | "gemini"
  | "opencode"
  | "openclaw"
  | "hermes";

export interface PluginApp {
  id: PluginAppId;
  name: string;
  tabLabel: string;
  icon: ReactNode;
  summary: string;
  steps: PluginStep[];
  note?: ReactNode;
  signsInItself?: boolean;
}

const inlineCode =
  "px-1.5 py-0.5 rounded bg-surface-elevated font-mono text-[11px] text-foreground";

export const pluginApps: PluginApp[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    tabLabel: "Claude Code",
    icon: PLUGIN_LOGOS.claude,
    summary:
      "Session and per-prompt memory, capture, compaction handoff, skills and MCP.",
    steps: [
      {
        title: "Add the marketplace",
        description: "Run this inside Claude Code.",
        code: [
          {
            code: "/plugin marketplace add CyberBoyAyush/memcontext-plugins",
            language: "text",
          },
        ],
      },
      {
        title: "Install the plugin",
        description: "Then install MemContext from it.",
        code: [{ code: "/plugin install memcontext@memcontext", language: "text" }],
      },
    ],
  },
  {
    id: "codex",
    name: "Codex",
    tabLabel: "Codex",
    icon: PLUGIN_LOGOS.codex,
    summary:
      "Codex CLI and ChatGPT desktop: session and per-prompt memory, capture, skills and MCP.",
    steps: [
      {
        title: "Add the marketplace",
        description: "Run this in your terminal.",
        code: [
          {
            code: "codex plugin marketplace add CyberBoyAyush/memcontext-plugins",
            language: "bash",
          },
        ],
      },
      {
        title: "Install the plugin",
        description: "Then add MemContext from it.",
        code: [{ code: "codex plugin add memcontext@memcontext", language: "bash" }],
      },
    ],
    note: (
      <>
        Automatic memory hooks for Codex come from{" "}
        <code className={inlineCode}>{PLUGIN_INSTALL_COMMAND}</code>. The
        marketplace plugin alone adds skills and MCP tools.
      </>
    ),
  },
  {
    id: "cursor",
    name: "Cursor",
    tabLabel: "Cursor",
    icon: PLUGIN_LOGOS.cursor,
    summary:
      "Session memory, prompt recall, capture, rules, skills and MCP.",
    steps: [
      {
        title: "Open plugin settings",
        description: (
          <>
            In Cursor, go to{" "}
            <span className="font-medium text-foreground">
              Settings → Plugins → From GitHub repository
            </span>
            .
          </>
        ),
      },
      {
        title: "Paste the repository",
        description: "Add this repository and confirm the install.",
        code: [{ code: "CyberBoyAyush/memcontext-plugins", language: "text" }],
      },
    ],
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    tabLabel: "Gemini CLI",
    icon: PLUGIN_LOGOS.gemini,
    summary:
      "Session and per-prompt memory, capture, skills and MCP. Auto-updates from GitHub.",
    steps: [
      {
        title: "Install the extension",
        description: "Run this in your terminal.",
        code: [
          {
            code: "gemini extensions install https://github.com/CyberBoyAyush/memcontext-plugins --ref gemini",
            language: "bash",
          },
        ],
      },
    ],
  },
  {
    id: "opencode",
    name: "OpenCode / Kilo Code",
    tabLabel: "OpenCode / Kilo",
    icon: PLUGIN_LOGOS.opencode,
    summary:
      "Per-turn memory, capture, compaction handoff, skills and MCP via the opencode-memcontext npm package.",
    steps: [
      {
        title: "Add the plugin to your config",
        description: (
          <>
            OpenCode 2.x uses the <code className={inlineCode}>plugins</code>{" "}
            key. OpenCode 1.x and Kilo Code use{" "}
            <code className={inlineCode}>plugin</code>. It updates from npm on
            restart.
          </>
        ),
        code: [
          {
            code: `{ "plugins": ["opencode-memcontext@latest"] }`,
            language: "json",
            filename: "opencode.json · OpenCode 2.x",
          },
          {
            code: `{ "plugin": ["opencode-memcontext@latest"] }`,
            language: "json",
            filename: "OpenCode 1.x · Kilo Code",
          },
        ],
      },
    ],
  },
  {
    id: "openclaw",
    name: "OpenClaw",
    tabLabel: "OpenClaw",
    icon: <Monogram text="OC" />,
    summary:
      "Per-prompt memory, capture, memory tools and /remember, /recall commands.",
    signsInItself: true,
    steps: [
      {
        title: "Install the plugin",
        description: "Run this in your terminal.",
        code: [
          { code: "openclaw plugins install openclaw-memcontext", language: "bash" },
        ],
      },
      {
        title: "Run setup",
        description:
          "Setup connects your MemContext account, so no separate sign-in is needed.",
        code: [{ code: "openclaw memcontext setup", language: "bash" }],
      },
    ],
  },
  {
    id: "hermes",
    name: "Hermes Agent",
    tabLabel: "Hermes",
    icon: PLUGIN_LOGOS.hermes,
    summary: "Per-turn memory, capture, skills and MCP via a Python plugin.",
    steps: [
      {
        title: "Install with the installer",
        description: "Hermes is set up by the MemContext installer.",
        code: [
          { code: "npx memcontext-plugin install --only hermes", language: "bash" },
        ],
      },
    ],
  },
];

export interface SupportedApp {
  name: string;
  logo?: ReactNode;
}

export interface SupportedAppGroup {
  title: string;
  description: string;
  apps: SupportedApp[];
}

export const supportedAppGroups: SupportedAppGroup[] = [
  {
    title: "Full plugins",
    description: "Memory at start, per-prompt recall, capture, handoff, skills",
    apps: [
      { name: "Claude Code", logo: PLUGIN_LOGOS.claude },
      { name: "Codex", logo: PLUGIN_LOGOS.codex },
      { name: "Cursor", logo: PLUGIN_LOGOS.cursor },
      { name: "Gemini CLI", logo: PLUGIN_LOGOS.gemini },
      { name: "OpenCode", logo: PLUGIN_LOGOS.opencode },
      { name: "Kilo Code" },
      { name: "OpenClaw" },
      { name: "Hermes", logo: PLUGIN_LOGOS.hermes },
      { name: "Antigravity" },
      { name: "Amp" },
    ],
  },
  {
    title: "Skills + MCP",
    description: "Skills and MCP tools, plus hooks where the app allows",
    apps: [
      { name: "Grok Build", logo: PLUGIN_LOGOS.grok },
      { name: "Copilot CLI", logo: PLUGIN_LOGOS.copilot },
      { name: "Qwen Code", logo: PLUGIN_LOGOS.qwen },
      { name: "Factory Droid" },
      { name: "Devin" },
      { name: "Augment" },
      { name: "Kiro" },
    ],
  },
  {
    title: "MCP tools",
    description: "MemContext MCP tools, added to the app's MCP config",
    apps: [
      { name: "VS Code", logo: PLUGIN_LOGOS.vscode },
      { name: "Cline", logo: PLUGIN_LOGOS.cline },
      { name: "Windsurf", logo: PLUGIN_LOGOS.windsurf },
      { name: "Goose", logo: PLUGIN_LOGOS.goose },
      { name: "Zed" },
      { name: "Warp" },
    ],
  },
];

export const pluginCommands: { command: string; description: string }[] = [
  {
    command: "npx memcontext-plugin install --only claude-code,cursor",
    description: "Install into specific apps",
  },
  {
    command: "npx memcontext-plugin install --dry-run",
    description: "Show every step, change nothing",
  },
  {
    command: "npx memcontext-plugin update",
    description: "Refresh every installed plugin",
  },
  { command: PLUGIN_STATUS_COMMAND, description: "Connection and current project" },
  {
    command: "npx memcontext-plugin list",
    description: "Supported apps, detected and installed",
  },
  {
    command: "npx memcontext-plugin uninstall --all",
    description: "Remove from every app",
  },
  { command: "npx memcontext-plugin logout", description: "Sign out on this machine" },
];
