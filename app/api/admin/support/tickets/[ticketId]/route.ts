import { requireAdminPermission } from "@/lib/admin-auth";
import {
  isRecord,
  isSupportPriority,
  isSupportStatus,
  isUuid,
} from "@/lib/support";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  hasOnlyKeys,
  readJsonRecord,
  supportJson,
} from "@/lib/support-server";

type RouteContext = { params: Promise<{ ticketId: string }> };

function pickAdminTicketFields(raw: Record<string, unknown>) {
  return {
    id: raw.id,
    user_id: raw.user_id,
    subject: raw.subject,
    category: raw.category,
    status: raw.status,
    priority: raw.priority,
    assigned_to: raw.assigned_to,
    last_message_at: raw.last_message_at,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
  };
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const authorization = await requireAdminPermission("support.manage");
  if (!authorization.authorized) {
    return supportJson({ error: authorization.error }, authorization.status);
  }

  const { ticketId } = await params;
  if (!isUuid(ticketId)) {
    return supportJson({ error: "Support request not found." }, 404);
  }

  const body = await readJsonRecord(request);
  if (
    !body ||
    Object.keys(body).length === 0 ||
    !hasOnlyKeys(body, ["status", "priority", "assigned_to"])
  ) {
    return supportJson({ error: "Enter valid ticket updates." }, 400);
  }

  let nextStatus: string | null = null;
  if ("status" in body) {
    if (!isSupportStatus(body.status)) {
      return supportJson({ error: "Choose a valid ticket status." }, 400);
    }
    nextStatus = body.status;
  }

  let nextPriority: string | null = null;
  if ("priority" in body) {
    if (!isSupportPriority(body.priority)) {
      return supportJson({ error: "Choose a valid ticket priority." }, 400);
    }
    nextPriority = body.priority;
  }

  const hasAssignedTo = "assigned_to" in body;
  let nextAssignedTo: string | null = null;
  if (hasAssignedTo) {
    if (body.assigned_to === null) {
      nextAssignedTo = null;
    } else if (
      typeof body.assigned_to === "string" &&
      isUuid(body.assigned_to)
    ) {
      nextAssignedTo = body.assigned_to;
    } else {
      return supportJson({ error: "Choose a valid admin assignee." }, 400);
    }
  }

  const { data: rpcPayload, error } = await supabaseAdmin.rpc(
    "admin_update_support_ticket_atomically",
    {
      p_admin_id: authorization.userId,
      p_ticket_id: ticketId,
      p_status: nextStatus,
      p_priority: nextPriority,
      p_has_assigned_to: hasAssignedTo,
      p_assigned_to: nextAssignedTo,
    },
  );

  if (error) {
    const msg = typeof error.message === "string" ? error.message : "";
    if (msg.includes("Admin support permission required")) {
      return supportJson({ error: msg }, 403);
    }
    if (msg.includes("Support ticket not found")) {
      return supportJson({ error: "Support request not found." }, 404);
    }
    if (msg.includes("active staff member")) {
      return supportJson(
        { error: "Tickets can only be assigned to an active staff member." },
        400,
      );
    }
    if (
      msg.includes("Invalid ticket") ||
      msg.includes("Unsupported ticket status") ||
      msg.includes("At least one ticket update")
    ) {
      return supportJson({ error: msg }, 400);
    }
    if (
      msg.includes("Clear escalation") ||
      msg.includes("Closed tickets cannot transition") ||
      msg.includes("Reopen a closed ticket") ||
      msg.includes("Reopen closed tickets")
    ) {
      return supportJson({ error: msg }, 409);
    }
    console.error("Failed to update admin support ticket.", error);
    return supportJson({ error: "Unable to update support request." }, 500);
  }

  if (!isRecord(rpcPayload) || !isRecord(rpcPayload.ticket)) {
    console.error("Admin support update RPC returned invalid payload.");
    return supportJson({ error: "Unable to update support request." }, 500);
  }

  return supportJson({ ticket: pickAdminTicketFields(rpcPayload.ticket) });
}
