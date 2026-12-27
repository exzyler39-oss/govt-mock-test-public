import "server-only";

import {
  isRecord,
  isSupportStaffRole,
  isUuid,
  type SupportStaffRole,
} from "@/lib/support";
import {
  getSupportStaffContext,
  isSupportSchemaUnavailableError,
  requireSupportPermission,
  type SupportAuthorization,
  type SupportContextResult,
} from "@/lib/support-portal-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { SupportPermission } from "@/lib/support";

type DbErrorLike = { code?: string | null; message?: string | null };

export type SupportTeamMemberItem = {
  id: string;
  userId: string;
  role: SupportStaffRole;
  isActive: boolean;
  isBanned: boolean;
  email: string | null;
  displayName: string;
  username: string | null;
  deactivatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  activeTicketCount: number;
  escalatedTicketCount: number;
  overdueTicketCount: number;
  totalAssignedCount: number;
  resolvedTicketCount: number;
};

export type SupportStaffAuditLogItem = {
  id: string;
  actorId: string;
  actorRole: string;
  actorName: string;
  action: string;
  targetId: string | null;
  targetName: string;
  role: string | null;
  previousRole: string | null;
  isActive: boolean | null;
  previousIsActive: boolean | null;
  reassignedCount: number;
  unassignedCount: number;
  createdAt: string;
};

export type SupportTeamOverviewResult =
  | {
      ok: true;
      currentUserId: string;
      canManage: boolean;
      staff: SupportTeamMemberItem[];
      auditLogs: SupportStaffAuditLogItem[];
    }
  | {
      ok: false;
      status: 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    };

export type SupportTeamMutationResult =
  | {
      ok: true;
      staff: {
        id: string;
        userId: string;
        role: SupportStaffRole;
        isActive: boolean;
      };
      reassignedCount: number;
      unassignedCount: number;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 404 | 409 | 500;
      error: string;
      unavailable: boolean;
    };

export type SupportTeamCandidate = {
  user_id: string;
  is_banned: boolean;
  existing_role: string | null;
  existing_is_active: boolean | null;
};

export type SupportTeamStore = {
  listTeamOverview: (actorId: string) => Promise<{
    data: unknown;
    error: DbErrorLike | null;
  }>;
  findCandidateByEmail: (params: {
    actorId: string;
    email: string;
  }) => Promise<{
    data: unknown;
    error: DbErrorLike | null;
  }>;
  setStaffRole: (params: {
    actorId: string;
    targetUserId: string;
    role: SupportStaffRole;
    isActive: boolean;
    reassignTo: string | null;
    unassignActiveTickets: boolean;
  }) => Promise<{
    data: unknown;
    error: DbErrorLike | null;
  }>;
};

export type SupportTeamServiceDeps = {
  getSupportStaffContext: () => Promise<SupportContextResult>;
  requireSupportPermission: (
    permission: SupportPermission,
  ) => Promise<SupportAuthorization>;
  store: SupportTeamStore;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const defaultStore: SupportTeamStore = {
  async listTeamOverview(actorId) {
    const { data, error } = await supabaseAdmin.rpc(
      "list_support_team_overview",
      { p_actor_id: actorId },
    );
    return { data, error };
  },

  async findCandidateByEmail({ actorId, email }) {
    const { data, error } = await supabaseAdmin.rpc(
      "find_support_staff_candidate_by_email",
      { p_actor_id: actorId, p_email: email },
    );
    return { data, error };
  },

  async setStaffRole({
    actorId,
    targetUserId,
    role,
    isActive,
    reassignTo,
    unassignActiveTickets,
  }) {
    const { data, error } = await supabaseAdmin.rpc("set_support_staff_role", {
      p_actor_id: actorId,
      p_target_user_id: targetUserId,
      p_role: role,
      p_is_active: isActive,
      p_reassign_to: reassignTo,
      p_unassign_active_tickets: unassignActiveTickets,
    });
    return { data, error };
  },
};

const defaultDeps: SupportTeamServiceDeps = {
  getSupportStaffContext,
  requireSupportPermission,
  store: defaultStore,
};

function mapTeamDbError(
  operation: string,
  error: DbErrorLike,
  fallbackMessage: string,
): { status: 500; error: string; unavailable: boolean } {
  const unavailable = isSupportSchemaUnavailableError(error);
  console.error(`[support-portal] team ${operation} failed.`, {
    code: error.code ?? "unknown",
    unavailable,
  });

  return {
    status: 500,
    unavailable,
    error: unavailable
      ? "Support team management is temporarily unavailable while database setup completes."
      : fallbackMessage,
  };
}

function mapSetRoleException(error: DbErrorLike): {
  status: 400 | 403 | 404 | 409 | 500;
  error: string;
  unavailable: boolean;
} {
  const message = error.message ?? "";

  if (message.includes("Support team manager or super admin permission required")) {
    return {
      status: 403,
      error: "Support manager permission is required to modify team members.",
      unavailable: false,
    };
  }
  if (message.includes("At least one active support manager must remain")) {
    return {
      status: 409,
      error: "At least one active Support Manager must remain.",
      unavailable: false,
    };
  }
  if (
    message.includes(
      "Active assigned tickets must be reassigned to an active support staff member or explicitly unassigned before deactivation",
    )
  ) {
    return {
      status: 409,
      error:
        "Choose a replacement active staff member or explicitly unassign active tickets before deactivating this staff member.",
      unavailable: false,
    };
  }
  if (message.includes("Cannot activate a banned authentication account")) {
    return {
      status: 409,
      error: "Cannot activate a suspended or banned user account for support access.",
      unavailable: false,
    };
  }
  if (message.includes("Replacement assignee must be")) {
    return {
      status: 400,
      error:
        "Replacement assignee must be another active support staff member.",
      unavailable: false,
    };
  }
  if (message.includes("Choose either a replacement assignee")) {
    return {
      status: 400,
      error:
        "Choose either a replacement staff member or explicit ticket unassignment, not both.",
      unavailable: false,
    };
  }
  if (message.includes("Target user does not exist")) {
    return {
      status: 404,
      error: "No registered user account matched that selection.",
      unavailable: false,
    };
  }
  if (message.includes("Invalid support staff assignment")) {
    return {
      status: 400,
      error: "Invalid support staff role or active status.",
      unavailable: false,
    };
  }

  return mapTeamDbError(
    "role mutation",
    error,
    "Unable to save support staff changes.",
  );
}

async function verifyTeamPermission(
  permission: "support.team.view" | "support.team.manage",
  deps: SupportTeamServiceDeps,
): Promise<
  | {
      authorized: true;
      userId: string;
      canManage: boolean;
    }
  | {
      authorized: false;
      status: 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    }
> {
  const [permResult, contextResult] = await Promise.all([
    deps.requireSupportPermission(permission),
    deps.getSupportStaffContext(),
  ]);

  if (!permResult.authorized) {
    return {
      authorized: false,
      status: permResult.status,
      error: permResult.error,
      unavailable: Boolean(permResult.unavailable),
    };
  }

  if (!contextResult.authorized) {
    return {
      authorized: false,
      status: contextResult.status,
      error: contextResult.error,
      unavailable: Boolean(contextResult.unavailable),
    };
  }

  if (
    permResult.userId !== contextResult.context.userId ||
    !contextResult.context.permissions.includes(permission)
  ) {
    return {
      authorized: false,
      status: 403,
      error: "You do not have permission to access support team controls.",
      unavailable: false,
    };
  }

  return {
    authorized: true,
    userId: contextResult.context.userId,
    canManage: contextResult.context.permissions.includes("support.team.manage"),
  };
}

function toInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : 0;
}

function parseTeamStaffRows(rawStaff: unknown): SupportTeamMemberItem[] {
  if (!Array.isArray(rawStaff)) return [];
  const items: SupportTeamMemberItem[] = [];

  for (const row of rawStaff) {
    if (!isRecord(row)) continue;
    if (
      typeof row.id !== "string" ||
      typeof row.user_id !== "string" ||
      !isSupportStaffRole(row.role) ||
      typeof row.is_active !== "boolean"
    ) {
      continue;
    }

    const fullName =
      typeof row.full_name === "string" ? row.full_name.trim() : "";
    const username =
      typeof row.username === "string" && row.username.trim().length > 0
        ? row.username.trim()
        : null;
    const email =
      typeof row.email === "string" && row.email.trim().length > 0
        ? row.email.trim()
        : null;

    items.push({
      id: row.id,
      userId: row.user_id,
      role: row.role,
      isActive: row.is_active,
      isBanned: Boolean(row.is_banned),
      email,
      displayName:
        fullName ||
        (username ? `@${username}` : null) ||
        email ||
        `Staff ${row.user_id.slice(0, 8)}`,
      username,
      deactivatedAt:
        typeof row.deactivated_at === "string" ? row.deactivated_at : null,
      createdAt:
        typeof row.created_at === "string"
          ? row.created_at
          : new Date(0).toISOString(),
      updatedAt:
        typeof row.updated_at === "string"
          ? row.updated_at
          : new Date(0).toISOString(),
      activeTicketCount: toInt(row.active_ticket_count),
      escalatedTicketCount: toInt(row.escalated_ticket_count),
      overdueTicketCount: toInt(row.overdue_ticket_count),
      totalAssignedCount: toInt(row.total_assigned_count),
      resolvedTicketCount: toInt(row.resolved_ticket_count),
    });
  }

  return items;
}

function parseStaffAuditLogs(rawLogs: unknown): SupportStaffAuditLogItem[] {
  if (!Array.isArray(rawLogs)) return [];
  const logs: SupportStaffAuditLogItem[] = [];

  for (const row of rawLogs) {
    if (!isRecord(row)) continue;
    if (
      typeof row.id !== "string" ||
      typeof row.actor_id !== "string" ||
      typeof row.actor_role !== "string" ||
      typeof row.action !== "string" ||
      typeof row.created_at !== "string"
    ) {
      continue;
    }

    const metadata = isRecord(row.metadata) ? row.metadata : {};
    logs.push({
      id: row.id,
      actorId: row.actor_id,
      actorRole: row.actor_role,
      actorName:
        typeof row.actor_name === "string" && row.actor_name.trim()
          ? row.actor_name.trim()
          : `Staff ${row.actor_id.slice(0, 8)}`,
      action: row.action,
      targetId: typeof row.target_id === "string" ? row.target_id : null,
      targetName:
        typeof row.target_name === "string" && row.target_name.trim()
          ? row.target_name.trim()
          : "Staff member",
      role: typeof metadata.role === "string" ? metadata.role : null,
      previousRole:
        typeof metadata.previous_role === "string"
          ? metadata.previous_role
          : null,
      isActive:
        typeof metadata.is_active === "boolean" ? metadata.is_active : null,
      previousIsActive:
        typeof metadata.previous_is_active === "boolean"
          ? metadata.previous_is_active
          : null,
      reassignedCount: toInt(metadata.reassigned_count),
      unassignedCount: toInt(metadata.unassigned_count),
      createdAt: row.created_at,
    });
  }

  return logs;
}

function parseSetRoleResponse(data: unknown): SupportTeamMutationResult {
  if (!isRecord(data) || !isRecord(data.staff)) {
    return {
      ok: false,
      status: 500,
      error: "Support staff update returned an unexpected response.",
      unavailable: false,
    };
  }

  const staff = data.staff;
  if (
    typeof staff.id !== "string" ||
    typeof staff.user_id !== "string" ||
    !isSupportStaffRole(staff.role) ||
    typeof staff.is_active !== "boolean"
  ) {
    return {
      ok: false,
      status: 500,
      error: "Support staff update returned an unexpected shape.",
      unavailable: false,
    };
  }

  return {
    ok: true,
    staff: {
      id: staff.id,
      userId: staff.user_id,
      role: staff.role,
      isActive: staff.is_active,
    },
    reassignedCount: toInt(data.reassigned_count),
    unassignedCount: toInt(data.unassigned_count),
  };
}

/**
 * Loads the Support Portal team roster, per-staff workload counts, and staff
 * audit log entries for users authorized with `support.team.view`.
 */
export async function getSupportTeamOverview(
  deps: SupportTeamServiceDeps = defaultDeps,
): Promise<SupportTeamOverviewResult> {
  const auth = await verifyTeamPermission("support.team.view", deps);
  if (!auth.authorized) {
    return {
      ok: false,
      status: auth.status,
      error: auth.error,
      unavailable: auth.unavailable,
    };
  }

  const { data, error } = await deps.store.listTeamOverview(auth.userId);
  if (error) {
    const mapped = mapTeamDbError(
      "overview",
      error,
      "Unable to load support team details.",
    );
    return { ok: false, ...mapped };
  }

  if (!isRecord(data)) {
    return {
      ok: false,
      status: 500,
      error: "Support team response was invalid.",
      unavailable: false,
    };
  }

  return {
    ok: true,
    currentUserId: auth.userId,
    canManage: auth.canManage,
    staff: parseTeamStaffRows(data.staff),
    auditLogs: parseStaffAuditLogs(data.audit_logs),
  };
}

/**
 * Adds or reactivates a Support Portal staff member using an exact-match
 * server-side email lookup without listing student auth directories.
 */
export async function addSupportStaffMemberByEmail(
  input: { email: unknown; role: unknown },
  deps: SupportTeamServiceDeps = defaultDeps,
): Promise<SupportTeamMutationResult> {
  const auth = await verifyTeamPermission("support.team.manage", deps);
  if (!auth.authorized) {
    return {
      ok: false,
      status: auth.status,
      error: auth.error,
      unavailable: auth.unavailable,
    };
  }

  const normalizedEmail =
    typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (
    !normalizedEmail ||
    normalizedEmail.length > 320 ||
    !EMAIL_PATTERN.test(normalizedEmail)
  ) {
    return {
      ok: false,
      status: 400,
      error: "Enter a valid staff email address.",
      unavailable: false,
    };
  }

  if (!isSupportStaffRole(input.role)) {
    return {
      ok: false,
      status: 400,
      error: "Choose either Support Manager or Support Agent.",
      unavailable: false,
    };
  }

  const { data: candidateData, error: lookupError } =
    await deps.store.findCandidateByEmail({
      actorId: auth.userId,
      email: normalizedEmail,
    });

  if (lookupError) {
    if (
      (lookupError.message ?? "").includes(
        "Support team management permission required",
      )
    ) {
      return {
        ok: false,
        status: 403,
        error: "Support manager permission is required to add team members.",
        unavailable: false,
      };
    }
    const mapped = mapTeamDbError(
      "candidate lookup",
      lookupError,
      "Unable to verify that account email right now.",
    );
    return { ok: false, ...mapped };
  }

  if (!isRecord(candidateData) || typeof candidateData.user_id !== "string") {
    return {
      ok: false,
      status: 404,
      error: "No eligible active account matched that email address.",
      unavailable: false,
    };
  }

  const isExistingStaff = typeof candidateData.existing_role === "string";

  if (!isExistingStaff && candidateData.is_banned === true) {
    return {
      ok: false,
      status: 404,
      error: "No eligible active account matched that email address.",
      unavailable: false,
    };
  }

  if (candidateData.is_banned === true) {
    return {
      ok: false,
      status: 409,
      error:
        "Cannot add a suspended or banned user account to the support team.",
      unavailable: false,
    };
  }

  if (isExistingStaff && candidateData.existing_is_active === true) {
    return {
      ok: false,
      status: 409,
      error: "This account is already an active support team member.",
      unavailable: false,
    };
  }

  const { data, error } = await deps.store.setStaffRole({
    actorId: auth.userId,
    targetUserId: candidateData.user_id,
    role: input.role,
    isActive: true,
    reassignTo: null,
    unassignActiveTickets: false,
  });

  if (error) {
    return { ok: false, ...mapSetRoleException(error) };
  }

  return parseSetRoleResponse(data);
}

/**
 * Updates an existing support staff member's role or active state cleanly via
 * public.set_support_staff_role, enforcing manager protection and ticket handoff.
 */
export async function updateSupportStaffMember(
  input: {
    targetUserId: unknown;
    role: unknown;
    isActive: unknown;
    reassignTo?: unknown;
    unassignActiveTickets?: unknown;
  },
  deps: SupportTeamServiceDeps = defaultDeps,
): Promise<SupportTeamMutationResult> {
  const auth = await verifyTeamPermission("support.team.manage", deps);
  if (!auth.authorized) {
    return {
      ok: false,
      status: auth.status,
      error: auth.error,
      unavailable: auth.unavailable,
    };
  }

  if (typeof input.targetUserId !== "string" || !isUuid(input.targetUserId)) {
    return {
      ok: false,
      status: 400,
      error: "Select a valid support staff member.",
      unavailable: false,
    };
  }

  if (!isSupportStaffRole(input.role) || typeof input.isActive !== "boolean") {
    return {
      ok: false,
      status: 400,
      error: "Provide a valid support role and active status.",
      unavailable: false,
    };
  }

  let reassignTo: string | null = null;
  if (input.reassignTo !== undefined && input.reassignTo !== null && input.reassignTo !== "") {
    if (typeof input.reassignTo !== "string" || !isUuid(input.reassignTo)) {
      return {
        ok: false,
        status: 400,
        error: "Select a valid replacement support staff member.",
        unavailable: false,
      };
    }
    if (input.reassignTo === input.targetUserId) {
      return {
        ok: false,
        status: 400,
        error:
          "Replacement assignee must be another active support staff member.",
        unavailable: false,
      };
    }
    reassignTo = input.reassignTo;
  }

  let unassignActiveTickets = false;
  if (input.unassignActiveTickets !== undefined) {
    if (typeof input.unassignActiveTickets !== "boolean") {
      return {
        ok: false,
        status: 400,
        error: "Invalid unassignment option.",
        unavailable: false,
      };
    }
    unassignActiveTickets = input.unassignActiveTickets;
  }

  if (input.isActive && (reassignTo !== null || unassignActiveTickets)) {
    return {
      ok: false,
      status: 400,
      error:
        "Ticket reassignment options apply only when deactivating a staff member.",
      unavailable: false,
    };
  }

  if (reassignTo !== null && unassignActiveTickets) {
    return {
      ok: false,
      status: 400,
      error:
        "Choose either a replacement staff member or explicit ticket unassignment, not both.",
      unavailable: false,
    };
  }

  const { data, error } = await deps.store.setStaffRole({
    actorId: auth.userId,
    targetUserId: input.targetUserId,
    role: input.role,
    isActive: input.isActive,
    reassignTo,
    unassignActiveTickets,
  });

  if (error) {
    return { ok: false, ...mapSetRoleException(error) };
  }

  return parseSetRoleResponse(data);
}
