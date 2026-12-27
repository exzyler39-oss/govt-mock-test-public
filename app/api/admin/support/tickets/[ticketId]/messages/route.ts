import { requireAdminPermission } from "@/lib/admin-auth";
import { emitSupportReplyNotification } from "@/lib/notifications";
import { isRecord, isUuid } from "@/lib/support";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  hasOnlyKeys,
  readJsonRecord,
  supportJson,
} from "@/lib/support-server";

type RouteContext = { params: Promise<{ ticketId: string }> };

async function findTicket(ticketId: string) {
  const { data, error } = await supabaseAdmin
    .from("support_tickets")
    .select("id, user_id, subject, status")
    .eq("id", ticketId)
    .maybeSingle();
  return { ticket: data, error };
}

export async function GET(_request: Request, { params }: RouteContext) {
  const authorization = await requireAdminPermission("support.manage");
  if (!authorization.authorized) {
    return supportJson({ error: authorization.error }, authorization.status);
  }

  const { ticketId } = await params;
  if (!isUuid(ticketId)) {
    return supportJson({ error: "Support request not found." }, 404);
  }

  const { ticket, error: ticketError } = await findTicket(ticketId);
  if (ticketError) {
    console.error("Failed to load support ticket for admin conversation.", ticketError);
    return supportJson({ error: "Unable to load this conversation." }, 500);
  }
  if (!ticket) {
    return supportJson({ error: "Support request not found." }, 404);
  }

  const { data: messages, error } = await supabaseAdmin
    .from("support_ticket_messages")
    .select("id, ticket_id, sender_id, sender_type, body, is_internal, created_at")
    .eq("ticket_id", ticketId)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Failed to load admin support conversation.", error);
    return supportJson({ error: "Unable to load this conversation." }, 500);
  }

  return supportJson({ ticket, messages: messages ?? [] });
}

export async function POST(request: Request, { params }: RouteContext) {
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
    !hasOnlyKeys(body, ["body", "is_internal"]) ||
    typeof body.body !== "string" ||
    typeof body.is_internal !== "boolean" ||
    body.body.trim().length < 1 ||
    body.body.trim().length > 5000
  ) {
    return supportJson(
      { error: "Message must be between 1 and 5000 characters." },
      400,
    );
  }

  const { data: rpcPayload, error } = await supabaseAdmin.rpc(
    "admin_reply_support_ticket_atomically",
    {
      p_admin_id: authorization.userId,
      p_ticket_id: ticketId,
      p_body: body.body.trim(),
      p_is_internal: body.is_internal,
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
    if (msg.includes("Closed tickets cannot receive public replies")) {
      return supportJson(
        { error: "Closed tickets cannot receive public replies until reopened." },
        409,
      );
    }
    if (
      msg.includes("Message must be between") ||
      msg.includes("Invalid admin reply payload")
    ) {
      return supportJson({ error: msg }, 400);
    }
    console.error("Failed to add admin support message.", error);
    return supportJson({ error: "Unable to send this message." }, 500);
  }

  if (!isRecord(rpcPayload) || !isRecord(rpcPayload.message)) {
    console.error("Admin support reply RPC returned invalid payload.");
    return supportJson({ error: "Unable to send this message." }, 500);
  }

  if (!body.is_internal && typeof rpcPayload.message.id === "string") {
    let recipientUserId =
      isRecord(rpcPayload.ticket) && typeof rpcPayload.ticket.user_id === "string"
        ? rpcPayload.ticket.user_id
        : null;
    let ticketSubject =
      isRecord(rpcPayload.ticket) && typeof rpcPayload.ticket.subject === "string"
        ? rpcPayload.ticket.subject
        : null;

    if (!recipientUserId) {
      try {
        const { ticket: lookedUpTicket } = await findTicket(ticketId);
        if (lookedUpTicket && typeof lookedUpTicket.user_id === "string") {
          recipientUserId = lookedUpTicket.user_id;
          ticketSubject =
            typeof lookedUpTicket.subject === "string"
              ? lookedUpTicket.subject
              : ticketSubject;
        }
      } catch {
        // Leave fallback null if optional lookup is unavailable in unit-test mocks.
      }
    }

    if (recipientUserId) {
      await emitSupportReplyNotification({
        recipientUserId,
        ticketId,
        messageId: rpcPayload.message.id,
        ticketSubject,
      });
    }
  }

  return supportJson({ message: rpcPayload.message });
}
