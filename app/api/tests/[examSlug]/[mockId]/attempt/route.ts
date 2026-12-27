import { NextResponse } from "next/server";
import {
  getTestRuntimeConfig,
  isValidBranchSelection,
  isExamSlug,
  isTestPublished,
  resolveBranchSelectionValue,
  type TestRuntimeConfig,
} from "@/lib/exams";
import {
  createSectionTimerState,
  parseSectionTimerState,
  restoreSequentialSectionTimerState,
  scoreTest,
  validateSectionTransition,
  validateTestForPublication,
  type MockQuestion,
} from "@/lib/mock-tests";
import {
  loadExamBlueprints,
  mapQuestionsToBlueprintSections,
  prepareTestWithBlueprint,
} from "@/lib/exam-blueprints";
import { buildMockTestBootstrap } from "@/lib/mock-test-bootstrap";
import { emitAttemptResultNotification } from "@/lib/notifications";
import {
  resolvePlayTogetherAttemptForStart,
  syncPlayTogetherAttemptLifecycle,
} from "@/lib/play-together/attempt-sync";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerNowMs } from "@/lib/supabase/clock";
import {
  isAnswerVisibilityMode,
} from "@/lib/answer-visibility";
import { getQuestionSectionTimingSections } from "@/lib/section-timing";
import {
  filterQuestionsByTopicDifficulty,
  parseTopicDifficultyFilter,
} from "@/lib/topic-wise-difficulty";
import {
  canUserAccessTest,
  getTestDisplayNumber,
  resolveMockTestReference,
} from "@/lib/test-access";

type RouteContext = {
  params: Promise<{ examSlug: string; mockId: string }>;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function isDescriptiveAnswerMap(
  value: unknown,
): value is Record<string, string> {
  return isAnswerMap(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function loadPublishedTest(
  examSlug: string,
  mockId: string,
  userId: string,
  allowUnpublished = false,
) {
  if (!isExamSlug(examSlug)) {
    return { response: NextResponse.json({ error: "Exam not found" }, { status: 404 }) };
  }

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(mockId)) {
    return { response: NextResponse.json({ error: "Mock test not found" }, { status: 404 }) };
  }

  const resolvedTest = await resolveMockTestReference(examSlug, mockId);
  if (!resolvedTest) {
    return { response: NextResponse.json({ error: "Mock test not found" }, { status: 404 }) };
  }
  const { test, examId } = resolvedTest;
  if (test.access_type !== "free" && test.access_type !== "premium") {
    console.error("Encountered test with invalid access type.");
    return {
      response: NextResponse.json(
        { error: "Unable to load test configuration." },
        { status: 500 },
      ),
    };
  }
  if (!allowUnpublished && !isTestPublished(test)) {
    return { response: NextResponse.json({ error: "Mock test not found" }, { status: 404 }) };
  }

  const access = await canUserAccessTest(userId, test.id);
  if ("error" in access) {
    return { response: NextResponse.json({ error: "Unable to verify test access." }, { status: 500 }) };
  }
  if (!access.allowed) {
    return { response: NextResponse.json({ error: "Premium access required." }, { status: 403 }) };
  }

  const displayNumber = await getTestDisplayNumber(test, examId);
  if (displayNumber.error) {
    return {
      response: NextResponse.json(
        { error: "Unable to load test configuration." },
        { status: 500 },
      ),
    };
  }

  const [questionResult, blueprintResult] = await Promise.all([
    supabaseAdmin
      .from("questions")
      .select("*")
      .eq("test_id", test.id)
      .order("question_number", { ascending: true }),
    loadExamBlueprints(examId),
  ]);
  const { data: questions, error: questionsError } = questionResult;

  if (questionsError) {
    console.error("Failed to load attempt questions:", questionsError);
    return { response: NextResponse.json({ error: "Unable to load test questions." }, { status: 500 }) };
  }
  if (blueprintResult.error || !blueprintResult.blueprints) {
    return {
      response: NextResponse.json(
        {
          error:
            blueprintResult.error ??
            "Unable to load exam configuration.",
        },
        { status: 500 },
      ),
    };
  }

  const prepared = prepareTestWithBlueprint(
    test,
    blueprintResult.blueprints,
    examSlug,
  );
  const configuredTest = prepared.test;
  const config = getTestRuntimeConfig(configuredTest);
  const typedQuestions = mapQuestionsToBlueprintSections(
    (questions ?? []) as MockQuestion[],
    prepared.blueprint,
  );
  const validation = validateTestForPublication(
    configuredTest,
    typedQuestions,
    examSlug,
    config,
  );
  if (!allowUnpublished && !validation.valid) {
    return {
      response: NextResponse.json(
        {
          error:
            "Test configuration is incomplete, ambiguous, or inconsistent.",
          issues: validation.issues,
        },
        { status: 422 },
      ),
    };
  }

  return {
    test: configuredTest,
    displayNumber: displayNumber.number,
    questions: typedQuestions,
    config,
  };
}

type FinalizableAttempt = {
  id: string;
  submission_key: string;
  started_at: string;
  status: string;
  answer_visibility_mode?: string | null;
  answers: unknown;
  config_snapshot: unknown;
};

const ATTEMPT_CLOCK_SKEW_TOLERANCE_MS = 5_000;

function hasAttemptExpired(
  startedAtValue: string,
  config: TestRuntimeConfig,
  now: number,
) {
  const startedAt = Date.parse(startedAtValue);
  const maximumSeconds =
    config.timingMode === "sectional"
      ? config.sections.reduce(
          (sum, section) => sum + (section.durationSeconds ?? 0),
          0,
        )
      : config.durationSeconds ?? 0;

  return (
    Number.isFinite(startedAt) &&
    startedAt <= now + ATTEMPT_CLOCK_SKEW_TOLERANCE_MS &&
    maximumSeconds > 0 &&
    now >= startedAt + maximumSeconds * 1000
  );
}

async function finalizeAttempt(
  attempt: FinalizableAttempt,
  options: {
    userId: string;
    testId: number;
    questions: MockQuestion[];
    fallbackConfig: TestRuntimeConfig;
    submittedAnswers?: Record<string, string>;
    expiredOnly?: boolean;
    examSlug?: string;
    mockIdentifier?: string;
    testTitle?: string;
  },
) {
  const now = getSupabaseServerNowMs();
  const startedAt = Date.parse(attempt.started_at);
  const snapshot = isRecord(attempt.config_snapshot)
    ? attempt.config_snapshot
    : null;
  const config = snapshot
    ? getTestRuntimeConfig(snapshot)
    : options.fallbackConfig;
  const maximumSeconds =
    config.timingMode === "sectional"
      ? config.sections.reduce(
          (sum, section) => sum + (section.durationSeconds ?? 0),
          0,
        )
      : config.durationSeconds ?? 0;

  if (
    !Number.isFinite(startedAt) ||
    startedAt > now + ATTEMPT_CLOCK_SKEW_TOLERANCE_MS ||
    maximumSeconds <= 0
  ) {
    return {
      error: "In-progress attempt has an invalid time configuration.",
      status: 409,
    } as const;
  }

  const expired = now >= startedAt + maximumSeconds * 1000;
  if (options.expiredOnly && !expired) {
    return {
      error: "This attempt has not reached its server-side deadline.",
      status: 409,
    } as const;
  }

  const savedAnswers = isAnswerMap(attempt.answers) ? attempt.answers : {};
  const answers = expired
    ? savedAnswers
    : options.submittedAnswers ?? savedAnswers;
  if (config.hasDescriptiveComponent && !isDescriptiveAnswerMap(answers)) {
    return {
      error: "Descriptive responses must contain valid text values.",
      status: 400,
    } as const;
  }

  if (!expired && config.timingMode === "sectional") {
    const timerState = parseSectionTimerState(
      snapshot?.sectionTimerState,
      config,
    );
    if (!timerState) {
      return {
        error: "The section timer state is unavailable.",
        status: 409,
      } as const;
    }

    const elapsed = Math.floor((now - timerState.startedAt) / 1000);
    const activeRemaining = Math.max(
      timerState.remaining[timerState.activeSection] - elapsed,
      0,
    );
    const hasTimeInOtherSections = config.sections.some(
      (section) =>
        section.name !== timerState.activeSection &&
        timerState.remaining[section.name] > 0,
    );
    if (activeRemaining === 0 && hasTimeInOtherSections) {
      return {
        error:
          "The current section has expired. Advance to another section before submitting.",
        status: 409,
      } as const;
    }
  }

  const timeTaken = Math.min(
    Math.floor((now - startedAt) / 1000),
    maximumSeconds,
  );
  const scoring = config.isDescriptiveTest
    ? null
    : scoreTest(options.questions, answers, config);
  const submittedAt = new Date(now).toISOString();
  const { data: finalized, error: updateError } = await supabaseAdmin
    .from("test_attempts")
    .update({
      ...(scoring
        ? {
            score: scoring.score,
            correct_count: scoring.correct,
            wrong_count: scoring.wrong,
            unanswered_count: scoring.unanswered,
            accuracy: Number(scoring.accuracy.toFixed(2)),
          }
        : {}),
      time_taken_seconds: timeTaken,
      answers,
      config_snapshot: snapshot ?? config,
      submitted_at: submittedAt,
      status: "completed",
    })
    .eq("id", attempt.id)
    .eq("user_id", options.userId)
    .eq("test_id", options.testId)
    .eq("submission_key", attempt.submission_key)
    .eq("status", "in_progress")
    .select(
      "id, submission_key, status, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot",
    )
    .maybeSingle();

  if (updateError) {
    console.error("Failed to finalize test attempt:", updateError);
    return {
      error: "Unable to save this test attempt.",
      status: 500,
    } as const;
  }
  if (finalized) {
    await emitAttemptResultNotification({
      userId: options.userId,
      attemptId: finalized.id,
      testId: options.testId,
      testTitle: options.testTitle ?? "Mock test",
      examSlug: options.examSlug ?? null,
      mockIdentifier: options.mockIdentifier ?? null,
      score: scoring?.score ?? null,
      isDescriptive: config.isDescriptiveTest,
    });
    await syncPlayTogetherAttemptLifecycle(
      options.userId,
      finalized.id,
      "completed",
      finalized.submitted_at,
    );
    return {
      attempt: finalized,
      scoring,
      alreadySubmitted: false,
    } as const;
  }

  const { data: completed, error: completedError } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id, submission_key, status, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot",
    )
    .eq("id", attempt.id)
    .eq("user_id", options.userId)
    .eq("test_id", options.testId)
    .eq("submission_key", attempt.submission_key)
    .eq("status", "completed")
    .maybeSingle();

  if (completedError) {
    console.error("Failed to read finalized test attempt:", completedError);
    return {
      error: "Unable to verify this submission.",
      status: 500,
    } as const;
  }
  if (!completed) {
    return {
      error: "Attempt is no longer in progress.",
      status: 409,
    } as const;
  }

  const completedSnapshot = isRecord(completed.config_snapshot)
    ? completed.config_snapshot
    : null;
  const completedConfig = completedSnapshot
    ? getTestRuntimeConfig(completedSnapshot)
    : config;
  return {
    attempt: completed,
    scoring: completedConfig.isDescriptiveTest
      ? null
      : scoreTest(
          options.questions,
          isAnswerMap(completed.answers) ? completed.answers : {},
          completedConfig,
        ),
    alreadySubmitted: true,
  } as const;
}

export async function GET(request: Request, context: RouteContext) {
  const { examSlug, mockId } = await context.params;
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Sign in to view this result." }, { status: 401 });
  }

  const loaded = await loadPublishedTest(examSlug, mockId, user.id, true);
  if ("response" in loaded) return loaded.response;
  if (!isExamSlug(examSlug)) {
    return NextResponse.json({ error: "Exam not found" }, { status: 404 });
  }

  const submissionKey = new URL(request.url).searchParams.get("submissionKey");
  if (!submissionKey) {
    return NextResponse.json({ error: "Submission key is required." }, { status: 400 });
  }

  const { data: attempt, error } = await supabaseAdmin
    .from("test_attempts")
    .select("id, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot")
    .eq("user_id", user.id)
    .eq("test_id", loaded.test.id)
    .eq("submission_key", submissionKey)
    .eq("status", "completed")
    .maybeSingle();

  if (error) {
    console.error("Failed to load owned test attempt:", error);
    return NextResponse.json({ error: "Unable to load this result." }, { status: 500 });
  }
  if (!attempt) {
    const { data: inProgressAttempt, error: inProgressError } = await supabaseAdmin
      .from("test_attempts")
      .select("id")
      .eq("user_id", user.id)
      .eq("test_id", loaded.test.id)
      .eq("submission_key", submissionKey)
      .eq("status", "in_progress")
      .maybeSingle();

    if (inProgressError) {
      console.error("Failed to check test attempt status:", inProgressError);
      return NextResponse.json({ error: "Unable to load this result." }, { status: 500 });
    }
    if (inProgressAttempt) {
      return NextResponse.json(
        { error: "Test submission is still in progress." },
        { status: 409 },
      );
    }

    return NextResponse.json({ error: "Result not found." }, { status: 404 });
  }

  const savedSnapshot =
    attempt.config_snapshot &&
    typeof attempt.config_snapshot === "object" &&
    !Array.isArray(attempt.config_snapshot)
      ? (attempt.config_snapshot as Record<string, unknown>)
      : null;
  const savedConfig = savedSnapshot
    ? getTestRuntimeConfig(savedSnapshot)
    : loaded.config;
  const topicDifficultyFilter = parseTopicDifficultyFilter(
    savedSnapshot?.topicDifficultyFilter,
  );
  const resultQuestions =
    loaded.test.content_category === "topic_wise" &&
    topicDifficultyFilter &&
    topicDifficultyFilter !== "all"
      ? filterQuestionsByTopicDifficulty(loaded.questions, topicDifficultyFilter)
      : loaded.questions;
  const scoring = savedConfig.isDescriptiveTest
    ? null
    : {
        ...scoreTest(
          resultQuestions,
          isAnswerMap(attempt.answers) ? attempt.answers : {},
          savedConfig,
        ),
        correct: Number(attempt.correct_count),
        wrong: Number(attempt.wrong_count),
        unanswered: Number(attempt.unanswered_count),
        score: Number(attempt.score),
        accuracy: Number(attempt.accuracy),
      };

  let sectionTimings: Array<{
    section_key: string;
    section_name: string;
    active_time_seconds: number;
  }> | null = null;
  let sectionTimingError = false;
  try {
    const result = await supabaseAdmin
      .from("attempt_section_timings")
      .select("section_key, section_name, active_time_seconds")
      .eq("attempt_id", attempt.id);
    if (result.error) {
      sectionTimingError = true;
      console.error(
        "Failed to load section timings for owned test attempt:",
        result.error,
      );
    } else {
      sectionTimings = result.data ?? [];
    }
  } catch (error) {
    sectionTimingError = true;
    console.error(
      "Failed to load section timings for owned test attempt:",
      error,
    );
  }

  let questionTimings: Array<{
    question_id: number;
    section_key: string;
    section_name: string;
    active_time_seconds: number;
    visit_count: number;
    first_viewed_at: string | null;
    last_viewed_at: string;
  }> | null = null;
  let questionTimingError = false;
  try {
    const result = await supabaseAdmin
      .from("attempt_question_timings")
      .select(
        "question_id, section_key, section_name, active_time_seconds, visit_count, first_viewed_at, last_viewed_at",
      )
      .eq("attempt_id", attempt.id);
    if (result.error) {
      questionTimingError = true;
      console.error(
        "Failed to load question timings for owned test attempt:",
        result.error,
      );
    } else {
      questionTimings = result.data ?? [];
    }
  } catch (error) {
    questionTimingError = true;
    console.error(
      "Failed to load question timings for owned test attempt:",
      error,
    );
  }

  return NextResponse.json({
    attempt,
    test: {
      ...loaded.test,
      ...(typeof savedSnapshot?.topicName === "string" &&
      typeof savedSnapshot?.topicDifficultyLabel === "string"
        ? {
            title: `${savedSnapshot.topicName} (${savedSnapshot.topicDifficultyLabel})`,
          }
        : {}),
      display_number: loaded.displayNumber,
    },
    questions: resultQuestions,
    testConfig:
      attempt.config_snapshot &&
      typeof attempt.config_snapshot === "object" &&
      !Array.isArray(attempt.config_snapshot)
        ? attempt.config_snapshot
        : null,
    scoring,
    sectionTimings: sectionTimingError ? null : sectionTimings ?? [],
    sectionTimingError,
    questionTimings: questionTimingError ? null : questionTimings ?? [],
    questionTimingError,
  });
}

export async function POST(request: Request, context: RouteContext) {
  const { examSlug, mockId } = await context.params;
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Sign in to save a test attempt." }, { status: 401 });
  }

  const loaded = await loadPublishedTest(examSlug, mockId, user.id);
  if ("response" in loaded) return loaded.response;
  if (!isExamSlug(examSlug)) {
    return NextResponse.json({ error: "Exam not found" }, { status: 404 });
  }
  if (!loaded.test || !loaded.config) {
    return NextResponse.json(
      { error: "Unable to load test configuration." },
      { status: 500 },
    );
  }
  const authenticatedUserId = user.id;
  const loadedTestId = Number(loaded.test.id);
  if (!Number.isSafeInteger(loadedTestId) || !Array.isArray(loaded.questions)) {
    return NextResponse.json(
      { error: "Unable to load test configuration." },
      { status: 500 },
    );
  }
  const loadedQuestions: MockQuestion[] = loaded.questions;
  const loadedConfig = loaded.config;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid submission payload." }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid submission payload." }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  const submissionKey =
    typeof payload.submissionKey === "string" &&
    uuidPattern.test(payload.submissionKey)
      ? payload.submissionKey
      : null;
  const attemptId =
    typeof payload.attemptId === "string" &&
    uuidPattern.test(payload.attemptId)
      ? payload.attemptId
      : null;

  async function attachAttemptConfiguration<
    T extends {
      id: string;
      started_at: string;
      config_snapshot: unknown;
    },
  >(attempt: T) {
    const storedSnapshot = isRecord(attempt.config_snapshot)
      ? attempt.config_snapshot
      : null;
    const attemptConfig = storedSnapshot
      ? getTestRuntimeConfig(storedSnapshot)
      : loadedConfig;
    if (!isValidBranchSelection(attemptConfig, attemptConfig.selectedBranch)) {
      return {
        attempt: null,
        error: "This attempt has no valid saved branch selection and cannot be resumed.",
        status: 409,
      };
    }
    const existingTimerState =
      storedSnapshot?.sectionTimerState;
    const timerState = parseSectionTimerState(
      existingTimerState,
      attemptConfig,
    );
    if (
      attemptConfig.timingMode !== "sectional" ||
      timerState
    ) {
      return {
        attempt: {
          ...attempt,
          config_snapshot: storedSnapshot ?? loadedConfig,
        },
        error: null,
        status: 200,
      };
    }

    const startedAt = Date.parse(attempt.started_at);
    const restoredTimerState = restoreSequentialSectionTimerState(
      attemptConfig,
      startedAt,
      Date.now(),
    );
    if (!restoredTimerState) {
      return {
        attempt: null,
        error:
          "This older in-progress attempt has no recoverable server section timer. Its section timing cannot be safely resumed.",
        status: 409,
      };
    }
    const configSnapshot = {
      ...(storedSnapshot ?? attemptConfig),
      sectionTimerState: restoredTimerState,
    };
    const { data: updated, error: updateError } = await supabaseAdmin
      .from("test_attempts")
      .update({ config_snapshot: configSnapshot })
      .eq("id", attempt.id)
      .eq("user_id", authenticatedUserId)
      .eq("test_id", loadedTestId)
      .eq("status", "in_progress")
      .select("id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode")
      .single();

    if (updateError) {
      console.error("Failed to persist attempt configuration:", updateError);
      return {
        attempt: null,
        error: "Unable to load this attempt configuration.",
        status: 500,
      };
    }
    return { attempt: updated, error: null, status: 200 };
  }

  async function returnExistingAttempt(
    attempt: FinalizableAttempt,
    testBootstrap: NonNullable<ReturnType<typeof buildMockTestBootstrap>>,
    extraPayload?: Record<string, unknown>,
  ) {
    return NextResponse.json({
      ...testBootstrap,
      attempt,
      ...(extraPayload ?? {}),
    });
  }

  if (payload.action === "abandon") {
    if (!submissionKey || !attemptId) {
      return NextResponse.json(
        { error: "The attempt is missing its identifiers." },
        { status: 400 },
      );
    }

    const { data: attempt, error: attemptError } = await supabaseAdmin
      .from("test_attempts")
      .select("id, submission_key, status, submitted_at, started_at, answers, config_snapshot")
      .eq("user_id", user.id)
      .eq("test_id", loaded.test.id)
      .eq("id", attemptId)
      .eq("submission_key", submissionKey)
      .maybeSingle();

    if (attemptError) {
      console.error("Failed to verify test attempt for leaving:", attemptError);
      return NextResponse.json(
        { error: "Unable to verify this test attempt." },
        { status: 500 },
      );
    }
    if (!attempt) {
      return NextResponse.json(
        { error: "In-progress attempt not found." },
        { status: 404 },
      );
    }
    if (attempt.status === "completed") {
      return NextResponse.json({
        attempt,
        alreadySubmitted: true,
      });
    }
    if (attempt.status !== "in_progress") {
      return NextResponse.json(
        { error: "This test attempt is not active and cannot be quit." },
        { status: 409 },
      );
    }

    const attemptSnapshot = isRecord(attempt.config_snapshot)
      ? attempt.config_snapshot
      : null;
    const attemptConfig = attemptSnapshot
      ? getTestRuntimeConfig(attemptSnapshot)
      : loadedConfig;
    if (hasAttemptExpired(attempt.started_at, attemptConfig, Date.now())) {
      const finalized = await finalizeAttempt(attempt, {
        userId: authenticatedUserId,
        testId: loadedTestId,
        questions: loadedQuestions,
        fallbackConfig: loadedConfig,
        expiredOnly: true,
        examSlug,
        mockIdentifier:
          typeof loaded.test.slug === "string" && loaded.test.slug
            ? loaded.test.slug
            : mockId,
        testTitle:
          typeof loaded.test.title === "string"
            ? loaded.test.title
            : "Mock test",
      });
      if ("error" in finalized) {
        return NextResponse.json(
          { error: finalized.error },
          { status: finalized.status },
        );
      }
      return NextResponse.json({
        ...finalized,
        alreadySubmitted: true,
      });
    }

    const abandonedAt = new Date().toISOString();
    const { data: abandonedAttempt, error: abandonError } = await supabaseAdmin
      .from("test_attempts")
      .update({
        status: "abandoned",
        abandoned_at: abandonedAt,
      })
      .eq("id", attempt.id)
      .eq("user_id", user.id)
      .eq("test_id", loaded.test.id)
      .eq("submission_key", submissionKey)
      .eq("status", "in_progress")
      .select("id, submission_key, status, abandoned_at")
      .maybeSingle();

    if (abandonError) {
      console.error(
        "Failed to mark verified test attempt as abandoned:",
        JSON.stringify({
          code: abandonError.code,
          message: abandonError.message,
          details: abandonError.details,
          hint: abandonError.hint,
          attemptId: attempt.id,
          testId: loaded.test.id,
          status: attempt.status,
          ownerAndSubmissionKeyMatched: true,
        }),
      );
      const schemaMissing =
        abandonError.code === "42703" ||
        abandonError.code === "23514" ||
        abandonError.code === "22P02";
      return NextResponse.json(
        {
          error: schemaMissing
            ? "Soft attempt abandonment requires the pending database migration before quitting can be recorded."
            : "Unable to quit this test attempt.",
        },
        { status: schemaMissing ? 503 : 500 },
      );
    }
    if (abandonedAttempt) {
      await syncPlayTogetherAttemptLifecycle(
        user.id,
        abandonedAttempt.id,
        "abandoned",
      );
      return NextResponse.json({
        abandoned: true,
        attempt: abandonedAttempt,
      });
    }

    const { data: currentAttempt, error: currentAttemptError } =
      await supabaseAdmin
        .from("test_attempts")
        .select("id, submission_key, status, submitted_at, abandoned_at")
        .eq("id", attempt.id)
        .eq("user_id", user.id)
        .eq("test_id", loaded.test.id)
        .eq("submission_key", submissionKey)
        .maybeSingle();

    if (currentAttemptError) {
      console.error("Failed to verify test attempt after quit race:", currentAttemptError);
      return NextResponse.json(
        { error: "Unable to verify the test attempt after quitting." },
        { status: 500 },
      );
    }
    if (currentAttempt?.status === "completed") {
      return NextResponse.json({
        attempt: currentAttempt,
        abandoned: false,
        alreadySubmitted: true,
      });
    }
    if (currentAttempt?.status === "abandoned") {
      return NextResponse.json({
        attempt: currentAttempt,
        abandoned: true,
      });
    }
    if (!currentAttempt) {
      return NextResponse.json(
        { error: "The active attempt was already removed." },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "The attempt is no longer active. Please try again." },
      { status: 409 },
    );
  }

  if (payload.action === "start") {
    const playTogetherRoomCode =
      typeof payload.playTogetherRoomCode === "string" &&
      payload.playTogetherRoomCode.trim()
        ? payload.playTogetherRoomCode.trim()
        : null;
    if (
      payload.answerVisibilityMode !== undefined &&
      !isAnswerVisibilityMode(payload.answerVisibilityMode)
    ) {
      return NextResponse.json(
        { error: "Choose a valid answer visibility mode." },
        { status: 400 },
      );
    }
    const requestedAnswerVisibilityMode = playTogetherRoomCode
      ? "exam"
      : isAnswerVisibilityMode(payload.answerVisibilityMode)
        ? payload.answerVisibilityMode
        : "exam";
    const testBootstrap = buildMockTestBootstrap(
      loaded.test,
      loaded.displayNumber,
      loadedConfig,
      loadedQuestions,
    );
    if (!testBootstrap) {
      console.error(`Test ${loaded.test.id} has an invalid difficulty level.`);
      return NextResponse.json(
        { error: "Test difficulty is not configured correctly." },
        { status: 500 },
      );
    }
    const resolvedBootstrap = testBootstrap;

    async function resumeInProgressAttempt(
      attemptToResume: {
        id: string;
        submission_key: string;
        started_at: string;
        status: string;
        config_snapshot: unknown;
        answers: unknown;
        answer_visibility_mode?: string | null;
      },
      extraPayload?: Record<string, unknown>,
    ) {
      const existingSnapshot = isRecord(attemptToResume.config_snapshot)
        ? attemptToResume.config_snapshot
        : null;
      const existingConfig = existingSnapshot
        ? getTestRuntimeConfig(existingSnapshot)
        : loadedConfig;
      if (
        hasAttemptExpired(
          attemptToResume.started_at,
          existingConfig,
          Date.now(),
        )
      ) {
        return returnExistingAttempt(
          attemptToResume as FinalizableAttempt,
          resolvedBootstrap,
          extraPayload,
        );
      }
      const prepared = await attachAttemptConfiguration(attemptToResume);
      if (prepared.error || !prepared.attempt) {
        return NextResponse.json(
          { error: prepared.error ?? "Unable to load this attempt." },
          { status: prepared.status },
        );
      }
      return returnExistingAttempt(
        prepared.attempt as FinalizableAttempt,
        resolvedBootstrap,
        extraPayload,
      );
    }

    if (playTogetherRoomCode) {
      const ptResolved = await resolvePlayTogetherAttemptForStart(
        user.id,
        playTogetherRoomCode,
        examSlug,
        loadedTestId,
      );
      if ("error" in ptResolved) {
        return NextResponse.json(
          { error: ptResolved.error },
          { status: ptResolved.status },
        );
      }

      const serverNow = new Date(getSupabaseServerNowMs()).toISOString();
      if (ptResolved.attempt.status === "completed") {
        const snapshot = isRecord(ptResolved.attempt.config_snapshot)
          ? ptResolved.attempt.config_snapshot
          : null;
        const config = snapshot
          ? getTestRuntimeConfig(snapshot)
          : loadedConfig;
        return NextResponse.json({
          attempt: ptResolved.attempt,
          scoring: config.isDescriptiveTest
            ? null
            : scoreTest(
                loaded.questions,
                isAnswerMap(ptResolved.attempt.answers)
                  ? ptResolved.attempt.answers
                  : {},
                config,
              ),
          alreadySubmitted: true,
          finalized: true,
          playTogetherRoom: ptResolved.room,
          serverNow,
        });
      }

      if (ptResolved.attempt.status !== "in_progress") {
        return NextResponse.json(
          { error: "This Play Together attempt is no longer active." },
          { status: 409 },
        );
      }

      return resumeInProgressAttempt(ptResolved.attempt, {
        playTogetherRoom: ptResolved.room,
        serverNow,
      });
    }

    if (submissionKey) {
      const { data: existingAttempt, error: existingError } = await supabaseAdmin
        .from("test_attempts")
        .select("id, submission_key, started_at, status, submitted_at, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, config_snapshot, answers, answer_visibility_mode")
        .eq("user_id", user.id)
        .eq("test_id", loaded.test.id)
        .eq("submission_key", submissionKey)
        .maybeSingle();

      if (existingError) {
        console.error("Failed to check existing in-progress attempt:", existingError);
        return NextResponse.json({ error: "Unable to start this test." }, { status: 500 });
      }
      if (existingAttempt) {
        if (existingAttempt.status === "completed") {
          const snapshot = isRecord(existingAttempt.config_snapshot)
            ? existingAttempt.config_snapshot
            : null;
          const config = snapshot
            ? getTestRuntimeConfig(snapshot)
            : loadedConfig;
          return NextResponse.json({
            attempt: existingAttempt,
            scoring: config.isDescriptiveTest
              ? null
              : scoreTest(
                  loaded.questions,
                  isAnswerMap(existingAttempt.answers)
                    ? existingAttempt.answers
                    : {},
                  config,
                ),
            alreadySubmitted: true,
            finalized: true,
          });
        }
        if (existingAttempt.status !== "in_progress") {
          return NextResponse.json(
            { error: "Attempt is not in progress." },
            { status: 409 },
          );
        }
        return resumeInProgressAttempt(existingAttempt);
      }
    }

    const { data: inProgressAttempt, error: inProgressError } = await supabaseAdmin
      .from("test_attempts")
      .select("id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode")
      .eq("user_id", user.id)
      .eq("test_id", loaded.test.id)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (inProgressError) {
      console.error("Failed to check in-progress attempts:", inProgressError);
      return NextResponse.json({ error: "Unable to start this test." }, { status: 500 });
    }
    if (inProgressAttempt) {
      return resumeInProgressAttempt(inProgressAttempt);
    }

    const rawSelectedBranch = payload.selectedBranch;
    if (
      rawSelectedBranch !== undefined &&
      rawSelectedBranch !== null &&
      typeof rawSelectedBranch !== "string"
    ) {
      return NextResponse.json(
        { error: "Choose a valid branch before starting this test." },
        { status: 400 },
      );
    }
    const selectedBranch =
      typeof rawSelectedBranch === "string" && rawSelectedBranch.trim()
        ? resolveBranchSelectionValue(loadedConfig, rawSelectedBranch)
        : null;
    if (
      (typeof rawSelectedBranch === "string" &&
        rawSelectedBranch.trim() &&
        selectedBranch === null) ||
      !isValidBranchSelection(loadedConfig, selectedBranch)
    ) {
      return NextResponse.json(
        {
          error: loadedConfig.branchSelection?.required
            ? "Choose an allowed branch before starting this test."
            : "The selected branch is not configured for this test.",
        },
        { status: 400 },
      );
    }

    const serverStartedAt = new Date().toISOString();
    const startedAtMilliseconds = Date.parse(serverStartedAt);
    const serverSubmissionKey = crypto.randomUUID();
    const initialTimerState = createSectionTimerState(
      loaded.config,
      startedAtMilliseconds,
    );
    const configSnapshot = {
      ...loaded.config,
      selectedBranch,
      sectionTimingSections: getQuestionSectionTimingSections(
        { ...loaded.config, selectedBranch },
        loadedQuestions,
      ),
      ...(initialTimerState
        ? { sectionTimerState: initialTimerState }
        : {}),
    };
    const { data: attempt, error: insertError } = await supabaseAdmin
      .from("test_attempts")
      .insert({
        user_id: user.id,
        test_id: loaded.test.id,
        submission_key: serverSubmissionKey,
        started_at: serverStartedAt,
        status: "in_progress",
        answer_visibility_mode: requestedAnswerVisibilityMode,
        answers: {},
        config_snapshot: configSnapshot,
        submitted_at: null,
      })
      .select("id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode")
      .single();

    if (insertError) {
      if (insertError.code === "23505") {
        const { data: concurrentAttempt, error: concurrentError } =
          await supabaseAdmin
            .from("test_attempts")
            .select("id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode")
            .eq("user_id", user.id)
            .eq("test_id", loaded.test.id)
            .eq("status", "in_progress")
            .order("started_at", { ascending: false })
            .limit(1)
            .maybeSingle();

        if (!concurrentError && concurrentAttempt) {
          return resumeInProgressAttempt(concurrentAttempt);
        }
      }
      console.error("Failed to start test attempt:", insertError);
      return NextResponse.json({ error: "Unable to start this test." }, { status: 500 });
    }

    return NextResponse.json(
      { ...testBootstrap, attempt },
      { status: 201 },
    );
  }

  if (payload.action === "finalize-expired") {
    if (!submissionKey) {
      return NextResponse.json(
        { error: "The attempt is missing its submission key." },
        { status: 400 },
      );
    }
    const { data: attempt, error: attemptError } = await supabaseAdmin
      .from("test_attempts")
      .select("id, submission_key, started_at, status, answers, config_snapshot")
      .eq("user_id", user.id)
      .eq("test_id", loaded.test.id)
      .eq("submission_key", submissionKey)
      .maybeSingle();

    if (attemptError) {
      console.error("Failed to load attempt for expired finalization:", attemptError);
      return NextResponse.json(
        { error: "Unable to verify this expired attempt." },
        { status: 500 },
      );
    }
    if (!attempt) {
      return NextResponse.json(
        { error: "In-progress attempt not found." },
        { status: 404 },
      );
    }
    if (attempt.status === "completed") {
      const snapshot = isRecord(attempt.config_snapshot)
        ? attempt.config_snapshot
        : null;
      const config = snapshot
        ? getTestRuntimeConfig(snapshot)
        : loadedConfig;
      return NextResponse.json({
        attempt,
        scoring: config.isDescriptiveTest
          ? null
          : scoreTest(
              loaded.questions,
              isAnswerMap(attempt.answers) ? attempt.answers : {},
              config,
            ),
        alreadySubmitted: true,
      });
    }
    if (attempt.status !== "in_progress") {
      return NextResponse.json(
        { error: "Attempt is not in progress." },
        { status: 409 },
      );
    }

    const finalized = await finalizeAttempt(attempt, {
      userId: authenticatedUserId,
      testId: loadedTestId,
      questions: loadedQuestions,
      fallbackConfig: loadedConfig,
      expiredOnly: true,
      examSlug,
      mockIdentifier:
        typeof loaded.test.slug === "string" && loaded.test.slug
          ? loaded.test.slug
          : mockId,
      testTitle:
        typeof loaded.test.title === "string"
          ? loaded.test.title
          : "Mock test",
    });
    if ("error" in finalized) {
      return NextResponse.json(
        { error: finalized.error },
        { status: finalized.status },
      );
    }
    return NextResponse.json(finalized);
  }

  if (payload.action === "save-draft") {
    if (!submissionKey || !isAnswerMap(payload.answers)) {
      return NextResponse.json(
        { error: "Draft answers are missing or invalid." },
        { status: 400 },
      );
    }

    const { data: attempt, error: attemptError } = await supabaseAdmin
      .from("test_attempts")
      .select("id, started_at, status, config_snapshot")
      .eq("user_id", user.id)
      .eq("test_id", loaded.test.id)
      .eq("submission_key", submissionKey)
      .maybeSingle();

    if (attemptError) {
      console.error("Failed to load test attempt draft:", attemptError);
      return NextResponse.json(
        { error: "Unable to save your answers." },
        { status: 500 },
      );
    }
    if (!attempt || attempt.status !== "in_progress") {
      return NextResponse.json(
        { error: "This test attempt is no longer in progress." },
        { status: 409 },
      );
    }

    const savedSnapshot = isRecord(attempt.config_snapshot)
      ? attempt.config_snapshot
      : null;
    const attemptConfig = savedSnapshot
      ? getTestRuntimeConfig(savedSnapshot)
      : loaded.config;
    const startedAt = Date.parse(attempt.started_at);
    const now = getSupabaseServerNowMs();
    const configuredMaximumTime =
      attemptConfig.timingMode === "sectional"
        ? attemptConfig.sections.reduce(
            (sum, section) => sum + (section.durationSeconds ?? 0),
            0,
          )
        : attemptConfig.durationSeconds ?? 0;
    if (
      !Number.isFinite(startedAt) ||
      startedAt > now + ATTEMPT_CLOCK_SKEW_TOLERANCE_MS ||
      configuredMaximumTime <= 0 ||
      now >= startedAt + configuredMaximumTime * 1000
    ) {
      return NextResponse.json(
        { error: "The test time limit has expired." },
        { status: 409 },
      );
    }

    const { error: saveError } = await supabaseAdmin
      .from("test_attempts")
      .update({
        answers: payload.answers,
      })
      .eq("id", attempt.id)
      .eq("user_id", user.id)
      .eq("test_id", loaded.test.id)
      .eq("submission_key", submissionKey)
      .eq("status", "in_progress");

    if (saveError) {
      console.error("Failed to save test answer draft:", saveError);
      return NextResponse.json(
        { error: "Unable to save your answers." },
        { status: 500 },
      );
    }

    return NextResponse.json({ saved: true });
  }

  if (payload.action === "section") {
    const sectionName =
      typeof payload.sectionName === "string" ? payload.sectionName : null;
    if (!submissionKey || !sectionName) {
      return NextResponse.json(
        { error: "Section change is missing valid attempt data." },
        { status: 400 },
      );
    }

    const { data: attempt, error: attemptError } = await supabaseAdmin
      .from("test_attempts")
      .select("id, submission_key, started_at, status, config_snapshot, answers")
      .eq("user_id", user.id)
      .eq("test_id", loaded.test.id)
      .eq("submission_key", submissionKey)
      .maybeSingle();

    if (attemptError) {
      console.error("Failed to load attempt for section change:", attemptError);
      return NextResponse.json(
        { error: "Unable to change test section." },
        { status: 500 },
      );
    }
    if (!attempt || attempt.status !== "in_progress") {
      return NextResponse.json(
        { error: "In-progress attempt not found." },
        { status: 409 },
      );
    }

    const storedSnapshot = isRecord(attempt.config_snapshot)
      ? attempt.config_snapshot
      : null;
    const storedConfig = storedSnapshot
      ? getTestRuntimeConfig(storedSnapshot)
      : loadedConfig;
    if (
      hasAttemptExpired(attempt.started_at, storedConfig, Date.now())
    ) {
      const finalized = await finalizeAttempt(attempt, {
        userId: authenticatedUserId,
        testId: loadedTestId,
        questions: loadedQuestions,
        fallbackConfig: loadedConfig,
        expiredOnly: true,
        examSlug,
        mockIdentifier:
          typeof loaded.test.slug === "string" && loaded.test.slug
            ? loaded.test.slug
            : mockId,
        testTitle:
          typeof loaded.test.title === "string"
            ? loaded.test.title
            : "Mock test",
      });
      if ("error" in finalized) {
        return NextResponse.json(
          { error: finalized.error },
          { status: finalized.status },
        );
      }
      return NextResponse.json({
        ...finalized,
        finalized: true,
      });
    }

    const prepared = await attachAttemptConfiguration(attempt);
    if (prepared.error || !prepared.attempt) {
      return NextResponse.json(
        { error: prepared.error ?? "Unable to load this attempt." },
        { status: prepared.status },
      );
    }

    const attemptSnapshot = isRecord(prepared.attempt.config_snapshot)
      ? prepared.attempt.config_snapshot
      : null;
    const attemptConfig = attemptSnapshot
      ? getTestRuntimeConfig(attemptSnapshot)
      : loaded.config;
    if (attemptConfig.timingMode !== "sectional") {
      return NextResponse.json(
        { error: "This test does not use timed sections." },
        { status: 409 },
      );
    }
    const timerState = parseSectionTimerState(
      attemptSnapshot?.sectionTimerState,
      attemptConfig,
    );
    if (!timerState) {
      return NextResponse.json(
        { error: "The section timer state is unavailable." },
        { status: 409 },
      );
    }
    if (!attemptConfig.sections.some((section) => section.name === sectionName)) {
      return NextResponse.json(
        { error: "The requested section is not part of this test." },
        { status: 400 },
      );
    }
    if (sectionName === timerState.activeSection) {
      return NextResponse.json({
        attempt: prepared.attempt,
        sectionTimerState: timerState,
      });
    }

    const now = Date.now();
    const transition = validateSectionTransition(
      attemptConfig,
      timerState,
      sectionName,
      now,
    );
    if (!transition.allowed) {
      return NextResponse.json(
        {
          error: attemptConfig.sectionOrderSequential
            ? "Sections can only advance to the next section after the current timer expires."
            : "Section navigation is disabled for this test.",
        },
        { status: 409 },
      );
    }
    const currentRemaining = transition.currentRemaining;

    const nextTimerState = {
      activeSection: sectionName,
      remaining: {
        ...timerState.remaining,
        [timerState.activeSection]: currentRemaining,
      },
      startedAt: now,
      visited: [...new Set([...timerState.visited, sectionName])],
    };
    const configSnapshot = {
      ...attemptConfig,
      ...(attemptSnapshot ?? {}),
      sectionTimerState: nextTimerState,
    };
    const { data: updatedAttempt, error: updateError } = await supabaseAdmin
      .from("test_attempts")
      .update({ config_snapshot: configSnapshot })
      .eq("id", attempt.id)
      .eq("user_id", user.id)
      .eq("test_id", loaded.test.id)
      .eq("submission_key", submissionKey)
      .eq("status", "in_progress")
      .select("id, submission_key, started_at, status, config_snapshot")
      .maybeSingle();

    if (updateError) {
      console.error("Failed to save section timer state:", updateError);
      return NextResponse.json(
        { error: "Unable to save the section change." },
        { status: 500 },
      );
    }
    if (!updatedAttempt) {
      return NextResponse.json(
        { error: "Attempt is no longer in progress." },
        { status: 409 },
      );
    }
    return NextResponse.json({
      attempt: updatedAttempt,
      sectionTimerState: nextTimerState,
    });
  }

  if (!submissionKey || !isAnswerMap(payload.answers)) {
    return NextResponse.json({ error: "Submission is missing valid attempt data." }, { status: 400 });
  }

  const { data: existing, error: existingError } = await supabaseAdmin
    .from("test_attempts")
    .select("id, submission_key, status, started_at, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot")
    .eq("user_id", user.id)
    .eq("test_id", loaded.test.id)
    .eq("submission_key", submissionKey)
    .maybeSingle();

  if (existingError) {
    console.error("Failed to check attempt idempotency:", existingError);
    return NextResponse.json({ error: "Unable to verify this submission." }, { status: 500 });
  }
  if (existing) {
    if (existing.status === "completed") {
      const completedSnapshot =
        existing.config_snapshot &&
        typeof existing.config_snapshot === "object" &&
        !Array.isArray(existing.config_snapshot)
          ? existing.config_snapshot
          : null;
      const completedConfig = completedSnapshot
        ? getTestRuntimeConfig(completedSnapshot)
        : loaded.config;
      const completedDifficultyFilter = parseTopicDifficultyFilter(
        isRecord(completedSnapshot) ? completedSnapshot.topicDifficultyFilter : null,
      );
      const completedQuestions =
        loaded.test.content_category === "topic_wise" &&
        completedDifficultyFilter &&
        completedDifficultyFilter !== "all"
          ? filterQuestionsByTopicDifficulty(
              loaded.questions,
              completedDifficultyFilter,
            )
          : loaded.questions;
      return NextResponse.json({
        attempt: existing,
        scoring: completedConfig.isDescriptiveTest
          ? null
          : scoreTest(
              completedQuestions,
              isAnswerMap(existing.answers) ? existing.answers : {},
              completedConfig,
            ),
        alreadySubmitted: true,
      });
    }

    if (existing.status !== "in_progress") {
      return NextResponse.json({ error: "Attempt is not in progress." }, { status: 409 });
    }
  }

  if (!existing) {
    return NextResponse.json({ error: "In-progress attempt not found." }, { status: 404 });
  }

  const finalized = await finalizeAttempt(existing, {
    userId: authenticatedUserId,
    testId: loadedTestId,
    questions: loadedQuestions,
    fallbackConfig: loadedConfig,
    submittedAnswers: payload.answers,
    examSlug,
    mockIdentifier:
      typeof loaded.test.slug === "string" && loaded.test.slug
        ? loaded.test.slug
        : mockId,
    testTitle:
      typeof loaded.test.title === "string"
        ? loaded.test.title
        : "Mock test",
  });
  if ("error" in finalized) {
    return NextResponse.json(
      { error: finalized.error },
      { status: finalized.status },
    );
  }
  return NextResponse.json(finalized);
}
