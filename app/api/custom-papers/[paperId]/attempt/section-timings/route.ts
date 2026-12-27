import { NextResponse } from "next/server";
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function GET(request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to load test timing." },
      { status: 401, headers: responseHeaders },
    );
  }

  const { paperId } = await params;
  const search = new URL(request.url).searchParams;
  const attemptId = search.get("attemptId") ?? "";
  const submissionKey = search.get("submissionKey") ?? "";

  if (
    !isValidUuid(paperId) ||
    !isValidUuid(attemptId) ||
    !isValidUuid(submissionKey)
  ) {
    return NextResponse.json(
      { error: "Invalid timing lookup." },
      { status: 400, headers: responseHeaders },
    );
  }

  const { data: attempt, error } = await supabaseAdmin
    .from("custom_paper_attempts")
    .select("id, section_timings, question_timings, status")
    .eq("id", attemptId)
    .eq("user_id", user.id)
    .eq("paper_id", paperId)
    .eq("submission_key", submissionKey)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: "Unable to load timing." },
      { status: 500, headers: responseHeaders },
    );
  }
  if (!attempt || attempt.status !== "in_progress") {
    return NextResponse.json(
      { error: "Attempt is not in progress.", code: "attempt_inactive" },
      { status: 409, headers: responseHeaders },
    );
  }

  const sectionTimingsMap = isRecord(attempt.section_timings)
    ? attempt.section_timings
    : {};
  const questionTimingsMap = isRecord(attempt.question_timings)
    ? attempt.question_timings
    : {};

  return NextResponse.json(
    {
      timings: Object.values(sectionTimingsMap),
      questionTimings: Object.values(questionTimingsMap),
    },
    { headers: responseHeaders },
  );
}

export async function POST(request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to save test timing." },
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
      { error: "Invalid timing checkpoint." },
      { status: 400, headers: responseHeaders },
    );
  }
  if (!isRecord(body)) {
    return NextResponse.json(
      { error: "Invalid timing checkpoint." },
      { status: 400, headers: responseHeaders },
    );
  }

  const {
    attemptId,
    submissionKey,
    checkpointId,
    questionId,
    sectionKey,
    sectionName,
    activeSeconds,
    visitCount,
    firstViewedAt,
    lastViewedAt,
  } = body;

  if (
    !isValidUuid(attemptId) ||
    !isValidUuid(submissionKey) ||
    !isValidUuid(checkpointId) ||
    typeof questionId !== "number" ||
    !Number.isSafeInteger(questionId) ||
    questionId <= 0 ||
    typeof sectionKey !== "string" ||
    sectionKey.length === 0 ||
    typeof sectionName !== "string" ||
    sectionName.length === 0 ||
    typeof activeSeconds !== "number" ||
    !Number.isSafeInteger(activeSeconds) ||
    activeSeconds < 0 ||
    activeSeconds > 3600 ||
    (visitCount !== 0 && visitCount !== 1) ||
    (firstViewedAt !== null &&
      (typeof firstViewedAt !== "string" ||
        !Number.isFinite(Date.parse(firstViewedAt)))) ||
    typeof lastViewedAt !== "string" ||
    !Number.isFinite(Date.parse(lastViewedAt))
  ) {
    return NextResponse.json(
      { error: "Invalid timing checkpoint." },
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

    const questionMeta = loaded.snapshotRows.find(
      (row) => row.source_question_id === questionId,
    );
    if (!questionMeta) {
      return NextResponse.json(
        { error: "Question is not part of this custom paper." },
        { status: 400, headers: responseHeaders },
      );
    }

    const { data: attempt, error: attemptError } = await supabaseAdmin
      .from("custom_paper_attempts")
      .select(
        "id, status, started_at, section_timings, question_timings, timing_checkpoints",
      )
      .eq("id", attemptId)
      .eq("user_id", user.id)
      .eq("paper_id", paperId)
      .eq("submission_key", submissionKey)
      .maybeSingle();

    if (attemptError) throw attemptError;
    if (!attempt || attempt.status !== "in_progress") {
      return NextResponse.json(
        { error: "Attempt is not in progress.", code: "attempt_inactive" },
        { status: 409, headers: responseHeaders },
      );
    }

    const existingCheckpoints = Array.isArray(attempt.timing_checkpoints)
      ? attempt.timing_checkpoints.map(String)
      : [];
    if (existingCheckpoints.includes(checkpointId)) {
      return NextResponse.json(
        { checkpointId, duplicate: true },
        { headers: responseHeaders },
      );
    }

    const sectionTimings = isRecord(attempt.section_timings)
      ? { ...attempt.section_timings }
      : {};
    const currentSection = isRecord(sectionTimings[sectionKey])
      ? sectionTimings[sectionKey]
      : null;

    sectionTimings[sectionKey] = {
      id: `${attempt.id}-${sectionKey}`,
      attempt_id: attempt.id,
      section_key: sectionKey,
      section_name: sectionName,
      active_time_seconds:
        (typeof currentSection?.active_time_seconds === "number"
          ? currentSection.active_time_seconds
          : 0) + activeSeconds,
      last_active_at: lastViewedAt,
    };

    const questionKey = String(questionId);
    const questionTimings = isRecord(attempt.question_timings)
      ? { ...attempt.question_timings }
      : {};
    const currentQuestion = isRecord(questionTimings[questionKey])
      ? questionTimings[questionKey]
      : null;

    const priorFirstViewed =
      typeof currentQuestion?.first_viewed_at === "string"
        ? currentQuestion.first_viewed_at
        : null;
    const nextFirstViewed = priorFirstViewed ?? firstViewedAt;
    const priorVisits =
      typeof currentQuestion?.visit_count === "number"
        ? currentQuestion.visit_count
        : 0;

    questionTimings[questionKey] = {
      id: `${attempt.id}-q-${questionId}`,
      attempt_id: attempt.id,
      question_id: questionId,
      section_key: sectionKey,
      section_name: sectionName,
      active_time_seconds:
        (typeof currentQuestion?.active_time_seconds === "number"
          ? currentQuestion.active_time_seconds
          : 0) + activeSeconds,
      visit_count: priorVisits + visitCount,
      first_viewed_at: nextFirstViewed,
      last_viewed_at: lastViewedAt,
    };

    const { error: updateError } = await supabaseAdmin
      .from("custom_paper_attempts")
      .update({
        section_timings: sectionTimings,
        question_timings: questionTimings,
        timing_checkpoints: [...existingCheckpoints, checkpointId],
        updated_at: new Date().toISOString(),
      })
      .eq("id", attempt.id)
      .eq("user_id", user.id)
      .eq("status", "in_progress");

    if (updateError) throw updateError;

    // Record "Viewed" in student_question_history ONLY when genuinely viewed in engine
    if (visitCount === 1) {
      const { error: viewedRpcError } = await supabaseAdmin.rpc(
        "record_student_question_viewed",
        {
          p_user_id: user.id,
          p_question_id: questionId,
          p_viewed_at: firstViewedAt ?? lastViewedAt,
          p_exam_id: questionMeta.source_exam_id,
          p_subject_id: questionMeta.subject_id,
          p_topic_id: questionMeta.topic_id,
        },
      );
      if (viewedRpcError) {
        console.error("Failed to record student question viewed:", viewedRpcError);
      }
    }

    return NextResponse.json(
      { checkpointId, duplicate: false },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("Failed to record custom paper timing:", error);
    return NextResponse.json(
      { error: "Unable to save test timing." },
      { status: 500, headers: responseHeaders },
    );
  }
}
