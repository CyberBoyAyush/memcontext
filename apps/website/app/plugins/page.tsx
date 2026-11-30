import type { Metadata } from "next";
import { Header, Footer } from "@/components";
import {
  PluginsHero,
  PluginsSteps,
  PluginsFeatures,
  PluginsComparison,
  PluginsApps,
  PluginsInstall,
  PluginsCta,
} from "@/components/plugins";

export const metadata: Metadata = {
  title: "Plugins — MemContext",
  description:
    "One memory for every AI coding agent. MemContext plugins for Claude Code, Codex, Cursor, Gemini CLI, OpenCode and 20+ more remember your preferences, project decisions and where you left off — across apps and sessions.",
  alternates: { canonical: "https://memcontext.in/plugins" },
  openGraph: {
    title: "Plugins — MemContext",
    description:
      "One memory for every AI coding agent. Install with npx memcontext-plugin install.",
    url: "https://memcontext.in/plugins",
  },
};

export default function PluginsPage() {
  return (
    <>
      <Header />
      <main className="overflow-hidden">
        <PluginsHero />
        <PluginsSteps />
        <PluginsFeatures />
        <PluginsComparison />
        <PluginsApps />
        <PluginsInstall />
        <PluginsCta />
      </main>
      <Footer />
    </>
  );
}
