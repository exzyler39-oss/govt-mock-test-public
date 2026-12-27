import "server-only";

import {
  getSupportCategoryLabel,
  isSupportStatus,
  isUuid,
  normalizeSupportCategory,
  SUPPORT_CATEGORIES,
  SUPPORT_STATUSES,
  type SupportCategory,
  type SupportStaffRole,
  type SupportStatus,
} from "@/lib/support";
import {
  getSupportStaffContext,
  isSupportSchemaUnavailableError,
  requireSupportPermission,
  type SupportAuthorization,
  type SupportContextResult,
  type SupportStaffContext,
} from "@/lib/support-portal-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { SupportPermission } from "@/lib/support";

export type SupportTicketScope = "team" | "assigned";

export type SupportTicketAccess = {
  userId: string;
  role: SupportStaffRole;
  scope: SupportTicketScope;
  canViewUnassigned: boolean;
  canViewAssignedStaff: boolean;
  canViewStudentsLimited: boolean;
};

export type SupportTicketAccessResult =
  | { authorized: true; access: SupportTicketAccess }
  | {
      authorized: false;
      status: 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    };

export type SupportDashboardMetrics = {
  total: number;
  open: number;
  inProgress: number;
  waitingForUser: number;
  resolved: number;
  closed: number;
  unassigned: number | null;
};

export type SupportDashboardResult =
  | {
      ok: true;
      scope: SupportTicketScope;
      canViewUnassigned: boolean;
      metrics: SupportDashboardMetrics;
    }
  | {
      ok: false;
      status: 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    };

export type SupportAssignmentFilter = "all" | "assigned" | "unassigned" | "mine";

export type SupportQueueQueryInput = {
  page?: string | number | null;
  pageSize?: string | number | null;
  status?: string | null;
  category?: string | null;
  search?: string | null;
  assignment?: string | null;
  assignedTo?: string | null;
};

export type ParsedSupportQueueFilters = {
  page: number;
  pageSize: number;
  status: SupportStatus | "all";
  category: SupportCategory | null;
  search: string;
  assignment: SupportAssignmentFilter;
};

export type SupportTicketQueueRow = {
  id: string;
  reference: string;
  subject: string;
  category: SupportCategory | string;
  categoryLabel: string;
  status: SupportStatus | string;
  priority: string;
  isEscalated: boolean;
  slaDueAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string | null;
  student: {
    displayName: string;
    username: string | null;
  };
  assignedStaff: {
    displayName: string;
    username: string | null;
    role: SupportStaffRole | null;
  } | null;
};

export type SupportTicketQueueResult =
  | {
      ok: true;
      scope: SupportTicketScope;
      canViewAssignedStaff: boolean;
      tickets: SupportTicketQueueRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    };

type DbErrorLike = { code?: string | null; message?: string | null };

type CountQueryResult = {
  count: number | null;
  error: DbErrorLike | null;
};

type RawTicketRow = {
  id: string;
  user_id: string;
  subject: string;
  category: string;
  status: string;
  priority?: string | null;
  is_escalated?: boolean | null;
  sla_due_at?: string | null;
  assigned_to: string | null;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
};

type RawProfileRow = {
  id: string;
  full_name: string | null;
  username: string | null;
};

type RawStaffRoleRow = {
  user_id: string;
  role: string;
};

export type SupportTicketStore = {
  countTickets: (params: {
    assignedToUserId?: string;
    status?: SupportStatus;
    unassignedOnly?: boolean;
  }) => Promise<CountQueryResult>;
  listTickets: (params: {
    assignedToUserId?: string;
    status?: SupportStatus | "all";
    category?: SupportCategory | null;
    search: string;
    assignment: SupportAssignmentFilter;
    managerUserId: string;
    from: number;
    to: number;
  }) => Promise<{
    data: RawTicketRow[] | null;
    count: number | null;
    error: DbErrorLike | null;
  }>;
  listProfilesByIds: (ids: readonly string[]) => Promise<{
    data: RawProfileRow[] | null;
    error: DbErrorLike | null;
  }>;
  listStaffRolesByUserIds: (userIds: readonly string[]) => Promise<{
    data: RawStaffRoleRow[] | null;
    error: DbErrorLike | null;
  }>;
};

export type SupportTicketServiceDeps = {
  getSupportStaffContext: () => Promise<SupportContextResult>;
  requireSupportPermission: (
    permission: SupportPermission,
  ) => Promise<SupportAuthorization>;
  store: SupportTicketStore;
};

const QUEUE_SELECT_FIELDS =
  "id, user_id, subject, category, status, priority, is_escalated, sla_due_at, assigned_to, last_message_at, created_at, updated_at";
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_SEARCH_LENGTH = 120;
const SUPPORT_ASSIGNMENT_FILTERS: readonly SupportAssignmentFilter[] = [
  "all",
  "assigned",
  "unassigned",
  "mine",
];

function applySearchFilter<
  T extends {
    eq: (col: string, val: string) => T;
    gte: (col: string, val: string) => T;
    lte: (col: string, val: string) => T;
    ilike: (col: string, pattern: string) => T;
  },
>(query: T, search: string): T {
  const cleaned = search.replace(/^#/, "").trim();
  if (!cleaned) return query;

  if (isUuid(cleaned)) {
    return query.eq("id", cleaned);
  }
  if (/^[0-9a-f]{8}$/i.test(cleaned)) {
    const prefix = cleaned.toLowerCase();
    return query
      .gte("id", `${prefix}-0000-0000-0000-000000000000`)
      .lte("id", `${prefix}-ffff-ffff-ffff-ffffffffffff`);
  }

  const escaped = cleaned.replace(/[\\%_]/g, "\\$&");
  return query.ilike("subject", `%${escaped}%`);
}

const defaultStore: SupportTicketStore = {
  async countTickets({ assignedToUserId, status, unassignedOnly }) {
    let query = supabaseAdmin
      .from("support_tickets")
      .select("id", { count: "exact", head: true });

    if (assignedToUserId) {
      query = query.eq("assigned_to", assignedToUserId);
    }
    if (unassignedOnly) {
      query = query.is("assigned_to", null);
    }
    if (status) {
      query = query.eq("status", status);
    }

    const { count, error } = await query;
    return { count, error };
  },

  async listTickets({
    assignedToUserId,
    status,
    category,
    search,
    assignment,
    managerUserId,
    from,
    to,
  }) {
    let query = supabaseAdmin
      .from("support_tickets")
      .select(QUEUE_SELECT_FIELDS, { count: "exact" })
      .order("last_message_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (assignedToUserId) {
      // Non-negotiable server-side scope for support_agent: strictly own tickets.
      query = query.eq("assigned_to", assignedToUserId);
    } else if (assignment === "unassigned") {
      query = query.is("assigned_to", null);
    } else if (assignment === "assigned") {
      query = query.not("assigned_to", "is", null);
    } else if (assignment === "mine") {
      query = query.eq("assigned_to", managerUserId);
    }

    if (status && status !== "all") {
      query = query.eq("status", status);
    }
    if (category) {
      query = query.in("category", [category, getSupportCategoryLabel(category)]);
    }

    query = applySearchFilter(query, search);

    const { data, count, error } = await query;
    return {
      data: (data as RawTicketRow[] | null) ?? null,
      count,
      error,
    };
  },

  async listProfilesByIds(ids) {
    if (ids.length === 0) return { data: [], error: null };
    const { data, error } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, username")
      .in("id", [...ids]);

    return { data: (data as RawProfileRow[] | null) ?? null, error };
  },

  async listStaffRolesByUserIds(userIds) {
    if (userIds.length === 0) return { data: [], error: null };
    const { data, error } = await supabaseAdmin
      .from("support_staff")
      .select("user_id, role")
      .in("user_id", [...userIds]);

    return { data: (data as RawStaffRoleRow[] | null) ?? null, error };
  },
};

const defaultDeps: SupportTicketServiceDeps = {
  getSupportStaffContext,
  requireSupportPermission,
  store: defaultStore,
};

function mapDatabaseError(
  operation: string,
  error: DbErrorLike,
  fallbackMessage: string,
): {
  status: 500;
  error: string;
  unavailable: boolean;
} {
  const unavailable = isSupportSchemaUnavailableError(error);
  console.error(`[support-portal] ${operation} failed.`, {
    code: error.code ?? "unknown",
    unavailable,
  });

  return {
    status: 500,
    unavailable,
    error: unavailable
      ? "Support ticket data is temporarily unavailable while database setup completes."
      : fallbackMessage,
  };
}

/**
 * Resolves ticket visibility scope strictly from server-verified support_staff
 * membership and live database RPC permissions.
 */
export async function resolveSupportTicketAccess(
  deps: SupportTicketServiceDeps = defaultDeps,
  requiredCapability: "dashboard" | "queue" = "queue",
): Promise<SupportTicketAccessResult> {
  const contextResult = await deps.getSupportStaffContext();
  if (!contextResult.authorized) {
    return {
      authorized: false,
      status: contextResult.status,
      error: contextResult.error,
      unavailable: Boolean(contextResult.unavailable),
    };
  }

  const context: SupportStaffContext = contextResult.context;
  const baselinePermission: SupportPermission =
    requiredCapability === "dashboard"
      ? "support.dashboard.view"
      : "support.tickets.view_assigned";

  const baselineAuth = await deps.requireSupportPermission(baselinePermission);
  if (!baselineAuth.authorized) {
    return {
      authorized: false,
      status: baselineAuth.status,
      error: baselineAuth.error,
      unavailable: Boolean(baselineAuth.unavailable),
    };
  }

  if (baselineAuth.userId !== context.userId) {
    return {
      authorized: false,
      status: 403,
      error: "Support identity mismatch.",
      unavailable: false,
    };
  }

  const wantsTeamScope = context.permissions.includes("support.tickets.view_team");
  const hasAssignedView = context.permissions.includes(
    "support.tickets.view_assigned",
  );

  if (wantsTeamScope && context.role === "support_manager") {
    const teamAuth = await deps.requireSupportPermission(
      "support.tickets.view_team",
    );
    if (!teamAuth.authorized) {
      if (teamAuth.status === 500 || teamAuth.status === 401) {
        return {
          authorized: false,
          status: teamAuth.status,
          error: teamAuth.error,
          unavailable: Boolean(teamAuth.unavailable),
        };
      }
      // If RPC revokes team view despite stale context, fall back only if assigned view exists.
    } else if (teamAuth.userId === context.userId) {
      return {
        authorized: true,
        access: {
          userId: context.userId,
          role: context.role,
          scope: "team",
          canViewUnassigned: true,
          canViewAssignedStaff:
            context.permissions.includes("support.team.view") ||
            context.permissions.includes("support.tickets.view_team"),
          canViewStudentsLimited: context.permissions.includes(
            "support.students.view_limited",
          ),
        },
      };
    }
  }

  if (!hasAssignedView) {
    return {
      authorized: false,
      status: 403,
      error: "You do not have permission to view support tickets.",
      unavailable: false,
    };
  }

  return {
    authorized: true,
    access: {
      userId: context.userId,
      role: context.role,
      scope: "assigned",
      canViewUnassigned: false,
      canViewAssignedStaff: false,
      canViewStudentsLimited: context.permissions.includes(
        "support.students.view_limited",
      ),
    },
  };
}

/**
 * Validates and normalizes queue query parameters while blocking any filter attempt
 * that tries to escape role-based assignment boundaries.
 */
export function parseSupportQueueFilters(
  input: SupportQueueQueryInput,
  scope: SupportTicketScope,
):
  | { ok: true; filters: ParsedSupportQueueFilters }
  | { ok: false; status: 400 | 403; error: string } {
  const pageRaw = input.page ?? "1";
  const pageSizeRaw = input.pageSize ?? String(DEFAULT_PAGE_SIZE);
  const page = typeof pageRaw === "number" ? pageRaw : Number(pageRaw);
  const pageSize =
    typeof pageSizeRaw === "number" ? pageSizeRaw : Number(pageSizeRaw);

  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > MAX_PAGE_SIZE
  ) {
    return {
      ok: false,
      status: 400,
      error: "Choose a valid page and page size (1 to 50).",
    };
  }

  const rawStatus = input.status?.trim() ?? "";
  let status: SupportStatus | "all" = "all";
  if (rawStatus && rawStatus !== "all") {
    if (!isSupportStatus(rawStatus)) {
      return { ok: false, status: 400, error: "Choose a valid ticket status." };
    }
    status = rawStatus;
  }

  const rawCategory = input.category?.trim() ?? "";
  let category: SupportCategory | null = null;
  if (rawCategory && rawCategory !== "all") {
    category = normalizeSupportCategory(rawCategory);
    if (!category || !SUPPORT_CATEGORIES.includes(category)) {
      return { ok: false, status: 400, error: "Choose a valid ticket category." };
    }
  }

  const search = (input.search ?? "").trim();
  if (search.length > MAX_SEARCH_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: "Search text must be 120 characters or fewer.",
    };
  }

  const rawAssignedTo = input.assignedTo?.trim() ?? "";
  if (rawAssignedTo && scope !== "team") {
    return {
      ok: false,
      status: 403,
      error: "You can only view tickets assigned to your own account.",
    };
  }

  const rawAssignment = input.assignment?.trim() ?? "";
  let assignment: SupportAssignmentFilter = "all";
  if (rawAssignment) {
    if (
      !SUPPORT_ASSIGNMENT_FILTERS.includes(
        rawAssignment as SupportAssignmentFilter,
      )
    ) {
      return {
        ok: false,
        status: 400,
        error: "Choose a valid assignment filter.",
      };
    }
    assignment = rawAssignment as SupportAssignmentFilter;
  }

  if (scope !== "team" && (assignment === "unassigned" || assignment === "assigned")) {
    return {
      ok: false,
      status: 403,
      error: "Team and unassigned ticket filters require manager permissions.",
    };
  }

  return {
    ok: true,
    filters: {
      page,
      pageSize,
      status,
      category,
      search,
      assignment: scope === "team" ? assignment : "mine",
    },
  };
}

/**
 * Loads dashboard ticket counts strictly bounded by the caller's server-resolved
 * queue visibility scope. Uses COUNT(*) head queries instead of loading rows.
 */
export async function getSupportDashboardMetrics(
  deps: SupportTicketServiceDeps = defaultDeps,
): Promise<SupportDashboardResult> {
  const accessResult = await resolveSupportTicketAccess(deps, "dashboard");
  if (!accessResult.authorized) {
    return {
      ok: false,
      status: accessResult.status,
      error: accessResult.error,
      unavailable: accessResult.unavailable,
    };
  }

  const { access } = accessResult;
  const assignedFilter =
    access.scope === "assigned" ? access.userId : undefined;

  const [
    totalRes,
    openRes,
    inProgressRes,
    waitingRes,
    resolvedRes,
    closedRes,
    unassignedRes,
  ] = await Promise.all([
    deps.store.countTickets({ assignedToUserId: assignedFilter }),
    deps.store.countTickets({ assignedToUserId: assignedFilter, status: "open" }),
    deps.store.countTickets({
      assignedToUserId: assignedFilter,
      status: "in_progress",
    }),
    deps.store.countTickets({
      assignedToUserId: assignedFilter,
      status: "waiting_for_user",
    }),
    deps.store.countTickets({
      assignedToUserId: assignedFilter,
      status: "resolved",
    }),
    deps.store.countTickets({
      assignedToUserId: assignedFilter,
      status: "closed",
    }),
    access.canViewUnassigned
      ? deps.store.countTickets({ unassignedOnly: true })
      : Promise.resolve({ count: null, error: null }),
  ]);

  const firstError = [
    totalRes.error,
    openRes.error,
    inProgressRes.error,
    waitingRes.error,
    resolvedRes.error,
    closedRes.error,
    unassignedRes.error,
  ].find(Boolean);

  if (firstError) {
    const mapped = mapDatabaseError(
      "dashboard metrics",
      firstError,
      "Unable to load support dashboard metrics.",
    );
    return {
      ok: false,
      status: mapped.status,
      error: mapped.error,
      unavailable: mapped.unavailable,
    };
  }

  return {
    ok: true,
    scope: access.scope,
    canViewUnassigned: access.canViewUnassigned,
    metrics: {
      total: totalRes.count ?? 0,
      open: openRes.count ?? 0,
      inProgress: inProgressRes.count ?? 0,
      waitingForUser: waitingRes.count ?? 0,
      resolved: resolvedRes.count ?? 0,
      closed: closedRes.count ?? 0,
      unassigned: access.canViewUnassigned ? (unassignedRes.count ?? 0) : null,
    },
  };
}

function formatBasicIdentity(
  profile: RawProfileRow | undefined,
  fallback: string,
): { displayName: string; username: string | null } {
  const fullName = profile?.full_name?.trim() || "";
  const username = profile?.username?.trim() || null;
  return {
    displayName: fullName || (username ? `@${username}` : fallback),
    username,
  };
}

/**
 * Loads a paginated, filtered support ticket queue strictly scoped on the server
 * to either the agent's own assigned tickets or the manager's team queue.
 */
export async function getSupportTicketQueue(
  input: SupportQueueQueryInput,
  deps: SupportTicketServiceDeps = defaultDeps,
): Promise<SupportTicketQueueResult> {
  const accessResult = await resolveSupportTicketAccess(deps, "queue");
  if (!accessResult.authorized) {
    return {
      ok: false,
      status: accessResult.status,
      error: accessResult.error,
      unavailable: accessResult.unavailable,
    };
  }

  const { access } = accessResult;
  const parsed = parseSupportQueueFilters(input, access.scope);
  if (!parsed.ok) {
    return {
      ok: false,
      status: parsed.status,
      error: parsed.error,
      unavailable: false,
    };
  }

  const { page, pageSize, status, category, search, assignment } =
    parsed.filters;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const { data: rawTickets, count, error: ticketsError } =
    await deps.store.listTickets({
      assignedToUserId: access.scope === "assigned" ? access.userId : undefined,
      status,
      category,
      search,
      assignment,
      managerUserId: access.userId,
      from,
      to,
    });

  if (ticketsError) {
    const mapped = mapDatabaseError(
      "ticket queue",
      ticketsError,
      "Unable to load support tickets.",
    );
    return {
      ok: false,
      status: mapped.status,
      error: mapped.error,
      unavailable: mapped.unavailable,
    };
  }

  // Defense-in-depth enforcement so non-team roles never leak unassigned or other-staff tickets.
  const scopedTickets = (rawTickets ?? []).filter((ticket) =>
    access.scope === "assigned" ? ticket.assigned_to === access.userId : true,
  );

  const studentIds = access.canViewStudentsLimited
    ? [...new Set(scopedTickets.map((ticket) => ticket.user_id).filter(Boolean))]
    : [];
  const staffUserIds = access.canViewAssignedStaff
    ? [
        ...new Set(
          scopedTickets
            .map((ticket) => ticket.assigned_to)
            .filter((value): value is string => typeof value === "string"),
        ),
      ]
    : [];

  const profileIds = [...new Set([...studentIds, ...staffUserIds])];

  const [profilesRes, staffRolesRes] = await Promise.all([
    deps.store.listProfilesByIds(profileIds),
    staffUserIds.length > 0
      ? deps.store.listStaffRolesByUserIds(staffUserIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (profilesRes.error || staffRolesRes.error) {
    const mapped = mapDatabaseError(
      "ticket queue profiles",
      profilesRes.error ?? staffRolesRes.error!,
      "Unable to load support ticket details.",
    );
    return {
      ok: false,
      status: mapped.status,
      error: mapped.error,
      unavailable: mapped.unavailable,
    };
  }

  const profilesById = new Map(
    (profilesRes.data ?? []).map((profile) => [profile.id, profile]),
  );
  const rolesByUserId = new Map<string, SupportStaffRole>();
  for (const row of staffRolesRes.data ?? []) {
    if (row.role === "support_manager" || row.role === "support_agent") {
      rolesByUserId.set(row.user_id, row.role);
    }
  }

  const tickets: SupportTicketQueueRow[] = scopedTickets.map((ticket) => {
    const normalizedCategory = normalizeSupportCategory(ticket.category);
    const assignedStaff =
      access.canViewAssignedStaff && ticket.assigned_to
        ? {
            ...formatBasicIdentity(
              profilesById.get(ticket.assigned_to),
              "Assigned support staff",
            ),
            role: rolesByUserId.get(ticket.assigned_to) ?? null,
          }
        : null;

    return {
      id: ticket.id,
      reference: ticket.id.slice(0, 8).toUpperCase(),
      subject: ticket.subject,
      category: normalizedCategory ?? ticket.category,
      categoryLabel: getSupportCategoryLabel(ticket.category),
      status: isSupportStatus(ticket.status) ? ticket.status : ticket.status,
      priority: ticket.priority ?? "normal",
      isEscalated: Boolean(ticket.is_escalated),
      slaDueAt: ticket.sla_due_at ?? null,
      createdAt: ticket.created_at,
      updatedAt: ticket.updated_at,
      lastMessageAt: ticket.last_message_at,
      student: access.canViewStudentsLimited
        ? formatBasicIdentity(profilesById.get(ticket.user_id), "Student")
        : { displayName: "Restricted", username: null },
      assignedStaff,
    };
  });

  const total =
    access.scope === "assigned" && scopedTickets.length !== (rawTickets ?? []).length
      ? scopedTickets.length
      : (count ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return {
    ok: true,
    scope: access.scope,
    canViewAssignedStaff: access.canViewAssignedStaff,
    tickets,
    page,
    pageSize,
    total,
    totalPages,
  };
}

export const SUPPORT_TICKET_STATUS_VALUES = SUPPORT_STATUSES;
export const SUPPORT_TICKET_CATEGORY_VALUES = SUPPORT_CATEGORIES;
