"use client";

import { CopyButton } from "./copy-button";

export const INSTALL_COMMAND = "npx memcontext-plugin install";

interface InstallCommandProps {
  command?: string;
  size?: "md" | "lg";
  className?: string;
}

export function InstallCommand({
  command = INSTALL_COMMAND,
  size = "lg",
  className = "",
}: InstallCommandProps) {
  const isLarge = size === "lg";

  return (
    <div className={`group relative w-full max-w-xl text-left ${className}`}>
      {/* Warm halo that brightens on hover */}
      <div
        aria-hidden
        className="pointer-events-none absolute -inset-3 rounded-2xl opacity-50 blur-2xl transition-opacity duration-500 group-hover:opacity-80"
        style={{
          background:
            "radial-gradient(ellipse at 30% 50%, rgba(232,97,60,0.22) 0%, transparent 70%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -top-px -left-px h-8 w-24 rounded-xl blur-[0.5px]"
        style={{
          background:
            "radial-gradient(ellipse at top left, rgba(255,255,255,0.45) 0%, rgba(255,255,255,0.12) 40%, transparent 70%)",
        }}
      />
      <div
        className={`relative flex items-center gap-3 overflow-hidden rounded-xl border border-white/[0.09] backdrop-blur-sm ${
          isLarge ? "py-2.5 pl-4 pr-2.5 sm:pl-5" : "py-2 pl-3.5 pr-2"
        }`}
        style={{
          background:
            "linear-gradient(180deg, rgba(22,22,22,0.92) 0%, rgba(13,13,13,0.95) 100%)",
          boxShadow:
            "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px -12px rgba(0,0,0,0.7)",
        }}
      >
        <span
          aria-hidden
          className={`select-none font-mono font-semibold text-accent ${
            isLarge ? "text-sm sm:text-base" : "text-sm"
          }`}
        >
          $
        </span>
        <code
          className={`min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-foreground [scrollbar-width:none] ${
            isLarge ? "text-sm sm:text-base" : "text-[13px] sm:text-sm"
          }`}
        >
          {command}
        </code>
        <CopyButton
          value={command}
          label={`Copy "${command}"`}
          showText={isLarge}
        />
      </div>
    </div>
  );
}
