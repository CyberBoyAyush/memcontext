"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import {
  SquaresFour,
  Brain,
  Key,
  GearSix,
  List,
  X,
  Sun,
  Moon,
  Plugs,
  PuzzlePiece,
  User,
  SignOut,
  ArrowSquareOut,
  ShieldCheck,
  CaretUpDown,
  Check,
  CreditCard,
  Envelope,
  BookOpen,
  ShareNetwork,
  ChatsCircle,
  Vault,
  Buildings,
  Plus,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useState, useSyncExternalStore, useRef, useEffect } from "react";
import { useTheme } from "next-themes";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { signOut } from "@/lib/auth-client";
import { useSidebar } from "@/providers/sidebar-provider";
import { useWorkspace } from "@/providers/workspace-provider";
import { contextVaultVaultsQueryOptions } from "@/lib/queries/context-vault";

function useIsMounted() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

interface UserProfile {
  user: {
    id: string;
    name: string;
    email: string;
    image: string | null;
    role: string;
  };
}

interface SubscriptionData {
  plan: string;
  memoryCount: number;
  memoryLimit: number;
  contextDocumentsCount: number;
  contextDocumentsLimit: number;
  workspaceCount: number;
  workspaceLimit: number;
}

interface NavItem {
  label: string;
  href: string;
  icon: typeof SquaresFour;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const navGroups: NavGroup[] = [
  {
    title: "Core",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: SquaresFour },
      { label: "Memories", href: "/memories", icon: Brain },
      { label: "Context Vault", href: "/context-vault", icon: Vault },
      { label: "Memory Graph", href: "/memories/graph", icon: ShareNetwork },
      { label: "Sessions", href: "/sessions", icon: ChatsCircle },
    ],
  },
  {
    title: "Developer",
    items: [
      { label: "API Keys", href: "/api-keys", icon: Key },
      { label: "Plugins", href: "/plugins", icon: PuzzlePiece },
      { label: "MCP Setup", href: "/mcp", icon: Plugs },
      { label: "Docs", href: "https://docs.memcontext.in", icon: BookOpen },
    ],
  },
  {
    title: "Account",
    items: [
      { label: "Subscription", href: "/subscription", icon: CreditCard },
      { label: "Settings", href: "/settings", icon: GearSix },
    ],
  },
];

const adminNavItem = {
  label: "Admin",
  href: "/legend",
  icon: ShieldCheck,
};

function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  // Pick the single most-specific internal nav href that matches the current
  // pathname so child routes (e.g. /memories/graph) don't also activate their
  // parent (/memories) via prefix matching.
  const activeNavHref = (() => {
    const internalHrefs = navGroups
      .flatMap((g) => g.items)
      .map((i) => i.href)
      .filter((href) => !href.startsWith("http"));
    let best: string | null = null;
    for (const href of internalHrefs) {
      if (pathname === href || pathname.startsWith(href + "/")) {
        if (!best || href.length > best.length) best = href;
      }
    }
    return best;
  })();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const { collapsed, setCollapsed, hoverPeek, setHoverPeek } = useSidebar();
  const {
    activeWorkspace,
    activeWorkspaceId,
    setActiveWorkspaceId,
    workspaces,
  } = useWorkspace();
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useIsMounted();
  const profileRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);

  const { data: profile } = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.get<UserProfile>("/api/user/profile"),
  });

  const { data: subscription } = useQuery({
    queryKey: ["subscription", activeWorkspaceId],
    queryFn: () =>
      api.get<SubscriptionData>(
        `/api/user/subscription?workspaceId=${activeWorkspaceId}`,
      ),
    enabled: !!activeWorkspaceId,
  });
  const { data: vaultsData } = useQuery(
    contextVaultVaultsQueryOptions(activeWorkspaceId),
  );

  const usagePercentage = Math.min(
    ((subscription?.memoryCount ?? 0) / (subscription?.memoryLimit ?? 1)) * 100,
    100,
  );

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        profileRef.current &&
        !profileRef.current.contains(event.target as Node)
      ) {
        setProfileOpen(false);
      }
      if (
        workspaceRef.current &&
        !workspaceRef.current.contains(event.target as Node)
      ) {
        setWorkspaceOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const user = profile?.user;

  return (
    <>
      {/* Mobile menu button - only show when sidebar is closed */}
      {!mobileOpen && (
        <Button
          variant="ghost"
          size="icon"
          className="fixed top-4 left-4 z-50 md:hidden cursor-pointer"
          onClick={() => setMobileOpen(true)}
        >
          <List className="h-5 w-5" weight="bold" />
        </Button>
      )}

      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-background/20 backdrop-blur-md md:hidden animate-backdrop-fade-in"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed left-0 top-0 z-40 h-screen bg-background/95 backdrop-blur-sm transition-all duration-300 overflow-visible",
          mobileOpen ? "translate-x-0 w-64" : "-translate-x-full",
          "md:translate-x-0",
          collapsed ? "md:w-16" : hoverPeek ? "md:w-60" : "md:w-64",
        )}
      >
        {/* Desktop collapse button - vertical bar on the right edge */}
        {/* Wide transparent hover area prevents wobble when sidebar shrinks */}
        <button
          className={cn(
            "hidden md:flex absolute top-1/2 -translate-y-1/2 z-50 items-center justify-end cursor-pointer py-4 group transition-all duration-200",
            hoverPeek ? "-right-8 pr-6 pl-2" : "-right-4 pr-2 pl-2",
          )}
          onClick={() => setCollapsed(!collapsed)}
          onMouseEnter={() => !collapsed && setHoverPeek(true)}
          onMouseLeave={() => setHoverPeek(false)}
        >
          <div className="w-1 h-8 rounded-full bg-border-hover transition-all duration-200 group-hover:h-12 group-hover:bg-foreground-muted" />
        </button>

        <div className="flex h-full flex-col">
          {/* Logo */}
          <div
            className={cn(
              "flex h-16 items-center justify-between shrink-0 transition-all duration-300 px-6",
              collapsed && "md:px-3 md:justify-center",
            )}
          >
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 font-semibold text-lg group"
              onClick={() => setMobileOpen(false)}
            >
              {/* Glass logo container */}
              <div className="relative shrink-0">
                <div
                  className="absolute -top-[0.5px] -left-[0.5px] w-6 h-6 rounded-lg blur-[0.5px]"
                  style={{
                    background:
                      "radial-gradient(ellipse at top left, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0.3) 30%, transparent 60%)",
                  }}
                />
                <div
                  className="relative w-8 h-8 rounded-lg backdrop-blur-sm flex items-center justify-center overflow-hidden group-hover:opacity-80 transition-all"
                  style={{
                    backgroundColor: "#111111",
                    border: "1px solid rgba(255,255,255,0.1)",
                  }}
                >
                  <div className="absolute inset-0 bg-gradient-to-br from-white/10 via-transparent to-transparent" />
                  <Image
                    src="/sign.png"
                    alt="MemContext Logo"
                    width={20}
                    height={20}
                    className="w-5 h-5 relative z-10"
                  />
                </div>
              </div>
              <span
                className={cn(
                  "group-hover:opacity-80 transition-opacity whitespace-nowrap",
                  collapsed && "md:hidden",
                )}
              >
                MemContext
              </span>
            </Link>
            {/* Mobile close button */}
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden h-8 w-8 cursor-pointer"
              onClick={() => setMobileOpen(false)}
            >
              <X className="h-5 w-5" weight="bold" />
            </Button>
          </div>

          {/* Navigation */}
          <nav
            className={cn(
              "flex-1 min-h-0 overflow-y-auto transition-all duration-300 px-3 py-3",
              collapsed && "md:p-2",
            )}
            aria-label="Main navigation"
          >
            {!collapsed && workspaces.length > 0 && (
              <div className="relative mb-3" ref={workspaceRef}>
                <div className="mb-1.5 flex items-center gap-2 px-1 text-[10px] font-semibold uppercase tracking-widest text-foreground-subtle">
                  <Buildings className="h-3.5 w-3.5" weight="duotone" />
                  Active workspace
                </div>
                <button
                  type="button"
                  onClick={() => setWorkspaceOpen((open) => !open)}
                  className="inline-flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-3 text-xs font-medium text-foreground transition-colors hover:border-border-hover hover:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent/20"
                >
                  <span className="truncate">
                    {activeWorkspace?.name ?? "Select workspace"}
                  </span>
                  <CaretUpDown
                    className="h-3.5 w-3.5 shrink-0 text-foreground-muted"
                    weight="bold"
                  />
                </button>

                {workspaceOpen && (
                  <div className="absolute left-0 right-0 top-full z-[81] mt-1.5 overflow-hidden rounded-xl border border-border bg-surface-elevated p-1.5 shadow-lg animate-scale-in">
                    <div className="max-h-56 overflow-y-auto">
                      {workspaces.map((workspace) => {
                        const isActive = workspace.id === activeWorkspaceId;
                        return (
                          <button
                            key={workspace.id}
                            type="button"
                            onClick={() => {
                              setActiveWorkspaceId(workspace.id);
                              setWorkspaceOpen(false);
                            }}
                            className={cn(
                              "flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-xs transition-colors",
                              isActive
                                ? "bg-surface text-foreground"
                                : "text-foreground-muted hover:bg-surface hover:text-foreground",
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Buildings
                                className="h-3.5 w-3.5 shrink-0 text-foreground-subtle"
                                weight="duotone"
                              />
                              <span className="truncate">{workspace.name}</span>
                            </span>
                            {isActive && (
                              <Check className="h-3.5 w-3.5 shrink-0" weight="bold" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-1.5 border-t border-border pt-1.5">
                      <Link
                        href="/settings?workspaceAction=add#workspaces"
                        onClick={() => {
                          setWorkspaceOpen(false);
                          setMobileOpen(false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium text-foreground-muted transition-colors hover:bg-surface hover:text-foreground"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" weight="bold" />
                        Add workspace
                      </Link>
                      <Link
                        href="/settings?workspaceAction=manage#workspaces"
                        onClick={() => {
                          setWorkspaceOpen(false);
                          setMobileOpen(false);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium text-foreground-muted transition-colors hover:bg-surface hover:text-foreground"
                      >
                        <GearSix
                          className="h-3.5 w-3.5 shrink-0"
                          weight="duotone"
                        />
                        Manage workspaces
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            )}

            {navGroups.map((group, groupIndex) => (
              <div
                key={group.title}
                className={cn(groupIndex > 0 && "mt-3")}
                role="group"
                aria-label={group.title}
              >
                {/* Section label — hidden when collapsed on desktop */}
                <div
                  className={cn(
                    "px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-foreground-subtle select-none transition-opacity duration-200",
                    collapsed &&
                      "md:opacity-0 md:h-0 md:pb-0 md:overflow-hidden",
                    groupIndex === 0 ? "pt-0" : "pt-0.5",
                  )}
                >
                  {group.title}
                </div>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const isExternal = item.href.startsWith("http");
                    const isActive = !isExternal && activeNavHref === item.href;

                    const linkProps = isExternal
                      ? {
                          target: "_blank" as const,
                          rel: "noopener noreferrer",
                        }
                      : {};

                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        title={collapsed ? item.label : undefined}
                        {...linkProps}
                        className={cn(
                          "flex items-center gap-2.5 rounded-lg text-[13px] font-medium transition-all duration-200 px-3 py-2",
                          collapsed && "md:p-2 md:justify-center",
                          isActive
                            ? "bg-border text-sidebar-active border border-border"
                            : "text-foreground-muted hover:bg-surface-elevated hover:text-foreground border border-transparent",
                        )}
                      >
                        <item.icon
                          size={18}
                          className={cn(
                            "transition-colors shrink-0",
                            isActive
                              ? "text-sidebar-active"
                              : "text-foreground-muted",
                          )}
                          weight={isActive ? "fill" : "duotone"}
                        />
                        <span className={cn(collapsed && "md:hidden")}>
                          {item.label}
                        </span>
                        {isExternal && !collapsed && (
                          <ArrowSquareOut
                            size={14}
                            className="text-foreground-subtle ml-auto md:block hidden"
                            weight="bold"
                          />
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Admin section — kept separate with its own divider */}
            {user?.role === "admin" && (
              <div className="mt-4" role="group" aria-label="Admin">
                <div
                  className={cn(
                    "mb-1.5 border-t border-border/50",
                    collapsed && "md:border-t-0",
                  )}
                />
                <div
                  className={cn(
                    "px-4 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-widest text-amber-500/70 select-none transition-opacity duration-200",
                    collapsed &&
                      "md:opacity-0 md:h-0 md:pb-0 md:pt-0 md:overflow-hidden",
                  )}
                >
                  Admin
                </div>
                <Link
                  href={adminNavItem.href}
                  onClick={() => setMobileOpen(false)}
                  title={collapsed ? adminNavItem.label : undefined}
                  className={cn(
                    "flex items-center gap-2.5 rounded-lg text-[13px] font-medium transition-all duration-200 px-3 py-2",
                    collapsed && "md:p-2 md:justify-center",
                    pathname.startsWith("/legend")
                      ? "bg-amber-500/10 text-amber-500 border border-amber-500/20"
                      : "text-foreground-muted hover:bg-surface-elevated hover:text-foreground border border-transparent",
                  )}
                >
                  <adminNavItem.icon
                    className={cn(
                      "h-[18px] w-[18px] transition-colors shrink-0",
                      pathname.startsWith("/legend")
                        ? "text-amber-500"
                        : "text-foreground-muted",
                    )}
                    weight={pathname.startsWith("/legend") ? "fill" : "duotone"}
                  />
                  <span className={cn(collapsed && "md:hidden")}>
                    {adminNavItem.label}
                  </span>
                </Link>
              </div>
            )}
          </nav>

          {/* Footer */}
          <div
            className={cn(
              "shrink-0 border-t border-border space-y-2.5 transition-all duration-300 overflow-visible p-3",
              collapsed && "md:p-2",
            )}
          >
            {/* Usage / Plan Card */}
            <div
              className={cn(
                "rounded-xl bg-surface-elevated/50 border border-border overflow-hidden",
                collapsed && "md:hidden",
              )}
            >
              <div className="p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-foreground-muted">
                    {subscription?.plan ?? activeWorkspace?.billingOwnerPlan ?? "Free"} plan
                  </span>
                  <span className="text-[10px] text-foreground-subtle">
                    {subscription?.memoryCount ?? 0}
                    <span className="text-foreground-subtle/70">
                      {" "}
                      / {subscription?.memoryLimit ?? 0} memories
                    </span>
                  </span>
                </div>
                <div className="h-1 rounded-full bg-border overflow-hidden">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-700 ease-out",
                      usagePercentage >= 90
                        ? "bg-error"
                        : usagePercentage >= 70
                          ? "bg-warning"
                          : "bg-accent",
                    )}
                    style={{ width: `${usagePercentage}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-foreground-subtle pt-0.5">
                  <span>
                    Documents{" "}
                    <span className="text-foreground-muted font-medium tabular-nums">
                      {subscription?.contextDocumentsCount ?? 0}/
                      {subscription?.contextDocumentsLimit ?? 0}
                    </span>
                  </span>
                  <span className="h-2.5 w-px bg-border" />
                  <span>
                    Vaults{" "}
                    <span className="text-foreground-muted font-medium tabular-nums">
                      {vaultsData?.vaults.length ?? 0}/
                      {subscription?.workspaceLimit ?? 0}
                    </span>
                  </span>
                </div>
              </div>
              <Link
                href="/subscription"
                onClick={() => setMobileOpen(false)}
                className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-accent hover:bg-accent/5 border-t border-border transition-colors"
              >
                <CreditCard size={12} weight="bold" />
                Workspace billing
              </Link>
            </div>

            {/* User Profile */}
            <div className="relative" ref={profileRef}>
              {profileOpen && mounted && (
                <div
                  className={cn(
                    "absolute z-[100] rounded-xl border border-border bg-surface shadow-xl animate-scale-in overflow-hidden bottom-full left-0 right-0 mb-2",
                    collapsed &&
                      "md:bottom-0 md:left-full md:right-auto md:ml-2 md:mb-0 md:w-56",
                  )}
                >
                  {/* User Info */}
                  <div className="px-3 py-2.5 border-b border-border">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-full bg-surface-elevated border border-border overflow-hidden flex items-center justify-center shrink-0">
                        {user?.image ? (
                          <Image
                            src={user.image}
                            alt={user.name || "User"}
                            width={36}
                            height={36}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <User
                            className="h-4 w-4 text-foreground-muted"
                            weight="duotone"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">
                          {user?.name || "User"}
                        </p>
                        <p className="text-xs text-foreground-muted truncate capitalize">
                          {(subscription?.plan ?? "free").toLowerCase()} plan
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="p-1.5">
                    <button
                      onClick={() => {
                        router.push("/settings");
                        setProfileOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 text-sm text-foreground-muted hover:text-foreground hover:bg-surface-elevated rounded-lg transition-colors"
                    >
                      <GearSix className="h-4 w-4" weight="duotone" />
                      Settings
                    </button>
                    <button
                      onClick={() =>
                        setTheme(resolvedTheme === "dark" ? "light" : "dark")
                      }
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 text-sm text-foreground-muted hover:text-foreground hover:bg-surface-elevated rounded-lg transition-colors"
                    >
                      {resolvedTheme === "dark" ? (
                        <>
                          <Sun className="h-4 w-4" weight="duotone" />
                          Light Mode
                        </>
                      ) : (
                        <>
                          <Moon className="h-4 w-4" weight="duotone" />
                          Dark Mode
                        </>
                      )}
                    </button>
                    <div className="my-1 border-t border-border" />
                    <a
                      href="mailto:hi@aysh.me"
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 text-sm text-foreground-muted hover:text-foreground hover:bg-surface-elevated rounded-lg transition-colors"
                    >
                      <Envelope className="h-4 w-4" weight="duotone" />
                      Report Issue
                    </a>
                    <a
                      href="https://aysh.me/X"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 text-sm text-foreground-muted hover:text-foreground hover:bg-surface-elevated rounded-lg transition-colors"
                    >
                      <XIcon className="h-4 w-4" />
                      Chat on X
                      <ArrowSquareOut
                        className="h-3 w-3 text-foreground-subtle ml-auto"
                        weight="bold"
                      />
                    </a>
                    <div className="my-1 border-t border-border" />
                    <button
                      onClick={async () => {
                        await signOut();
                        router.push("/login");
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 text-sm text-error hover:bg-error/10 rounded-lg transition-colors"
                    >
                      <SignOut className="h-4 w-4" weight="duotone" />
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
              <button
                onClick={() => setProfileOpen(!profileOpen)}
                title={collapsed ? user?.name || "User" : undefined}
                className={cn(
                  "w-full flex items-center cursor-pointer rounded-xl border transition-colors gap-2.5 p-2",
                  collapsed && "md:p-2 md:justify-center",
                  profileOpen
                    ? "bg-surface-elevated border-border"
                    : "bg-surface border-border/50 hover:bg-surface-elevated hover:border-border",
                )}
              >
                <div className="w-8 h-8 rounded-full bg-surface-elevated border border-border overflow-hidden flex items-center justify-center shrink-0">
                  {user?.image ? (
                    <Image
                      src={user.image}
                      alt={user.name || "User"}
                      width={32}
                      height={32}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User
                      className="h-4 w-4 text-foreground-muted"
                      weight="duotone"
                    />
                  )}
                </div>
                <div
                  className={cn(
                    "flex-1 min-w-0 text-left",
                    collapsed && "md:hidden",
                  )}
                >
                  <p className="text-sm font-medium truncate">
                    {user?.name || "User"}
                  </p>
                  <p className="text-xs text-foreground-muted truncate">
                    {user?.email || "Loading..."}
                  </p>
                </div>
                <CaretUpDown
                  className={cn(
                    "h-4 w-4 text-foreground-muted shrink-0",
                    collapsed && "md:hidden",
                  )}
                  weight="bold"
                />
              </button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
