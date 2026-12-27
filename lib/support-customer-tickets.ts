import "server-only";

import {
  isRecord,
  isUuid,
  type SupportCategory,
} from "@/lib/support";
import { supabaseAdmin } from "@/lib/supabase/admin";

type DbErrorLike = {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
};

export type CreatedCustomerTicketRow = {
  id: string;
  subject: string;
  category: string;
  status: string;
  priority: string;
  last_message_at: string;
  created_at: string;
  updated_at: string;
};

export type CreateCustomerSupportTicketResult =
  | {
      ok: true;
      ticket: CreatedCustomerTicketRow;
      reference: string;
      notificationStatus: "rpc" | "fallback_sent" | "fallback_pending_migration" | "no_managers";
    }
  | {
      ok: false;
      operation: string;
      error: unknown;
    };

export type SupportCustomerTicketStore = {
  createTicketAtomically: (params: {
    customerId: string;
    subject: string;
    category: SupportCategory;
    message: string;
  }) => Promise<{ data: unknown; error: DbErrorLike | null }>;
  insertTicketRow: (params: {
    userId: string;
    subject: string;
    category: SupportCategory;
    nowIso: string;
    slaDueAtIso: string;
  }) => Promise<{ data: CreatedCustomerTicketRow | null; error: DbErrorLike | null }>;
  insertInitialMessageRow: (params: {
    ticketId: string;
    userId: string;
    message: string;
  }) => Promise<{ data: { id: string } | null; error: DbErrorLike | null }>;
  deleteIncompleteTicket: (params: {
    ticketId: string;
    userId: string;
  }) => Promise<{ error: DbErrorLike | null }>;
  insertCreatedEventRow: (params: {
    ticketId: string;
    userId: string;
    messageId: string | null;
    category: SupportCategory;
    nowIso: string;
  }) => Promise<{ error: DbErrorLike | null }>;
  listEligibleSupportManagerIds: () => Promise<{
    data: Array<{ user_id: string }> | null;
    error: DbErrorLike | null;
  }>;
  insertStaffTicketCreatedNotifications: (
    rows: Array<{
      recipient_user_id: string;
      recipient_kind: "staff";
      ticket_id: string;
      notification_type: "ticket_created";
      source_event_key: string;
      title: string;
      created_at: string;
    }>,
  ) => Promise<{ error: DbErrorLike | null }>;
};

const ticketFields =
  "id, subject, category, status, priority, last_message_at, created_at, updated_at";

const defaultStore: SupportCustomerTicketStore = {
  async createTicketAtomically({ customerId, subject, category, message }) {
    const { data, error } = await supabaseAdmin.rpc(
      "create_support_ticket_atomically",
      {
        p_customer_id: customerId,
        p_subject: subject,
        p_category: category,
        p_message: message,
      },
    );
    return { data, error };
  },

  async insertTicketRow({ userId, subject, category, nowIso, slaDueAtIso }) {
    const { data, error } = await supabaseAdmin
      .from("support_tickets")
      .insert({
        user_id: userId,
        subject,
        category,
        status: "open",
        priority: "normal",
        assigned_to: null,
        sla_due_at: slaDueAtIso,
        last_message_at: nowIso,
        updated_at: nowIso,
      })
      .select(ticketFields)
      .single();
    return { data: (data as CreatedCustomerTicketRow | null) ?? null, error };
  },

  async insertInitialMessageRow({ ticketId, userId, message }) {
    const { data, error } = await supabaseAdmin
      .from("support_ticket_messages")
      .insert({
        ticket_id: ticketId,
        sender_id: userId,
        sender_type: "customer",
        sender_role: "customer",
        body: message,
        is_internal: false,
      })
      .select("id")
      .single();
    return { data: (data as { id: string } | null) ?? null, error };
  },

  async deleteIncompleteTicket({ ticketId, userId }) {
    const { error } = await supabaseAdmin
      .from("support_tickets")
      .delete()
      .eq("id", ticketId)
      .eq("user_id", userId);
    return { error };
  },

  async insertCreatedEventRow({
    ticketId,
    userId,
    messageId,
    category,
    nowIso,
  }) {
    const { error } = await supabaseAdmin.from("support_ticket_events").insert({
      ticket_id: ticketId,
      actor_id: userId,
      actor_type: "customer",
      event_type: "created",
      metadata: {
        message_id: messageId,
        category,
      },
      created_at: nowIso,
    });
    return { error };
  },

  async listEligibleSupportManagerIds() {
    const { data, error } = await supabaseAdmin
      .from("support_staff")
      .select("user_id")
      .eq("is_active", true)
      .eq("role", "support_manager");
    return { data: (data as Array<{ user_id: string }> | null) ?? null, error };
  },

  async insertStaffTicketCreatedNotifications(rows) {
    const { error } = await supabaseAdmin.from("support_notifications").insert(rows);
    return { error };
  },
};

function isMissingCreateTicketRpcError(error: DbErrorLike | null | undefined): boolean {
  if (!error) return false;
  const code = typeof error.code === "string" ? error.code : "";
  const message = typeof error.message === "string" ? error.message.toLowerCase() : "";
  return (
    code === "42883" ||
    code === "PGRST202" ||
    message.includes("create_support_ticket_atomically")
  );
}

function parseCreatedTicketRow(value: unknown): CreatedCustomerTicketRow | null {
  if (!isRecord(value) || typeof value.id !== "string" || !isUuid(value.id)) {
    return null;
  }
  return {
    id: value.id,
    subject: typeof value.subject === "string" ? value.subject : "",
    category: typeof value.category === "string" ? value.category : "other",
    status: typeof value.status === "string" ? value.status : "open",
    priority: typeof value.priority === "string" ? value.priority : "normal",
    last_message_at:
      typeof value.last_message_at === "string"
        ? value.last_message_at
        : new Date().toISOString(),
    created_at:
      typeof value.created_at === "string"
        ? value.created_at
        : new Date().toISOString(),
    updated_at:
      typeof value.updated_at === "string"
        ? value.updated_at
        : new Date().toISOString(),
  };
}

/**
 * Selects eligible active support_manager recipients for a newly created unassigned
 * ticket: excludes the creator when other managers exist, or falls back to the
 * sole manager when only one manager exists (supporting single-manager testing).
 */
export function selectTicketCreatedManagerRecipients(
  managerUserIds: readonly string[],
  creatorUserId: string,
): string[] {
  const uniqueIds = [...new Set(managerUserIds.filter((id) => isUuid(id)))];
  if (uniqueIds.length === 0) return [];
  const otherManagers = uniqueIds.filter((id) => id !== creatorUserId);
  return otherManagers.length > 0 ? otherManagers : uniqueIds;
}

/**
 * Creates a customer support ticket, initial message, created event, and
 * support_notifications alerts for eligible active support managers.
 * Uses create_support_ticket_atomically when available, with a clean fallback
 * if the migration has not yet been applied.
 */
export async function createCustomerSupportTicket(
  params: {
    customerId: string;
    subject: string;
    category: SupportCategory;
    message: string;
  },
  store: SupportCustomerTicketStore = defaultStore,
  onWarning?: (operation: string, error: unknown) => void,
): Promise<CreateCustomerSupportTicketResult> {
  try {
    const rpcRes = await store.createTicketAtomically({
      customerId: params.customerId,
      subject: params.subject,
      category: params.category,
      message: params.message,
    });

    if (!rpcRes.error && isRecord(rpcRes.data)) {
      const rpcTicket = parseCreatedTicketRow(rpcRes.data.ticket);
      if (rpcTicket) {
        return {
          ok: true,
          ticket: rpcTicket,
          reference: rpcTicket.id.slice(0, 8).toUpperCase(),
          notificationStatus: "rpc",
        };
      }
    }

    if (rpcRes.error && !isMissingCreateTicketRpcError(rpcRes.error)) {
      return {
        ok: false,
        operation: "create_support_ticket_atomically RPC failed",
        error: rpcRes.error,
      };
    }

    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const slaDueAtIso = new Date(
      nowDate.getTime() + 24 * 60 * 60 * 1000,
    ).toISOString();

    const { data: ticket, error: ticketError } = await store.insertTicketRow({
      userId: params.customerId,
      subject: params.subject,
      category: params.category,
      nowIso,
      slaDueAtIso,
    });

    if (ticketError) {
      return { ok: false, operation: "ticket insert failed", error: ticketError };
    }
    const parsedTicket = parseCreatedTicketRow(ticket);
    if (!parsedTicket) {
      return {
        ok: false,
        operation: "ticket insert returned an invalid record",
        error: new Error("Insert returned no ticket with a valid ID."),
      };
    }

    const { data: createdMessage, error: messageError } =
      await store.insertInitialMessageRow({
        ticketId: parsedTicket.id,
        userId: params.customerId,
        message: params.message,
      });

    if (messageError) {
      const { error: cleanupError } = await store.deleteIncompleteTicket({
        ticketId: parsedTicket.id,
        userId: params.customerId,
      });
      if (cleanupError) {
        onWarning?.("incomplete ticket cleanup failed", cleanupError);
      }
      return {
        ok: false,
        operation: "initial message insert failed",
        error: messageError,
      };
    }

    const { error: eventError } = await store.insertCreatedEventRow({
      ticketId: parsedTicket.id,
      userId: params.customerId,
      messageId: createdMessage?.id ?? null,
      category: params.category,
      nowIso,
    });
    if (eventError) {
      onWarning?.("created ticket event insert failed", eventError);
    }

    const { data: managerRows, error: mgrError } =
      await store.listEligibleSupportManagerIds();
    if (mgrError) {
      onWarning?.("support manager lookup for notification failed", mgrError);
      return {
        ok: true,
        ticket: parsedTicket,
        reference: parsedTicket.id.slice(0, 8).toUpperCase(),
        notificationStatus: "no_managers",
      };
    }

    const recipients = selectTicketCreatedManagerRecipients(
      (managerRows ?? []).map((row) => row.user_id),
      params.customerId,
    );
    if (recipients.length === 0) {
      return {
        ok: true,
        ticket: parsedTicket,
        reference: parsedTicket.id.slice(0, 8).toUpperCase(),
        notificationStatus: "no_managers",
      };
    }

    const notifRows = recipients.map((recipientUserId) => ({
      recipient_user_id: recipientUserId,
      recipient_kind: "staff" as const,
      ticket_id: parsedTicket.id,
      notification_type: "ticket_created" as const,
      source_event_key: `ticket:${parsedTicket.id.toLowerCase()}`,
      title: `New support ticket: ${parsedTicket.subject}`.slice(0, 240),
      created_at: nowIso,
    }));

    const { error: notifError } =
      await store.insertStaffTicketCreatedNotifications(notifRows);

    if (notifError && notifError.code !== "23505") {
      onWarning?.("ticket_created staff notification skipped", notifError);
      return {
        ok: true,
        ticket: parsedTicket,
        reference: parsedTicket.id.slice(0, 8).toUpperCase(),
        notificationStatus: "fallback_pending_migration",
      };
    }

    return {
      ok: true,
      ticket: parsedTicket,
      reference: parsedTicket.id.slice(0, 8).toUpperCase(),
      notificationStatus: "fallback_sent",
    };
  } catch (cause) {
    return {
      ok: false,
      operation: "ticket creation threw",
      error: cause,
    };
  }
}
