import "server-only";

import {
  getSupportCategoryLabel,
  isRecord,
  isSupportStaffRole,
  normalizeSupportCategory,
  type SupportPermission,
  type SupportStaffRole,
} from "@/lib/support";
import {
  getSupportStaffContext,
  isSupportSchemaUnavailableError,
  requireSupportPermission,
  type SupportAuthorization,
  type SupportContextResult,
} from "@/lib/support-portal-auth";
import {
  getSupportPriorityLabel,
  getSupportStatusLabel,
} from "@/lib/support-portal-ui";
import { supabaseAdmin } from "@/lib/supabase/admin";

type DbErrorLike = { code?: string | null; message?: string | null };

export type SupportReportPeriodKey =
  | "7d"
  | "14d"
  | "30d"
  | "90d"
  | "all"
  | "custom";

export type SupportReportQueryInput = {
  period?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  nowMs?: number;
};

export type ParsedSupportReportRange = {
  key: SupportReportPeriodKey;
  label: string;
  startAt: string | null;
  endAt: string | null;
  startDate: string | null;
  endDate: string | null;
};

export type SupportReportSummary = {
  totalTickets: number;
  activeTickets: number;
  openTickets: number;
  inProgressTickets: number;
  waitingForUserTickets: number;
  resolvedTickets: number;
  closedTickets: number;
  unassignedTickets: number;
  escalatedTickets: number;
  reopenedTickets: number;
  totalReopenEvents: number;
  overdueActiveTickets: number;
  unscheduledSlaTickets: number;
  slaTrackedCompletedTickets: number;
  slaMetTickets: number;
  slaBreachedTickets: number;
  slaCompliancePercent: number | null;
  avgFirstResponseMinutes: number | null;
  avgResolutionMinutes: number | null;
};

export type SupportAgentPerformanceRow = {
  userId: string;
  role: SupportStaffRole;
  isActive: boolean;
  displayName: string;
  username: string | null;
  totalTickets: number;
  activeTickets: number;
  openTickets: number;
  inProgressTickets: number;
  waitingForUserTickets: number;
  resolvedTickets: number;
  closedTickets: number;
  escalatedTickets: number;
  overdueTickets: number;
  reopenedTickets: number;
  slaTrackedCompletedTickets: number;
  slaMetTickets: number;
  slaBreachedTickets: number;
  slaCompliancePercent: number | null;
  avgFirstResponseMinutes: number | null;
  avgResolutionMinutes: number | null;
};

export type SupportReportUnassignedBucket = {
  totalTickets: number;
  activeTickets: number;
  escalatedTickets: number;
  overdueTickets: number;
  reopenedTickets: number;
};

export type SupportReportOtherAssignedBucket = {
  totalTickets: number;
  activeTickets: number;
  resolvedTickets: number;
  closedTickets: number;
  escalatedTickets: number;
  overdueTickets: number;
  reopenedTickets: number;
};

export type SupportReportBreakdownItem = {
  key: string;
  label: string;
  count: number;
};

export type SupportPortalReportsResult =
  | {
      ok: true;
      range: ParsedSupportReportRange;
      summary: SupportReportSummary;
      agents: SupportAgentPerformanceRow[];
      unassigned: SupportReportUnassignedBucket;
      otherAssigned: SupportReportOtherAssignedBucket;
      breakdowns: {
        byStatus: SupportReportBreakdownItem[];
        byPriority: SupportReportBreakdownItem[];
        byCategory: SupportReportBreakdownItem[];
      };
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    };

export type SupportReportsStore = {
  getReports: (params: {
    actorId: string;
    startAt: string | null;
    endAt: string | null;
  }) => Promise<{ data: unknown; error: DbErrorLike | null }>;
};

export type SupportReportsServiceDeps = {
  getSupportStaffContext: () => Promise<SupportContextResult>;
  requireSupportPermission: (
    permission: SupportPermission,
  ) => Promise<SupportAuthorization>;
  store: SupportReportsStore;
};

const PRESET_DAYS: Record<Exclude<SupportReportPeriodKey, "all" | "custom">, number> = {
  "7d": 7,
  "14d": 14,
  "30d": 30,
  "90d": 90,
};

const MAX_CUSTOM_RANGE_DAYS = 366;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const defaultStore: SupportReportsStore = {
  async getReports({ actorId, startAt, endAt }) {
    const { data, error } = await supabaseAdmin.rpc(
      "get_support_portal_reports",
      {
        p_actor_id: actorId,
        p_start_at: startAt,
        p_end_at: endAt,
      },
    );
    return { data, error };
  },
};

const defaultDeps: SupportReportsServiceDeps = {
  getSupportStaffContext,
  requireSupportPermission,
  store: defaultStore,
};

function parseIsoCalendarDate(
  raw: string,
  boundary: "start" | "end",
): { date: Date; iso: string; normalizedDate: string } | null {
  const cleaned = raw.trim();
  const match = DATE_PATTERN.exec(cleaned);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(
    Date.UTC(
      year,
      month - 1,
      day,
      boundary === "start" ? 0 : 23,
      boundary === "start" ? 0 : 59,
      boundary === "start" ? 0 : 59,
      boundary === "start" ? 0 : 999,
    ),
  );

  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }

  return {
    date: utc,
    iso: utc.toISOString(),
    normalizedDate: cleaned,
  };
}

/**
 * Parses and bounds-checks the reporting period or custom UTC date window.
 */
export function parseSupportReportRange(
  input: SupportReportQueryInput = {},
):
  | { ok: true; range: ParsedSupportReportRange }
  | { ok: false; error: string } {
  const rawPeriod = (input.period ?? "").trim().toLowerCase();
  const rawStart = (input.startDate ?? "").trim();
  const rawEnd = (input.endDate ?? "").trim();

  if (rawStart || rawEnd || rawPeriod === "custom") {
    if (rawPeriod && rawPeriod !== "custom") {
      return {
        ok: false,
        error: "Use period=custom when specifying start and end dates.",
      };
    }
    if (!rawStart || !rawEnd) {
      return {
        ok: false,
        error: "Provide both a start date and an end date.",
      };
    }

    const startParsed = parseIsoCalendarDate(rawStart, "start");
    const endParsed = parseIsoCalendarDate(rawEnd, "end");
    if (!startParsed || !endParsed) {
      return {
        ok: false,
        error: "Enter valid YYYY-MM-DD calendar dates.",
      };
    }

    if (startParsed.date.getTime() > endParsed.date.getTime()) {
      return {
        ok: false,
        error: "Start date cannot be after end date.",
      };
    }

    const diffDays = Math.ceil(
      (endParsed.date.getTime() - startParsed.date.getTime()) /
        (24 * 60 * 60 * 1000),
    );
    if (diffDays > MAX_CUSTOM_RANGE_DAYS) {
      return {
        ok: false,
        error: `Reporting range cannot exceed ${MAX_CUSTOM_RANGE_DAYS} days.`,
      };
    }

    return {
      ok: true,
      range: {
        key: "custom",
        label: `${startParsed.normalizedDate} to ${endParsed.normalizedDate}`,
        startAt: startParsed.iso,
        endAt: endParsed.iso,
        startDate: startParsed.normalizedDate,
        endDate: endParsed.normalizedDate,
      },
    };
  }

  const key: SupportReportPeriodKey = !rawPeriod
    ? "30d"
    : rawPeriod === "7d" ||
        rawPeriod === "14d" ||
        rawPeriod === "30d" ||
        rawPeriod === "90d" ||
        rawPeriod === "all"
      ? rawPeriod
      : ("" as SupportReportPeriodKey);

  if (!key) {
    return {
      ok: false,
      error: "Choose a valid reporting period (7d, 14d, 30d, 90d, all, or custom).",
    };
  }

  if (key === "all") {
    return {
      ok: true,
      range: {
        key: "all",
        label: "All time",
        startAt: null,
        endAt: null,
        startDate: null,
        endDate: null,
      },
    };
  }

  const days = PRESET_DAYS[key as Exclude<SupportReportPeriodKey, "all" | "custom">];
  const nowMs = input.nowMs ?? Date.now();
  const startDateObj = new Date(nowMs - days * 24 * 60 * 60 * 1000);
  const endDateObj = new Date(nowMs);

  return {
    ok: true,
    range: {
      key,
      label: `Last ${days} days`,
      startAt: startDateObj.toISOString(),
      endAt: endDateObj.toISOString(),
      startDate: null,
      endDate: null,
    },
  };
}

function toInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : 0;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function mapSummary(raw: unknown): SupportReportSummary {
  const row = isRecord(raw) ? raw : {};
  return {
    totalTickets: toInt(row.total_tickets),
    activeTickets: toInt(row.active_tickets),
    openTickets: toInt(row.open_tickets),
    inProgressTickets: toInt(row.in_progress_tickets),
    waitingForUserTickets: toInt(row.waiting_for_user_tickets),
    resolvedTickets: toInt(row.resolved_tickets),
    closedTickets: toInt(row.closed_tickets),
    unassignedTickets: toInt(row.unassigned_tickets),
    escalatedTickets: toInt(row.escalated_tickets),
    reopenedTickets: toInt(row.reopened_tickets),
    totalReopenEvents: toInt(row.total_reopen_events),
    overdueActiveTickets: toInt(row.overdue_active_tickets),
    unscheduledSlaTickets: toInt(row.unscheduled_sla_tickets),
    slaTrackedCompletedTickets: toInt(row.sla_tracked_completed_tickets),
    slaMetTickets: toInt(row.sla_met_tickets),
    slaBreachedTickets: toInt(row.sla_breached_tickets),
    slaCompliancePercent: toNullableNumber(row.sla_compliance_percent),
    avgFirstResponseMinutes: toNullableNumber(row.avg_first_response_minutes),
    avgResolutionMinutes: toNullableNumber(row.avg_resolution_minutes),
  };
}

function mapAgents(raw: unknown): SupportAgentPerformanceRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: SupportAgentPerformanceRow[] = [];

  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (
      typeof item.user_id !== "string" ||
      !isSupportStaffRole(item.role) ||
      typeof item.is_active !== "boolean"
    ) {
      continue;
    }

    const username =
      typeof item.username === "string" && item.username.trim().length > 0
        ? item.username.trim()
        : null;
    const displayName =
      typeof item.display_name === "string" && item.display_name.trim().length > 0
        ? item.display_name.trim()
        : username
          ? `@${username}`
          : `Staff ${item.user_id.slice(0, 8)}`;

    rows.push({
      userId: item.user_id,
      role: item.role,
      isActive: item.is_active,
      displayName,
      username,
      totalTickets: toInt(item.total_tickets),
      activeTickets: toInt(item.active_tickets),
      openTickets: toInt(item.open_tickets),
      inProgressTickets: toInt(item.in_progress_tickets),
      waitingForUserTickets: toInt(item.waiting_for_user_tickets),
      resolvedTickets: toInt(item.resolved_tickets),
      closedTickets: toInt(item.closed_tickets),
      escalatedTickets: toInt(item.escalated_tickets),
      overdueTickets: toInt(item.overdue_tickets),
      reopenedTickets: toInt(item.reopened_tickets),
      slaTrackedCompletedTickets: toInt(item.sla_tracked_completed_tickets),
      slaMetTickets: toInt(item.sla_met_tickets),
      slaBreachedTickets: toInt(item.sla_breached_tickets),
      slaCompliancePercent: toNullableNumber(item.sla_compliance_percent),
      avgFirstResponseMinutes: toNullableNumber(
        item.avg_first_response_minutes,
      ),
      avgResolutionMinutes: toNullableNumber(item.avg_resolution_minutes),
    });
  }

  return rows;
}

function mapBreakdown(
  raw: unknown,
  labelResolver: (key: string) => string,
  normalizeKey?: (key: string) => string,
): SupportReportBreakdownItem[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, SupportReportBreakdownItem>();

  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.key !== "string") continue;
    const key = normalizeKey ? normalizeKey(entry.key) : entry.key;
    const count = toInt(entry.count);
    const existing = merged.get(key);
    if (existing) {
      existing.count += count;
    } else {
      merged.set(key, {
        key,
        label: labelResolver(key),
        count,
      });
    }
  }

  return [...merged.values()].sort(
    (left, right) => right.count - left.count || left.label.localeCompare(right.label),
  );
}

/**
 * Loads aggregate-only agent performance, SLA compliance, and ticket
 * breakdown reports for users verified with `support.reports.view`.
 * Never returns customer/student PII, ticket subjects, or message content.
 */
export async function getSupportPortalReports(
  query: SupportReportQueryInput = {},
  deps: SupportReportsServiceDeps = defaultDeps,
): Promise<SupportPortalReportsResult> {
  const parsedRange = parseSupportReportRange(query);
  if (!parsedRange.ok) {
    return {
      ok: false,
      status: 400,
      error: parsedRange.error,
      unavailable: false,
    };
  }

  const [permResult, contextResult] = await Promise.all([
    deps.requireSupportPermission("support.reports.view"),
    deps.getSupportStaffContext(),
  ]);

  if (!permResult.authorized) {
    return {
      ok: false,
      status: permResult.status,
      error: permResult.error,
      unavailable: Boolean(permResult.unavailable),
    };
  }

  if (!contextResult.authorized) {
    return {
      ok: false,
      status: contextResult.status,
      error: contextResult.error,
      unavailable: Boolean(contextResult.unavailable),
    };
  }

  if (
    permResult.userId !== contextResult.context.userId ||
    !contextResult.context.permissions.includes("support.reports.view")
  ) {
    return {
      ok: false,
      status: 403,
      error: "You do not have permission to view support reports.",
      unavailable: false,
    };
  }

  const { data, error } = await deps.store.getReports({
    actorId: contextResult.context.userId,
    startAt: parsedRange.range.startAt,
    endAt: parsedRange.range.endAt,
  });

  if (error) {
    const unavailable = isSupportSchemaUnavailableError(error);
    console.error("[support-portal] reports failed.", {
      code: error.code ?? "unknown",
      unavailable,
    });
    return {
      ok: false,
      status: 500,
      unavailable,
      error: unavailable
        ? "Support reports are temporarily unavailable while database setup completes."
        : "Unable to load support performance reports.",
    };
  }

  if (!isRecord(data)) {
    return {
      ok: false,
      status: 500,
      error: "Support reports returned an unexpected response.",
      unavailable: false,
    };
  }

  const rawUnassigned = isRecord(data.unassigned) ? data.unassigned : {};
  const rawOtherAssigned = isRecord(data.other_assigned)
    ? data.other_assigned
    : {};

  return {
    ok: true,
    range: parsedRange.range,
    summary: mapSummary(data.summary),
    agents: mapAgents(data.agents),
    unassigned: {
      totalTickets: toInt(rawUnassigned.total_tickets),
      activeTickets: toInt(rawUnassigned.active_tickets),
      escalatedTickets: toInt(rawUnassigned.escalated_tickets),
      overdueTickets: toInt(rawUnassigned.overdue_tickets),
      reopenedTickets: toInt(rawUnassigned.reopened_tickets),
    },
    otherAssigned: {
      totalTickets: toInt(rawOtherAssigned.total_tickets),
      activeTickets: toInt(rawOtherAssigned.active_tickets),
      resolvedTickets: toInt(rawOtherAssigned.resolved_tickets),
      closedTickets: toInt(rawOtherAssigned.closed_tickets),
      escalatedTickets: toInt(rawOtherAssigned.escalated_tickets),
      overdueTickets: toInt(rawOtherAssigned.overdue_tickets),
      reopenedTickets: toInt(rawOtherAssigned.reopened_tickets),
    },
    breakdowns: {
      byStatus: mapBreakdown(data.by_status, (key) => getSupportStatusLabel(key)),
      byPriority: mapBreakdown(data.by_priority, (key) =>
        getSupportPriorityLabel(key),
      ),
      byCategory: mapBreakdown(
        data.by_category,
        (key) => getSupportCategoryLabel(key),
        (key) => normalizeSupportCategory(key) ?? "other",
      ),
    },
  };
}
