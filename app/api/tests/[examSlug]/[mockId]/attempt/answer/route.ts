import { NextResponse } from "next/server";
import { isExamSlug, isTestPublished } from "@/lib/exams";
import {
  getAnswerVisibilityMode,
} from "@/lib/answer-visibility";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  canUserAccessTest,
  resolveMockTestReference,
} from "@/lib/test-access";

type RouteContext = {
  params: Promise<{ examSlug: string; mockId: string }>;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Sign in to reveal answers." }, { status: 401 });
  }

  const { examSlug, mockId } = await params;
  if (
    !isExamSlug(examSlug) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(mockId)
  ) {
    return NextResponse.json({ error: "Mock test not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid answer request." }, { status: 400 });
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid answer request." }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  const attemptId = payload.attemptId;
  const questionId = payload.questionId;
  const isValidAttemptId =
    (typeof attemptId === "string" &&
      uuidPattern.test(attemptId));
  if (
    !isValidAttemptId ||
    typeof questionId !== "number" ||
    !Number.isSafeInteger(questionId) ||
    questionId <= 0
  ) {
    return NextResponse.json({ error: "Invalid answer request." }, { status: 400 });
  }

  const resolvedTest = await resolveMockTestReference(examSlug, mockId);
  if (!resolvedTest || !isTestPublished(resolvedTest.test)) {
    return NextResponse.json({ error: "Mock test not found." }, { status: 404 });
  }

  const access = await canUserAccessTest(user.id, resolvedTest.test.id);
  if ("error" in access) {
    return NextResponse.json(
      { error: "Unable to verify test access." },
      { status: 500 },
    );
  }
  if (!access.allowed) {
    return NextResponse.json({ error: "Premium access required." }, { status: 403 });
  }

  const { data: attempt, error: attemptError } = await supabaseAdmin
    .from("test_attempts")
    .select("id, test_id, status, answer_visibility_mode")
    .eq("id", attemptId)
    .eq("user_id", user.id)
    .eq("test_id", resolvedTest.test.id)
    .maybeSingle();

  if (attemptError) {
    console.error("Failed to verify attempt for answer reveal:", attemptError);
    return NextResponse.json(
      { error: "Unable to verify this test attempt." },
      { status: 500 },
    );
  }
  if (!attempt) {
    return NextResponse.json({ error: "Test attempt not found." }, { status: 404 });
  }
  if (attempt.status !== "in_progress") {
    return NextResponse.json(
      { error: "Answers can only be revealed during an active attempt." },
      { status: 409 },
    );
  }
  if (getAnswerVisibilityMode(attempt.answer_visibility_mode) !== "learning") {
    return NextResponse.json(
      { error: "Answer reveal is unavailable in Exam Mode." },
      { status: 403 },
    );
  }

  const { data: question, error: questionError } = await supabaseAdmin
    .from("questions")
    .select("correct_option, explanation")
    .eq("id", questionId)
    .eq("test_id", attempt.test_id)
    .maybeSingle();

  if (questionError) {
    console.error("Failed to load answer for active test question:", questionError);
    return NextResponse.json(
      { error: "Unable to load this answer." },
      { status: 500 },
    );
  }
  if (!question) {
    return NextResponse.json(
      { error: "Question not found for this test attempt." },
      { status: 404 },
    );
  }
  if (
    typeof question.correct_option !== "string" ||
    question.correct_option.trim().length === 0
  ) {
    console.error("Active test question has no valid correct option.", {
      questionId,
      testId: attempt.test_id,
    });
    return NextResponse.json(
      { error: "Unable to load this answer." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    correct_option: question.correct_option,
    explanation:
      typeof question.explanation === "string" &&
      question.explanation.trim().length > 0
        ? question.explanation
        : null,
  });
}
