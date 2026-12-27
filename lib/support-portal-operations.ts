import "server-only";

import {
  isRecord,
  isSupportPriority,
  isSupportStaffRole,
  isSupportStatus,
  isUuid,
  type SupportPermission,
  type SupportPriority,
  type SupportStaffRole,
  type SupportStatus,
} from "@/lib/support";
import {
  isSupportSchemaUnavailableError,
  requireSupportPermission,
  type SupportAuthorization,
} from "@/lib/support-portal-auth";
import { validateSupportLifecycleTransition } from "@/lib/support-portal-lifecycle";
import {
  resolveSupportTicketAccess,
  type SupportTicketAccessResult,
} from "@/lib/support-portal-tickets";
import { supabaseAdmin } from "@/lib/supabase/admin";

type DbErrorLike = { code?: string | null; message?: string | null };

export type AssignableSupportStaffItem = {
  userId: string;
  role: SupportStaffRole;
  displayName: string;
  username: string | null;
};

export type SupportNotificationItem = {
  id: string;
  ticketId: string;
  notificationType: string;
  title: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
};

export type AssignSupportTicketResult =
  | {
      ok: true;
      changed: boolean;
      previousAssignee: string | null;
      newAssignee: string | null;
      slaDueAt: string | null;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 404 | 409 | 500;
      error: string;
      unavailable: boolean;
    };

export type UpdateSupportTicketLifecycleResult =
  | {
      ok: true;
      ticket: {
        id: string;
        status: string;
        priority: string;
        isEscalated: boolean;
        escalatedAt: string | null;
        escalationReason: string | null;
        slaDueAt: string | null;
        resolvedAt: string | null;
        closedAt: string | null;
        reopenedAt: string | null;
        reopenedCount: number;
        updatedAt: string;
      };
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 404 | 409 | 500;
      error: string;
      unavailable: boolean;
    };

export type ListAssignableStaffResult =
  | { ok: true; staff: AssignableSupportStaffItem[] }
  | {
      ok: false;
      status: 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    };

export type ListSupportNotificationsResult =
  | {
      ok: true;
      notifications: SupportNotificationItem[];
      unreadCount: number;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    };

export type MarkSupportNotificationsResult =
  | { ok: true; updatedCount: number; unreadCount: number }
  | {
      ok: false;
      status: 400 | 401 | 403 | 404 | 500;
      error: string;
      unavailable: boolean;
    };

type RawLifecycleTicketRow = {
  id: string;
  status: string;
  priority: string;
  assigned_to: string | null;
  is_escalated: boolean;
};

type RawStaffMemberRow = {
  user_id: string;
  role: string;
};

type RawProfileRow = {
  id: string;
  full_name: string | null;
  username: string | null;
};

type RawNotificationRow = {
  id: string;
  ticket_id: string;
  notification_type: string;
  title: string;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
};

export type SupportOperationsStore = {
  getTicketLifecycleRow: (ticketId: string) => Promise<{
    data: RawLifecycleTicketRow | null;
    error: DbErrorLike | null;
  }>;
  assignAtomically: (params: {
    actorId: string;
    ticketId: string;
    assigneeId: string | null;
    reason: string | null;
  }) => Promise<{ data: unknown; error: DbErrorLike | null }>;
  updateAtomically: (params: {
    actorId: string;
    ticketId: string;
    status: SupportStatus | null;
    priority: SupportPriority | null;
    escalate: boolean | null;
    escalationReason: string | null;
  }) => Promise<{ data: unknown; error: DbErrorLike | null }>;
  listActiveSupportStaffRows: () => Promise<{
    data: RawStaffMemberRow[] | null;
    error: DbErrorLike | null;
  }>;
  listProfilesByIds: (ids: readonly string[]) => Promise<{
    data: RawProfileRow[] | null;
    error: DbErrorLike | null;
  }>;
  listStaffNotifications: (params: {
    recipientUserId: string;
    unreadOnly: boolean;
    limit: number;
  }) => Promise<{
    data: RawNotificationRow[] | null;
    error: DbErrorLike | null;
  }>;
  countUnreadStaffNotifications: (recipientUserId: string) => Promise<{
    count: number | null;
    error: DbErrorLike | null;
  }>;
  markStaffNotificationsRead: (params: {
    recipientUserId: string;
    notificationId: string | null;
    readAtIso: string;
  }) => Promise<{
    data: Array<{ id: string }> | null;
    error: DbErrorLike | null;
  }>;
};

export type SupportOperationsDeps = {
  resolveTicketAccess: () => Promise<SupportTicketAccessResult>;
  requirePermission: (
    permission: SupportPermission,
  ) => Promise<SupportAuthorization>;
  store: SupportOperationsStore;
};

const defaultStore: SupportOperationsStore = {
  async getTicketLifecycleRow(ticketId) {
    const { data, error } = await supabaseAdmin
      .from("support_tickets")
      .select("id, status, priority, assigned_to, is_escalated")
      .eq("id", ticketId)
      .maybeSingle();
    return { data: (data as RawLifecycleTicketRow | null) ?? null, error };
  },

  async assignAtomically({ actorId, ticketId, assigneeId, reason }) {
    const { data, error } = await supabaseAdmin.rpc(
      "assign_support_ticket_atomically",
      {
        p_actor_id: actorId,
        p_ticket_id: ticketId,
        p_assignee_id: assigneeId,
        p_reason: reason,
      },
    );
    return { data, error };
  },

  async updateAtomically({
    actorId,
    ticketId,
    status,
    priority,
    escalate,
    escalationReason,
  }) {
    const { data, error } = await supabaseAdmin.rpc(
      "update_support_ticket_atomically",
      {
        p_actor_id: actorId,
        p_ticket_id: ticketId,
        p_status: status,
        p_priority: priority,
        p_escalate: escalate,
        p_escalation_reason: escalationReason,
      },
    );
    return { data, error };
  },

  async listActiveSupportStaffRows() {
    const { data, error } = await supabaseAdmin
      .from("support_staff")
      .select("user_id, role")
      .eq("is_active", true)
      .in("role", ["support_manager", "support_agent"])
      .order("role", { ascending: false })
      .order("created_at", { ascending: true });
    return { data: (data as RawStaffMemberRow[] | null) ?? null, error };
  },

  async listProfilesByIds(ids) {
    if (ids.length === 0) return { data: [], error: null };
    const { data, error } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, username")
      .in("id", [...ids]);
    return { data: (data as RawProfileRow[] | null) ?? null, error };
  },

  async listStaffNotifications({ recipientUserId, unreadOnly, limit }) {
    let query = supabaseAdmin
      .from("support_notifications")
      .select(
        "id, ticket_id, notification_type, title, is_read, read_at, created_at",
      )
      .eq("recipient_user_id", recipientUserId)
      .eq("recipient_kind", "staff")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit);

    if (unreadOnly) {
      query = query.eq("is_read", false);
    }

    const { data, error } = await query;
    return { data: (data as RawNotificationRow[] | null) ?? null, error };
  },

  async countUnreadStaffNotifications(recipientUserId) {
    const { count, error } = await supabaseAdmin
      .from("support_notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_user_id", recipientUserId)
      .eq("recipient_kind", "staff")
      .eq("is_read", false);
    return { count, error };
  },

  async markStaffNotificationsRead({
    recipientUserId,
    notificationId,
    readAtIso,
  }) {
    let query = supabaseAdmin
      .from("support_notifications")
      .update({ is_read: true, read_at: readAtIso })
      .eq("recipient_user_id", recipientUserId)
      .eq("recipient_kind", "staff")
      .eq("is_read", false);

    if (notificationId) {
      query = query.eq("id", notificationId);
    }

    const { data, error } = await query.select("id");
    return {
      data: (data as Array<{ id: string }> | null) ?? null,
      error,
    };
  },
};

const defaultDeps: SupportOperationsDeps = {
  resolveTicketAccess: () => resolveSupportTicketAccess(undefined, "queue"),
  requirePermission: requireSupportPermission,
  store: defaultStore,
};

function mapOperationDbError(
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
      ? "Support operations database schema is temporarily unavailable."
      : fallbackMessage,
  };
}

function mapKnownRpcException(
  error: DbErrorLike,
): { status: 400 | 403 | 404 | 409; error: string } | null {
  const msg = typeof error.message === "string" ? error.message : "";
  if (!msg) return null;

  if (msg.includes("Support ticket not found")) {
    return { status: 404, error: "Support ticket not found." };
  }
  if (
    msg.includes("permission required") ||
    msg.includes("Only a support manager") ||
    msg.includes("You do not have access to this ticket") ||
    msg.includes("Active support access required")
  ) {
    return { status: 403, error: msg };
  }
  if (
    msg.includes("active support staff member") ||
    msg.includes("must be 500 characters") ||
    msg.includes("An escalation reason is required") ||
    msg.includes("Invalid ticket") ||
    msg.includes("Unsupported ticket status") ||
    msg.includes("Unsupported current ticket status") ||
    msg.includes("At least one ticket update")
  ) {
    return { status: 400, error: msg };
  }
  if (
    msg.includes("Clear escalation before") ||
    msg.includes("Reopen resolved or closed") ||
    msg.includes("Reopen a closed ticket") ||
    msg.includes("Closed tickets cannot transition") ||
    msg.includes("Transition from ") ||
    msg.includes("Only resolved or closed tickets") ||
    msg.includes("Reopen closed tickets before") ||
    msg.includes("Conflicting status and escalation")
  ) {
    return { status: 409, error: msg };
  }

  return null;
}

/**
 * Assigns, reassigns, or unassigns a support ticket atomically using
 * assign_support_ticket_atomically, preserving sorted advisory lock order.
 */
export async function assignSupportTicket(
  input: {
    ticketId: string;
    assigneeId: unknown;
    reason?: unknown;
  },
  deps: SupportOperationsDeps = defaultDeps,
): Promise<AssignSupportTicketResult> {
  if (!isUuid(input.ticketId)) {
    return {
      ok: false,
      status: 404,
      error: "Support ticket not found.",
      unavailable: false,
    };
  }

  let assigneeId: string | null = null;
  if (input.assigneeId !== null && input.assigneeId !== "") {
    if (typeof input.assigneeId !== "string" || !isUuid(input.assigneeId)) {
      return {
        ok: false,
        status: 400,
        error: "Choose a valid active support staff member.",
        unavailable: false,
      };
    }
    assigneeId = input.assigneeId;
  }

  let reason: string | null = null;
  if (input.reason !== undefined && input.reason !== null) {
    if (typeof input.reason !== "string") {
      return {
        ok: false,
        status: 400,
        error: "Assignment reason must be plain text.",
        unavailable: false,
      };
    }
    const trimmed = input.reason.trim();
    if (trimmed.length > 500) {
      return {
        ok: false,
        status: 400,
        error: "Assignment reason must be 500 characters or fewer.",
        unavailable: false,
      };
    }
    reason = trimmed || null;
  }

  const accessResult = await deps.resolveTicketAccess();
  if (!accessResult.authorized) {
    return {
      ok: false,
      status: accessResult.status,
      error: accessResult.error,
      unavailable: accessResult.unavailable,
    };
  }

  const { access } = accessResult;
  const assignPerm = await deps.requirePermission("support.tickets.assign");
  if (!assignPerm.authorized) {
    return {
      ok: false,
      status: assignPerm.status,
      error: assignPerm.error,
      unavailable: Boolean(assignPerm.unavailable),
    };
  }
  if (assignPerm.userId !== access.userId) {
    return {
      ok: false,
      status: 403,
      error: "Support identity verification mismatch.",
      unavailable: false,
    };
  }

  const { data: ticket, error: ticketError } =
    await deps.store.getTicketLifecycleRow(input.ticketId);
  if (ticketError) {
    const mapped = mapOperationDbError(
      "assignment ticket lookup",
      ticketError,
      "Unable to verify support ticket.",
    );
    return { ok: false, ...mapped };
  }
  if (!ticket) {
    return {
      ok: false,
      status: 404,
      error: "Support ticket not found.",
      unavailable: false,
    };
  }
  if (ticket.status === "closed") {
    return {
      ok: false,
      status: 409,
      error: "Reopen closed tickets before changing assignment.",
      unavailable: false,
    };
  }

  const { data: rpcPayload, error: rpcError } = await deps.store.assignAtomically(
    {
      actorId: access.userId,
      ticketId: input.ticketId,
      assigneeId,
      reason,
    },
  );

  if (rpcError) {
    const known = mapKnownRpcException(rpcError);
    if (known) {
      return { ok: false, ...known, unavailable: false };
    }
    const mapped = mapOperationDbError(
      "ticket assignment RPC",
      rpcError,
      "Unable to update ticket assignment.",
    );
    return { ok: false, ...mapped };
  }

  if (!isRecord(rpcPayload) || !isRecord(rpcPayload.ticket)) {
    return {
      ok: false,
      status: 500,
      error: "Ticket assignment returned an invalid response.",
      unavailable: false,
    };
  }

  return {
    ok: true,
    changed: Boolean(rpcPayload.changed),
    previousAssignee:
      typeof rpcPayload.previous_assignee === "string"
        ? rpcPayload.previous_assignee
        : null,
    newAssignee:
      typeof rpcPayload.new_assignee === "string"
        ? rpcPayload.new_assignee
        : null,
    slaDueAt:
      typeof rpcPayload.ticket.sla_due_at === "string"
        ? rpcPayload.ticket.sla_due_at
        : null,
  };
}

/**
 * Atomically updates ticket lifecycle status, priority, and/or escalation state
 * via update_support_ticket_atomically while strictly enforcing role boundaries.
 */
export async function updateSupportTicketLifecycle(
  input: {
    ticketId: string;
    status?: unknown;
    priority?: unknown;
    escalate?: unknown;
    escalationReason?: unknown;
  },
  deps: SupportOperationsDeps = defaultDeps,
): Promise<UpdateSupportTicketLifecycleResult> {
  if (!isUuid(input.ticketId)) {
    return {
      ok: false,
      status: 404,
      error: "Support ticket not found.",
      unavailable: false,
    };
  }

  let nextStatus: SupportStatus | null = null;
  if (input.status !== undefined && input.status !== null) {
    if (!isSupportStatus(input.status)) {
      return {
        ok: false,
        status: 400,
        error: "Choose a valid support ticket status.",
        unavailable: false,
      };
    }
    nextStatus = input.status;
  }

  let nextPriority: SupportPriority | null = null;
  if (input.priority !== undefined && input.priority !== null) {
    if (!isSupportPriority(input.priority)) {
      return {
        ok: false,
        status: 400,
        error: "Choose a valid support ticket priority.",
        unavailable: false,
      };
    }
    nextPriority = input.priority;
  }

  let nextEscalate: boolean | null = null;
  if (input.escalate !== undefined && input.escalate !== null) {
    if (typeof input.escalate !== "boolean") {
      return {
        ok: false,
        status: 400,
        error: "Specify whether escalation should be enabled or cleared.",
        unavailable: false,
      };
    }
    nextEscalate = input.escalate;
  }

  if (nextStatus === null && nextPriority === null && nextEscalate === null) {
    return {
      ok: false,
      status: 400,
      error: "Provide a status, priority, or escalation change.",
      unavailable: false,
    };
  }

  let escalationReason: string | null = null;
  if (
    input.escalationReason !== undefined &&
    input.escalationReason !== null
  ) {
    if (typeof input.escalationReason !== "string") {
      return {
        ok: false,
        status: 400,
        error: "Escalation reason must be plain text.",
        unavailable: false,
      };
    }
    const trimmed = input.escalationReason.trim();
    if (trimmed.length > 500) {
      return {
        ok: false,
        status: 400,
        error: "Escalation reason must be 500 characters or fewer.",
        unavailable: false,
      };
    }
    escalationReason = trimmed || null;
  }

  const accessResult = await deps.resolveTicketAccess();
  if (!accessResult.authorized) {
    return {
      ok: false,
      status: accessResult.status,
      error: accessResult.error,
      unavailable: accessResult.unavailable,
    };
  }

  const { access } = accessResult;
  if (nextStatus !== null || nextPriority !== null) {
    const statusPerm = await deps.requirePermission(
      "support.tickets.change_status",
    );
    if (!statusPerm.authorized) {
      return {
        ok: false,
        status: statusPerm.status,
        error: statusPerm.error,
        unavailable: Boolean(statusPerm.unavailable),
      };
    }
    if (statusPerm.userId !== access.userId) {
      return {
        ok: false,
        status: 403,
        error: "Support identity verification mismatch.",
        unavailable: false,
      };
    }
  }

  if (nextEscalate !== null) {
    const escalatePerm = await deps.requirePermission(
      "support.tickets.escalate",
    );
    if (!escalatePerm.authorized) {
      return {
        ok: false,
        status: escalatePerm.status,
        error: escalatePerm.error,
        unavailable: Boolean(escalatePerm.unavailable),
      };
    }
    if (escalatePerm.userId !== access.userId) {
      return {
        ok: false,
        status: 403,
        error: "Support identity verification mismatch.",
        unavailable: false,
      };
    }
    if (nextEscalate === false && access.role !== "support_manager") {
      return {
        ok: false,
        status: 403,
        error: "Only a support manager can clear ticket escalation.",
        unavailable: false,
      };
    }
  }

  const { data: ticket, error: ticketError } =
    await deps.store.getTicketLifecycleRow(input.ticketId);
  if (ticketError) {
    const mapped = mapOperationDbError(
      "lifecycle ticket lookup",
      ticketError,
      "Unable to verify support ticket.",
    );
    return { ok: false, ...mapped };
  }
  if (!ticket) {
    return {
      ok: false,
      status: 404,
      error: "Support ticket not found.",
      unavailable: false,
    };
  }

  if (access.scope !== "team" && ticket.assigned_to !== access.userId) {
    return {
      ok: false,
      status: 403,
      error: "You do not have access to modify this support ticket.",
      unavailable: false,
    };
  }

  const isEscalatedAfterUpdate =
    nextEscalate !== null ? nextEscalate : Boolean(ticket.is_escalated);

  if (nextStatus !== null) {
    const transitionCheck = validateSupportLifecycleTransition({
      currentStatus: ticket.status,
      nextStatus,
      actorRole: access.role,
      isEscalatedAfterUpdate,
    });
    if (!transitionCheck.ok) {
      return {
        ok: false,
        status: transitionCheck.status,
        error: transitionCheck.error,
        unavailable: false,
      };
    }
  }

  if (
    nextEscalate === true &&
    (ticket.status === "resolved" || ticket.status === "closed") &&
    (nextStatus === null ||
      nextStatus === "resolved" ||
      nextStatus === "closed")
  ) {
    return {
      ok: false,
      status: 409,
      error: "Reopen resolved or closed tickets before escalating.",
      unavailable: false,
    };
  }

  if (nextEscalate === true && !escalationReason && !ticket.is_escalated) {
    return {
      ok: false,
      status: 400,
      error: "Provide an escalation reason (1 to 500 characters).",
      unavailable: false,
    };
  }

  const { data: rpcPayload, error: rpcError } =
    await deps.store.updateAtomically({
      actorId: access.userId,
      ticketId: input.ticketId,
      status: nextStatus,
      priority: nextPriority,
      escalate: nextEscalate,
      escalationReason,
    });

  if (rpcError) {
    const known = mapKnownRpcException(rpcError);
    if (known) {
      return { ok: false, ...known, unavailable: false };
    }
    const mapped = mapOperationDbError(
      "ticket lifecycle RPC",
      rpcError,
      "Unable to update support ticket.",
    );
    return { ok: false, ...mapped };
  }

  if (
    !isRecord(rpcPayload) ||
    !isRecord(rpcPayload.ticket) ||
    typeof rpcPayload.ticket.id !== "string"
  ) {
    return {
      ok: false,
      status: 500,
      error: "Ticket update returned an invalid response.",
      unavailable: false,
    };
  }

  const updated = rpcPayload.ticket;
  return {
    ok: true,
    ticket: {
      id: updated.id as string,
      status:
        typeof updated.status === "string" ? updated.status : ticket.status,
      priority:
        typeof updated.priority === "string"
          ? updated.priority
          : ticket.priority,
      isEscalated: Boolean(updated.is_escalated),
      escalatedAt:
        typeof updated.escalated_at === "string" ? updated.escalated_at : null,
      escalationReason:
        typeof updated.escalation_reason === "string"
          ? updated.escalation_reason
          : null,
      slaDueAt:
        typeof updated.sla_due_at === "string" ? updated.sla_due_at : null,
      resolvedAt:
        typeof updated.resolved_at === "string" ? updated.resolved_at : null,
      closedAt:
        typeof updated.closed_at === "string" ? updated.closed_at : null,
      reopenedAt:
        typeof updated.reopened_at === "string" ? updated.reopened_at : null,
      reopenedCount:
        typeof updated.reopened_count === "number" ? updated.reopened_count : 0,
      updatedAt:
        typeof updated.updated_at === "string"
          ? updated.updated_at
          : new Date().toISOString(),
    },
  };
}

/**
 * Returns active support_staff members for the ticket assignment picker.
 * Restricted strictly to staff with support.tickets.assign & support.team.view.
 */
export async function listAssignableSupportStaff(
  deps: SupportOperationsDeps = defaultDeps,
): Promise<ListAssignableStaffResult> {
  const accessResult = await deps.resolveTicketAccess();
  if (!accessResult.authorized) {
    return {
      ok: false,
      status: accessResult.status,
      error: accessResult.error,
      unavailable: accessResult.unavailable,
    };
  }

  const [assignPerm, teamPerm] = await Promise.all([
    deps.requirePermission("support.tickets.assign"),
    deps.requirePermission("support.team.view"),
  ]);

  const firstPermFailure = [assignPerm, teamPerm].find(
    (res): res is Extract<SupportAuthorization, { authorized: false }> =>
      !res.authorized,
  );
  if (firstPermFailure) {
    return {
      ok: false,
      status: firstPermFailure.status,
      error: firstPermFailure.error,
      unavailable: Boolean(firstPermFailure.unavailable),
    };
  }

  const { data: staffRows, error: staffError } =
    await deps.store.listActiveSupportStaffRows();
  if (staffError) {
    const mapped = mapOperationDbError(
      "assignable staff lookup",
      staffError,
      "Unable to load active support staff.",
    );
    return { ok: false, ...mapped };
  }

  const validStaff = (staffRows ?? []).filter((row) =>
    isSupportStaffRole(row.role),
  );
  const { data: profiles, error: profilesError } =
    await deps.store.listProfilesByIds(validStaff.map((s) => s.user_id));

  if (profilesError) {
    const mapped = mapOperationDbError(
      "assignable staff profiles",
      profilesError,
      "Unable to load support staff details.",
    );
    return { ok: false, ...mapped };
  }

  const profilesById = new Map((profiles ?? []).map((p) => [p.id, p]));
  const staff: AssignableSupportStaffItem[] = validStaff.map((row) => {
    const profile = profilesById.get(row.user_id);
    const fullName = profile?.full_name?.trim() || "";
    const username = profile?.username?.trim() || null;
    return {
      userId: row.user_id,
      role: row.role as SupportStaffRole,
      displayName:
        fullName ||
        (username ? `@${username}` : `Staff ${row.user_id.slice(0, 8)}`),
      username,
    };
  });

  return { ok: true, staff };
}

/**
 * Lists notifications belonging strictly to the authenticated support user
 * (recipient_kind = 'staff', recipient_user_id = access.userId).
 */
export async function listSupportNotifications(
  input: { unreadOnly?: boolean; limit?: number | string | null } = {},
  deps: SupportOperationsDeps = defaultDeps,
): Promise<ListSupportNotificationsResult> {
  const accessResult = await deps.resolveTicketAccess();
  if (!accessResult.authorized) {
    return {
      ok: false,
      status: accessResult.status,
      error: accessResult.error,
      unavailable: accessResult.unavailable,
    };
  }

  const parsedLimit =
    input.limit === undefined || input.limit === null
      ? 25
      : typeof input.limit === "number"
        ? input.limit
        : Number(input.limit);

  if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
    return {
      ok: false,
      status: 400,
      error: "Choose a notification limit between 1 and 50.",
      unavailable: false,
    };
  }

  const { userId } = accessResult.access;
  const [listRes, unreadRes] = await Promise.all([
    deps.store.listStaffNotifications({
      recipientUserId: userId,
      unreadOnly: Boolean(input.unreadOnly),
      limit: parsedLimit,
    }),
    deps.store.countUnreadStaffNotifications(userId),
  ]);

  const err = listRes.error ?? unreadRes.error;
  if (err) {
    const mapped = mapOperationDbError(
      "notifications list",
      err,
      "Unable to load support notifications.",
    );
    return { ok: false, ...mapped };
  }

  return {
    ok: true,
    notifications: (listRes.data ?? []).map((row) => ({
      id: row.id,
      ticketId: row.ticket_id,
      notificationType: row.notification_type,
      title: row.title,
      isRead: Boolean(row.is_read),
      readAt: row.read_at,
      createdAt: row.created_at,
    })),
    unreadCount: unreadRes.count ?? 0,
  };
}

/**
 * Marks one or all unread staff notifications as read for the authenticated
 * support user only. Never mutates another user's or customer notifications.
 */
export async function markSupportNotificationsRead(
  input: { notificationId?: unknown; markAll?: unknown },
  deps: SupportOperationsDeps = defaultDeps,
): Promise<MarkSupportNotificationsResult> {
  const accessResult = await deps.resolveTicketAccess();
  if (!accessResult.authorized) {
    return {
      ok: false,
      status: accessResult.status,
      error: accessResult.error,
      unavailable: accessResult.unavailable,
    };
  }

  const markAll = input.markAll === true;
  let notificationId: string | null = null;
  if (!markAll) {
    if (
      typeof input.notificationId !== "string" ||
      !isUuid(input.notificationId)
    ) {
      return {
        ok: false,
        status: 400,
        error: "Specify a valid notification ID or set markAll to true.",
        unavailable: false,
      };
    }
    notificationId = input.notificationId;
  }

  const { userId } = accessResult.access;
  const { data: updatedRows, error: updateError } =
    await deps.store.markStaffNotificationsRead({
      recipientUserId: userId,
      notificationId,
      readAtIso: new Date().toISOString(),
    });

  if (updateError) {
    const mapped = mapOperationDbError(
      "mark notifications read",
      updateError,
      "Unable to update notification status.",
    );
    return { ok: false, ...mapped };
  }

  const { count: unreadCount, error: countError } =
    await deps.store.countUnreadStaffNotifications(userId);
  if (countError) {
    const mapped = mapOperationDbError(
      "unread notification count",
      countError,
      "Unable to count unread notifications.",
    );
    return { ok: false, ...mapped };
  }

  return {
    ok: true,
    updatedCount: (updatedRows ?? []).length,
    unreadCount: unreadCount ?? 0,
  };
}
