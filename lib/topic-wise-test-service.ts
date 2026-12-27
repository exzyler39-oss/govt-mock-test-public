import "server-only";

import { NextResponse } from "next/server";
import {
  getAnswerVisibilityMode,
  isAnswerVisibilityMode,
} from "@/lib/answer-visibility";
import {
  getTestRuntimeConfig,
  isExamSlug,
  isTestPublished,
  type TestRuntimeConfig,
} from "@/lib/exams";
import { buildMockTestBootstrap } from "@/lib/mock-test-bootstrap";
import { scoreTest, type MockQuestion } from "@/lib/mock-tests";
import { emitAttemptResultNotification } from "@/lib/notifications";
import {
  getQuestionSectionTimingSections,
  getSectionTimingIdentities,
  getSectionTimingIdentity,
  type SectionTimingRecord,
} from "@/lib/section-timing";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerNowMs } from "@/lib/supabase/clock";
import { createClient } from "@/lib/supabase/server";
import { canUserAccessTest } from "@/lib/test-access";
import {
  fetchQuestionTopicMappings,
  resolveActiveTopic,
  resolveActiveTopicSubject,
  resolveTopicWiseExam,
} from "@/lib/topic-wise";
import {
  computeTopicDifficultyDurationSeconds,
  filterQuestionsByTopicDifficulty,
  getTopicDifficultyLabel,
  parseTopicDifficultyFilter,
  summarizeTopicDifficultyCounts,
  type TopicDifficultyFilter,
  type TopicDifficultySummary,
} from "@/lib/topic-wise-difficulty";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ATTEMPT_CLOCK_SKEW_TOLERANCE_MS = 5_000;
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export type TopicWiseRouteParams = {
  examSlug: string;
  subjectId: string;
  topicId: string;
  difficulty: string;
};

type ResolvedTopicWiseSession = {
  exam: NonNullable<Awaited<ReturnType<typeof resolveTopicWiseExam>>>;
  subject: NonNullable<Awaited<ReturnType<typeof resolveActiveTopicSubject>>>;
  topic: NonNullable<Awaited<ReturnType<typeof resolveActiveTopic>>>;
  difficultyFilter: TopicDifficultyFilter;
  difficultyLabel: string;
  difficultySummary: TopicDifficultySummary;
  primaryTest: Record<string, unknown> & { id: number; slug: string; title: string };
  displayNumber: number | null;
  allQuestions: MockQuestion[];
  filteredQuestions: MockQuestion[];
  configuredTest: Record<string, unknown> & {
    id: number;
    slug: string;
    title: string;
  };
  configuredConfig: TestRuntimeConfig;
  topicSnapshotMetadata: {
    topicId: number;
    subjectId: number;
    topicSlug: string;
    topicName: string;
    topicDifficultyFilter: TopicDifficultyFilter;
    topicDifficultyLabel: string;
  };
};

type SessionLoadResult =
  | { session: ResolvedTopicWiseSession }
  | { response: NextResponse };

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

function isPositiveInteger(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function jsonNoStore(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function buildDifficultyConfiguredSession(options: {
  primaryTest: Record<string, unknown> & { id: number; slug: string; title: string };
  topicName: string;
  subjectId: number;
  topicId: number;
  topicSlug: string;
  difficultyFilter: TopicDifficultyFilter;
  hasDifficultyOptions: boolean;
  allQuestionsCount: number;
  filteredQuestions: MockQuestion[];
}) {
  const {
    primaryTest,
    topicName,
    subjectId,
    topicId,
    topicSlug,
    difficultyFilter,
    hasDifficultyOptions,
    allQuestionsCount,
    filteredQuestions,
  } = options;

  const baseConfig = getTestRuntimeConfig(primaryTest);
  const difficultyLabel = getTopicDifficultyLabel(difficultyFilter);
  const baseTotalQuestions = Math.max(
    allQuestionsCount,
    baseConfig.totalQuestions ?? 0,
    1,
  );
  const baseDurationSeconds =
    baseConfig.durationSeconds && baseConfig.durationSeconds > 0
      ? baseConfig.durationSeconds
      : 3600;
  const baseDurationMinutes = Math.max(1, Math.round(baseDurationSeconds / 60));

  const durationSeconds =
    difficultyFilter === "all" && filteredQuestions.length === allQuestionsCount
      ? baseDurationSeconds
      : computeTopicDifficultyDurationSeconds(
          baseDurationMinutes,
          baseTotalQuestions,
          filteredQuestions.length,
        );

  const marksPerCorrect = baseConfig.scorePerCorrect ?? 2;
  const totalMarks = Number(
    (filteredQuestions.length * marksPerCorrect).toFixed(2),
  );
  const distinctSections = Array.from(
    new Set(
      filteredQuestions
        .map((question) =>
          typeof question.section === "string" ? question.section.trim() : "",
        )
        .filter((name) => name.length > 0),
    ),
  );

  const configuredTitle = hasDifficultyOptions
    ? `${topicName} (${difficultyLabel})`
    : topicName;

  const configuredTest: Record<string, unknown> & {
    id: number;
    slug: string;
    title: string;
  } = {
    ...primaryTest,
    title: configuredTitle,
    duration_seconds: durationSeconds,
    duration_minutes: Math.max(1, Math.round(durationSeconds / 60)),
    total_questions: filteredQuestions.length,
    total_marks: totalMarks,
    sections: [],
    section_names: distinctSections,
    section_count: distinctSections.length > 0 ? distinctSections.length : null,
    timing_mode: "overall",
  };

  const configuredConfig: TestRuntimeConfig = {
    ...baseConfig,
    blueprintId: null,
    totalQuestions: filteredQuestions.length,
    durationSeconds,
    totalMarks,
    sections: [],
    sectionNames: distinctSections,
    sectionCount: distinctSections.length > 0 ? distinctSections.length : null,
    sectionTimingSections: [],
    timingMode: "overall",
    sectionOrderSequential: false,
    allowSectionNavigation: true,
    qualifyingOnly: false,
    isSkillTest: false,
    isDescriptiveTest: false,
    hasDescriptiveComponent: false,
    configurationVerified: true,
  };
  configuredConfig.sectionTimingSections = getQuestionSectionTimingSections(
    configuredConfig,
    filteredQuestions,
  );

  return {
    difficultyLabel,
    configuredTest,
    configuredConfig,
    topicSnapshotMetadata: {
      topicId,
      subjectId,
      topicSlug,
      topicName,
      topicDifficultyFilter: difficultyFilter,
      topicDifficultyLabel: difficultyLabel,
    },
  };
}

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

async function resolveTopicWiseSession(
  params: TopicWiseRouteParams,
  userId: string,
  allowUnpublished = false,
): Promise<SessionLoadResult> {
  const {
    examSlug,
    subjectId: rawSubjectId,
    topicId: rawTopicId,
    difficulty,
  } = params;

  if (!isExamSlug(examSlug)) {
    return { response: jsonNoStore({ error: "Exam not found." }, 404) };
  }

  const subjectId = Number(rawSubjectId);
  const topicId = Number(rawTopicId);
  if (!isPositiveInteger(subjectId) || !isPositiveInteger(topicId)) {
    return { response: jsonNoStore({ error: "Topic not found." }, 404) };
  }

  const difficultyFilter = parseTopicDifficultyFilter(difficulty);
  if (!difficultyFilter) {
    return {
      response: jsonNoStore({ error: "Invalid difficulty filter." }, 400),
    };
  }

  const exam = await resolveTopicWiseExam(examSlug);
  if (!exam) {
    return { response: jsonNoStore({ error: "Exam not found." }, 404) };
  }

  const subject = await resolveActiveTopicSubject(exam.id, subjectId);
  if (!subject) {
    return { response: jsonNoStore({ error: "Subject not found." }, 404) };
  }

  const topic = await resolveActiveTopic(exam.id, subject.id, topicId);
  if (!topic) {
    return { response: jsonNoStore({ error: "Topic not found." }, 404) };
  }

  const mappings = await fetchQuestionTopicMappings({
    column: "topic_id",
    ids: [topic.id],
  });
  const mappedQuestionIds = [
    ...new Set(mappings.map((mapping) => Number(mapping.question_id))),
  ].filter(isPositiveInteger);
  if (mappedQuestionIds.length === 0) {
    return {
      response: jsonNoStore(
        { error: "No questions are available for this topic yet." },
        404,
      ),
    };
  }

  const questionRows: MockQuestion[] = [];
  const rawQuestions: Array<Record<string, unknown>> = [];
  for (let i = 0; i < mappedQuestionIds.length; i += 500) {
    const slice = mappedQuestionIds.slice(i, i + 500);
    let { data, error } = await supabaseAdmin
      .from("questions")
      .select("*")
      .in("id", slice)
      .eq("is_published", true);
    if (error?.code === "42703") {
      const legacy = await supabaseAdmin
        .from("questions")
        .select("*")
        .in("id", slice);
      data = legacy.data;
      error = legacy.error;
    }
    if (error) {
      console.error("Failed to load topic-wise mock questions:", error);
      return {
        response: jsonNoStore({ error: "Unable to load topic questions." }, 500),
      };
    }
    for (const row of data ?? []) {
      rawQuestions.push(row as Record<string, unknown>);
    }
  }

  const candidateTestIds = [
    ...new Set(rawQuestions.map((row) => Number(row.test_id))),
  ].filter(isPositiveInteger);
  if (candidateTestIds.length === 0) {
    return {
      response: jsonNoStore(
        { error: "No published mock test found for this topic." },
        404,
      ),
    };
  }

  const { data: testRows, error: testError } = await supabaseAdmin
    .from("tests")
    .select("*")
    .eq("exam_id", exam.id)
    .in("id", candidateTestIds);
  if (testError) {
    console.error("Failed to load topic-wise test configuration:", testError);
    return {
      response: jsonNoStore(
        { error: "Unable to load topic test configuration." },
        500,
      ),
    };
  }

  const eligibleTests = (testRows ?? []).filter(
    (row) => allowUnpublished || isTestPublished(row),
  );
  if (eligibleTests.length === 0) {
    return {
      response: jsonNoStore(
        { error: "No published mock test found for this topic." },
        404,
      ),
    };
  }

  const accessChecks = await Promise.all(
    eligibleTests.map(async (test) => ({
      test,
      access: await canUserAccessTest(userId, Number(test.id)),
    })),
  );
  if (accessChecks.some(({ access }) => "error" in access)) {
    return {
      response: jsonNoStore({ error: "Unable to verify test access." }, 500),
    };
  }

  const accessibleTests = accessChecks
    .filter(({ access }) => !("error" in access) && access.allowed)
    .map(({ test }) => test);
  if (accessibleTests.length === 0) {
    return {
      response: jsonNoStore({ error: "Premium access required." }, 403),
    };
  }

  const primaryTestRow =
    accessibleTests.find((row) => row.content_category === "topic_wise") ??
    accessibleTests[0];
  if (
    !primaryTestRow ||
    typeof primaryTestRow.id !== "number" ||
    typeof primaryTestRow.slug !== "string" ||
    typeof primaryTestRow.title !== "string"
  ) {
    return {
      response: jsonNoStore(
        { error: "Unable to load topic test configuration." },
        500,
      ),
    };
  }

  const accessibleTestIds = new Set(accessibleTests.map((t) => Number(t.id)));
  const accessibleSorted = rawQuestions
    .filter((row) => accessibleTestIds.has(Number(row.test_id)))
    .sort(
      (left, right) =>
        Number(left.question_number) - Number(right.question_number) ||
        Number(left.id) - Number(right.id),
    );
  for (const row of accessibleSorted) {
    questionRows.push(row as unknown as MockQuestion);
  }

  const difficultySummary = summarizeTopicDifficultyCounts(questionRows);
  if (!difficultySummary.hasDifficultyOptions && difficultyFilter !== "all") {
    return {
      response: jsonNoStore(
        { error: "Difficulty selection is not available for this topic." },
        400,
      ),
    };
  }

  const filteredQuestions = filterQuestionsByTopicDifficulty(
    questionRows,
    difficultyFilter,
  );
  if (filteredQuestions.length === 0) {
    return {
      response: jsonNoStore(
        {
          error: `No ${getTopicDifficultyLabel(difficultyFilter)} questions are available for this topic.`,
        },
        404,
      ),
    };
  }

  const displayNumber =
    typeof primaryTestRow.display_order === "number"
      ? primaryTestRow.display_order
      : null;

  const configured = buildDifficultyConfiguredSession({
    primaryTest: primaryTestRow as Record<string, unknown> & {
      id: number;
      slug: string;
      title: string;
    },
    topicName: topic.name,
    subjectId: subject.id,
    topicId: topic.id,
    topicSlug: topic.slug,
    difficultyFilter,
    hasDifficultyOptions: difficultySummary.hasDifficultyOptions,
    allQuestionsCount: questionRows.length,
    filteredQuestions,
  });

  return {
    session: {
      exam,
      subject,
      topic,
      difficultyFilter,
      difficultyLabel: configured.difficultyLabel,
      difficultySummary,
      primaryTest: primaryTestRow as Record<string, unknown> & {
        id: number;
        slug: string;
        title: string;
      },
      displayNumber,
      allQuestions: questionRows,
      filteredQuestions,
      configuredTest: configured.configuredTest,
      configuredConfig: configured.configuredConfig,
      topicSnapshotMetadata: configured.topicSnapshotMetadata,
    },
  };
}

function getFilteredQuestionsForAttemptSnapshot(
  session: ResolvedTopicWiseSession,
  snapshot: Record<string, unknown> | null,
) {
  const snapshotFilter =
    parseTopicDifficultyFilter(snapshot?.topicDifficultyFilter) ??
    session.difficultyFilter;
  if (snapshotFilter === session.difficultyFilter) {
    return {
      difficultyFilter: session.difficultyFilter,
      questions: session.filteredQuestions,
      test: session.configuredTest,
      config: snapshot ? getTestRuntimeConfig(snapshot) : session.configuredConfig,
    };
  }

  const rebuilt = buildDifficultyConfiguredSession({
    primaryTest: session.primaryTest,
    topicName: session.topic.name,
    subjectId: session.subject.id,
    topicId: session.topic.id,
    topicSlug: session.topic.slug,
    difficultyFilter: snapshotFilter,
    hasDifficultyOptions: session.difficultySummary.hasDifficultyOptions,
    allQuestionsCount: session.allQuestions.length,
    filteredQuestions: filterQuestionsByTopicDifficulty(
      session.allQuestions,
      snapshotFilter,
    ),
  });

  return {
    difficultyFilter: snapshotFilter,
    questions: filterQuestionsByTopicDifficulty(
      session.allQuestions,
      snapshotFilter,
    ),
    test: rebuilt.configuredTest,
    config: snapshot ? getTestRuntimeConfig(snapshot) : rebuilt.configuredConfig,
  };
}

async function finalizeTopicWiseAttempt(
  attempt: {
    id: string;
    submission_key: string;
    started_at: string;
    status: string;
    answers: unknown;
    config_snapshot: unknown;
  },
  options: {
    userId: string;
    session: ResolvedTopicWiseSession;
    submittedAnswers?: Record<string, string>;
    expiredOnly?: boolean;
  },
) {
  const now = getSupabaseServerNowMs();
  const startedAt = Date.parse(attempt.started_at);
  const snapshot = isRecord(attempt.config_snapshot)
    ? attempt.config_snapshot
    : null;
  const resolved = getFilteredQuestionsForAttemptSnapshot(
    options.session,
    snapshot,
  );
  const maximumSeconds = resolved.config.durationSeconds ?? 0;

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
  const timeTaken = Math.min(
    Math.floor((now - startedAt) / 1000),
    maximumSeconds,
  );
  const scoring = scoreTest(resolved.questions, answers, resolved.config);
  const submittedAt = new Date(now).toISOString();

  const { data: finalized, error: updateError } = await supabaseAdmin
    .from("test_attempts")
    .update({
      score: scoring.score,
      correct_count: scoring.correct,
      wrong_count: scoring.wrong,
      unanswered_count: scoring.unanswered,
      accuracy: Number(scoring.accuracy.toFixed(2)),
      time_taken_seconds: timeTaken,
      answers,
      config_snapshot: snapshot ?? {
        ...resolved.config,
        ...options.session.topicSnapshotMetadata,
      },
      submitted_at: submittedAt,
      status: "completed",
    })
    .eq("id", attempt.id)
    .eq("user_id", options.userId)
    .eq("test_id", options.session.primaryTest.id)
    .eq("submission_key", attempt.submission_key)
    .eq("status", "in_progress")
    .select(
      "id, submission_key, status, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot",
    )
    .maybeSingle();

  if (updateError) {
    console.error("Failed to finalize topic-wise attempt:", updateError);
    if (
      updateError.code === "P0001" &&
      typeof updateError.message === "string" &&
      updateError.message.includes("Completed attempt counts must equal")
    ) {
      return {
        error:
          "Saving partial difficulty-filtered topic attempts requires applying database migration 20261226000000_topic_wise_difficulty_attempt_validation.sql.",
        status: 503,
      } as const;
    }
    return {
      error: "Unable to save this test attempt.",
      status: 500,
    } as const;
  }

  if (finalized) {
    await emitAttemptResultNotification({
      userId: options.userId,
      attemptId: finalized.id,
      testId: options.session.primaryTest.id,
      testTitle: String(resolved.test.title),
      examSlug: options.session.exam.slug,
      mockIdentifier: options.session.primaryTest.slug,
      score: scoring.score,
      isDescriptive: false,
    });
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
    .eq("test_id", options.session.primaryTest.id)
    .eq("submission_key", attempt.submission_key)
    .eq("status", "completed")
    .maybeSingle();

  if (completedError) {
    return { error: "Unable to verify this submission.", status: 500 } as const;
  }
  if (!completed) {
    return { error: "Attempt is no longer in progress.", status: 409 } as const;
  }

  return {
    attempt: completed,
    scoring: scoreTest(
      resolved.questions,
      isAnswerMap(completed.answers) ? completed.answers : {},
      resolved.config,
    ),
    alreadySubmitted: true,
  } as const;
}

export async function handleTopicWiseBootstrapGet(
  params: TopicWiseRouteParams,
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return jsonNoStore({ error: "Sign in to take this topic test." }, 401);
  }

  const result = await resolveTopicWiseSession(params, user.id);
  if ("response" in result) return result.response;

  const { session } = result;
  const bootstrap = buildMockTestBootstrap(
    session.configuredTest,
    session.displayNumber,
    session.configuredConfig,
    session.filteredQuestions,
  );
  if (!bootstrap) {
    return jsonNoStore(
      { error: "Unable to load topic test configuration." },
      500,
    );
  }

  return jsonNoStore({
    ...bootstrap,
    topicContext: {
      subjectId: session.subject.id,
      subjectName: session.subject.name,
      topicId: session.topic.id,
      topicName: session.topic.name,
      difficulty: session.difficultyFilter,
      difficultyLabel: session.difficultyLabel,
      hasDifficultyOptions: session.difficultySummary.hasDifficultyOptions,
    },
  });
}

export async function handleTopicWiseAttemptGet(
  request: Request,
  params: TopicWiseRouteParams,
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return jsonNoStore({ error: "Sign in to view this result." }, 401);
  }

  const result = await resolveTopicWiseSession(params, user.id, true);
  if ("response" in result) return result.response;
  const { session } = result;

  const submissionKey = new URL(request.url).searchParams.get("submissionKey");
  if (!submissionKey) {
    return jsonNoStore({ error: "Submission key is required." }, 400);
  }

  const { data: attempt, error } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot",
    )
    .eq("user_id", user.id)
    .eq("test_id", session.primaryTest.id)
    .eq("submission_key", submissionKey)
    .eq("status", "completed")
    .maybeSingle();

  if (error) {
    console.error("Failed to load topic-wise result attempt:", error);
    return jsonNoStore({ error: "Unable to load this result." }, 500);
  }
  if (!attempt) {
    const { data: inProgress } = await supabaseAdmin
      .from("test_attempts")
      .select("id")
      .eq("user_id", user.id)
      .eq("test_id", session.primaryTest.id)
      .eq("submission_key", submissionKey)
      .eq("status", "in_progress")
      .maybeSingle();
    if (inProgress) {
      return jsonNoStore(
        { error: "Test submission is still in progress." },
        409,
      );
    }
    return jsonNoStore({ error: "Result not found." }, 404);
  }

  const snapshot = isRecord(attempt.config_snapshot)
    ? attempt.config_snapshot
    : null;
  const resolved = getFilteredQuestionsForAttemptSnapshot(session, snapshot);
  const scoring = {
    ...scoreTest(
      resolved.questions,
      isAnswerMap(attempt.answers) ? attempt.answers : {},
      resolved.config,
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
    const res = await supabaseAdmin
      .from("attempt_section_timings")
      .select("section_key, section_name, active_time_seconds")
      .eq("attempt_id", attempt.id);
    if (res.error) sectionTimingError = true;
    else sectionTimings = res.data ?? [];
  } catch {
    sectionTimingError = true;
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
    const res = await supabaseAdmin
      .from("attempt_question_timings")
      .select(
        "question_id, section_key, section_name, active_time_seconds, visit_count, first_viewed_at, last_viewed_at",
      )
      .eq("attempt_id", attempt.id);
    if (res.error) questionTimingError = true;
    else questionTimings = res.data ?? [];
  } catch {
    questionTimingError = true;
  }

  return jsonNoStore({
    attempt,
    test: {
      ...resolved.test,
      display_number: session.displayNumber,
    },
    questions: resolved.questions,
    testConfig: snapshot,
    scoring,
    sectionTimings: sectionTimingError ? null : sectionTimings ?? [],
    sectionTimingError,
    questionTimings: questionTimingError ? null : questionTimings ?? [],
    questionTimingError,
  });
}

export async function handleTopicWiseAttemptPost(
  request: Request,
  params: TopicWiseRouteParams,
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return jsonNoStore({ error: "Sign in to save a test attempt." }, 401);
  }

  const result = await resolveTopicWiseSession(params, user.id);
  if ("response" in result) return result.response;
  const { session } = result;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid submission payload." }, 400);
  }
  if (!isRecord(body)) {
    return jsonNoStore({ error: "Invalid submission payload." }, 400);
  }

  const submissionKey =
    typeof body.submissionKey === "string" && UUID_PATTERN.test(body.submissionKey)
      ? body.submissionKey
      : null;
  const attemptId =
    typeof body.attemptId === "string" && UUID_PATTERN.test(body.attemptId)
      ? body.attemptId
      : null;

  if (body.action === "abandon") {
    if (!submissionKey || !attemptId) {
      return jsonNoStore(
        { error: "The attempt is missing its identifiers." },
        400,
      );
    }
    const { data: attempt, error: attemptError } = await supabaseAdmin
      .from("test_attempts")
      .select(
        "id, submission_key, status, submitted_at, started_at, answers, config_snapshot",
      )
      .eq("user_id", user.id)
      .eq("test_id", session.primaryTest.id)
      .eq("id", attemptId)
      .eq("submission_key", submissionKey)
      .maybeSingle();
    if (attemptError) {
      return jsonNoStore({ error: "Unable to verify this test attempt." }, 500);
    }
    if (!attempt) {
      return jsonNoStore({ error: "In-progress attempt not found." }, 404);
    }
    if (attempt.status === "completed") {
      return jsonNoStore({ attempt, alreadySubmitted: true });
    }
    if (attempt.status !== "in_progress") {
      return jsonNoStore(
        { error: "This test attempt is not active and cannot be quit." },
        409,
      );
    }

    const { data: abandonedAttempt, error: abandonError } = await supabaseAdmin
      .from("test_attempts")
      .update({ status: "abandoned", abandoned_at: new Date().toISOString() })
      .eq("id", attempt.id)
      .eq("user_id", user.id)
      .eq("test_id", session.primaryTest.id)
      .eq("submission_key", submissionKey)
      .eq("status", "in_progress")
      .select("id, submission_key, status, abandoned_at")
      .maybeSingle();
    if (abandonError) {
      const schemaMissing =
        abandonError.code === "42703" ||
        abandonError.code === "23514" ||
        abandonError.code === "22P02";
      return jsonNoStore(
        {
          error: schemaMissing
            ? "Soft attempt abandonment requires the pending database migration before quitting can be recorded."
            : "Unable to quit this test attempt.",
        },
        schemaMissing ? 503 : 500,
      );
    }
    return jsonNoStore({ abandoned: true, attempt: abandonedAttempt });
  }

  if (body.action === "finalize-expired") {
    if (!submissionKey || !attemptId) {
      return jsonNoStore(
        { error: "The expired attempt is missing its identifiers." },
        400,
      );
    }
    const { data: existing, error: existingError } = await supabaseAdmin
      .from("test_attempts")
      .select(
        "id, submission_key, status, started_at, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot",
      )
      .eq("user_id", user.id)
      .eq("test_id", session.primaryTest.id)
      .eq("id", attemptId)
      .eq("submission_key", submissionKey)
      .maybeSingle();
    if (existingError) {
      return jsonNoStore({ error: "Unable to verify this submission." }, 500);
    }
    if (!existing) {
      return jsonNoStore({ error: "Attempt not found." }, 404);
    }
    if (existing.status === "completed") {
      const snapshot = isRecord(existing.config_snapshot)
        ? existing.config_snapshot
        : null;
      const resolved = getFilteredQuestionsForAttemptSnapshot(session, snapshot);
      return jsonNoStore({
        attempt: existing,
        scoring: scoreTest(
          resolved.questions,
          isAnswerMap(existing.answers) ? existing.answers : {},
          resolved.config,
        ),
        alreadySubmitted: true,
      });
    }
    if (existing.status !== "in_progress") {
      return jsonNoStore({ error: "Attempt is not in progress." }, 409);
    }

    const finalized = await finalizeTopicWiseAttempt(existing, {
      userId: user.id,
      session,
      expiredOnly: true,
    });
    if ("error" in finalized) {
      return jsonNoStore({ error: finalized.error }, finalized.status);
    }
    return jsonNoStore(finalized);
  }

  if (body.action === "start") {
    if (
      body.answerVisibilityMode !== undefined &&
      !isAnswerVisibilityMode(body.answerVisibilityMode)
    ) {
      return jsonNoStore({ error: "Invalid answer mode selection." }, 400);
    }
    const requestedVisibility = getAnswerVisibilityMode(
      body.answerVisibilityMode,
    );

    const bootstrapForCurrent = buildMockTestBootstrap(
      session.configuredTest,
      session.displayNumber,
      session.configuredConfig,
      session.filteredQuestions,
    );
    if (!bootstrapForCurrent) {
      return jsonNoStore(
        { error: "Unable to load topic test configuration." },
        500,
      );
    }

    const configSnapshot = {
      ...session.configuredConfig,
      ...session.topicSnapshotMetadata,
    };

    const resumeOrHandleExisting = async (inProgressAttempt: {
      id: string;
      submission_key: string;
      started_at: string;
      status: string;
      config_snapshot: unknown;
      answers: unknown;
      answer_visibility_mode?: string | null;
    }) => {
      const existingSnapshot = isRecord(inProgressAttempt.config_snapshot)
        ? inProgressAttempt.config_snapshot
        : null;
      const existingFilter =
        parseTopicDifficultyFilter(existingSnapshot?.topicDifficultyFilter) ??
        "all";

      if (existingFilter !== session.difficultyFilter) {
        const savedAnswers = isAnswerMap(inProgressAttempt.answers)
          ? inProgressAttempt.answers
          : {};
        if (Object.keys(savedAnswers).length > 0) {
          return jsonNoStore(
            {
              error: `You already have an in-progress ${getTopicDifficultyLabel(existingFilter)} attempt with saved answers for this topic. Resume or submit it before starting ${session.difficultyLabel}.`,
            },
            409,
          );
        }

        const newStartedAt = new Date().toISOString();
        const newSubmissionKey = crypto.randomUUID();
        const { data: switchedAttempt, error: switchError } = await supabaseAdmin
          .from("test_attempts")
          .update({
            submission_key: newSubmissionKey,
            started_at: newStartedAt,
            answer_visibility_mode: requestedVisibility,
            answers: {},
            config_snapshot: configSnapshot,
          })
          .eq("id", inProgressAttempt.id)
          .eq("user_id", user.id)
          .eq("test_id", session.primaryTest.id)
          .eq("status", "in_progress")
          .select(
            "id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode",
          )
          .single();

        if (switchError || !switchedAttempt) {
          return jsonNoStore({ error: "Unable to start this test." }, 500);
        }

        return jsonNoStore({
          ...bootstrapForCurrent,
          attempt: switchedAttempt,
        });
      }

      const resolved = getFilteredQuestionsForAttemptSnapshot(
        session,
        existingSnapshot,
      );
      if (hasAttemptExpired(inProgressAttempt.started_at, resolved.config, Date.now())) {
        const finalized = await finalizeTopicWiseAttempt(inProgressAttempt, {
          userId: user.id,
          session,
          expiredOnly: true,
        });
        if ("error" in finalized) {
          return jsonNoStore({ error: finalized.error }, finalized.status);
        }
        return jsonNoStore({
          ...finalized,
          alreadySubmitted: true,
        });
      }

      return jsonNoStore({
        ...bootstrapForCurrent,
        attempt: {
          ...inProgressAttempt,
          config_snapshot: existingSnapshot ?? configSnapshot,
        },
        resumed: true,
      });
    };

    const { data: inProgressAttempt, error: inProgressError } = await supabaseAdmin
      .from("test_attempts")
      .select(
        "id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode",
      )
      .eq("user_id", user.id)
      .eq("test_id", session.primaryTest.id)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (inProgressError) {
      return jsonNoStore({ error: "Unable to start this test." }, 500);
    }
    if (inProgressAttempt) {
      return resumeOrHandleExisting(inProgressAttempt);
    }

    const serverStartedAt = new Date().toISOString();
    const serverSubmissionKey = crypto.randomUUID();
    const { data: attempt, error: insertError } = await supabaseAdmin
      .from("test_attempts")
      .insert({
        user_id: user.id,
        test_id: session.primaryTest.id,
        submission_key: serverSubmissionKey,
        started_at: serverStartedAt,
        status: "in_progress",
        answer_visibility_mode: requestedVisibility,
        answers: {},
        config_snapshot: configSnapshot,
        submitted_at: null,
      })
      .select(
        "id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode",
      )
      .single();

    if (insertError) {
      if (insertError.code === "23505") {
        const { data: concurrent } = await supabaseAdmin
          .from("test_attempts")
          .select(
            "id, submission_key, started_at, status, config_snapshot, answers, answer_visibility_mode",
          )
          .eq("user_id", user.id)
          .eq("test_id", session.primaryTest.id)
          .eq("status", "in_progress")
          .order("started_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (concurrent) {
          return resumeOrHandleExisting(concurrent);
        }
      }
      console.error("Failed to start topic-wise test attempt:", insertError);
      return jsonNoStore({ error: "Unable to start this test." }, 500);
    }

    return jsonNoStore({
      ...bootstrapForCurrent,
      attempt,
    });
  }

  if (body.action === "save-draft") {
    if (!submissionKey || !isAnswerMap(body.answers)) {
      return jsonNoStore(
        { error: "Draft answers are missing or invalid." },
        400,
      );
    }
    const { data: attempt, error: attemptError } = await supabaseAdmin
      .from("test_attempts")
      .select("id, started_at, status, config_snapshot")
      .eq("user_id", user.id)
      .eq("test_id", session.primaryTest.id)
      .eq("submission_key", submissionKey)
      .maybeSingle();
    if (attemptError) {
      return jsonNoStore({ error: "Unable to save your answers." }, 500);
    }
    if (!attempt || attempt.status !== "in_progress") {
      return jsonNoStore(
        { error: "This test attempt is no longer in progress." },
        409,
      );
    }

    const snapshot = isRecord(attempt.config_snapshot)
      ? attempt.config_snapshot
      : null;
    const attemptConfig = snapshot
      ? getTestRuntimeConfig(snapshot)
      : session.configuredConfig;
    const startedAt = Date.parse(attempt.started_at);
    const now = getSupabaseServerNowMs();
    const maximumSeconds = attemptConfig.durationSeconds ?? 0;
    if (
      !Number.isFinite(startedAt) ||
      startedAt > now + ATTEMPT_CLOCK_SKEW_TOLERANCE_MS ||
      maximumSeconds <= 0 ||
      now >= startedAt + maximumSeconds * 1000
    ) {
      return jsonNoStore({ error: "The test time limit has expired." }, 409);
    }

    const { error: saveError } = await supabaseAdmin
      .from("test_attempts")
      .update({ answers: body.answers })
      .eq("id", attempt.id)
      .eq("user_id", user.id)
      .eq("test_id", session.primaryTest.id)
      .eq("submission_key", submissionKey)
      .eq("status", "in_progress");

    if (saveError) {
      return jsonNoStore({ error: "Unable to save your answers." }, 500);
    }
    return jsonNoStore({ saved: true });
  }

  if (!submissionKey || !isAnswerMap(body.answers)) {
    return jsonNoStore(
      { error: "Submission is missing valid attempt data." },
      400,
    );
  }

  const { data: existing, error: existingError } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id, submission_key, status, started_at, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot",
    )
    .eq("user_id", user.id)
    .eq("test_id", session.primaryTest.id)
    .eq("submission_key", submissionKey)
    .maybeSingle();

  if (existingError) {
    return jsonNoStore({ error: "Unable to verify this submission." }, 500);
  }
  if (!existing) {
    return jsonNoStore({ error: "In-progress attempt not found." }, 404);
  }
  if (existing.status === "completed") {
    const snapshot = isRecord(existing.config_snapshot)
      ? existing.config_snapshot
      : null;
    const resolved = getFilteredQuestionsForAttemptSnapshot(session, snapshot);
    return jsonNoStore({
      attempt: existing,
      scoring: scoreTest(
        resolved.questions,
        isAnswerMap(existing.answers) ? existing.answers : {},
        resolved.config,
      ),
      alreadySubmitted: true,
    });
  }
  if (existing.status !== "in_progress") {
    return jsonNoStore({ error: "Attempt is not in progress." }, 409);
  }

  const finalized = await finalizeTopicWiseAttempt(existing, {
    userId: user.id,
    session,
    submittedAnswers: body.answers,
  });
  if ("error" in finalized) {
    return jsonNoStore({ error: finalized.error }, finalized.status);
  }
  return jsonNoStore(finalized);
}

export async function handleTopicWiseAttemptActiveGet(
  params: TopicWiseRouteParams,
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return jsonNoStore(
      { error: "Sign in to check for an active attempt." },
      401,
    );
  }

  const result = await resolveTopicWiseSession(params, user.id);
  if ("response" in result) return result.response;
  const { session } = result;

  const { data: attempt, error } = await supabaseAdmin
    .from("test_attempts")
    .select("id, answer_visibility_mode, config_snapshot")
    .eq("user_id", user.id)
    .eq("test_id", session.primaryTest.id)
    .eq("status", "in_progress")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return jsonNoStore(
      { error: "Unable to check for an active test attempt." },
      500,
    );
  }

  const activeFilter =
    attempt && isRecord(attempt.config_snapshot)
      ? parseTopicDifficultyFilter(attempt.config_snapshot.topicDifficultyFilter) ??
        "all"
      : null;

  return jsonNoStore({
    activeAttempt:
      attempt && activeFilter === session.difficultyFilter
        ? {
            id: attempt.id,
            answer_visibility_mode: getAnswerVisibilityMode(
              attempt.answer_visibility_mode,
            ),
          }
        : null,
  });
}

export async function handleTopicWiseAttemptAnswerPost(
  request: Request,
  params: TopicWiseRouteParams,
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return jsonNoStore({ error: "Sign in to reveal answers." }, 401);
  }

  const result = await resolveTopicWiseSession(params, user.id);
  if ("response" in result) return result.response;
  const { session } = result;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid answer request." }, 400);
  }
  if (!isRecord(body)) {
    return jsonNoStore({ error: "Invalid answer request." }, 400);
  }

  const attemptId = body.attemptId;
  const questionId = body.questionId;
  if (
    typeof attemptId !== "string" ||
    !UUID_PATTERN.test(attemptId) ||
    typeof questionId !== "number" ||
    !isPositiveInteger(questionId)
  ) {
    return jsonNoStore({ error: "Invalid answer request." }, 400);
  }

  const matchingQuestion = session.filteredQuestions.find(
    (question) => Number(question.id) === questionId,
  );
  if (!matchingQuestion) {
    return jsonNoStore(
      { error: "Question not found for this topic test attempt." },
      404,
    );
  }

  const { data: attempt, error: attemptError } = await supabaseAdmin
    .from("test_attempts")
    .select("id, test_id, status, answer_visibility_mode")
    .eq("id", attemptId)
    .eq("user_id", user.id)
    .eq("test_id", session.primaryTest.id)
    .maybeSingle();

  if (attemptError) {
    return jsonNoStore({ error: "Unable to verify this test attempt." }, 500);
  }
  if (!attempt) {
    return jsonNoStore({ error: "Test attempt not found." }, 404);
  }
  if (attempt.status !== "in_progress") {
    return jsonNoStore(
      { error: "Answers can only be revealed during an active attempt." },
      409,
    );
  }
  if (getAnswerVisibilityMode(attempt.answer_visibility_mode) !== "learning") {
    return jsonNoStore(
      { error: "Answer reveal is unavailable in Exam Mode." },
      403,
    );
  }

  if (
    typeof matchingQuestion.correct_option !== "string" ||
    matchingQuestion.correct_option.trim().length === 0
  ) {
    return jsonNoStore({ error: "Unable to load this answer." }, 500);
  }

  return jsonNoStore({
    correct_option: matchingQuestion.correct_option,
    explanation:
      typeof matchingQuestion.explanation === "string" &&
      matchingQuestion.explanation.trim().length > 0
        ? matchingQuestion.explanation
        : null,
  });
}

async function loadActiveTopicTimingAttempt(
  params: TopicWiseRouteParams,
  attemptId: string,
  submissionKey: string,
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { response: jsonNoStore({ error: "Sign in to save test timing." }, 401) };
  }

  const sessionResult = await resolveTopicWiseSession(params, user.id);
  if ("response" in sessionResult) return { response: sessionResult.response };
  const { session } = sessionResult;

  const { data: attempt, error: attemptError } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id, test_id, user_id, submission_key, started_at, status, config_snapshot",
    )
    .eq("id", attemptId)
    .eq("user_id", user.id)
    .eq("test_id", session.primaryTest.id)
    .eq("submission_key", submissionKey)
    .maybeSingle();

  if (attemptError) {
    return {
      response: jsonNoStore({ error: "Unable to verify this test attempt." }, 500),
    };
  }
  if (!attempt) {
    return {
      response: jsonNoStore(
        { error: "Test attempt not found.", code: "attempt_inactive" },
        404,
      ),
    };
  }
  if (attempt.status !== "in_progress") {
    return {
      response: jsonNoStore(
        {
          error: "Timing can only be saved during an active attempt.",
          code: "attempt_inactive",
        },
        409,
      ),
    };
  }
  if (!isRecord(attempt.config_snapshot)) {
    return {
      response: jsonNoStore(
        { error: "The attempt's captured section configuration is unavailable." },
        409,
      ),
    };
  }

  const config = getTestRuntimeConfig(attempt.config_snapshot);
  const identities = getSectionTimingIdentities(config);
  if (identities.length === 0) {
    return {
      response: jsonNoStore(
        { error: "The attempt's captured section configuration is invalid." },
        409,
      ),
    };
  }

  return { session, attempt, config, identities, response: null };
}

export async function handleTopicWiseSectionTimingsGet(
  request: Request,
  params: TopicWiseRouteParams,
) {
  const url = new URL(request.url);
  const attemptId = url.searchParams.get("attemptId") ?? "";
  const submissionKey = url.searchParams.get("submissionKey") ?? "";
  if (!UUID_PATTERN.test(attemptId) || !UUID_PATTERN.test(submissionKey)) {
    return jsonNoStore({ error: "The attempt identifiers are invalid." }, 400);
  }

  const context = await loadActiveTopicTimingAttempt(
    params,
    attemptId,
    submissionKey,
  );
  if (context.response) return context.response;

  const [sectionResult, questionResult] = await Promise.all([
    supabaseAdmin
      .from("attempt_section_timings")
      .select(
        "id, attempt_id, section_key, section_name, active_time_seconds, last_active_at",
      )
      .eq("attempt_id", context.attempt.id),
    supabaseAdmin
      .from("attempt_question_timings")
      .select(
        "id, attempt_id, question_id, section_key, section_name, active_time_seconds, visit_count, first_viewed_at, last_viewed_at",
      )
      .eq("attempt_id", context.attempt.id),
  ]);

  if (sectionResult.error || questionResult.error) {
    return jsonNoStore({ error: "Unable to load saved test timing." }, 500);
  }

  const validKeys = new Set(context.identities.map((id) => id.sectionKey));
  const timings = ((sectionResult.data ?? []) as SectionTimingRecord[]).filter(
    (row) => validKeys.has(row.section_key),
  );
  const questionTimings = (questionResult.data ?? []).filter((row) =>
    validKeys.has(String((row as { section_key?: string }).section_key ?? "")),
  );
  return jsonNoStore({ timings, questionTimings });
}

export async function handleTopicWiseSectionTimingsPost(
  request: Request,
  params: TopicWiseRouteParams,
) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid timing checkpoint." }, 400);
  }
  if (!isRecord(body)) {
    return jsonNoStore({ error: "Invalid timing checkpoint." }, 400);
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
    typeof attemptId !== "string" ||
    !UUID_PATTERN.test(attemptId) ||
    typeof submissionKey !== "string" ||
    !UUID_PATTERN.test(submissionKey) ||
    typeof checkpointId !== "string" ||
    !UUID_PATTERN.test(checkpointId) ||
    typeof questionId !== "number" ||
    !isPositiveInteger(questionId) ||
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
    !Number.isFinite(Date.parse(lastViewedAt)) ||
    (activeSeconds === 0 && visitCount === 0) ||
    (visitCount === 0 && firstViewedAt !== null) ||
    (visitCount === 1 && firstViewedAt === null)
  ) {
    return jsonNoStore({ error: "Invalid timing checkpoint." }, 400);
  }

  const checkpointMilliseconds = Date.parse(lastViewedAt);
  const firstViewedMilliseconds =
    firstViewedAt === null ? null : Date.parse(firstViewedAt);
  const now = Date.now();
  if (
    checkpointMilliseconds > now + 30_000 ||
    checkpointMilliseconds < now - 24 * 60 * 60 * 1000
  ) {
    return jsonNoStore(
      { error: "The checkpoint timestamp is outside the valid range." },
      400,
    );
  }

  const context = await loadActiveTopicTimingAttempt(
    params,
    attemptId,
    submissionKey,
  );
  if (context.response) return context.response;

  const identity = context.identities.find(
    (candidate) =>
      candidate.sectionKey === sectionKey &&
      candidate.sectionName === sectionName,
  );
  if (!identity) {
    return jsonNoStore(
      { error: "The section is not part of this attempt." },
      400,
    );
  }

  const activeQuestion = context.session.filteredQuestions.find(
    (question) => Number(question.id) === questionId,
  );
  if (!activeQuestion) {
    return jsonNoStore(
      { error: "The active question is not part of this test." },
      400,
    );
  }

  const questionIdentity = getSectionTimingIdentity(
    context.config,
    typeof activeQuestion.section === "string" ? activeQuestion.section : null,
  );
  if (questionIdentity?.sectionKey !== identity.sectionKey) {
    return jsonNoStore(
      { error: "The active question does not belong to the requested section." },
      400,
    );
  }

  const startedAt = Date.parse(context.attempt.started_at);
  const maximumSeconds = context.config.durationSeconds ?? 0;
  const deadline = startedAt + maximumSeconds * 1000;
  if (
    checkpointMilliseconds < startedAt ||
    checkpointMilliseconds > deadline + 2000 ||
    (firstViewedMilliseconds !== null &&
      (firstViewedMilliseconds < startedAt ||
        firstViewedMilliseconds > checkpointMilliseconds)) ||
    activeSeconds > Math.floor((checkpointMilliseconds - startedAt) / 1000) + 2
  ) {
    return jsonNoStore(
      {
        error: "The timing checkpoint is outside the attempt's valid time range.",
        code: "attempt_inactive",
      },
      409,
    );
  }

  const { data: duplicate, error: saveError } = await supabaseAdmin.rpc(
    "save_attempt_timing_checkpoint",
    {
      p_checkpoint_id: checkpointId,
      p_attempt_id: attemptId,
      p_question_id: questionId,
      p_section_key: sectionKey,
      p_section_name: sectionName,
      p_active_time_seconds: activeSeconds,
      p_visit_count: visitCount,
      p_first_viewed_at: firstViewedAt,
      p_last_viewed_at: lastViewedAt,
    },
  );
  if (saveError) {
    return jsonNoStore({ error: "Unable to save test timing." }, 500);
  }
  if (typeof duplicate !== "boolean") {
    return jsonNoStore({ error: "Unable to verify saved test timing." }, 500);
  }
  return jsonNoStore({ checkpointId, duplicate });
}
