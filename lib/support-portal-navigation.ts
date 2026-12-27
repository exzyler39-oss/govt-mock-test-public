import type { SupportPermission, SupportStaffRole } from "@/lib/support";

export type SupportNavIconName =
  | "dashboard"
  | "tickets"
  | "bell"
  | "users"
  | "chart"
  | "shield"
  | "menu"
  | "close"
  | "sun"
  | "moon"
  | "chevron"
  | "logout";

export type SupportNavigationItem = {
  href: string;
  label: string;
  description: string;
  icon: "dashboard" | "tickets" | "bell" | "users" | "chart" | "shield";
  group: "workspace" | "governance";
  requiredPermission: SupportPermission;
};

export const SUPPORT_NAVIGATION_ITEMS: readonly SupportNavigationItem[] = [
  {
    href: "/support-portal",
    label: "Support Dashboard",
    description: "Live visible ticket counts and role scope",
    icon: "dashboard",
    group: "workspace",
    requiredPermission: "support.dashboard.view",
  },
  {
    href: "/support-portal/tickets",
    label: "Ticket Queue",
    description: "Search, filter, and browse visible support tickets",
    icon: "tickets",
    group: "workspace",
    requiredPermission: "support.tickets.view_assigned",
  },
  {
    href: "/support-portal/notifications",
    label: "Notifications",
    description: "Staff assignments, escalations, and ticket alerts",
    icon: "bell",
    group: "workspace",
    requiredPermission: "support.dashboard.view",
  },
  {
    href: "/support-portal/team",
    label: "Team Management",
    description: "Support staff roster, roles, workload, and audit trail",
    icon: "users",
    group: "governance",
    requiredPermission: "support.team.view",
  },
  {
    href: "/support-portal/reports",
    label: "Reports & SLA",
    description: "Agent workload, resolution times, and SLA compliance",
    icon: "chart",
    group: "governance",
    requiredPermission: "support.reports.view",
  },
  {
    href: "/support-portal/manager",
    label: "Manager Access Check",
    description: "Manager-only server permission boundary",
    icon: "shield",
    group: "governance",
    requiredPermission: "support.team.manage",
  },
];

export const SUPPORT_GROUP_LABELS = {
  workspace: "Workspace",
  governance: "Manager Controls",
} as const;

export function supportRoleLabel(role: SupportStaffRole): string {
  return role === "support_manager" ? "Support Manager" : "Support Agent";
}

/**
 * Filters presentation-only navigation links using server-verified permissions.
 * Every route still performs authoritative server-side permission checks.
 */
export function getVisibleSupportNavigation(
  permissions: readonly SupportPermission[],
): readonly SupportNavigationItem[] {
  const permissionSet = new Set<SupportPermission>(permissions);
  return SUPPORT_NAVIGATION_ITEMS.filter((item) =>
    permissionSet.has(item.requiredPermission),
  );
}

export function isSupportPortalRouteActive(
  pathname: string,
  href: string,
): boolean {
  if (href === "/support-portal") {
    return pathname === "/support-portal";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}
