import { NextResponse } from "next/server";
import {
  isFeedbackCategory,
  isUuid,
  type FeedbackCategory,
  type SupportCategory,
} from "@/lib/support";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  authenticateSupportRequest,
  hasOnlyKeys,
  readJsonRecord,
  supportJson,
} from "@/lib/support-server";

const feedbackFields =
  "id, subject, category, status, priority, last_message_at, created_at, updated_at";

const feedbackSupportCategories: Record<FeedbackCategory, SupportCategory> = {
  "General Feedback": "other",
  "Bug Report": "technical",
  Suggestion: "other",
  "Exam/Test Issue": "mock_tests",
  Other: "other",
};

export async function POST(request: Request) {
  const { user, error } = await authenticateSupportRequest();
  if (error) {
    console.error("Failed to authenticate feedback submission.");
    return supportJson({ error: "Unable to authenticate request." }, 500);
  }
  if (!user) {
    return supportJson({ error: "Sign in before submitting feedback." }, 401);
  }

  const body = await readJsonRecord(request);
  const rating = body?.rating ?? null;
  if (
    !body ||
    !hasOnlyKeys(body, ["category", "message", "rating"]) ||
    typeof body.category !== "string" ||
    typeof body.message !== "string" ||
    (rating !== null &&
      (typeof rating !== "number" ||
        !Number.isInteger(rating) ||
        rating < 1 ||
        rating > 5))
  ) {
    return supportJson({ error: "Enter valid feedback details." }, 400);
  }

  const message = body.message.trim();
  if (!isFeedbackCategory(body.category)) {
    return supportJson({ error: "Choose a valid feedback category." }, 400);
  }
  if (message.length < 1 || message.length > 5000) {
    return supportJson(
      { error: "Feedback must be between 1 and 5000 characters." },
      400,
    );
  }

  const now = new Date().toISOString();
  const subject = `Feedback: ${body.category}`;
  const { data: ticket, error: ticketError } = await supabaseAdmin
    .from("support_tickets")
    .insert({
      user_id: user.id,
      subject,
      category: feedbackSupportCategories[body.category],
      status: "open",
      priority: "normal",
      assigned_to: null,
      last_message_at: now,
      updated_at: now,
    })
    .select(feedbackFields)
    .single();

  if (ticketError || !ticket || !isUuid(ticket.id)) {
    console.error("Failed to create feedback support ticket.", ticketError);
    return supportJson({ error: "Unable to submit feedback." }, 500);
  }

  const ratingText =
    rating === null ? "Not provided" : `${rating}/5`;
  const { error: messageError } = await supabaseAdmin
    .from("support_ticket_messages")
    .insert({
      ticket_id: ticket.id,
      sender_id: user.id,
      sender_type: "customer",
      body: `Feedback category: ${body.category}\nRating: ${ratingText}\n\n${message}`,
      is_internal: false,
    });

  if (messageError) {
    console.error("Failed to save feedback message.", messageError);
    const { error: cleanupError } = await supabaseAdmin
      .from("support_tickets")
      .delete()
      .eq("id", ticket.id)
      .eq("user_id", user.id);
    if (cleanupError) {
      console.error("Failed to remove incomplete feedback ticket.", cleanupError);
    }
    return supportJson({ error: "Unable to submit feedback." }, 500);
  }

  return NextResponse.json(
    {
      submitted: true,
      reference: ticket.id.slice(0, 8).toUpperCase(),
    },
    {
      status: 201,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
