"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
} from "framer-motion";
import {
  useEffect,
  useMemo,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useTheme } from "@/components/ThemeProvider";
import { createClient } from "@/lib/supabase/client";
import type { SupportPermission, SupportStaffRole } from "@/lib/support";
import {
  getVisibleSupportNavigation,
  isSupportPortalRouteActive,
  SUPPORT_GROUP_LABELS,
  supportRoleLabel,
  type SupportNavigationItem,
  type SupportNavIconName,
} from "@/lib/support-portal-navigation";
import SupportNotificationBell from "@/components/support-portal/SupportNotificationBell";
import { formatSupportNotificationBadgeCount } from "@/lib/support-notifications-client";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

export type SupportShellStaff = {
  email: string | null;
  fullName: string | null;
  role: SupportStaffRole;
  permissions: readonly SupportPermission[];
};

const iconContent: Record<SupportNavIconName, ReactNode> = {
  dashboard: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="5" rx="1.5" />
      <rect x="13.5" y="11.5" width="7" height="9" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  tickets: (
    <>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
      <path d="M8 10h8M8 14h5" />
    </>
  ),
  bell: (
    <>
      <path d="M6.5 9.5a5.5 5.5 0 1 1 11 0c0 4.5 1.8 6 1.8 6H4.7s1.8-1.5 1.8-6" />
      <path d="M10 18.5a2 2 0 0 0 4 0" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <circle cx="16.5" cy="9" r="2.2" />
      <path d="M15.8 19h4.7a4.2 4.2 0 0 0-3.2-4.1" />
    </>
  ),
  chart: (
    <>
      <path d="M4 19.5h16" />
      <rect x="6" y="11" width="3" height="6" rx="0.8" />
      <rect x="10.8" y="6.5" width="3" height="10.5" rx="0.8" />
      <rect x="15.5" y="9" width="3" height="8" rx="0.8" />
    </>
  ),
  shield: (
    <path d="M12 3.2 5 6.2v5.4c0 4.6 3 8.4 7 9.4 4-1 7-4.8 7-9.4V6.2l-7-3z" />
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" />,
  chevron: <path d="m6 9 6 6 6-6" />,
  logout: (
    <>
      <path d="M10 17l5-5-5-5M15 12H4" />
      <path d="M13 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5" />
    </>
  ),
};

function SupportIcon({
  name,
  className = styles.navIcon,
}: {
  name: SupportNavIconName;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.7}
      viewBox="0 0 24 24"
    >
      {iconContent[name]}
    </svg>
  );
}

function SidebarContents({
  collapsed,
  items,
  mobile = false,
  onCloseMobile,
  onNavigate,
  pathname,
  staff,
  unreadNotifications = 0,
}: {
  collapsed: boolean;
  items: readonly SupportNavigationItem[];
  mobile?: boolean;
  onCloseMobile?: () => void;
  onNavigate: () => void;
  pathname: string;
  staff: SupportShellStaff;
  unreadNotifications?: number;
}) {
  const groups: readonly ("workspace" | "governance")[] = [
    "workspace",
    "governance",
  ];
  const displayName = staff.fullName || staff.email || "Support account";
  const unreadBadge = formatSupportNotificationBadgeCount(unreadNotifications);

  return (
    <div
      className={`${styles.sidebarInner} ${collapsed && !mobile ? styles.sidebarCollapsed : ""}`}
    >
      <div className={styles.brandRow}>
        <Link className={styles.brand} href="/support-portal" onClick={onNavigate}>
          <span className={styles.brandMark}>S</span>
          <span className={styles.brandCopy}>
            <span className={styles.brandTitle}>Support Portal</span>
            <span className={styles.brandSub}>Team Workspace</span>
          </span>
        </Link>
        {mobile && onCloseMobile && (
          <button
            aria-label="Close navigation"
            className={styles.actionButton}
            onClick={onCloseMobile}
            type="button"
          >
            <SupportIcon name="close" />
          </button>
        )}
      </div>

      <nav aria-label="Support Portal Navigation" className={styles.navScroll}>
        {groups.map((group) => {
          const groupItems = items.filter((item) => item.group === group);
          if (groupItems.length === 0) return null;

          return (
            <div className={styles.navGroup} key={group}>
              <span className={styles.navGroupLabel}>
                {SUPPORT_GROUP_LABELS[group]}
              </span>
              {groupItems.map((item) => {
                const active = isSupportPortalRouteActive(pathname, item.href);
                return (
                  <Link
                    aria-current={active ? "page" : undefined}
                    className={`${styles.navItem} ${active ? styles.navItemActive : ""}`}
                    href={item.href}
                    key={item.href}
                    onClick={onNavigate}
                    title={collapsed && !mobile ? item.label : undefined}
                  >
                    <SupportIcon name={item.icon} />
                    <span className={styles.navLabel}>{item.label}</span>
                    {item.href === "/support-portal/notifications" &&
                      unreadBadge && (
                        <span
                          aria-label={`${unreadNotifications} unread notifications`}
                          className={styles.navBadgePill}
                        >
                          {unreadBadge}
                        </span>
                      )}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className={styles.sidebarFooter}>
        <span className={styles.footerName}>{displayName}</span>
        <span className={styles.footerRole}>{supportRoleLabel(staff.role)}</span>
      </div>
    </div>
  );
}

export default function SupportWorkspaceShell({
  children,
  staff,
}: {
  children: ReactNode;
  staff: SupportShellStaff;
}) {
  const pathname = usePathname() ?? "/support-portal";
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const reduceMotion = useReducedMotion();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  const visibleItems = useMemo(
    () => getVisibleSupportNavigation(staff.permissions),
    [staff.permissions],
  );
  const currentPage = visibleItems.find((item) =>
    isSupportPortalRouteActive(pathname, item.href),
  );
  const displayName = staff.fullName || staff.email || "Support account";

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setProfileOpen(false);
        setMobileOpen(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  function closeMenus() {
    setMobileOpen(false);
    setProfileOpen(false);
  }

  function handleNavigationClick(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('a[href^="/support-portal"]')
    ) {
      closeMenus();
    }
  }

  async function handleSignOut() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError("");

    try {
      const { error } = await createClient().auth.signOut();
      if (error) {
        setLogoutError("Unable to sign out right now. Please try again.");
        return;
      }
      router.replace("/support-portal/login");
      router.refresh();
    } catch {
      setLogoutError("Unable to sign out right now. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={styles.shell}
        data-support-theme={theme}
        onClickCapture={handleNavigationClick}
      >
        <div className={styles.desktopLayout}>
          <motion.aside
            animate={{ width: collapsed ? 76 : 264 }}
            className={styles.desktopSidebar}
            initial={false}
            transition={{
              duration: reduceMotion ? 0 : 0.2,
              ease: [0.2, 0.8, 0.2, 1],
            }}
          >
            <SidebarContents
              collapsed={collapsed}
              items={visibleItems}
              onNavigate={closeMenus}
              pathname={pathname}
              staff={staff}
              unreadNotifications={unreadNotifications}
            />
          </motion.aside>

          <div className={styles.main}>
            <header className={styles.header}>
              <div className={styles.headerLeading}>
                <button
                  aria-expanded={mobileOpen}
                  aria-label="Open support navigation"
                  className={`${styles.actionButton} ${styles.mobileMenuButton}`}
                  onClick={() => setMobileOpen(true)}
                  type="button"
                >
                  <SupportIcon name="menu" />
                </button>
                <button
                  aria-expanded={!collapsed}
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  className={`${styles.actionButton} ${styles.desktopMenuButton}`}
                  onClick={() => setCollapsed((value) => !value)}
                  type="button"
                >
                  <SupportIcon name="menu" />
                </button>
                <div className={styles.breadcrumb}>
                  <span className={styles.breadcrumbRoot}>Support Portal</span>
                  <span className={styles.breadcrumbSeparator}>/</span>
                  <span className={styles.breadcrumbCurrent}>
                    {currentPage?.label ?? "Workspace"}
                  </span>
                </div>
              </div>

              <div className={styles.headerTools}>
                <SupportNotificationBell
                  onUnreadCountChange={setUnreadNotifications}
                />

                <button
                  aria-label={
                    theme === "dark"
                      ? "Switch to light mode"
                      : "Switch to dark mode"
                  }
                  aria-pressed={theme === "light"}
                  className={styles.actionButton}
                  onClick={toggleTheme}
                  title={
                    theme === "dark"
                      ? "Switch to light mode"
                      : "Switch to dark mode"
                  }
                  type="button"
                >
                  <SupportIcon name={theme === "dark" ? "sun" : "moon"} />
                </button>

                <div
                  className={styles.profile}
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) {
                      setProfileOpen(false);
                    }
                  }}
                >
                  <button
                    aria-expanded={profileOpen}
                    aria-haspopup="menu"
                    className={styles.profileTrigger}
                    onClick={() => setProfileOpen((value) => !value)}
                    type="button"
                  >
                    <span className={styles.profileAvatar}>
                      {displayName.trim().charAt(0).toUpperCase() || "S"}
                    </span>
                    <span className={styles.profileDetails}>
                      <span className={styles.profileName}>{displayName}</span>
                      <span className={styles.profileRole}>
                        {supportRoleLabel(staff.role)}
                      </span>
                    </span>
                    <SupportIcon name="chevron" />
                  </button>

                  {profileOpen && (
                    <div className={styles.profileMenu} role="menu">
                      <div className={styles.profileMenuHeader}>
                        <span className={styles.profileMenuRole}>
                          {supportRoleLabel(staff.role)}
                        </span>
                        <span className={styles.profileMenuEmail}>
                          {staff.email ?? displayName}
                        </span>
                      </div>

                      <p className={styles.profileSharedNotice}>
                        Shared login session: signing out ends your Supabase
                        authentication across Student, Admin, and Support
                        portals in this browser.
                      </p>

                      {logoutError && (
                        <p className={styles.signoutError} role="alert">
                          {logoutError}
                        </p>
                      )}

                      <button
                        className={styles.signoutButton}
                        disabled={loggingOut}
                        onClick={() => void handleSignOut()}
                        role="menuitem"
                        type="button"
                      >
                        <SupportIcon name="logout" />
                        {loggingOut ? "Signing out…" : "Sign out"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>

            <main className={styles.content}>{children}</main>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {mobileOpen && (
            <>
              <motion.button
                animate={{ opacity: 1 }}
                aria-label="Close navigation"
                className={styles.mobileBackdrop}
                exit={{ opacity: 0 }}
                initial={{ opacity: 0 }}
                onClick={() => setMobileOpen(false)}
                transition={{ duration: reduceMotion ? 0 : 0.16 }}
                type="button"
              />
              <motion.aside
                animate={{ x: 0 }}
                className={styles.mobileSidebar}
                exit={{ x: "-100%" }}
                initial={{ x: "-100%" }}
                transition={{ duration: reduceMotion ? 0 : 0.2, ease: "easeOut" }}
              >
                <SidebarContents
                  collapsed={false}
                  items={visibleItems}
                  mobile
                  onCloseMobile={() => setMobileOpen(false)}
                  onNavigate={() => setMobileOpen(false)}
                  pathname={pathname}
                  staff={staff}
                  unreadNotifications={unreadNotifications}
                />
              </motion.aside>
            </>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
