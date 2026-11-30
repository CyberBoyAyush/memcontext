import type { ReactNode } from "react";
import { PLUGIN_LOGOS } from "@/lib/plugins-config";

export interface SessionClientInfo {
  name: string;
  logo: ReactNode | null;
  monogram: string;
}

const KNOWN_CLIENTS: Record<string, { name: string; logo?: ReactNode }> = {
  "claude-code": { name: "Claude Code", logo: PLUGIN_LOGOS.claude },
  claude: { name: "Claude", logo: PLUGIN_LOGOS.claude },
  codex: { name: "Codex", logo: PLUGIN_LOGOS.codex },
  cursor: { name: "Cursor", logo: PLUGIN_LOGOS.cursor },
  "gemini-cli": { name: "Gemini CLI", logo: PLUGIN_LOGOS.gemini },
  gemini: { name: "Gemini CLI", logo: PLUGIN_LOGOS.gemini },
  opencode: { name: "OpenCode", logo: PLUGIN_LOGOS.opencode },
  kilo: { name: "Kilo Code" },
  "kilo-code": { name: "Kilo Code" },
  openclaw: { name: "OpenClaw" },
  hermes: { name: "Hermes Agent", logo: PLUGIN_LOGOS.hermes },
  grok: { name: "Grok Build", logo: PLUGIN_LOGOS.grok },
  copilot: { name: "Copilot CLI", logo: PLUGIN_LOGOS.copilot },
  "copilot-cli": { name: "Copilot CLI", logo: PLUGIN_LOGOS.copilot },
  qwen: { name: "Qwen Code", logo: PLUGIN_LOGOS.qwen },
  "qwen-code": { name: "Qwen Code", logo: PLUGIN_LOGOS.qwen },
  vscode: { name: "VS Code", logo: PLUGIN_LOGOS.vscode },
  cline: { name: "Cline", logo: PLUGIN_LOGOS.cline },
  windsurf: { name: "Windsurf", logo: PLUGIN_LOGOS.windsurf },
  goose: { name: "Goose", logo: PLUGIN_LOGOS.goose },
};

function titleCase(id: string) {
  return id
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function monogramFor(name: string) {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export function getSessionClient(client: string | null): SessionClientInfo {
  if (!client) return { name: "Unknown app", logo: null, monogram: "?" };
  const known = KNOWN_CLIENTS[client.toLowerCase()];
  const name = known?.name ?? titleCase(client);
  return { name, logo: known?.logo ?? null, monogram: monogramFor(name) };
}

export function shortSessionKey(key: string, max = 14) {
  return key.length > max ? `${key.slice(0, max - 1)}…` : key;
}
