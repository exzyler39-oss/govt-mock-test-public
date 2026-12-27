import { NextResponse } from "next/server";
import { getAnswerVisibilityMode } from "@/lib/answer-visibility";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  isValidUuid,
  loadOwnedCustomPaper,
} from "@/lib/custom-papers/attempt-service";

type RouteContext = {
  params: Promise<{ paperId: string }>;
};

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function POST(request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to reveal answers." },
      { status: 401, headers: responseHeaders },
    );
  }

  const { paperId } = await params;
  if (!isValidUuid(paperId)) {
    return NextResponse.json(
      { error: "Custom paper not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid answer request." },
      { status: 400, headers: responseHeaders },
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Invalid answer request." },
      { status: 400, headers: responseHeaders },
    );
  }

  const payload = body as Record<string, unknown>;
  const attemptId = payload.attemptId;
  const questionId = payload.questionId;

  if (
    !isValidUuid(attemptId) ||
    typeof questionId !== "number" ||
    !Number.isSafeInteger(questionId) ||
    questionId <= 0
  ) {
    return NextResponse.json(
      { error: "Invalid answer request." },
      { status: 400, headers: responseHeaders },
    );
  }

  try {
    const loaded = await loadOwnedCustomPaper(paperId, user.id);
    if (!loaded) {
      return NextResponse.json(
        { error: "Custom paper not found." },
        { status: 404, headers: responseHeaders },
      );
    }

    const { data: attempt, error: attemptError } = await supabaseAdmin
      .from("custom_paper_attempts")
      .select("id, status, answer_visibility_mode")
      .eq("id", attemptId)
      .eq("user_id", user.id)
      .eq("paper_id", paperId)
      .maybeSingle();

    if (attemptError) throw attemptError;
    if (!attempt) {
      return NextResponse.json(
        { error: "Custom paper attempt not found." },
        { status: 404, headers: responseHeaders },
      );
    }
    if (attempt.status !== "in_progress") {
      return NextResponse.json(
        { error: "Answers can only be revealed during an active attempt." },
        { status: 409, headers: responseHeaders },
      );
    }
    if (getAnswerVisibilityMode(attempt.answer_visibility_mode) !== "learning") {
      return NextResponse.json(
        { error: "Answer reveal is unavailable in Exam Mode." },
        { status: 403, headers: responseHeaders },
      );
    }

    const question = loaded.snapshotRows.find(
      (row) => row.source_question_id === questionId,
    );
    if (!question) {
      return NextResponse.json(
        { error: "Question not found for this custom paper." },
        { status: 404, headers: responseHeaders },
      );
    }

    return NextResponse.json(
      {
        correct_option: question.correct_option,
        explanation: question.explanation,
      },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("Failed to reveal custom paper answer:", error);
    return NextResponse.json(
      { error: "Unable to load this answer." },
      { status: 500, headers: responseHeaders },
    );
  }
}
