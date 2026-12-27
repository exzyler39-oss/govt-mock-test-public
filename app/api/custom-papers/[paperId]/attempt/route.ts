import { NextResponse } from "next/server";
import {
  getAnswerVisibilityMode,
  isAnswerVisibilityMode,
} from "@/lib/answer-visibility";
import { getTestRuntimeConfig } from "@/lib/exams";
import { scoreTest } from "@/lib/mock-tests";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  buildCustomPaperBootstrap,
  finalizeCustomPaperAttempt,
  isValidUuid,
  loadOwnedCustomPaper,
  syncPersistedAttemptHistory,
} from "@/lib/custom-papers/attempt-service";

type RouteContext = {
  params: Promise<{ paperId: string }>;
};

const responseHeaders = { "Cache-Control": "private, no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isAnswerMap(value: unknown): value is Record<string, string> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([key, answer]) => key.length > 0 && typeof answer === "string",
    )
  );
}

export async function GET(request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to view this result." },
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

  const submissionKey = new URL(request.url).searchParams.get("submissionKey");
  if (!submissionKey || !isValidUuid(submissionKey)) {
    return NextResponse.json(
      { error: "Submission key is required." },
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

    const { data: attempt, error } = await supabaseAdmin
      .from("custom_paper_attempts")
      .select(
        "id, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot, section_timings, question_timings, analytics_snapshot, status",
      )
      .eq("user_id", user.id)
      .eq("paper_id", paperId)
      .eq("submission_key", submissionKey)
      .eq("status", "completed")
      .maybeSingle();

    if (error) {
      throw error;
    }
    if (!attempt) {
      const { data: activeAttempt } = await supabaseAdmin
        .from("custom_paper_attempts")
        .select("id")
        .eq("user_id", user.id)
        .eq("paper_id", paperId)
        .eq("submission_key", submissionKey)
        .eq("status", "in_progress")
        .maybeSingle();

      if (activeAttempt) {
        return NextResponse.json(
          { error: "Custom paper submission is still in progress." },
          { status: 409, headers: responseHeaders },
        );
      }

      return NextResponse.json(
        { error: "Result not found." },
        { status: 404, headers: responseHeaders },
      );
    }

    const savedConfig = isRecord(attempt.config_snapshot)
      ? getTestRuntimeConfig(attempt.config_snapshot)
      : loaded.runtimeConfig;

    const answers = isAnswerMap(attempt.answers) ? attempt.answers : {};
    const scoring = {
      ...scoreTest(loaded.questions, answers, savedConfig),
      correct: Number(attempt.correct_count),
      wrong: Number(attempt.wrong_count),
      unanswered: Number(attempt.unanswered_count),
      score: Number(attempt.score),
      accuracy: Number(attempt.accuracy),
    };

    const sectionTimingsMap = isRecord(attempt.section_timings)
      ? attempt.section_timings
      : {};
    const questionTimingsMap = isRecord(attempt.question_timings)
      ? attempt.question_timings
      : {};

    return NextResponse.json(
      {
        attempt,
        paper: loaded.paper,
        test: {
          ...loaded.testRecord,
          display_number: null,
        },
        questions: loaded.questions,
        testConfig: isRecord(attempt.config_snapshot)
          ? attempt.config_snapshot
          : loaded.testRecord,
        scoring,
        customAnalytics: attempt.analytics_snapshot ?? null,
        sectionTimings: Object.values(sectionTimingsMap),
        sectionTimingError: false,
        questionTimings: Object.values(questionTimingsMap),
        questionTimingError: false,
      },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("Failed to load custom paper result:", error);
    return NextResponse.json(
      { error: "Unable to load this result." },
      { status: 500, headers: responseHeaders },
    );
  }
}

export async function POST(request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to take this custom paper." },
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
      { error: "Invalid attempt payload." },
      { status: 400, headers: responseHeaders },
    );
  }
  if (!isRecord(body)) {
    return NextResponse.json(
      { error: "Invalid attempt payload." },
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

    const bootstrap = buildCustomPaperBootstrap(loaded);
    if (!bootstrap) {
      return NextResponse.json(
        { error: "Unable to prepare custom paper runtime." },
        { status: 500, headers: responseHeaders },
      );
    }

    const action = typeof body.action === "string" ? body.action : "submit";
    const submissionKey = isValidUuid(body.submissionKey)
      ? body.submissionKey
      : null;

    if (action === "start") {
      if (
        body.answerVisibilityMode !== undefined &&
        !isAnswerVisibilityMode(body.answerVisibilityMode)
      ) {
        return NextResponse.json(
          { error: "Invalid answer visibility mode." },
          { status: 400, headers: responseHeaders },
        );
      }

      const requestedMode = getAnswerVisibilityMode(body.answerVisibilityMode);

      const { data: inProgress, error: inProgressError } = await supabaseAdmin
        .from("custom_paper_attempts")
        .select(
          "id, paper_id, user_id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode",
        )
        .eq("user_id", user.id)
        .eq("paper_id", paperId)
        .eq("status", "in_progress")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (inProgressError) {
        throw inProgressError;
      }

      if (inProgress) {
        return NextResponse.json(
          {
            ...bootstrap,
            attempt: {
              ...inProgress,
              config_snapshot: isRecord(inProgress.config_snapshot)
                ? inProgress.config_snapshot
                : loaded.runtimeConfig,
              answer_visibility_mode: getAnswerVisibilityMode(
                inProgress.answer_visibility_mode,
              ),
            },
          },
          { headers: responseHeaders },
        );
      }

      const nowIso = new Date().toISOString();
      const newSubmissionKey = crypto.randomUUID();
      const configSnapshot = {
        ...loaded.runtimeConfig,
        sectionTimingSections: loaded.sectionIdentities,
      };

      const { data: inserted, error: insertError } = await supabaseAdmin
        .from("custom_paper_attempts")
        .insert({
          paper_id: paperId,
          user_id: user.id,
          submission_key: newSubmissionKey,
          started_at: nowIso,
          status: "in_progress",
          answer_visibility_mode: requestedMode,
          answers: {},
          config_snapshot: configSnapshot,
        })
        .select(
          "id, paper_id, user_id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode",
        )
        .single();

      if (insertError) {
        throw insertError;
      }

      return NextResponse.json(
        {
          ...bootstrap,
          attempt: {
            ...inserted,
            answer_visibility_mode: getAnswerVisibilityMode(
              inserted.answer_visibility_mode,
            ),
          },
        },
        { status: 201, headers: responseHeaders },
      );
    }

    if (action === "save-draft") {
      if (!submissionKey || !isAnswerMap(body.answers)) {
        return NextResponse.json(
          { error: "Draft answers are missing or invalid." },
          { status: 400, headers: responseHeaders },
        );
      }

      const { data: currentAttempt, error: lookupError } = await supabaseAdmin
        .from("custom_paper_attempts")
        .select("id, config_snapshot")
        .eq("user_id", user.id)
        .eq("paper_id", paperId)
        .eq("submission_key", submissionKey)
        .eq("status", "in_progress")
        .maybeSingle();

      if (lookupError) throw lookupError;
      if (!currentAttempt) {
        return NextResponse.json(
          { error: "In-progress attempt not found.", code: "attempt_inactive" },
          { status: 409, headers: responseHeaders },
        );
      }

      const nextSnapshot = await syncPersistedAttemptHistory({
        userId: user.id,
        loaded,
        existingConfigSnapshot: currentAttempt.config_snapshot,
        answers: body.answers,
      });
      if (isRecord(body.markedForReview)) {
        nextSnapshot.marked_for_review = body.markedForReview;
      }

      const { data: updated, error: updateError } = await supabaseAdmin
        .from("custom_paper_attempts")
        .update({
          answers: body.answers,
          config_snapshot: nextSnapshot,
          updated_at: new Date().toISOString(),
        })
        .eq("id", currentAttempt.id)
        .eq("user_id", user.id)
        .eq("status", "in_progress")
        .select("id")
        .maybeSingle();

      if (updateError) throw updateError;
      if (!updated) {
        return NextResponse.json(
          { error: "In-progress attempt not found.", code: "attempt_inactive" },
          { status: 409, headers: responseHeaders },
        );
      }

      return NextResponse.json({ saved: true }, { headers: responseHeaders });
    }

    if (action === "abandon") {
      if (!submissionKey) {
        return NextResponse.json(
          { error: "Submission key is required." },
          { status: 400, headers: responseHeaders },
        );
      }

      const nowIso = new Date().toISOString();
      const { data: abandonedAttempt, error: abandonError } = await supabaseAdmin
        .from("custom_paper_attempts")
        .update({
          status: "abandoned",
          abandoned_at: nowIso,
          updated_at: nowIso,
        })
        .eq("user_id", user.id)
        .eq("paper_id", paperId)
        .eq("submission_key", submissionKey)
        .eq("status", "in_progress")
        .select("id, status, abandoned_at")
        .maybeSingle();

      if (abandonError) throw abandonError;
      if (!abandonedAttempt) {
        return NextResponse.json(
          { error: "In-progress attempt not found." },
          { status: 409, headers: responseHeaders },
        );
      }
      return NextResponse.json(
        { abandoned: true, attempt: abandonedAttempt },
        { headers: responseHeaders },
      );
    }

    if (!submissionKey) {
      return NextResponse.json(
        { error: "Submission key is required." },
        { status: 400, headers: responseHeaders },
      );
    }

    const { data: existing, error: existingError } = await supabaseAdmin
      .from("custom_paper_attempts")
      .select(
        "id, paper_id, user_id, submission_key, started_at, status, answers, config_snapshot, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, analytics_snapshot, answer_visibility_mode",
      )
      .eq("user_id", user.id)
      .eq("paper_id", paperId)
      .eq("submission_key", submissionKey)
      .maybeSingle();

    if (existingError) throw existingError;
    if (!existing) {
      return NextResponse.json(
        { error: "In-progress attempt not found." },
        { status: 404, headers: responseHeaders },
      );
    }

    if (existing.status === "completed") {
      const answers = isAnswerMap(existing.answers) ? existing.answers : {};
      return NextResponse.json(
        {
          attempt: existing,
          scoring: scoreTest(loaded.questions, answers, loaded.runtimeConfig),
          alreadySubmitted: true,
        },
        { headers: responseHeaders },
      );
    }
    if (existing.status !== "in_progress") {
      return NextResponse.json(
        { error: "Attempt is not in progress." },
        { status: 409, headers: responseHeaders },
      );
    }

    const submittedAnswers =
      action === "finalize-expired"
        ? undefined
        : isAnswerMap(body.answers)
          ? body.answers
          : undefined;

    if (action !== "finalize-expired" && !submittedAnswers) {
      return NextResponse.json(
        { error: "Submission is missing valid answer data." },
        { status: 400, headers: responseHeaders },
      );
    }

    const finalized = await finalizeCustomPaperAttempt({
      loaded,
      attempt: {
        id: String(existing.id),
        user_id: user.id,
        submission_key: String(existing.submission_key),
        started_at: String(existing.started_at),
        status: String(existing.status),
        answers: isAnswerMap(existing.answers) ? existing.answers : {},
        config_snapshot: existing.config_snapshot,
        answer_visibility_mode: existing.answer_visibility_mode,
      },
      submittedAnswers,
    });

    if (!finalized) {
      return NextResponse.json(
        { error: "Attempt is no longer in progress." },
        { status: 409, headers: responseHeaders },
      );
    }

    return NextResponse.json(finalized, { headers: responseHeaders });
  } catch (error) {
    console.error("Failed to process custom paper attempt:", error);
    return NextResponse.json(
      { error: "Unable to process custom paper attempt." },
      { status: 500, headers: responseHeaders },
    );
  }
}
