"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import type { PlanFeatures } from "@/lib/billing/plan";
import {
  BarChart3,
  Megaphone,
  Bell,
  Bot,
  CalendarDays,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Crown,
  GitBranch,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Radar,
  Radio,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  TextQuote,
  User,
  UserCog,
  Users,
  UsersRound,
  Webhook,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { hasMinRole, type AccountRole } from "@/lib/auth/roles";

// Per-role chip metadata used in the sidebar's account strip + the
// Members tab roster. Keeping this near both consumers in a single
// place avoids drift between the two surfaces — when a designer
// wants to recolour "agent" rows, this is the one diff.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    // Amber: scarce, immutable, "the boss" — gets visual emphasis.
    className:
      "border-amber-500/40 bg-amber-500/10 text-amber-300",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    // Primary-tinted: significant but not as scarce as owner.
    className:
      "border-primary/40 bg-primary/10 text-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    // Neutral slate: the operational default.
    className:
      "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: User,
    labelKey: "roleViewer",
    // Muted slate: read-only role; visually quieter than agent.
    className:
      "border-border bg-card text-muted-foreground",
  },
};
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  /**
   * When true, the nav row renders a small "Beta" chip after the label.
   * Purely informational — doesn't affect routing or access.
   */
  beta?: boolean;
  /**
   * Pro-plan feature this nav item requires (src/lib/billing/plan.ts).
   * Hidden entirely (not just disabled) for a Starter account — the
   * server-side gate (requireFeature/requireWriteFeature) is the real
   * enforcement; this just avoids advertising a route that would 403.
   */
  feature?: keyof PlanFeatures;
  /** Minimum account role that sees this item (settings-class pages). */
  minRole?: AccountRole;
}

// Grouped by what the person is trying to do, daily use first.
const navSections: { labelKey: string; items: NavItem[] }[] = [
  {
    labelKey: "sectionService",
    items: [
      { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard },
      { href: "/inbox", labelKey: "inbox", icon: MessageSquare },
      { href: "/copiloto", labelKey: "copilot", icon: Radar, feature: "aiCopilot" },
      { href: "/agenda", labelKey: "agenda", icon: CalendarDays },
      { href: "/respostas-rapidas", labelKey: "quickReplies", icon: TextQuote },
      { href: "/notifications", labelKey: "notifications", icon: Bell },
    ],
  },
  {
    labelKey: "sectionCrm",
    items: [
      { href: "/pipelines", labelKey: "pipelines", icon: GitBranch },
      { href: "/contacts", labelKey: "contacts", icon: Users },
      { href: "/broadcasts", labelKey: "broadcasts", icon: Radio },
    ],
  },
  {
    labelKey: "sectionAi",
    items: [
      { href: "/agents", labelKey: "aiAgents", icon: Bot },
      { href: "/automations", labelKey: "automations", icon: Zap },
      { href: "/flows", labelKey: "flows", icon: Workflow, beta: true, feature: "flows" },
    ],
  },
  {
    labelKey: "sectionChannels",
    items: [
      { href: "/connection", labelKey: "connection", icon: Smartphone },
      { href: "/integrations", labelKey: "integrations", icon: Webhook, minRole: "admin" },
    ],
  },
  {
    labelKey: "sectionTraffic",
    items: [
      { href: "/reports", labelKey: "reports", icon: BarChart3, minRole: "admin" },
      { href: "/google-ads", labelKey: "googleAds", icon: Search, minRole: "admin" },
      { href: "/meta-ads", labelKey: "metaAds", icon: Megaphone, minRole: "admin" },
    ],
  },
];

// Pinned below the scrolling area, so it never depends on scrolling.
const settingsItem: NavItem = { href: "/settings", labelKey: "settings", icon: Settings };

const CLOSED_GROUPS_KEY = "sidebar-closed-groups";

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
}

import { useTranslations } from "next-intl";

export function Sidebar({ open = false, onClose }: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole, planFeatures, signOut } = useAuth();
  const visibleSections = navSections
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (item) =>
          (!item.feature || planFeatures[item.feature]) &&
          (!item.minRole || (accountRole ? hasMinRole(accountRole, item.minRole) : false)),
      ),
    }))
    .filter((section) => section.items.length > 0);
  // Staff-only shortcut to /platform. The server (requirePlatformAdmin
  // in the /platform layout) is the real gate; this only decides
  // whether to show the link, so it fails closed on any error.
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  // Closed groups are stored (not the open ones), so "nothing saved"
  // already means everything is open.
  const [closedGroups, setClosedGroups] = useState<string[]>([]);
  const toggleGroup = (key: string) =>
    setClosedGroups((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      try {
        localStorage.setItem(CLOSED_GROUPS_KEY, JSON.stringify(next));
      } catch {
        /* preference just won't persist */
      }
      return next;
    });
  // Desktop-only "icons only" mode, remembered per browser. Read after
  // mount (not in the initial state) so server and client markup match.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore after mount to avoid a hydration mismatch
      setCollapsed(localStorage.getItem("sidebar-collapsed") === "1");
      const saved: unknown = JSON.parse(localStorage.getItem(CLOSED_GROUPS_KEY) ?? "[]");
      if (Array.isArray(saved)) setClosedGroups(saved.map(String));
    } catch {
      /* storage blocked: stay expanded */
    }
  }, []);
  const toggleCollapsed = () =>
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("sidebar-collapsed", next ? "1" : "0");
      } catch {
        /* preference just won't persist */
      }
      return next;
    });
  // Classes that only apply on lg+ (the mobile drawer is always full).
  const hideWhenCollapsed = collapsed ? "lg:hidden" : "";
  useEffect(() => {
    let cancelled = false;
    createClient()
      .rpc("is_platform_admin")
      .then(({ data, error }) => {
        if (!cancelled) setIsPlatformAdmin(!error && data === true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();
  // Only surface the account-name strip when it actually carries
  // information. A solo user's personal account is named after them
  // (the 017 signup trigger seeds it from `full_name`), so showing it
  // here would just duplicate the user name in the footer below. Once
  // the account is renamed or the user joins a shared account, the
  // name diverges and the strip becomes meaningful — that's the signal
  // we gate on. Wait for the profile fetch to settle first, otherwise
  // the strip flashes in once the row resolves (a layout jump).
  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  // Close the drawer when route changes — users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  useEffect(() => {
    onClose?.();
    // Only pathname drives this — onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Lock body scroll and allow Escape to close while the drawer is open on
  // mobile. No-ops on desktop because the sidebar isn't positioned there.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const isItemActive = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(href));

  const renderItem = (item: NavItem) => {
    const isActive = isItemActive(item.href);

    const showUnreadDot = item.href === "/inbox" && totalUnread > 0 && !isActive;

    // Unlike the inbox dot, the notifications count stays visible
    // even while the page is active: it reflects unread state
    // (cleared by marking notifications read), not "currently
    // viewing this section".
    const showNotificationBadge = item.href === "/notifications" && unreadNotifications > 0;

    return (
      <li key={item.href}>
        <Link
          href={item.href}
          title={collapsed ? t(item.labelKey as string) : undefined}
          aria-current={isActive ? "page" : undefined}
          className={cn(
            collapsed && "lg:justify-center lg:px-0",
            // Taller on mobile so fingers can hit the row reliably (44px or more).
            "relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-medium transition-colors lg:py-1",
            isActive
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-card-2 hover:text-foreground",
          )}
        >
          <item.icon className="h-[18px] w-[18px] shrink-0" />
          <span className={cn("flex-1 truncate", hideWhenCollapsed)}>{t(item.labelKey as string)}</span>
          {item.beta && (
            <span
              aria-label={t("beta")}
              className={cn(
                "rounded-full border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider",
                isActive
                  ? "border-primary-foreground/40 text-primary-foreground"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-300",
                hideWhenCollapsed,
              )}
            >
              {t("beta")}
            </span>
          )}
          {showUnreadDot && (
            <span
              aria-label={t("unreadConversations", { count: totalUnread })}
              className={cn("relative flex h-2 w-2", collapsed && "lg:absolute lg:right-3 lg:top-2")}
            >
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
          )}
          {showNotificationBadge && (
            <span
              aria-label={t("unreadNotifications", { count: unreadNotifications })}
              className={cn(
                "flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-semibold",
                isActive ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground",
                collapsed && "lg:absolute lg:right-1 lg:top-0",
              )}
            >
              {unreadNotifications > 9 ? "9+" : unreadNotifications}
            </span>
          )}
        </Link>
      </li>
    );
  };

  return (
    <>
      {/* Backdrop — only exists on mobile and only when open. Clicking
          it closes the drawer. Hidden from lg+ since the sidebar is
          part of the main flex row there. */}
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/70 backdrop-blur-sm transition-opacity lg:hidden",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
        )}
      />

      <aside
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          "fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col border-r border-border bg-sidebar",
          "transition-transform duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "-translate-x-full",
          // Desktop: static, always visible — reset all the mobile framing.
          "lg:static lg:z-0 lg:translate-x-0 lg:transition-none",
          collapsed ? "lg:w-[72px]" : "lg:w-[260px]",
        )}
        aria-label="Principal"
      >
        {/* Logo row. On mobile we put a close button here; on desktop the
            close button is hidden since the sidebar is always-visible. */}
        <div className={cn("flex h-16 shrink-0 items-center justify-between gap-2 border-b border-border px-4", collapsed && "lg:h-auto lg:flex-col lg:justify-center lg:gap-2 lg:px-2 lg:py-3")}>
          <Link href="/dashboard" className="flex min-w-0 items-center gap-3">
            <img src="/logo.png" alt="" className="h-9 w-9 shrink-0 rounded-xl object-contain" />
            <span className={cn("min-w-0", hideWhenCollapsed)}>
              <span className="block truncate font-display text-[15px] font-extrabold tracking-tight text-foreground">
                {t("title")}
              </span>
              {account?.name ? (
                <span className="block truncate text-[11px] text-muted-foreground">
                  {account.name}
                </span>
              ) : null}
            </span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeMenu")}
            className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
            title={collapsed ? "Expandir menu" : "Recolher menu"}
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:flex"
          >
            {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
          </button>
        </div>

        {/* Main navigation, grouped in sections that open and close */}
        <nav className={cn("flex-1 space-y-2 overflow-y-auto px-3 py-2", collapsed && "lg:px-2")}>
          {visibleSections.map((section) => {
            const closed = closedGroups.includes(section.labelKey);
            const hasActive = section.items.some((item) => isItemActive(item.href));
            // Unread counts must not disappear along with a closed group.
            const hiddenUnread =
              closed &&
              section.items.some(
                (item) =>
                  (item.href === "/inbox" && totalUnread > 0) ||
                  (item.href === "/notifications" && unreadNotifications > 0),
              );
            const listId = `nav-${section.labelKey}`;
            return (
              <div
                key={section.labelKey}
                className={cn(collapsed && "lg:border-t lg:border-border lg:pt-2 lg:first:border-t-0 lg:first:pt-0")}
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(section.labelKey)}
                  aria-expanded={!closed}
                  aria-controls={listId}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-3 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] transition-colors hover:bg-card-2 hover:text-foreground",
                    closed && hasActive ? "text-primary" : "text-muted-foreground/80",
                    hideWhenCollapsed,
                  )}
                >
                  <span className="flex-1 truncate text-left">{t(section.labelKey as string)}</span>
                  {hiddenUnread && <span aria-hidden className="h-2 w-2 rounded-full bg-primary" />}
                  <ChevronDown
                    aria-hidden
                    className={cn("h-3.5 w-3.5 shrink-0 transition-transform", closed && "-rotate-90")}
                  />
                </button>
                {/* The icons-only rail has no headers, so it shows everything. */}
                <ul
                  id={listId}
                  className={cn("mt-0.5 flex flex-col gap-0.5", closed && "hidden", closed && collapsed && "lg:flex")}
                >
                  {section.items.map(renderItem)}
                </ul>
              </div>
            );
          })}
        </nav>

        <div className={cn("shrink-0 border-t border-border px-3 py-1", collapsed && "lg:px-2")}>
          <ul>{renderItem(settingsItem)}</ul>
        </div>

        {/* User section */}
        <div className={cn("shrink-0 border-t border-border p-3", collapsed && "lg:px-2")}>
          {/* Account name display — surfaced only when the account
              name differs from the user's own name (see
              `showAccountStrip`). For a default solo account the two
              match, so we hide it to avoid duplicating the user name
              below; for renamed or shared accounts it tells the user
              which account they're acting in. */}
          {showAccountStrip && account?.name ? (
            <div className={cn("mb-2 flex items-center gap-2 px-3 text-xs text-muted-foreground", hideWhenCollapsed)}>
              <UsersRound className="size-3.5 shrink-0" />
              {/* `title=` exposes the full name on hover when it
                  gets truncated (long account names + narrow
                  sidebars). Cheap a11y win. */}
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole ? (
                // Always render the chip — owners used to be
                // invisible here, which made them indistinguishable
                // from admins at a glance. Now everyone sees their
                // role (with a colour cue) regardless of tier.
                (() => {
                  const meta = ROLE_CHIP[accountRole];
                  const Icon = meta.icon;
                  return (
                    <span
                      className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${meta.className}`}
                    >
                      <Icon className="size-3" />
                      {t(meta.labelKey as string)}
                    </span>
                  );
                })()
              ) : null}
            </div>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger className={cn("flex w-full items-center gap-3 rounded-xl border border-border bg-card-2 px-2.5 py-2 text-left transition-colors hover:bg-muted focus:bg-muted focus:outline-none data-popup-open:bg-muted", collapsed && "lg:justify-center lg:px-0")}>
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage
                    src={profile.avatar_url}
                    alt={profile.full_name ?? t("defaultAvatar")}
                  />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "U"}
                </AvatarFallback>
              </Avatar>
              <div className={cn("min-w-0 flex-1", hideWhenCollapsed)}>
                <p className="truncate text-sm font-medium text-foreground">
                  {profile?.full_name ?? t("defaultUser")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {profile?.email ?? ""}
                </p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="min-w-56 bg-popover text-popover-foreground ring-border"
            >
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=profile"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <User className="size-4" />
                {t("menuProfile")}
              </DropdownMenuItem>
              <DropdownMenuItem
                render={
                  <Link
                    href="/connection"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <Settings className="size-4" />
                {t("menuSettings")}
              </DropdownMenuItem>
              {isPlatformAdmin ? (
                <DropdownMenuItem
                  render={
                    <Link
                      href="/platform"
                      onClick={onClose}
                      className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                    />
                  }
                >
                  <ShieldCheck className="size-4" />
                  {t("menuPlatform")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem
                onClick={signOut}
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              >
                <LogOut className="size-4" />
                {t("menuSignOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  );
}
