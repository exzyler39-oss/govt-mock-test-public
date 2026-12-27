import {
  isSupportPriority,
  isSupportStatus,
  normalizeSupportCategory,
  SUPPORT_PRIORITIES,
  SUPPORT_STATUSES,
  type SupportPriority,
  type SupportStatus,
} from "@/lib/support";
import type { SupportSlaState } from "@/lib/support-portal-lifecycle";

export const SUPPORT_TICKET_QUEUE_PATH = "/support-portal/tickets";
export const SUPPORT_TICKET_DEFAULT_PAGE_SIZE = 20;

export type SupportQueueAssignmentValue =
  | "all"
  | "assigned"
  | "unassigned"
  | "mine";

export type SupportQueueFilterState = {
  search: string;
  status: string;
  category: string;
  assignment: SupportQueueAssignmentValue;
  page: number;
  hasInvalidOrExtraParams: boolean;
};

export type SupportQueueUrlInput = {
  page?: string | null;
  status?: string | null;
  category?: string | null;
  search?: string | null;
  assignment?: string | null;
  assignedTo?: string | null;
  hasExtraParams?: boolean;
};

const VALID_ASSIGNMENT_FILTERS: readonly SupportQueueAssignmentValue[] = [
  "all",
  "assigned",
  "unassigned",
  "mine",
];

export function createDefaultSupportQueueFilters(): SupportQueueFilterState {
  return {
    search: "",
    status: "all",
    category: "all",
    assignment: "all",
    page: 1,
    hasInvalidOrExtraParams: false,
  };
}

/**
 * Parses URL search parameters into UI filter state while preserving whether
 * any invalid, unauthorized, or non-default query parameters were present.
 */
export function parseSupportQueueUrlState(
  input: SupportQueueUrlInput,
): SupportQueueFilterState {
  const search = (input.search ?? "").trim();
  const rawStatus = input.status?.trim() ?? "";
  const rawCategory = input.category?.trim() ?? "";
  const rawAssignment = input.assignment?.trim() ?? "";
  const rawAssignedTo = input.assignedTo?.trim() ?? "";
  const rawPage = input.page?.trim() ?? "";

  const status = rawStatus || "all";
  const category = rawCategory || "all";
  const isValidAssignment = VALID_ASSIGNMENT_FILTERS.includes(
    rawAssignment as SupportQueueAssignmentValue,
  );
  const assignment: SupportQueueAssignmentValue =
    rawAssignment && isValidAssignment
      ? (rawAssignment as SupportQueueAssignmentValue)
      : "all";

  const parsedPageNum = rawPage ? Number(rawPage) : 1;
  const isValidPage = Number.isInteger(parsedPageNum) && parsedPageNum >= 1;
  const page = isValidPage ? parsedPageNum : 1;

  const hasInvalidStatus = status !== "all" && !isSupportStatus(status);
  const hasInvalidCategory =
    category !== "all" && normalizeSupportCategory(category) === null;
  const hasInvalidAssignment = Boolean(rawAssignment) && !isValidAssignment;
  const hasInvalidPage = Boolean(rawPage) && !isValidPage;

  return {
    search,
    status,
    category,
    assignment,
    page,
    hasInvalidOrExtraParams: Boolean(
      input.hasExtraParams ||
        rawAssignedTo ||
        hasInvalidAssignment ||
        hasInvalidStatus ||
        hasInvalidCategory ||
        hasInvalidPage,
    ),
  };
}

/**
 * Returns true whenever any filter, pagination page (> 1), unauthorized filter,
 * or invalid URL parameter is active so "Clear filters" stays accessible.
 */
export function hasActiveSupportQueueFilters(
  filters: SupportQueueFilterState,
): boolean {
  return (
    Boolean(filters.search.trim()) ||
    filters.status !== "all" ||
    filters.category !== "all" ||
    filters.assignment !== "all" ||
    filters.page !== 1 ||
    filters.hasInvalidOrExtraParams
  );
}

export function buildSupportQueueApiParams(
  filters: SupportQueueFilterState,
  includeAssignment: boolean,
): URLSearchParams {
  const params = new URLSearchParams();
  params.set("page", String(filters.page));
  params.set("pageSize", String(SUPPORT_TICKET_DEFAULT_PAGE_SIZE));
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.category !== "all") params.set("category", filters.category);
  if (filters.search.trim()) params.set("search", filters.search.trim());
  if (includeAssignment && filters.assignment !== "all") {
    params.set("assignment", filters.assignment);
  }
  return params;
}

export const SUPPORT_STATUS_LABELS: Record<SupportStatus, string> = {
  open: "Open",
  in_progress: "In Progress",
  waiting_for_user: "Waiting for User",
  resolved: "Resolved",
  closed: "Closed",
};

export function getSupportStatusLabel(status: string): string {
  return SUPPORT_STATUSES.includes(status as SupportStatus)
    ? SUPPORT_STATUS_LABELS[status as SupportStatus]
    : status;
}

export function getSupportStatusBadgeClass(status: string): string {
  switch (status) {
    case "open":
      return "border-sky-400/30 bg-sky-500/15 text-sky-200";
    case "in_progress":
      return "border-amber-400/30 bg-amber-500/15 text-amber-200";
    case "waiting_for_user":
      return "border-violet-400/30 bg-violet-500/15 text-violet-200";
    case "resolved":
      return "border-emerald-400/30 bg-emerald-500/15 text-emerald-200";
    case "closed":
      return "border-slate-400/30 bg-slate-500/15 text-slate-300";
    default:
      return "border-slate-400/30 bg-slate-500/15 text-slate-200";
  }
}

export function formatSupportDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

export const SUPPORT_PRIORITY_LABELS: Record<SupportPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

export function getSupportPriorityLabel(priority: string): string {
  return SUPPORT_PRIORITIES.includes(priority as SupportPriority) &&
    isSupportPriority(priority)
    ? SUPPORT_PRIORITY_LABELS[priority]
    : priority;
}

export function getSupportPriorityBadgeClass(priority: string): string {
  switch (priority) {
    case "urgent":
      return "border-rose-400/40 bg-rose-500/20 text-rose-200";
    case "high":
      return "border-amber-400/40 bg-amber-500/20 text-amber-200";
    case "low":
      return "border-slate-400/30 bg-slate-500/15 text-slate-300";
    case "normal":
    default:
      return "border-teal-400/30 bg-teal-500/15 text-teal-200";
  }
}

export function getSupportSlaBadgeClass(state: SupportSlaState): string {
  switch (state) {
    case "overdue":
      return "border-rose-400/40 bg-rose-500/20 text-rose-200";
    case "due_soon":
      return "border-amber-400/40 bg-amber-500/20 text-amber-200";
    case "completed":
      return "border-emerald-400/30 bg-emerald-500/15 text-emerald-200";
    case "on_track":
      return "border-sky-400/30 bg-sky-500/15 text-sky-200";
    case "unscheduled":
    default:
      return "border-slate-400/30 bg-slate-500/15 text-slate-300";
  }
}

const SUPPORT_EVENT_LABELS: Record<string, string> = {
  ticket_created: "Ticket Created",
  assigned: "Ticket Assigned",
  unassigned: "Ticket Unassigned",
  status_changed: "Status Changed",
  priority_changed: "Priority Changed",
  escalated: "Escalated",
  escalation_cleared: "Escalation Cleared",
  reopened: "Ticket Reopened",
  resolved: "Ticket Resolved",
  closed: "Ticket Closed",
  public_reply: "Public Reply Sent",
  public_reply_sent: "Public Reply Sent",
  internal_note: "Internal Note Added",
  internal_note_added: "Internal Note Added",
  customer_replied: "Student Replied",
};

export function formatSupportEventLabel(eventType: string): string {
  return SUPPORT_EVENT_LABELS[eventType] ?? eventType.replace(/_/g, " ");
}
