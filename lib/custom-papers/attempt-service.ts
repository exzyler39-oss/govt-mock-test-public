import "server-only";

import { getAnswerVisibilityMode } from "@/lib/answer-visibility";
import { buildMockTestBootstrap } from "@/lib/mock-test-bootstrap";
import {
  isCorrectQuestionAnswer,
  scoreTest,
  type MockQuestion,
} from "@/lib/mock-tests";
import {
  getSectionTimingIdentities,
  type SectionTimingIdentity,
} from "@/lib/section-timing";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { buildCustomPaperRuntimeConfig } from "@/lib/custom-papers/primary-exam";
import {
  computeCustomPaperAnalytics,
  type AnalyticsQuestionMeta,
} from "@/lib/custom-papers/analytics";
import type { CustomPaperAnalytics } from "@/lib/custom-papers/types";
import type { TestRuntimeConfig } from "@/lib/exams";

export type LoadedCustomPaper = {
  paper: {
    id: string;
    user_id: string;
    primary_exam_id: number;
    primary_exam_slug: string;
    primary_exam_name: string;
    title: string;
    is_saved: boolean;
    builder_mode: string;
    practice_mode: string;
    difficulty_mode: string;
    source_exam_ids: number[];
    subject_ids: number[];
    topic_ids: number[];
    question_count: number;
    max_allowed_questions: number;
    duration_minutes: number;
    duration_mode: string;
    marking_scheme: Record<string, unknown>;
    settings_snapshot: Record<string, unknown>;
    created_at: string;
  };
  testRecord: Record<string, unknown>;
  runtimeConfig: TestRuntimeConfig;
  questions: MockQuestion[];
  analyticsMeta: AnalyticsQuestionMeta[];
  snapshotRows: Array<{
    source_question_id: number;
    source_exam_id: number;
    subject_id: number | null;
    topic_id: number | null;
    section_name: string;
    correct_option: string;
    explanation: string | null;
    marks_per_question: number;
    negative_marks: number;
  }>;
  sectionIdentities: SectionTimingIdentity[];
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export async function loadOwnedCustomPaper(
  paperId: string,
  userId: string,
): Promise<LoadedCustomPaper | null> {
  if (!isValidUuid(paperId)) return null;

  const { data: paperRow, error: paperError } = await supabaseAdmin
    .from("custom_papers")
    .select("*")
    .eq("id", paperId)
    .eq("user_id", userId)
    .maybeSingle();

  if (paperError) {
    throw new Error("Unable to load custom paper.");
  }
  if (!paperRow) return null;

  const { data: qRows, error: qError } = await supabaseAdmin
    .from("custom_paper_questions")
    .select("*")
    .eq("paper_id", paperId)
    .order("position", { ascending: true });

  if (qError) {
    throw new Error("Unable to load custom paper questions.");
  }
  const snapshotRows = qRows ?? [];
  if (snapshotRows.length === 0) return null;

  const examIds = Array.from(
    new Set([
      Number(paperRow.primary_exam_id),
      ...snapshotRows.map((row) => Number(row.source_exam_id)),
    ]),
  );
  const subjectIds = Array.from(
    new Set(
      snapshotRows
        .map((row) => (row.subject_id ? Number(row.subject_id) : null))
        .filter((id): id is number => id !== null),
    ),
  );
  const topicIds = Array.from(
    new Set(
      snapshotRows
        .map((row) => (row.topic_id ? Number(row.topic_id) : null))
        .filter((id): id is number => id !== null),
    ),
  );

  const [examsRes, subjectsRes, topicsRes] = await Promise.all([
    supabaseAdmin.from("exams").select("id, slug, name").in("id", examIds),
    subjectIds.length > 0
      ? supabaseAdmin
          .from("exam_subjects")
          .select("id, name")
          .in("id", subjectIds)
      : Promise.resolve({ data: [], error: null }),
    topicIds.length > 0
      ? supabaseAdmin.from("exam_topics").select("id, name").in("id", topicIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const examMap = new Map<number, { slug: string; name: string }>(
    (examsRes.data ?? []).map((row) => [
      Number(row.id),
      { slug: String(row.slug), name: String(row.name) },
    ]),
  );
  const subjectMap = new Map<number, string>(
    (subjectsRes.data ?? []).map((row) => [Number(row.id), String(row.name)]),
  );
  const topicMap = new Map<number, string>(
    (topicsRes.data ?? []).map((row) => [Number(row.id), String(row.name)]),
  );

  const primaryExamInfo = examMap.get(Number(paperRow.primary_exam_id)) ?? {
    slug:
      typeof paperRow.settings_snapshot?.primary_exam_slug === "string"
        ? paperRow.settings_snapshot.primary_exam_slug
        : "ssc-cgl",
    name:
      typeof paperRow.settings_snapshot?.primary_exam_name === "string"
        ? paperRow.settings_snapshot.primary_exam_name
        : "Custom Exam",
  };

  const marking =
    paperRow.marking_scheme && typeof paperRow.marking_scheme === "object"
      ? (paperRow.marking_scheme as Record<string, unknown>)
      : {};
  const marksPerQuestion = Number(marking.marks_per_question ?? 2) || 2;
  const negativeMarks = Number(marking.negative_marks ?? 0.5) || 0;

  const questions: MockQuestion[] = snapshotRows.map((row) => ({
    id: Number(row.source_question_id),
    question_number: Number(row.position),
    section: String(row.section_name),
    question_text: String(row.question_text),
    passage: typeof row.passage === "string" ? row.passage : null,
    option_a: String(row.option_a),
    option_b: String(row.option_b),
    option_c: String(row.option_c),
    option_d: String(row.option_d),
    correct_option: String(row.correct_option),
    explanation: typeof row.explanation === "string" ? row.explanation : null,
  }));

  const analyticsMeta: AnalyticsQuestionMeta[] = snapshotRows.map((row) => {
    const sourceExamId = Number(row.source_exam_id);
    const subjectId = row.subject_id ? Number(row.subject_id) : null;
    const topicId = row.topic_id ? Number(row.topic_id) : null;
    return {
      sourceQuestionId: Number(row.source_question_id),
      sourceExamId,
      sourceExamName:
        examMap.get(sourceExamId)?.name ?? primaryExamInfo.name,
      subjectId,
      subjectName:
        (subjectId !== null ? subjectMap.get(subjectId) : null) ??
        String(row.section_name),
      topicId,
      topicName:
        (topicId !== null ? topicMap.get(topicId) : null) ??
        "General Topic",
      optionA: String(row.option_a),
      optionB: String(row.option_b),
      optionC: String(row.option_c),
      optionD: String(row.option_d),
      correctOption: String(row.correct_option),
      marksPerQuestion: Number(row.marks_per_question),
      negativeMarks: Number(row.negative_marks),
    };
  });

  const { testRecord, runtimeConfig } = buildCustomPaperRuntimeConfig({
    paperId: String(paperRow.id),
    title: String(paperRow.title),
    primaryExamSlug: primaryExamInfo.slug,
    questionCount: Number(paperRow.question_count),
    durationMinutes: Number(paperRow.duration_minutes),
    marksPerQuestion,
    negativeMarks,
    difficultyMode: String(paperRow.difficulty_mode),
    sections: snapshotRows.map((row) => String(row.section_name)),
  });

  const sectionIdentities = getSectionTimingIdentities(runtimeConfig);

  return {
    paper: {
      id: String(paperRow.id),
      user_id: String(paperRow.user_id),
      primary_exam_id: Number(paperRow.primary_exam_id),
      primary_exam_slug: primaryExamInfo.slug,
      primary_exam_name: primaryExamInfo.name,
      title: String(paperRow.title),
      is_saved: Boolean(paperRow.is_saved),
      builder_mode: String(paperRow.builder_mode),
      practice_mode: String(paperRow.practice_mode),
      difficulty_mode: String(paperRow.difficulty_mode),
      source_exam_ids: (paperRow.source_exam_ids ?? []).map(Number),
      subject_ids: (paperRow.subject_ids ?? []).map(Number),
      topic_ids: (paperRow.topic_ids ?? []).map(Number),
      question_count: Number(paperRow.question_count),
      max_allowed_questions: Number(paperRow.max_allowed_questions),
      duration_minutes: Number(paperRow.duration_minutes),
      duration_mode: String(paperRow.duration_mode),
      marking_scheme: marking,
      settings_snapshot:
        paperRow.settings_snapshot &&
        typeof paperRow.settings_snapshot === "object"
          ? (paperRow.settings_snapshot as Record<string, unknown>)
          : {},
      created_at: String(paperRow.created_at),
    },
    testRecord,
    runtimeConfig,
    questions,
    analyticsMeta,
    snapshotRows: snapshotRows.map((row) => ({
      source_question_id: Number(row.source_question_id),
      source_exam_id: Number(row.source_exam_id),
      subject_id: row.subject_id ? Number(row.subject_id) : null,
      topic_id: row.topic_id ? Number(row.topic_id) : null,
      section_name: String(row.section_name),
      correct_option: String(row.correct_option),
      explanation: typeof row.explanation === "string" ? row.explanation : null,
      marks_per_question: Number(row.marks_per_question),
      negative_marks: Number(row.negative_marks),
    })),
    sectionIdentities,
  };
}

export function buildCustomPaperBootstrap(loaded: LoadedCustomPaper) {
  return buildMockTestBootstrap(
    loaded.testRecord,
    null,
    loaded.runtimeConfig,
    loaded.questions,
  );
}

export async function syncPersistedAttemptHistory(input: {
  userId: string;
  loaded: LoadedCustomPaper;
  existingConfigSnapshot: unknown;
  answers: Record<string, string>;
}): Promise<Record<string, unknown>> {
  const snapshot =
    input.existingConfigSnapshot !== null &&
    typeof input.existingConfigSnapshot === "object" &&
    !Array.isArray(input.existingConfigSnapshot)
      ? ({ ...(input.existingConfigSnapshot as Record<string, unknown>) } as Record<
          string,
          unknown
        >)
      : {};

  const recordedSet = new Set<string>(
    Array.isArray(snapshot.recorded_question_ids)
      ? snapshot.recorded_question_ids.map(String)
      : [],
  );

  const metaByQuestionId = new Map(
    input.loaded.analyticsMeta.map((item) => [item.sourceQuestionId, item]),
  );

  const newlyAnsweredEntries: Array<{
    question_id: number;
    is_correct: boolean;
    exam_id: number;
    subject_id: number | null;
    topic_id: number | null;
  }> = [];

  for (const [questionIdStr, answer] of Object.entries(input.answers)) {
    if (typeof answer !== "string" || answer.trim().length === 0) continue;
    if (recordedSet.has(questionIdStr)) continue;
    const qId = Number(questionIdStr);
    const meta = metaByQuestionId.get(qId);
    if (!meta) continue;
    recordedSet.add(questionIdStr);
    newlyAnsweredEntries.push({
      question_id: qId,
      is_correct: isCorrectQuestionAnswer(
        {
          id: qId,
          question_number: 1,
          section: meta.subjectName,
          question_text: "",
          option_a: meta.optionA ?? null,
          option_b: meta.optionB ?? null,
          option_c: meta.optionC ?? null,
          option_d: meta.optionD ?? null,
          correct_option: meta.correctOption,
        },
        answer,
      ),
      exam_id: meta.sourceExamId,
      subject_id: meta.subjectId,
      topic_id: meta.topicId,
    });
  }

  if (newlyAnsweredEntries.length > 0) {
    const { error: historyError } = await supabaseAdmin.rpc(
      "record_student_question_attempted_batch",
      {
        p_user_id: input.userId,
        p_entries: newlyAnsweredEntries,
      },
    );
    if (historyError) {
      console.error("Failed to record attempted question history:", historyError);
    }
  }

  snapshot.recorded_question_ids = Array.from(recordedSet);
  return snapshot;
}

export async function finalizeCustomPaperAttempt(input: {
  loaded: LoadedCustomPaper;
  attempt: {
    id: string;
    user_id: string;
    submission_key: string;
    started_at: string;
    status: string;
    answers: Record<string, string>;
    config_snapshot?: unknown;
    answer_visibility_mode?: string | null;
  };
  submittedAnswers?: Record<string, string>;
}) {
  const { loaded, attempt } = input;
  const mergedAnswers = {
    ...(attempt.answers ?? {}),
    ...(input.submittedAnswers ?? {}),
  };

  const scoring = scoreTest(
    loaded.questions,
    mergedAnswers,
    loaded.runtimeConfig,
  );
  const analytics: CustomPaperAnalytics = computeCustomPaperAnalytics(
    loaded.analyticsMeta,
    mergedAnswers,
    scoring,
  );

  const nextSnapshot = await syncPersistedAttemptHistory({
    userId: attempt.user_id,
    loaded,
    existingConfigSnapshot: attempt.config_snapshot,
    answers: mergedAnswers,
  });

  const startedAtMs = Date.parse(attempt.started_at);
  const nowIso = new Date().toISOString();
  const maxDurationSeconds = loaded.paper.duration_minutes * 60;
  const rawElapsedSeconds = Number.isFinite(startedAtMs)
    ? Math.max(0, Math.round((Date.now() - startedAtMs) / 1000))
    : maxDurationSeconds;
  const timeTakenSeconds = Math.min(maxDurationSeconds, rawElapsedSeconds);

  const { data: finalized, error: finalizeError } = await supabaseAdmin
    .from("custom_paper_attempts")
    .update({
      status: "completed",
      answers: mergedAnswers,
      config_snapshot: nextSnapshot,
      score: scoring.score,
      correct_count: scoring.correct,
      wrong_count: scoring.wrong,
      unanswered_count: scoring.unanswered,
      accuracy: scoring.accuracy,
      time_taken_seconds: timeTakenSeconds,
      analytics_snapshot: analytics,
      submitted_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", attempt.id)
    .eq("user_id", attempt.user_id)
    .eq("status", "in_progress")
    .select(
      "id, paper_id, submission_key, status, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, submitted_at, answers, config_snapshot, analytics_snapshot, answer_visibility_mode",
    )
    .maybeSingle();

  if (finalizeError) {
    throw new Error("Unable to finalize custom paper submission.");
  }
  if (!finalized) {
    return null;
  }

  return {
    attempt: {
      ...finalized,
      answer_visibility_mode: getAnswerVisibilityMode(
        finalized.answer_visibility_mode,
      ),
    },
    scoring,
    analytics,
  };
}
