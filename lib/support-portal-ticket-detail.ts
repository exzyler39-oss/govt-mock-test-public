import "server-only";

import {
  getSupportCategoryLabel,
  isRecord,
  isSupportPriority,
  isSupportStatus,
  isUuid,
  normalizeSupportCategory,
  type SupportPermission,
  type SupportStaffRole,
} from "@/lib/support";
import {
  isSupportSchemaUnavailableError,
  requireSupportPermission,
  type SupportAuthorization,
} from "@/lib/support-portal-auth";
import {
  resolveSupportTicketAccess,
  type SupportTicketAccess,
  type SupportTicketAccessResult,
} from "@/lib/support-portal-tickets";
import {
  generateSupportAttachmentStoragePath,
  SUPPORT_ATTACHMENT_BUCKET,
  SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE,
  SUPPORT_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
  validateSupportAttachmentFile,
  type ValidatedSupportAttachment,
} from "@/lib/support-portal-attachments";
import { emitSupportReplyNotification } from "@/lib/notifications";
import { supabaseAdmin } from "@/lib/supabase/admin";

type DbErrorLike = { code?: string | null; message?: string | null };

export type SupportTicketMessageItem = {
  id: string;
  ticketId: string;
  senderType: "customer" | "staff";
  senderDisplayName: string;
  senderRoleLabel: string;
  body: string;
  isInternal: boolean;
  createdAt: string;
};

export type SupportTicketAttachmentItem = {
  id: string;
  ticketId: string;
  messageId: string;
  isInternal: boolean;
  fileName: string;
  mimeType: string;
  byteSize: number;
  createdAt: string;
};

export type SupportTicketEventItem = {
  id: string;
  actorType: string;
  actorDisplayName: string;
  eventType: string;
  createdAt: string;
};

export type SupportTicketDetailData = {
  id: string;
  reference: string;
  subject: string;
  description: string | null;
  category: string;
  categoryLabel: string;
  status: string;
  priority: string;
  isEscalated: boolean;
  escalatedAt: string | null;
  escalatedByName: string | null;
  escalationReason: string | null;
  slaDueAt: string | null;
  firstRespondedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  reopenedAt: string | null;
  reopenedCount: number;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string | null;
  student: {
    displayName: string;
    username: string | null;
  } | null;
  assignedStaff: {
    userId: string;
    displayName: string;
    username: string | null;
    role: SupportStaffRole | null;
  } | null;
};

export type SupportTicketDetailResult =
  | {
      ok: true;
      scope: "team" | "assigned";
      staffRole: SupportStaffRole;
      canViewAssignedStaff: boolean;
      canReplyPublic: boolean;
      canAddInternalNote: boolean;
      canAssignTicket: boolean;
      canChangeStatus: boolean;
      canEscalate: boolean;
      canClearEscalation: boolean;
      ticket: SupportTicketDetailData;
      messages: SupportTicketMessageItem[];
      attachments: SupportTicketAttachmentItem[];
      events: SupportTicketEventItem[];
    }
  | {
      ok: false;
      status: 401 | 403 | 404 | 500;
      error: string;
      unavailable: boolean;
    };

export type PostSupportMessageResult =
  | {
      ok: true;
      message: SupportTicketMessageItem;
      attachments: SupportTicketAttachmentItem[];
      ticketStatus: string;
      attachmentWarning: string | null;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 404 | 409 | 500;
      error: string;
      unavailable: boolean;
      duplicate?: boolean;
    };

export type SupportAttachmentDownloadResult =
  | {
      ok: true;
      signedUrl: string;
      fileName: string;
      mimeType: string;
      byteSize: number;
      expiresInSeconds: number;
    }
  | {
      ok: false;
      status: 401 | 403 | 404 | 500;
      error: string;
      unavailable: boolean;
    };

type RawTicketDetailRow = {
  id: string;
  user_id: string;
  subject: string;
  category: string;
  status: string;
  priority: string;
  assigned_to: string | null;
  is_escalated?: boolean | null;
  escalated_at?: string | null;
  escalated_by?: string | null;
  escalation_reason?: string | null;
  sla_due_at?: string | null;
  first_responded_at?: string | null;
  resolved_at?: string | null;
  closed_at?: string | null;
  reopened_at?: string | null;
  reopened_count?: number | null;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
};

type RawTicketEventRow = {
  id: string;
  ticket_id: string;
  actor_id: string | null;
  actor_type: string;
  event_type: string;
  created_at: string;
};

type RawMessageRow = {
  id: string;
  ticket_id: string;
  sender_id: string | null;
  sender_type: string;
  sender_role: string | null;
  body: string;
  is_internal: boolean;
  created_at: string;
};

type RawAttachmentRow = {
  id: string;
  ticket_id: string;
  message_id: string;
  uploaded_by: string;
  is_internal: boolean;
  storage_bucket: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  byte_size: number;
  created_at: string;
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

export type SupportTicketDetailStore = {
  getTicketById: (ticketId: string) => Promise<{
    data: RawTicketDetailRow | null;
    error: DbErrorLike | null;
  }>;
  listMessagesByTicketId: (ticketId: string) => Promise<{
    data: RawMessageRow[] | null;
    error: DbErrorLike | null;
  }>;
  listAttachmentsByTicketId: (ticketId: string) => Promise<{
    data: RawAttachmentRow[] | null;
    error: DbErrorLike | null;
  }>;
  listEventsByTicketId?: (ticketId: string) => Promise<{
    data: RawTicketEventRow[] | null;
    error: DbErrorLike | null;
  }>;
  getAttachmentByIdAndTicketId: (params: {
    attachmentId: string;
    ticketId: string;
  }) => Promise<{
    data: RawAttachmentRow | null;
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
  replyAtomically: (params: {
    actorId: string;
    ticketId: string;
    body: string;
    isInternal: boolean;
    clientSubmissionId: string | null;
  }) => Promise<{
    data: unknown;
    error: DbErrorLike | null;
  }>;
  insertAttachmentRecord: (row: {
    ticket_id: string;
    message_id: string;
    uploaded_by: string;
    is_internal: boolean;
    storage_bucket: string;
    storage_path: string;
    file_name: string;
    mime_type: string;
    byte_size: number;
  }) => Promise<{
    data: RawAttachmentRow | null;
    error: DbErrorLike | null;
  }>;
  getStorageBucket: (bucketName: string) => Promise<{
    data: { id: string; public: boolean } | null;
    error: DbErrorLike | null;
  }>;
  uploadToBucket: (params: {
    bucket: string;
    path: string;
    bytes: Uint8Array;
    contentType: string;
  }) => Promise<{ error: DbErrorLike | null }>;
  removeFromBucket: (params: {
    bucket: string;
    paths: string[];
  }) => Promise<{ error: DbErrorLike | null }>;
  createSignedDownloadUrl: (params: {
    bucket: string;
    path: string;
    expiresInSeconds: number;
    downloadFileName: string;
  }) => Promise<{
    data: { signedUrl: string } | null;
    error: DbErrorLike | null;
  }>;
};

export type SupportTicketDetailDeps = {
  resolveTicketAccess: () => Promise<SupportTicketAccessResult>;
  requirePermission: (
    permission: SupportPermission,
  ) => Promise<SupportAuthorization>;
  store: SupportTicketDetailStore;
  notifySupportReply?: typeof emitSupportReplyNotification;
};

const TICKET_DETAIL_FIELDS =
  "id, user_id, subject, category, status, priority, assigned_to, is_escalated, escalated_at, escalated_by, escalation_reason, sla_due_at, first_responded_at, resolved_at, closed_at, reopened_at, reopened_count, last_message_at, created_at, updated_at";
const MESSAGE_FIELDS =
  "id, ticket_id, sender_id, sender_type, sender_role, body, is_internal, created_at";
const ATTACHMENT_FIELDS =
  "id, ticket_id, message_id, uploaded_by, is_internal, storage_bucket, storage_path, file_name, mime_type, byte_size, created_at";
const EVENT_FIELDS = "id, ticket_id, actor_id, actor_type, event_type, created_at";

const defaultStore: SupportTicketDetailStore = {
  async getTicketById(ticketId) {
    const { data, error } = await supabaseAdmin
      .from("support_tickets")
      .select(TICKET_DETAIL_FIELDS)
      .eq("id", ticketId)
      .maybeSingle();
    return { data: (data as RawTicketDetailRow | null) ?? null, error };
  },

  async listMessagesByTicketId(ticketId) {
    const { data, error } = await supabaseAdmin
      .from("support_ticket_messages")
      .select(MESSAGE_FIELDS)
      .eq("ticket_id", ticketId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    return { data: (data as RawMessageRow[] | null) ?? null, error };
  },

  async listAttachmentsByTicketId(ticketId) {
    const { data, error } = await supabaseAdmin
      .from("support_ticket_attachments")
      .select(ATTACHMENT_FIELDS)
      .eq("ticket_id", ticketId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    return { data: (data as RawAttachmentRow[] | null) ?? null, error };
  },

  async listEventsByTicketId(ticketId) {
    const { data, error } = await supabaseAdmin
      .from("support_ticket_events")
      .select(EVENT_FIELDS)
      .eq("ticket_id", ticketId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    return { data: (data as RawTicketEventRow[] | null) ?? null, error };
  },

  async getAttachmentByIdAndTicketId({ attachmentId, ticketId }) {
    const { data, error } = await supabaseAdmin
      .from("support_ticket_attachments")
      .select(ATTACHMENT_FIELDS)
      .eq("id", attachmentId)
      .eq("ticket_id", ticketId)
      .maybeSingle();
    return { data: (data as RawAttachmentRow | null) ?? null, error };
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

  async replyAtomically({
    actorId,
    ticketId,
    body,
    isInternal,
    clientSubmissionId,
  }) {
    const { data, error } = await supabaseAdmin.rpc(
      "reply_support_ticket_atomically",
      {
        p_actor_id: actorId,
        p_ticket_id: ticketId,
        p_body: body,
        p_is_internal: isInternal,
        p_client_submission_id: clientSubmissionId,
      },
    );
    return { data, error };
  },

  async insertAttachmentRecord(row) {
    const { data, error } = await supabaseAdmin
      .from("support_ticket_attachments")
      .insert(row)
      .select(ATTACHMENT_FIELDS)
      .single();
    return { data: (data as RawAttachmentRow | null) ?? null, error };
  },

  async getStorageBucket(bucketName) {
    const { data, error } = await supabaseAdmin.storage.getBucket(bucketName);
    return {
      data: data ? { id: data.id, public: Boolean(data.public) } : null,
      error,
    };
  },

  async uploadToBucket({ bucket, path, bytes, contentType }) {
    const { error } = await supabaseAdmin.storage
      .from(bucket)
      .upload(path, bytes, {
        contentType,
        upsert: false,
        cacheControl: "300",
      });
    return { error };
  },

  async removeFromBucket({ bucket, paths }) {
    if (paths.length === 0) return { error: null };
    const { error } = await supabaseAdmin.storage.from(bucket).remove(paths);
    return { error };
  },

  async createSignedDownloadUrl({
    bucket,
    path,
    expiresInSeconds,
    downloadFileName,
  }) {
    const { data, error } = await supabaseAdmin.storage
      .from(bucket)
      .createSignedUrl(path, expiresInSeconds, { download: downloadFileName });
    return {
      data: data?.signedUrl ? { signedUrl: data.signedUrl } : null,
      error,
    };
  },
};

const defaultDeps: SupportTicketDetailDeps = {
  resolveTicketAccess: () => resolveSupportTicketAccess(undefined, "queue"),
  requirePermission: requireSupportPermission,
  store: defaultStore,
};

function mapDetailDbError(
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
      ? "Support conversation services are temporarily unavailable while database setup completes."
      : fallbackMessage,
  };
}

function formatRoleLabel(
  senderType: string,
  senderRole: string | null,
): string {
  if (senderType === "customer") return "Student";
  switch (senderRole) {
    case "support_manager":
      return "Support Manager";
    case "support_agent":
      return "Support Agent";
    case "super_admin":
      return "Super Admin";
    case "moderator":
      return "Moderator";
    default:
      return "Support Staff";
  }
}

function formatBasicName(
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

function canStaffViewTicket(
  access: SupportTicketAccess,
  ticket: { assigned_to: string | null },
): boolean {
  if (access.scope === "team") return true;
  return ticket.assigned_to === access.userId;
}

function mapMessageItem(
  row: RawMessageRow,
  profilesById: Map<string, RawProfileRow>,
): SupportTicketMessageItem {
  const isCustomer = row.sender_type === "customer";
  const profile = row.sender_id ? profilesById.get(row.sender_id) : undefined;
  const fallback = isCustomer ? "Student" : "Support Staff";

  return {
    id: row.id,
    ticketId: row.ticket_id,
    senderType: isCustomer ? "customer" : "staff",
    senderDisplayName: formatBasicName(profile, fallback).displayName,
    senderRoleLabel: formatRoleLabel(row.sender_type, row.sender_role),
    body: row.body,
    isInternal: Boolean(row.is_internal),
    createdAt: row.created_at,
  };
}

function mapAttachmentItem(row: RawAttachmentRow): SupportTicketAttachmentItem {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    messageId: row.message_id,
    isInternal: Boolean(row.is_internal),
    fileName: row.file_name,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    createdAt: row.created_at,
  };
}

/**
 * Loads full ticket detail, chronological conversation timeline (public replies
 * + internal notes), and safe attachment metadata strictly bounded by the
 * authenticated staff member's verified permission scope.
 */
export async function getSupportTicketDetail(
  ticketId: string,
  deps: SupportTicketDetailDeps = defaultDeps,
): Promise<SupportTicketDetailResult> {
  if (!isUuid(ticketId)) {
    return {
      ok: false,
      status: 404,
      error: "Support ticket not found.",
      unavailable: false,
    };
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
  const { data: ticket, error: ticketError } =
    await deps.store.getTicketById(ticketId);
  if (ticketError) {
    const mapped = mapDetailDbError(
      "ticket detail lookup",
      ticketError,
      "Unable to load support ticket.",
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

  if (!canStaffViewTicket(access, ticket)) {
    return {
      ok: false,
      status: 403,
      error: "You do not have access to this support ticket.",
      unavailable: false,
    };
  }

  const [
    messagesRes,
    attachmentsRes,
    eventsRes,
    replyPermRes,
    notePermRes,
    assignPermRes,
    statusPermRes,
    escalatePermRes,
  ] = await Promise.all([
    deps.store.listMessagesByTicketId(ticketId),
    deps.store.listAttachmentsByTicketId(ticketId),
    deps.store.listEventsByTicketId
      ? deps.store.listEventsByTicketId(ticketId)
      : Promise.resolve({ data: [] as RawTicketEventRow[], error: null }),
    deps.requirePermission("support.tickets.reply"),
    deps.requirePermission("support.tickets.internal_note"),
    deps.requirePermission("support.tickets.assign"),
    deps.requirePermission("support.tickets.change_status"),
    deps.requirePermission("support.tickets.escalate"),
  ]);

  const queryError = messagesRes.error ?? attachmentsRes.error ?? eventsRes.error;
  if (queryError) {
    const mapped = mapDetailDbError(
      "ticket conversation load",
      queryError,
      "Unable to load ticket conversation.",
    );
    return { ok: false, ...mapped };
  }

  const permErrorResult = [
    replyPermRes,
    notePermRes,
    assignPermRes,
    statusPermRes,
    escalatePermRes,
  ].find(
    (res): res is Extract<SupportAuthorization, { authorized: false }> =>
      !res.authorized && (res.status === 401 || res.status === 500),
  );
  if (permErrorResult) {
    return {
      ok: false,
      status: permErrorResult.status,
      error: permErrorResult.error,
      unavailable: Boolean(permErrorResult.unavailable),
    };
  }

  const rawMessages = (messagesRes.data ?? []).filter(
    (m) => m.ticket_id === ticketId,
  );
  const rawAttachments = (attachmentsRes.data ?? []).filter(
    (a) => a.ticket_id === ticketId,
  );
  const rawEvents = (eventsRes.data ?? []).filter(
    (e) => e.ticket_id === ticketId,
  );

  const staffSenderIds = rawMessages
    .filter((m) => m.sender_type !== "customer" && typeof m.sender_id === "string")
    .map((m) => m.sender_id as string);
  const eventStaffActorIds = rawEvents
    .filter((e) => e.actor_type !== "customer" && typeof e.actor_id === "string")
    .map((e) => e.actor_id as string);
  const profileIdsToLoad = new Set<string>([
    ...staffSenderIds,
    ...eventStaffActorIds,
  ]);
  if (access.canViewStudentsLimited && ticket.user_id) {
    profileIdsToLoad.add(ticket.user_id);
  }
  if (access.canViewAssignedStaff && ticket.assigned_to) {
    profileIdsToLoad.add(ticket.assigned_to);
  }
  if (ticket.escalated_by) {
    profileIdsToLoad.add(ticket.escalated_by);
  }

  const staffIdsForRoles =
    access.canViewAssignedStaff && ticket.assigned_to ? [ticket.assigned_to] : [];

  const [profilesRes, staffRolesRes] = await Promise.all([
    deps.store.listProfilesByIds([...profileIdsToLoad]),
    deps.store.listStaffRolesByUserIds(staffIdsForRoles),
  ]);

  if (profilesRes.error || staffRolesRes.error) {
    const mapped = mapDetailDbError(
      "ticket detail profile lookup",
      profilesRes.error ?? staffRolesRes.error!,
      "Unable to load ticket participant details.",
    );
    return { ok: false, ...mapped };
  }

  const profilesById = new Map(
    (profilesRes.data ?? []).map((p) => [p.id, p]),
  );
  const assigneeRoleRow = (staffRolesRes.data ?? []).find(
    (row) => row.user_id === ticket.assigned_to,
  );
  const assigneeRole: SupportStaffRole | null =
    assigneeRoleRow?.role === "support_manager" ||
    assigneeRoleRow?.role === "support_agent"
      ? assigneeRoleRow.role
      : null;

  const messages = rawMessages.map((row) => mapMessageItem(row, profilesById));
  const attachments = rawAttachments.map(mapAttachmentItem);
  const events: SupportTicketEventItem[] = rawEvents.map((row) => {
    const isCustomer = row.actor_type === "customer";
    const fallback = isCustomer
      ? "Student"
      : row.actor_type === "system"
        ? "System"
        : "Support Staff";
    return {
      id: row.id,
      actorType: row.actor_type,
      actorDisplayName: row.actor_id
        ? formatBasicName(profilesById.get(row.actor_id), fallback).displayName
        : fallback,
      eventType: row.event_type,
      createdAt: row.created_at,
    };
  });

  const initialCustomerMsg = messages.find(
    (msg) => msg.senderType === "customer" && !msg.isInternal,
  );

  const normalizedCategory = normalizeSupportCategory(ticket.category);
  const canEscalate =
    escalatePermRes.authorized && escalatePermRes.userId === access.userId;

  return {
    ok: true,
    scope: access.scope,
    staffRole: access.role,
    canViewAssignedStaff: access.canViewAssignedStaff,
    canReplyPublic:
      replyPermRes.authorized && replyPermRes.userId === access.userId,
    canAddInternalNote:
      notePermRes.authorized && notePermRes.userId === access.userId,
    canAssignTicket:
      assignPermRes.authorized &&
      assignPermRes.userId === access.userId &&
      access.role === "support_manager",
    canChangeStatus:
      statusPermRes.authorized && statusPermRes.userId === access.userId,
    canEscalate,
    canClearEscalation: canEscalate && access.role === "support_manager",
    ticket: {
      id: ticket.id,
      reference: ticket.id.slice(0, 8).toUpperCase(),
      subject: ticket.subject,
      description: initialCustomerMsg?.body ?? null,
      category: normalizedCategory ?? ticket.category,
      categoryLabel: getSupportCategoryLabel(ticket.category),
      status: isSupportStatus(ticket.status) ? ticket.status : ticket.status,
      priority: isSupportPriority(ticket.priority)
        ? ticket.priority
        : ticket.priority,
      isEscalated: Boolean(ticket.is_escalated),
      escalatedAt: ticket.escalated_at ?? null,
      escalatedByName: ticket.escalated_by
        ? formatBasicName(
            profilesById.get(ticket.escalated_by),
            "Support Staff",
          ).displayName
        : null,
      escalationReason: ticket.escalation_reason ?? null,
      slaDueAt: ticket.sla_due_at ?? null,
      firstRespondedAt: ticket.first_responded_at ?? null,
      resolvedAt: ticket.resolved_at ?? null,
      closedAt: ticket.closed_at ?? null,
      reopenedAt: ticket.reopened_at ?? null,
      reopenedCount:
        typeof ticket.reopened_count === "number" ? ticket.reopened_count : 0,
      createdAt: ticket.created_at,
      updatedAt: ticket.updated_at,
      lastMessageAt: ticket.last_message_at,
      student: access.canViewStudentsLimited
        ? formatBasicName(profilesById.get(ticket.user_id), "Student")
        : null,
      assignedStaff:
        access.canViewAssignedStaff && ticket.assigned_to
          ? {
              userId: ticket.assigned_to,
              ...formatBasicName(
                profilesById.get(ticket.assigned_to),
                "Assigned support staff",
              ),
              role: assigneeRole,
            }
          : null,
    },
    messages,
    attachments,
    events,
  };
}

/**
 * Validates and submits either a public support reply or an internal staff note,
 * optionally attaching validated files into the private support-attachments bucket.
 * Identity and role are strictly derived server-side.
 */
export async function postSupportTicketMessage(
  input: {
    ticketId: string;
    body: unknown;
    isInternal: unknown;
    clientSubmissionId?: unknown;
    attachments?: ReadonlyArray<{
      name: string;
      mimeType: string;
      bytes: Uint8Array;
    }>;
  },
  deps: SupportTicketDetailDeps = defaultDeps,
): Promise<PostSupportMessageResult> {
  if (!isUuid(input.ticketId)) {
    return {
      ok: false,
      status: 404,
      error: "Support ticket not found.",
      unavailable: false,
    };
  }

  let clientSubmissionId: string | null = null;
  if (
    input.clientSubmissionId !== undefined &&
    input.clientSubmissionId !== null &&
    input.clientSubmissionId !== ""
  ) {
    if (
      typeof input.clientSubmissionId !== "string" ||
      !isUuid(input.clientSubmissionId.trim())
    ) {
      return {
        ok: false,
        status: 400,
        error: "Invalid message submission identifier.",
        unavailable: false,
      };
    }
    clientSubmissionId = input.clientSubmissionId.trim();
  }

  if (typeof input.isInternal !== "boolean") {
    return {
      ok: false,
      status: 400,
      error: "Specify whether this message is a public reply or internal note.",
      unavailable: false,
    };
  }

  if (typeof input.body !== "string") {
    return {
      ok: false,
      status: 400,
      error: "Message must be between 1 and 5000 characters.",
      unavailable: false,
    };
  }

  const cleanBody = input.body.trim();
  if (cleanBody.length < 1 || cleanBody.length > 5000) {
    return {
      ok: false,
      status: 400,
      error: "Message must be between 1 and 5000 characters.",
      unavailable: false,
    };
  }

  const rawFiles = input.attachments ?? [];
  if (rawFiles.length > SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE) {
    return {
      ok: false,
      status: 400,
      error: `Attach at most ${SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE} files per message.`,
      unavailable: false,
    };
  }

  const validatedFiles: ValidatedSupportAttachment[] = [];
  for (const rawFile of rawFiles) {
    const check = validateSupportAttachmentFile(rawFile);
    if (!check.ok) {
      return {
        ok: false,
        status: 400,
        error: check.error,
        unavailable: false,
      };
    }
    validatedFiles.push(check.file);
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
  const requiredPermission: SupportPermission = input.isInternal
    ? "support.tickets.internal_note"
    : "support.tickets.reply";
  const permResult = await deps.requirePermission(requiredPermission);
  if (!permResult.authorized) {
    return {
      ok: false,
      status: permResult.status,
      error: permResult.error,
      unavailable: Boolean(permResult.unavailable),
    };
  }

  if (permResult.userId !== access.userId) {
    return {
      ok: false,
      status: 403,
      error: "Support identity verification mismatch.",
      unavailable: false,
    };
  }

  const { data: ticket, error: ticketError } = await deps.store.getTicketById(
    input.ticketId,
  );
  if (ticketError) {
    const mapped = mapDetailDbError(
      "message ticket lookup",
      ticketError,
      "Unable to verify ticket access.",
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
  if (!canStaffViewTicket(access, ticket)) {
    return {
      ok: false,
      status: 403,
      error: "You do not have access to this support ticket.",
      unavailable: false,
    };
  }
  if (!input.isInternal && ticket.status === "closed") {
    return {
      ok: false,
      status: 409,
      error: "Closed tickets cannot receive public replies until reopened.",
      unavailable: false,
    };
  }

  if (validatedFiles.length > 0) {
    const { data: bucket, error: bucketError } =
      await deps.store.getStorageBucket(SUPPORT_ATTACHMENT_BUCKET);
    if (bucketError || !bucket) {
      return {
        ok: false,
        status: 500,
        error:
          "Private attachment storage ('support-attachments') is not configured yet.",
        unavailable: true,
      };
    }
    if (bucket.public) {
      return {
        ok: false,
        status: 500,
        error:
          "Attachment storage bucket must be configured as private before accepting uploads.",
        unavailable: true,
      };
    }
  }

  const { data: rpcPayload, error: rpcError } = await deps.store.replyAtomically({
    actorId: access.userId,
    ticketId: input.ticketId,
    body: cleanBody,
    isInternal: input.isInternal,
    clientSubmissionId,
  });

  if (rpcError) {
    if (rpcError.code === "23505") {
      return {
        ok: false,
        status: 409,
        error: "This message was already submitted.",
        unavailable: false,
        duplicate: true,
      };
    }
    const rpcMsg =
      typeof rpcError.message === "string" ? rpcError.message : "";
    if (rpcMsg.includes("Support ticket not found")) {
      return {
        ok: false,
        status: 404,
        error: "Support ticket not found.",
        unavailable: false,
      };
    }
    if (
      rpcMsg.includes("Support reply permission required") ||
      rpcMsg.includes("You do not have access to this ticket")
    ) {
      return {
        ok: false,
        status: 403,
        error: rpcMsg,
        unavailable: false,
      };
    }
    if (
      rpcMsg.includes("Message must be between") ||
      rpcMsg.includes("Invalid support reply payload")
    ) {
      return {
        ok: false,
        status: 400,
        error: rpcMsg,
        unavailable: false,
      };
    }
    if (rpcMsg.includes("Closed tickets cannot receive public replies")) {
      return {
        ok: false,
        status: 409,
        error: "Closed tickets cannot receive public replies until reopened.",
        unavailable: false,
      };
    }
    const mapped = mapDetailDbError(
      "atomic reply RPC",
      rpcError,
      "Unable to send support message.",
    );
    return { ok: false, ...mapped };
  }

  if (
    !isRecord(rpcPayload) ||
    !isRecord(rpcPayload.message) ||
    typeof rpcPayload.message.id !== "string"
  ) {
    return {
      ok: false,
      status: 500,
      error: "Support message response was invalid.",
      unavailable: false,
    };
  }

  if (rpcPayload.duplicate === true) {
    return {
      ok: false,
      status: 409,
      error: "This message was already submitted.",
      unavailable: false,
      duplicate: true,
    };
  }

  const committedMessage = rpcPayload.message as unknown as RawMessageRow;
  const committedTicketStatus =
    isRecord(rpcPayload.ticket) && typeof rpcPayload.ticket.status === "string"
      ? rpcPayload.ticket.status
      : ticket.status;

  if (
    !committedMessage.is_internal &&
    committedMessage.sender_type !== "customer" &&
    isUuid(ticket.user_id)
  ) {
    const notifyFn = deps.notifySupportReply ?? emitSupportReplyNotification;
    await notifyFn({
      recipientUserId: ticket.user_id,
      ticketId: input.ticketId,
      messageId: committedMessage.id,
      ticketSubject: ticket.subject,
    });
  }

  const savedAttachments: SupportTicketAttachmentItem[] = [];
  let attachmentFailed = false;

  for (const file of validatedFiles) {
    const storagePath = generateSupportAttachmentStoragePath(
      input.ticketId,
      committedMessage.id,
      file.extension,
    );

    const { error: uploadError } = await deps.store.uploadToBucket({
      bucket: SUPPORT_ATTACHMENT_BUCKET,
      path: storagePath,
      bytes: file.bytes,
      contentType: file.mimeType,
    });

    if (uploadError) {
      attachmentFailed = true;
      console.error("[support-portal] attachment storage upload failed.", {
        code: uploadError.code ?? "unknown",
      });
      continue;
    }

    const { data: insertedRow, error: insertError } =
      await deps.store.insertAttachmentRecord({
        ticket_id: input.ticketId,
        message_id: committedMessage.id,
        uploaded_by: access.userId,
        is_internal: Boolean(committedMessage.is_internal),
        storage_bucket: SUPPORT_ATTACHMENT_BUCKET,
        storage_path: storagePath,
        file_name: file.fileName,
        mime_type: file.mimeType,
        byte_size: file.byteSize,
      });

    if (insertError || !insertedRow) {
      attachmentFailed = true;
      console.error("[support-portal] attachment metadata insert failed.", {
        code: insertError?.code ?? "unknown",
      });
      await deps.store.removeFromBucket({
        bucket: SUPPORT_ATTACHMENT_BUCKET,
        paths: [storagePath],
      });
      continue;
    }

    savedAttachments.push(mapAttachmentItem(insertedRow));
  }

  const { data: senderProfiles } = await deps.store.listProfilesByIds([
    access.userId,
  ]);
  const profilesById = new Map(
    (senderProfiles ?? []).map((p) => [p.id, p]),
  );

  return {
    ok: true,
    message: mapMessageItem(committedMessage, profilesById),
    attachments: savedAttachments,
    ticketStatus: committedTicketStatus,
    attachmentWarning: attachmentFailed
      ? "Message was saved, but one or more attachments failed to save."
      : null,
  };
}

/**
 * Verifies ticket authorization, binds the requested attachment strictly to the
 * authorized ticketId, ensures private storage configuration, and issues a
 * short-lived signed download URL.
 */
export async function getSupportTicketAttachmentDownload(
  input: { ticketId: string; attachmentId: string },
  deps: SupportTicketDetailDeps = defaultDeps,
): Promise<SupportAttachmentDownloadResult> {
  if (!isUuid(input.ticketId) || !isUuid(input.attachmentId)) {
    return {
      ok: false,
      status: 404,
      error: "Attachment not found.",
      unavailable: false,
    };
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
  const { data: ticket, error: ticketError } = await deps.store.getTicketById(
    input.ticketId,
  );
  if (ticketError) {
    const mapped = mapDetailDbError(
      "attachment ticket lookup",
      ticketError,
      "Unable to verify ticket access.",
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

  if (!canStaffViewTicket(access, ticket)) {
    return {
      ok: false,
      status: 403,
      error: "You do not have access to attachments on this support ticket.",
      unavailable: false,
    };
  }

  const { data: attachment, error: attachmentError } =
    await deps.store.getAttachmentByIdAndTicketId({
      attachmentId: input.attachmentId,
      ticketId: input.ticketId,
    });

  if (attachmentError) {
    const mapped = mapDetailDbError(
      "attachment metadata lookup",
      attachmentError,
      "Unable to load attachment.",
    );
    return { ok: false, ...mapped };
  }

  if (!attachment || attachment.ticket_id !== input.ticketId) {
    return {
      ok: false,
      status: 404,
      error: "Attachment not found.",
      unavailable: false,
    };
  }

  if (attachment.storage_bucket !== SUPPORT_ATTACHMENT_BUCKET) {
    return {
      ok: false,
      status: 500,
      error: "Attachment storage bucket reference is invalid.",
      unavailable: false,
    };
  }

  const { data: bucket, error: bucketError } =
    await deps.store.getStorageBucket(SUPPORT_ATTACHMENT_BUCKET);
  if (bucketError || !bucket) {
    return {
      ok: false,
      status: 500,
      error:
        "Private attachment storage ('support-attachments') is unavailable.",
      unavailable: true,
    };
  }
  if (bucket.public) {
    return {
      ok: false,
      status: 500,
      error: "Attachment storage bucket must remain private.",
      unavailable: true,
    };
  }

  const { data: signed, error: signedError } =
    await deps.store.createSignedDownloadUrl({
      bucket: SUPPORT_ATTACHMENT_BUCKET,
      path: attachment.storage_path,
      expiresInSeconds: SUPPORT_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
      downloadFileName: attachment.file_name,
    });

  if (signedError || !signed?.signedUrl) {
    console.error("[support-portal] signed URL generation failed.", {
      code: signedError?.code ?? "unknown",
    });
    return {
      ok: false,
      status: 500,
      error: "Unable to generate secure download link.",
      unavailable: false,
    };
  }

  return {
    ok: true,
    signedUrl: signed.signedUrl,
    fileName: attachment.file_name,
    mimeType: attachment.mime_type,
    byteSize: attachment.byte_size,
    expiresInSeconds: SUPPORT_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
  };
}
