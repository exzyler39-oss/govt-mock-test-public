export const SUPPORT_CATEGORIES = [
  "getting_started",
  "exam_selection",
  "mock_tests",
  "payments",
  "account",
  "technical",
  "other",
] as const;

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_CATEGORY_LABELS: Record<SupportCategory, string> = {
  getting_started: "Getting Started",
  exam_selection: "Exam Selection",
  mock_tests: "Mock Tests",
  payments: "Payments",
  account: "Account",
  technical: "Technical Issue",
  other: "Other",
};

export function normalizeSupportCategory(
  value: unknown,
): SupportCategory | null {
  if (typeof value !== "string") return null;

  const normalizedValue = value.trim().toLowerCase();
  return (
    SUPPORT_CATEGORIES.find(
      (category) =>
        category === normalizedValue ||
        SUPPORT_CATEGORY_LABELS[category].toLowerCase() === normalizedValue,
    ) ?? null
  );
}

export function getSupportCategoryLabel(value: unknown): string {
  const category = normalizeSupportCategory(value);
  return category ? SUPPORT_CATEGORY_LABELS[category] : "Unknown category";
}

export const FEEDBACK_CATEGORIES = [
  "General Feedback",
  "Bug Report",
  "Suggestion",
  "Exam/Test Issue",
  "Other",
] as const;

export const SUPPORT_STATUSES = [
  "open",
  "in_progress",
  "waiting_for_user",
  "resolved",
  "closed",
] as const;

export const SUPPORT_PRIORITIES = [
  "low",
  "normal",
  "high",
  "urgent",
] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];
export type SupportPriority = (typeof SUPPORT_PRIORITIES)[number];

export function isSupportCategory(value: unknown): value is SupportCategory {
  return SUPPORT_CATEGORIES.some((category) => category === value);
}

export function isFeedbackCategory(
  value: unknown,
): value is FeedbackCategory {
  return FEEDBACK_CATEGORIES.some((category) => category === value);
}

export function isSupportStatus(value: unknown): value is SupportStatus {
  return SUPPORT_STATUSES.some((status) => status === value);
}

export function isSupportPriority(value: unknown): value is SupportPriority {
  return SUPPORT_PRIORITIES.some((priority) => priority === value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

export const SUPPORT_STAFF_ROLES = [
  "support_manager",
  "support_agent",
] as const;

export type SupportStaffRole = (typeof SUPPORT_STAFF_ROLES)[number];

export const SUPPORT_PORTAL_PERMISSIONS = [
  "support.dashboard.view",
  "support.tickets.view_assigned",
  "support.tickets.view_team",
  "support.tickets.assign",
  "support.tickets.reply",
  "support.tickets.internal_note",
  "support.tickets.change_status",
  "support.tickets.escalate",
  "support.students.view_limited",
  "support.team.view",
  "support.team.manage",
  "support.reports.view",
] as const;

export type SupportPermission = (typeof SUPPORT_PORTAL_PERMISSIONS)[number];

export const SUPPORT_ROLE_PERMISSIONS: Record<
  SupportStaffRole,
  readonly SupportPermission[]
> = {
  support_manager: SUPPORT_PORTAL_PERMISSIONS,
  support_agent: [
    "support.dashboard.view",
    "support.tickets.view_assigned",
    "support.tickets.reply",
    "support.tickets.internal_note",
    "support.tickets.change_status",
    "support.tickets.escalate",
    "support.students.view_limited",
  ],
};

export const SUPPORT_PORTAL_LIFECYCLE_STATUSES = [
  "open",
  "assigned",
  "in_progress",
  "waiting_for_student",
  "escalated",
  "resolved",
  "reopened",
  "closed",
] as const;

export type SupportPortalLifecycleStatus =
  (typeof SUPPORT_PORTAL_LIFECYCLE_STATUSES)[number];

export function isSupportStaffRole(value: unknown): value is SupportStaffRole {
  return SUPPORT_STAFF_ROLES.some((role) => role === value);
}

export function isSupportPortalLifecycleStatus(
  value: unknown,
): value is SupportPortalLifecycleStatus {
  return SUPPORT_PORTAL_LIFECYCLE_STATUSES.some((status) => status === value);
}

export function hasSupportPermissionForRole(
  role: SupportStaffRole,
  permission: SupportPermission,
): boolean {
  return SUPPORT_ROLE_PERMISSIONS[role].includes(permission);
}

/**
 * Maps canonical persisted ticket columns into the Support Portal's 7-stage
 * workflow status without changing database statuses consumed by Student UI.
 */
export function resolveSupportLifecycleStatus(ticket: {
  status: SupportStatus;
  assigned_to?: string | null;
  is_escalated?: boolean | null;
  reopened_count?: number | null;
}): SupportPortalLifecycleStatus {
  if (ticket.status === "closed") return "closed";
  if (ticket.status === "resolved") return "resolved";
  if (ticket.is_escalated) return "escalated";
  if (ticket.status === "waiting_for_user") return "waiting_for_student";
  if (ticket.status === "in_progress") return "in_progress";
  if ((ticket.reopened_count ?? 0) > 0) return "reopened";
  if (ticket.assigned_to) return "assigned";
  return "open";
}

export const SUPPORT_NOTIFICATION_RECIPIENT_KINDS = [
  "staff",
  "customer",
] as const;

export type SupportNotificationRecipientKind =
  (typeof SUPPORT_NOTIFICATION_RECIPIENT_KINDS)[number];

export const SUPPORT_NOTIFICATION_TYPES = [
  "ticket_assigned",
  "ticket_reassigned",
  "ticket_escalated",
  "customer_replied",
  "support_replied",
  "sla_overdue",
] as const;

export type SupportNotificationType =
  (typeof SUPPORT_NOTIFICATION_TYPES)[number];

export function isSupportNotificationType(
  value: unknown,
): value is SupportNotificationType {
  return SUPPORT_NOTIFICATION_TYPES.some((type) => type === value);
}
