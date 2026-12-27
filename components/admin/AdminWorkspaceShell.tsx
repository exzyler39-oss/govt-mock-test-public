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
  useRef,
  useState,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useTheme } from "@/components/ThemeProvider";
import ThemeToggle from "@/components/ThemeToggle";
import NotificationBell from "@/components/notifications/NotificationBell";
import { popoverMotionProps } from "@/lib/spatial-motion";
import { createClient } from "@/lib/supabase/client";
import type { AdminRole } from "@/components/admin/admin-types";
import styles from "@/components/admin/AdminWorkspace.module.css";

type IconName =
  | "dashboard"
  | "students"
  | "exams"
  | "tests"
  | "questions"
  | "results"
  | "answers"
  | "support"
  | "payments"
  | "referrals"
  | "roles"
  | "audit"
  | "menu"
  | "close"
  | "search"
  | "bell"
  | "sun"
  | "moon"
  | "chevron"
  | "logout";

type NavigationItem = {
  href: string;
  label: string;
  icon: IconName;
  group: "workspace" | "operations" | "governance";
  roles: readonly AdminRole[];
};

const adminRoles: readonly AdminRole[] = [
  "super_admin",
  "admin",
  "moderator",
];
const adminAndSuperAdmin: readonly AdminRole[] = ["super_admin", "admin"];
const superAdminOnly: readonly AdminRole[] = ["super_admin"];

const navigationItems: readonly NavigationItem[] = [
  {
    href: "/admin",
    label: "Dashboard",
    icon: "dashboard",
    group: "workspace",
    roles: adminRoles,
  },
  {
    href: "/admin/students",
    label: "Students",
    icon: "students",
    group: "operations",
    roles: adminRoles,
  },
  {
    href: "/admin/exams",
    label: "Exams",
    icon: "exams",
    group: "operations",
    roles: adminAndSuperAdmin,
  },
  {
    href: "/admin/tests",
    label: "Tests",
    icon: "tests",
    group: "operations",
    roles: adminAndSuperAdmin,
  },
  {
    href: "/admin/questions",
    label: "Questions",
    icon: "questions",
    group: "operations",
    roles: adminAndSuperAdmin,
  },
  {
    href: "/admin/results",
    label: "Results",
    icon: "results",
    group: "operations",
    roles: adminRoles,
  },
  {
    href: "/admin/answers",
    label: "Answers",
    icon: "answers",
    group: "operations",
    roles: adminRoles,
  },
  {
    href: "/admin/support",
    label: "Support",
    icon: "support",
    group: "operations",
    roles: adminRoles,
  },
  {
    href: "/admin/referrals",
    label: "Payments & Commissions",
    icon: "payments",
    group: "operations",
    roles: adminAndSuperAdmin,
  },
  {
    href: "/admin/verification",
    label: "Entitlement Audit",
    icon: "referrals",
    group: "operations",
    roles: adminAndSuperAdmin,
  },
  {
    href: "/admin/roles",
    label: "Roles & permissions",
    icon: "roles",
    group: "governance",
    roles: superAdminOnly,
  },
  {
    href: "/admin/audit",
    label: "Audit logs",
    icon: "audit",
    group: "governance",
    roles: adminAndSuperAdmin,
  },
];

const groupLabels = {
  workspace: "Workspace",
  operations: "Operations",
  governance: "Governance",
} as const;

const iconContent: Record<IconName, ReactNode> = {
  dashboard: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="5" rx="1.5" />
      <rect x="13.5" y="11.5" width="7" height="9" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  students: (
    <>
      <circle cx="9" cy="8" r="3.25" />
      <path d="M3.5 20c.45-3.1 2.5-4.75 5.5-4.75s5.05 1.65 5.5 4.75" />
      <path d="M16 5.2a3.1 3.1 0 0 1 0 5.8m1 4.35c2.05.55 3.2 2.1 3.5 4.65" />
    </>
  ),
  exams: (
    <>
      <path d="M5 4.5h11.5A2.5 2.5 0 0 1 19 7v13H7a2 2 0 0 1-2-2V4.5Z" />
      <path d="M5 4.5v13A2.5 2.5 0 0 0 7.5 20M9 9h6m-6 4h6" />
    </>
  ),
  tests: (
    <>
      <rect x="5" y="4.5" width="14" height="16" rx="2" />
      <path d="M9 4.5v-1h6v1m-6 5h6m-6 4h6m-6 4h3" />
    </>
  ),
  questions: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.8 9a2.3 2.3 0 1 1 3.85 1.7c-1.05.92-1.65 1.35-1.65 2.8m0 3h.01" />
    </>
  ),
  results: (
    <>
      <path d="M4 19.5V12m5.3 7.5V5m5.4 14.5v-9m5.3 9V8" />
      <path d="M2.8 20.5h18.4" />
    </>
  ),
  answers: (
    <>
      <path d="m5 12.5 4.2 4.2L19.5 6.5" />
      <circle cx="12" cy="12" r="9" />
    </>
  ),
  support: (
    <>
      <path d="M4 5.5h16v11H11l-5 3v-3H4v-11Z" />
      <path d="M8 9.5h8m-8 3h5" />
    </>
  ),
  payments: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <path d="M3.5 10h17m-13 4h3" />
    </>
  ),
  referrals: (
    <>
      <path d="M19 7V5.5A2 2 0 0 0 17 3.5H5.5A2.5 2.5 0 0 0 3 6v12a2.5 2.5 0 0 0 2.5 2.5H19a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2H6" />
      <circle cx="16.5" cy="13.5" r="1.25" />
    </>
  ),
  roles: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19c.45-3.15 2.5-4.8 5.5-4.8 1.15 0 2.15.25 2.95.75m3.05-5.45 1.5 1.5 3-3" />
      <path d="M16 15.5h4.5v4H16z" />
    </>
  ),
  audit: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.3 2" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  bell: (
    <>
      <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21h4" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2m0 15v2m9.5-9.5h-2m-15 0h-2m16.22-6.72-1.42 1.42M6.7 17.3l-1.42 1.42m13.44 0L17.3 17.3M6.7 6.7 5.28 5.28" />
    </>
  ),
  moon: (
    <>
      <path d="M20.2 15.1A8.4 8.4 0 0 1 8.9 3.8 8.6 8.6 0 1 0 20.2 15.1Z" />
      <path d="M16.5 4.5v3m1.5-1.5h-3" />
    </>
  ),
  chevron: <path d="m8 10 4 4 4-4" />,
  logout: (
    <>
      <path d="M10 5H5.5A1.5 1.5 0 0 0 4 6.5v11A1.5 1.5 0 0 0 5.5 19H10" />
      <path d="M14 8l4 4-4 4m4-4H9" />
    </>
  ),
};

function Icon({
  name,
  className,
}: {
  name: IconName;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {iconContent[name]}
    </svg>
  );
}

function isActiveRoute(pathname: string, href: string) {
  return href === "/admin"
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
}

function roleLabel(role: AdminRole | null) {
  if (!role) return "Admin staff";
  return role.replace("_", " ");
}

function SidebarNavigation({
  collapsed,
  mobile,
  items,
  pathname,
  onNavigate,
}: {
  collapsed: boolean;
  mobile?: boolean;
  items: readonly NavigationItem[];
  pathname: string;
  onNavigate?: () => void;
}) {
  const groups = ["workspace", "operations", "governance"] as const;

  return (
    <nav className={styles.nav} aria-label="Admin workspace">
      {groups.map((group) => {
        const groupItems = items.filter((item) => item.group === group);
        if (groupItems.length === 0) return null;

        return (
          <div className={styles.navGroup} key={group}>
            <p className={styles.navGroupLabel}>
              {collapsed && !mobile ? "" : groupLabels[group]}
            </p>
            {groupItems.map((item) => {
              const active = isActiveRoute(pathname, item.href);
              return (
                <Link
                  aria-current={active ? "page" : undefined}
                  aria-label={collapsed && !mobile ? item.label : undefined}
                  className={`${styles.navItem} ${active ? styles.navItemActive : ""}`}
                  href={item.href}
                  key={item.href}
                  onClick={onNavigate}
                  title={collapsed && !mobile ? item.label : undefined}
                >
                  <Icon className={styles.navIcon} name={item.icon} />
                  <span className={styles.navLabel}>
                    {item.label}
                  </span>
                  {collapsed && !mobile && (
                    <span className={styles.navTooltip} aria-hidden="true">
                      {item.label}
                    </span>
                  )}
                  {active && <span className={styles.activeMarker} />}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

function SidebarContents({
  collapsed,
  mobile,
  items,
  pathname,
  role,
  email,
  onNavigate,
  onCollapse,
}: {
  collapsed: boolean;
  mobile?: boolean;
  items: readonly NavigationItem[];
  pathname: string;
  role: AdminRole | null;
  email: string | null;
  onNavigate?: () => void;
  onCollapse?: () => void;
}) {
  return (
    <div
      className={`${styles.sidebarInner} ${collapsed && !mobile ? styles.sidebarCollapsed : ""}`}
    >
      <div className={styles.brandRow}>
        <Link
          href="/admin"
          className={styles.brand}
          aria-label="Govt Mock Test admin dashboard"
          onClick={onNavigate}
        >
          <span className={styles.brandMark}>G</span>
          {(!collapsed || mobile) && (
            <span className={styles.brandCopy}>
              <span className={styles.brandTitle}>Govt Mock Test</span>
              <span className={styles.brandSubtitle}>Admin workspace</span>
            </span>
          )}
        </Link>
        {mobile ? (
          <button
            aria-label="Close navigation"
            className={styles.sidebarAction}
            onClick={onNavigate}
            type="button"
          >
            <Icon name="close" />
          </button>
        ) : (
          onCollapse && (
            <button
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              className={styles.sidebarAction}
              onClick={onCollapse}
              type="button"
            >
              <Icon name="chevron" className={collapsed ? styles.chevronCollapsed : ""} />
            </button>
          )
        )}
      </div>

      <SidebarNavigation
        collapsed={collapsed}
        items={items}
        mobile={mobile}
        onNavigate={onNavigate}
        pathname={pathname}
      />

      {(!collapsed || mobile) && (
        <div className={styles.sidebarFooter}>
          <span className={styles.footerAvatar}>
            {email?.trim().charAt(0).toUpperCase() || "A"}
          </span>
          <span className={styles.footerText}>
            <span className={styles.footerName}>{email ?? "Admin account"}</span>
            <span className={styles.footerRole}>{roleLabel(role)}</span>
          </span>
        </div>
      )}
    </div>
  );
}

export default function AdminWorkspaceShell({
  children,
  email,
  role,
  userId = null,
}: {
  children: ReactNode;
  email: string | null;
  role: AdminRole | null;
  userId?: string | null;
}) {
  const pathname = usePathname() ?? "/admin";
  const router = useRouter();
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion();
  const searchInput = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");

  const visibleItems = useMemo(
    () => navigationItems.filter((item) => role && item.roles.includes(role)),
    [role],
  );
  const currentPage = visibleItems.find((item) =>
    isActiveRoute(pathname, item.href),
  );
  const searchResults = visibleItems.filter((item) =>
    item.label.toLowerCase().includes(search.trim().toLowerCase()),
  );

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
        searchInput.current?.focus();
      }
      if (event.key === "Escape") {
        setSearchOpen(false);
        setProfileOpen(false);
        setMobileOpen(false);
      }
    }

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  function closeMenus() {
    setMobileOpen(false);
    setSearchOpen(false);
    setProfileOpen(false);
  }

  function handleNavigationClick(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (target instanceof Element && target.closest('a[href^="/admin"]')) {
      closeMenus();
    }
  }

  async function signOut() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError("");

    try {
      const { error } = await createClient().auth.signOut();
      if (error) {
        setLogoutError("Unable to sign out. Please try again.");
        return;
      }
      router.replace("/admin/login");
      router.refresh();
    } catch (error) {
      console.error("Admin sign-out failed.", error);
      setLogoutError("Unable to sign out. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={styles.shell}
        data-admin-theme={theme}
        onClickCapture={handleNavigationClick}
      >
        <div className={styles.desktopLayout}>
          <motion.aside
            animate={{ width: collapsed ? 76 : 256 }}
            className={styles.desktopSidebar}
            initial={false}
            transition={{
              duration: reduceMotion ? 0 : 0.22,
              ease: [0.2, 0.8, 0.2, 1],
            }}
          >
            <SidebarContents
              collapsed={collapsed}
              email={email}
              items={visibleItems}
              onCollapse={() => setCollapsed((value) => !value)}
              onNavigate={closeMenus}
              pathname={pathname}
              role={role}
            />
          </motion.aside>

          <div className={styles.main}>
            <header className={styles.header}>
              <div className={styles.headerLeading}>
                <button
                  aria-label="Open navigation"
                  aria-expanded={mobileOpen}
                  className={`${styles.actionButton} ${styles.mobileMenuButton}`}
                  onClick={() => setMobileOpen(true)}
                  type="button"
                >
                  <Icon name="menu" />
                </button>
                <button
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  aria-expanded={!collapsed}
                  className={`${styles.actionButton} ${styles.desktopMenuButton}`}
                  onClick={() => setCollapsed((value) => !value)}
                  type="button"
                >
                  <Icon name="menu" />
                </button>
                <div className={styles.breadcrumb}>
                  <span className={styles.breadcrumbRoot}>Admin</span>
                  <span className={styles.breadcrumbSeparator}>/</span>
                  <span className={styles.breadcrumbCurrent}>
                    {currentPage?.label ?? "Workspace"}
                  </span>
                </div>
              </div>

              <div className={styles.headerTools}>
                <div className={styles.searchWrap}>
                  <button
                    aria-label="Search available admin modules"
                    aria-expanded={searchOpen}
                    className={styles.searchToggle}
                    onClick={() => {
                      setSearchOpen(true);
                      searchInput.current?.focus();
                    }}
                    type="button"
                  >
                    <Icon name="search" className={styles.searchIcon} />
                  </button>
                  <input
                    aria-label="Search available admin modules"
                    aria-controls="admin-module-search-results"
                    autoComplete="off"
                    className={styles.searchInput}
                    onChange={(event) => setSearch(event.target.value)}
                    onFocus={() => setSearchOpen(true)}
                    placeholder="Search modules"
                    ref={searchInput}
                    value={search}
                  />
                  <kbd className={styles.searchKey}>⌘ K</kbd>
                  {searchOpen && (
                    <div
                      className={styles.searchResults}
                      id="admin-module-search-results"
                      role="listbox"
                    >
                      <p className={styles.searchHint}>
                        Navigation only · record search stays in each module
                      </p>
                      {searchResults.length ? (
                        searchResults.map((item) => (
                          <Link
                            className={styles.searchResult}
                            href={item.href}
                            key={item.href}
                            onClick={() => {
                              setSearch("");
                              setSearchOpen(false);
                            }}
                            role="option"
                          >
                            <Icon name={item.icon} />
                            <span>{item.label}</span>
                          </Link>
                        ))
                      ) : (
                        <p className={styles.searchEmpty}>
                          {search ? "No available module matches." : "Type a module name."}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <ThemeToggle align="right" />

                {userId && role && role !== "moderator" ? (
                  <NotificationBell userId={userId} />
                ) : (
                  <button
                    aria-label="Notifications are unavailable for this role"
                    className={`${styles.actionButton} ${styles.notificationButton}`}
                    disabled
                    title="Notifications are unavailable for this role"
                    type="button"
                  >
                    <Icon name="bell" />
                    <span className={styles.notificationStatus}>Restricted</span>
                  </button>
                )}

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
                      {email?.trim().charAt(0).toUpperCase() || "A"}
                    </span>
                    <span className={styles.profileDetails}>
                      <span className={styles.profileName}>
                        {email ?? "Admin account"}
                      </span>
                      <span className={styles.profileRole}>{roleLabel(role)}</span>
                    </span>
                    <Icon name="chevron" className={styles.profileChevron} />
                  </button>
                  <AnimatePresence initial={false}>
                    {profileOpen && (
                      <motion.div
                        className={styles.profileMenu}
                        role="menu"
                        {...popoverMotionProps}
                      >
                        <div className={styles.profileMenuHeader}>
                          <span className={styles.profileMenuRole}>
                            {roleLabel(role)}
                          </span>
                          <span className={styles.profileMenuEmail}>
                            {email ?? "Signed-in admin"}
                          </span>
                        </div>
                        {logoutError && (
                          <p className={styles.signoutError} role="alert">
                            {logoutError}
                          </p>
                        )}
                        <button
                          className={styles.signoutButton}
                          disabled={loggingOut}
                          onClick={() => void signOut()}
                          role="menuitem"
                          type="button"
                        >
                          <Icon name="logout" />
                          {loggingOut ? "Signing out…" : "Sign out"}
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </header>

            <div className={styles.content}>{children}</div>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {mobileOpen && (
            <>
              <motion.button
                aria-label="Close navigation"
                className={styles.mobileBackdrop}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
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
                  email={email}
                  items={visibleItems}
                  mobile
                  onNavigate={() => setMobileOpen(false)}
                  pathname={pathname}
                  role={role}
                />
              </motion.aside>
            </>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
