import { isRecord, isUuid } from "@/lib/support";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  authenticateSupportRequest,
  hasOnlyKeys,
  readJsonRecord,
  supportJson,
} from "@/lib/support-server";

type RouteContext = { params: Promise<{ ticketId: string }> };

async function getOwnedTicket(ticketId: string, userId: string) {
  const { data, error } = await supabaseAdmin
    .from("support_tickets")
    .select("id, status")
    .eq("id", ticketId)
    .eq("user_id", userId)
    .maybeSingle();

  return { ticket: data, error };
}

export async function GET(_request: Request, { params }: RouteContext) {
  const { ticketId } = await params;
  if (!isUuid(ticketId)) {
    return supportJson({ error: "Support request not found." }, 404);
  }

  const { user, error } = await authenticateSupportRequest();
  if (error) {
    console.error("Failed to authenticate support conversation request.");
    return supportJson({ error: "Unable to authenticate request." }, 500);
  }
  if (!user) {
    return supportJson({ error: "Sign in to view this conversation." }, 401);
  }

  const { ticket, error: ticketError } = await getOwnedTicket(ticketId, user.id);
  if (ticketError) {
    console.error("Failed to verify support ticket ownership.", ticketError);
    return supportJson({ error: "Unable to load this conversation." }, 500);
  }
  if (!ticket) {
    return supportJson({ error: "Support request not found." }, 404);
  }

  const { data, error: messagesError } = await supabaseAdmin
    .from("support_ticket_messages")
    .select("id, ticket_id, sender_type, body, is_internal, created_at")
    .eq("ticket_id", ticketId)
    .eq("is_internal", false)
    .order("created_at", { ascending: true });

  if (messagesError) {
    console.error("Failed to load customer support messages.", messagesError);
    return supportJson({ error: "Unable to load this conversation." }, 500);
  }

  return supportJson({ ticket, messages: data ?? [] });
}

export async function POST(request: Request, { params }: RouteContext) {
  const { ticketId } = await params;
  if (!isUuid(ticketId)) {
    return supportJson({ error: "Support request not found." }, 404);
  }

  const { user, error } = await authenticateSupportRequest();
  if (error) {
    console.error("Failed to authenticate customer support reply.");
    return supportJson({ error: "Unable to authenticate request." }, 500);
  }
  if (!user) {
    return supportJson({ error: "Sign in to reply to this request." }, 401);
  }

  const body = await readJsonRecord(request);
  if (
    !body ||
    !hasOnlyKeys(body, ["body"]) ||
    typeof body.body !== "string" ||
    body.body.trim().length < 1 ||
    body.body.trim().length > 5000
  ) {
    return supportJson(
      { error: "Message must be between 1 and 5000 characters." },
      400,
    );
  }

  const { data: rpcPayload, error: replyError } = await supabaseAdmin.rpc(
    "reply_customer_support_ticket_atomically",
    {
      p_customer_id: user.id,
      p_ticket_id: ticketId,
      p_body: body.body.trim(),
    },
  );

  if (replyError) {
    const rpcMessage =
      typeof replyError.message === "string" ? replyError.message : "";
    if (
      rpcMessage.includes("Support ticket not found") ||
      rpcMessage.includes("Support request not found")
    ) {
      return supportJson({ error: "Support request not found." }, 404);
    }
    if (
      rpcMessage.includes("Closed tickets cannot receive public replies") ||
      rpcMessage.includes("This request is closed")
    ) {
      return supportJson(
        { error: "This request is closed. Create a new request to get help." },
        409,
      );
    }
    if (rpcMessage.includes("Message must be between")) {
      return supportJson(
        { error: "Message must be between 1 and 5000 characters." },
        400,
      );
    }
    console.error("Failed to add customer support reply.", replyError);
    return supportJson({ error: "Unable to send your reply." }, 500);
  }

  if (!isRecord(rpcPayload) || !isRecord(rpcPayload.message)) {
    console.error("Customer support reply RPC returned invalid payload.");
    return supportJson({ error: "Unable to send your reply." }, 500);
  }

  return supportJson({ message: rpcPayload.message });
}
