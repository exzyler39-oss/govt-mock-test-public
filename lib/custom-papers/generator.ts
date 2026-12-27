import "server-only";

import { isTestPublished } from "@/lib/exams";
import { canUserAccessTest } from "@/lib/test-access";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { fetchQuestionTopicMappings } from "@/lib/topic-wise";
import type { QuestionTopicMappingRow } from "@/lib/topic-wise-mappings";
import {
  resolvePrimaryExamRules,
} from "@/lib/custom-papers/primary-exam";
import {
  selectAutomaticPaperQuestions,
  type CandidateQuestion,
  type StudentHistoryEntry,
  type TopicWeaknessScore,
} from "@/lib/custom-papers/rotation";
import {
  INSUFFICIENT_QUESTIONS_MESSAGE,
  computeQuestionContentHashNode,
  computeRecommendedDurationMinutes,
  normalizeQuestionDifficulty,
  sanitizePaperTitle,
  type BuilderMode,
  type BuilderOptionsPayload,
  type DifficultyMode,
  type DurationMode,
  type PracticeMode,
} from "@/lib/custom-papers/types";

type ExamRow = {
  id: number;
  slug: string;
  name: string;
  is_active: boolean | null;
  display_order: number | null;
};

type SubjectRow = {
  id: number;
  exam_id: number;
  name: string;
  slug: string;
  display_order: number | null;
  is_active: boolean | null;
};

type TopicRow = {
  id: number;
  exam_id: number;
  subject_id: number;
  name: string;
  slug: string;
  display_order: number | null;
  is_active: boolean | null;
};

type QuestionDbRow = {
  id: number;
  test_id: number;
  section: string | null;
  question_text: string;
  passage: string | null;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  correct_option: string | null;
  explanation: string | null;
  difficulty: string | null;
  is_published: boolean | null;
  content_hash: string | null;
};

type TestMetaRow = {
  id: number;
  exam_id: number;
  is_published?: boolean | null;
  publication_status?: string | null;
  status?: string | null;
};

type HistoryDbRow = {
  question_id: number;
  generated_count: number;
  last_generated_at: string | null;
  view_count: number;
  first_viewed_at: string | null;
  last_viewed_at: string | null;
  attempt_count: number;
  correct_count: number;
  incorrect_count: number;
  last_attempted_at: string | null;
  last_answer_status: "correct" | "incorrect" | null;
  last_topic_id: number | null;
};

async function loadTopicHierarchy() {
  const [examsRes, subjectsRes, topicsRes] = await Promise.all([
    supabaseAdmin
      .from("exams")
      .select("id, slug, name, is_active, display_order")
      .eq("is_active", true)
      .order("display_order", { ascending: true })
      .order("id", { ascending: true }),
    supabaseAdmin
      .from("exam_subjects")
      .select("id, exam_id, name, slug, display_order, is_active")
      .eq("is_active", true)
      .order("display_order", { ascending: true })
      .order("id", { ascending: true }),
    supabaseAdmin
      .from("exam_topics")
      .select("id, exam_id, subject_id, name, slug, display_order, is_active")
      .eq("is_active", true)
      .order("display_order", { ascending: true })
      .order("id", { ascending: true }),
  ]);

  if (examsRes.error || subjectsRes.error || topicsRes.error) {
    throw new Error("Unable to load exam subjects and topics.");
  }

  return {
    exams: (examsRes.data ?? []) as ExamRow[],
    subjects: (subjectsRes.data ?? []) as SubjectRow[],
    topics: (topicsRes.data ?? []) as TopicRow[],
  };
}

export async function loadStudentQuestionContext(userId: string): Promise<{
  historyByQuestionId: Map<number, StudentHistoryEntry>;
  bookmarkedQuestionIds: Set<number>;
  recentPaperQuestionIds: Set<number>;
  topicWeaknessByTopicId: Map<number, TopicWeaknessScore>;
  weakTopicIds: number[];
}> {
  const [historyRes, savedRes, recentPapersRes] = await Promise.all([
    supabaseAdmin
      .from("student_question_history")
      .select(
        "question_id, generated_count, last_generated_at, view_count, first_viewed_at, last_viewed_at, attempt_count, correct_count, incorrect_count, last_attempted_at, last_answer_status, last_topic_id",
      )
      .eq("user_id", userId),
    supabaseAdmin
      .from("saved_questions")
      .select("question_id")
      .eq("user_id", userId),
    supabaseAdmin
      .from("custom_papers")
      .select("id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(3),
  ]);

  if (historyRes.error || savedRes.error || recentPapersRes.error) {
    throw new Error("Unable to load student question practice history.");
  }

  const historyByQuestionId = new Map<number, StudentHistoryEntry>();
  const topicAgg = new Map<number, { attempts: number; correct: number; incorrect: number }>();

  for (const row of (historyRes.data ?? []) as HistoryDbRow[]) {
    historyByQuestionId.set(Number(row.question_id), {
      generatedCount: row.generated_count ?? 0,
      lastGeneratedAt: row.last_generated_at ?? null,
      viewCount: row.view_count ?? 0,
      firstViewedAt: row.first_viewed_at ?? null,
      lastViewedAt: row.last_viewed_at ?? null,
      attemptCount: row.attempt_count ?? 0,
      correctCount: row.correct_count ?? 0,
      incorrectCount: row.incorrect_count ?? 0,
      lastAttemptedAt: row.last_attempted_at ?? null,
      lastAnswerStatus: row.last_answer_status ?? null,
    });

    if (row.last_topic_id && (row.attempt_count ?? 0) > 0) {
      const topicId = Number(row.last_topic_id);
      const current = topicAgg.get(topicId) ?? {
        attempts: 0,
        correct: 0,
        incorrect: 0,
      };
      current.attempts += row.attempt_count ?? 0;
      current.correct += row.correct_count ?? 0;
      current.incorrect += row.incorrect_count ?? 0;
      topicAgg.set(topicId, current);
    }
  }

  const topicWeaknessByTopicId = new Map<number, TopicWeaknessScore>();
  const weakTopicIds: number[] = [];
  for (const [topicId, stats] of topicAgg.entries()) {
    const accuracy =
      stats.attempts > 0 ? Math.round((stats.correct / stats.attempts) * 100) : 0;
    topicWeaknessByTopicId.set(topicId, {
      accuracy,
      attemptCount: stats.attempts,
      incorrectCount: stats.incorrect,
    });
    if (accuracy < 65 || stats.incorrect > 0) {
      weakTopicIds.push(topicId);
    }
  }

  const bookmarkedQuestionIds = new Set<number>(
    (savedRes.data ?? []).map((row) => Number(row.question_id)),
  );

  const recentPaperIds = (recentPapersRes.data ?? []).map((row) =>
    String(row.id),
  );
  const recentPaperQuestionIds = new Set<number>();
  if (recentPaperIds.length > 0) {
    const { data: recentQuestions, error: recentQuestionsError } =
      await supabaseAdmin
        .from("custom_paper_questions")
        .select("source_question_id")
        .in("paper_id", recentPaperIds);
    if (recentQuestionsError) {
      throw new Error("Unable to inspect recent custom paper questions.");
    }
    for (const row of recentQuestions ?? []) {
      recentPaperQuestionIds.add(Number(row.source_question_id));
    }
  }

  return {
    historyByQuestionId,
    bookmarkedQuestionIds,
    recentPaperQuestionIds,
    topicWeaknessByTopicId,
    weakTopicIds,
  };
}

export async function loadAccessibleTopicQuestionPool(input: {
  userId: string;
  sourceExamIds: number[];
  subjectIds: number[];
  topicIds: number[];
  questionIds?: number[];
}): Promise<CandidateQuestion[]> {
  const { exams, subjects, topics } = await loadTopicHierarchy();
  const examById = new Map<number, ExamRow>(
    exams.map((exam) => [Number(exam.id), exam]),
  );
  const subjectById = new Map<number, SubjectRow>(
    subjects.map((subject) => [Number(subject.id), subject]),
  );
  const topicById = new Map<number, TopicRow>(
    topics.map((topic) => [Number(topic.id), topic]),
  );

  const allowedExamIds =
    input.sourceExamIds.length > 0
      ? new Set(input.sourceExamIds)
      : new Set(exams.map((exam) => Number(exam.id)));
  const subjectFilter =
    input.subjectIds.length > 0 ? new Set(input.subjectIds) : null;
  const topicFilter =
    input.topicIds.length > 0 ? new Set(input.topicIds) : null;

  const matchingTopicIds: number[] = [];
  for (const topic of topics) {
    if (!allowedExamIds.has(Number(topic.exam_id))) continue;
    if (subjectFilter && !subjectFilter.has(Number(topic.subject_id))) continue;
    if (topicFilter && !topicFilter.has(Number(topic.id))) continue;
    matchingTopicIds.push(Number(topic.id));
  }

  if (matchingTopicIds.length === 0 && !input.questionIds?.length) {
    return [];
  }

  let mappings: QuestionTopicMappingRow[];
  try {
    mappings = await fetchQuestionTopicMappings(
      input.questionIds?.length
        ? { column: "question_id", ids: input.questionIds }
        : { column: "topic_id", ids: matchingTopicIds },
    );
  } catch {
    throw new Error("Unable to load topic question mappings.");
  }

  const topicByQuestionId = new Map<number, number>();
  for (const mapping of mappings) {
    const qId = Number(mapping.question_id);
    const tId = Number(mapping.topic_id);
    const topic = topicById.get(tId);
    if (!topic) continue;
    if (!allowedExamIds.has(Number(topic.exam_id))) continue;
    if (subjectFilter && !subjectFilter.has(Number(topic.subject_id))) continue;
    if (topicFilter && !topicFilter.has(tId)) continue;
    if (!topicByQuestionId.has(qId)) {
      topicByQuestionId.set(qId, tId);
    }
  }

  const candidateQuestionIds = input.questionIds?.length
    ? input.questionIds
    : Array.from(topicByQuestionId.keys());

  if (candidateQuestionIds.length === 0) {
    return [];
  }

  // Batch fetch questions in chunks to avoid URL length limits
  const questionRows: QuestionDbRow[] = [];
  const chunkSize = 500;
  for (let i = 0; i < candidateQuestionIds.length; i += chunkSize) {
    const slice = candidateQuestionIds.slice(i, i + chunkSize);
    const { data, error } = await supabaseAdmin
      .from("questions")
      .select(
        "id, test_id, section, question_text, passage, option_a, option_b, option_c, option_d, correct_option, explanation, difficulty, is_published, content_hash",
      )
      .in("id", slice)
      .eq("is_published", true);
    if (error) {
      throw new Error("Unable to load candidate questions.");
    }
    questionRows.push(...((data ?? []) as QuestionDbRow[]));
  }

  if (questionRows.length === 0) {
    return [];
  }

  const distinctTestIds = Array.from(
    new Set(questionRows.map((row) => Number(row.test_id))),
  );
  const { data: testRows, error: testsError } = await supabaseAdmin
    .from("tests")
    .select("id, exam_id, is_published")
    .in("id", distinctTestIds);
  if (testsError) {
    throw new Error("Unable to verify source test metadata.");
  }

  const publishedTestsById = new Map<number, TestMetaRow>();
  for (const row of (testRows ?? []) as TestMetaRow[]) {
    if (isTestPublished(row)) {
      publishedTestsById.set(Number(row.id), row);
    }
  }

  const accessibleTestIds = new Set<number>();
  await Promise.all(
    Array.from(publishedTestsById.keys()).map(async (testId) => {
      const access = await canUserAccessTest(input.userId, testId);
      if (!("error" in access) && access.allowed) {
        accessibleTestIds.add(testId);
      }
    }),
  );

  const candidates: CandidateQuestion[] = [];
  for (const row of questionRows) {
    const testId = Number(row.test_id);
    if (!accessibleTestIds.has(testId)) continue;
    const testMeta = publishedTestsById.get(testId);
    if (!testMeta) continue;

    const topicId = topicByQuestionId.get(Number(row.id)) ?? null;
    const topic = topicId !== null ? topicById.get(topicId) ?? null : null;
    const examId = Number(topic?.exam_id ?? testMeta.exam_id);
    if (!allowedExamIds.has(examId)) continue;
    const exam = examById.get(examId);
    if (!exam) continue;
    const subject = topic ? subjectById.get(Number(topic.subject_id)) ?? null : null;

    if (
      typeof row.option_a !== "string" ||
      typeof row.option_b !== "string" ||
      typeof row.option_c !== "string" ||
      typeof row.option_d !== "string" ||
      typeof row.correct_option !== "string"
    ) {
      continue;
    }

    const sectionName =
      subject?.name ??
      (typeof row.section === "string" && row.section.trim()
        ? row.section.trim()
        : exam.name);

    candidates.push({
      id: Number(row.id),
      testId,
      examId,
      examSlug: String(exam.slug),
      examName: String(exam.name),
      subjectId: subject ? Number(subject.id) : null,
      subjectName: subject ? String(subject.name) : null,
      topicId,
      topicName: topic ? String(topic.name) : null,
      section: sectionName,
      questionText: row.question_text,
      passage: row.passage ?? null,
      optionA: row.option_a,
      optionB: row.option_b,
      optionC: row.option_c,
      optionD: row.option_d,
      correctOption: row.correct_option,
      explanation: row.explanation ?? null,
      difficulty: normalizeQuestionDifficulty(row.difficulty),
      contentHash:
        row.content_hash ??
        computeQuestionContentHashNode({
          questionText: row.question_text,
          optionA: row.option_a,
          optionB: row.option_b,
          optionC: row.option_c,
          optionD: row.option_d,
        }),
    });
  }

  return candidates;
}

export async function getBuilderOptionsForUser(
  userId: string,
  primaryExamSlug: string,
): Promise<BuilderOptionsPayload | null> {
  const primaryExam = await resolvePrimaryExamRules(primaryExamSlug);
  if (!primaryExam) return null;

  const [{ exams, subjects, topics }, studentContext, todayDailyRes] =
    await Promise.all([
      loadTopicHierarchy(),
      loadStudentQuestionContext(userId),
      supabaseAdmin
        .from("student_daily_practice_records")
        .select("paper_id")
        .eq("user_id", userId)
        .eq("exam_id", primaryExam.examId)
        .eq("practice_date", new Date().toISOString().slice(0, 10))
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  const accessiblePool = await loadAccessibleTopicQuestionPool({
    userId,
    sourceExamIds: exams.map((exam) => Number(exam.id)),
    subjectIds: [],
    topicIds: [],
  });
  const activeTopicIds = new Set<number>();
  for (const q of accessiblePool) {
    if (q.topicId !== null) activeTopicIds.add(q.topicId);
  }

  const weakSet = new Set(studentContext.weakTopicIds);
  const topicsBySubject = new Map<number, TopicRow[]>();
  for (const topic of topics) {
    const isPrimaryExamTopic = Number(topic.exam_id) === primaryExam.examId;
    if (!isPrimaryExamTopic && !activeTopicIds.has(Number(topic.id))) continue;
    const list = topicsBySubject.get(Number(topic.subject_id)) ?? [];
    list.push(topic);
    topicsBySubject.set(Number(topic.subject_id), list);
  }

  const subjectsByExam = new Map<number, SubjectRow[]>();
  for (const subject of subjects) {
    const isPrimaryExamSubject = Number(subject.exam_id) === primaryExam.examId;
    const subjectTopics = topicsBySubject.get(Number(subject.id)) ?? [];
    if (!isPrimaryExamSubject && subjectTopics.length === 0) continue;
    const list = subjectsByExam.get(Number(subject.exam_id)) ?? [];
    list.push(subject);
    subjectsByExam.set(Number(subject.exam_id), list);
  }

  const sourceExams = exams
    .filter(
      (exam) =>
        Number(exam.id) === primaryExam.examId ||
        (subjectsByExam.get(Number(exam.id)) ?? []).length > 0,
    )
    .map((exam) => ({
      id: Number(exam.id),
      slug: String(exam.slug),
      name: String(exam.name),
      isPrimary: Number(exam.id) === primaryExam.examId,
      subjects: (subjectsByExam.get(Number(exam.id)) ?? []).map((subject) => ({
        id: Number(subject.id),
        examId: Number(exam.id),
        name: String(subject.name),
        slug: String(subject.slug),
        topics: (topicsBySubject.get(Number(subject.id)) ?? []).map((topic) => ({
          id: Number(topic.id),
          examId: Number(exam.id),
          subjectId: Number(subject.id),
          name: String(topic.name),
          slug: String(topic.slug),
          isWeakTopic: weakSet.has(Number(topic.id)),
          hasQuestions: activeTopicIds.has(Number(topic.id)),
        })),
      })),
    }));

  const hasIncorrectQuestions = Array.from(
    studentContext.historyByQuestionId.values(),
  ).some((entry) => entry.lastAnswerStatus === "incorrect");

  return {
    primaryExam,
    sourceExams,
    capabilities: {
      hasAnyQuestions: accessiblePool.length > 0,
      hasBookmarkedQuestions: studentContext.bookmarkedQuestionIds.size > 0,
      hasIncorrectQuestions,
      weakTopicIds: studentContext.weakTopicIds,
      dailyPracticeCompletedToday: Boolean(todayDailyRes.data?.paper_id),
      todayDailyPaperId: todayDailyRes.data?.paper_id
        ? String(todayDailyRes.data.paper_id)
        : null,
    },
  };
}

export async function generateCustomPaper(input: {
  userId: string;
  primaryExamSlug: string;
  builderMode: BuilderMode;
  title?: unknown;
  isSaved?: boolean;
  sourceExamIds: number[];
  subjectIds: number[];
  topicIds: number[];
  questionCount: number;
  practiceMode: PracticeMode;
  difficultyMode: DifficultyMode;
  durationMode: DurationMode;
  customDurationMinutes?: number | null;
  manualQuestionIds?: number[];
  basedOnPaperId?: string | null;
}): Promise<
  | { ok: true; paperId: string; questionCount: number; durationMinutes: number }
  | { ok: false; status: 400 | 404 | 422 | 500; error: string }
> {
  const primaryExam = await resolvePrimaryExamRules(input.primaryExamSlug);
  if (!primaryExam) {
    return { ok: false, status: 404, error: "Primary exam not found." };
  }

  const maxAllowed = primaryExam.maxAllowedQuestions;
  let requestedCount = Math.round(input.questionCount);
  if (input.builderMode === "manual") {
    requestedCount = input.manualQuestionIds?.length ?? 0;
  }
  if (!Number.isSafeInteger(requestedCount) || requestedCount < 1) {
    return {
      ok: false,
      status: 400,
      error: "Select at least 1 question for your custom paper.",
    };
  }
  if (requestedCount > maxAllowed) {
    return {
      ok: false,
      status: 400,
      error: `${primaryExam.examName} allows at most ${maxAllowed} questions per custom paper.`,
    };
  }

  const effectiveSourceExamIds =
    input.sourceExamIds.length > 0 ? input.sourceExamIds : [primaryExam.examId];

  const [studentContext, candidatePool] = await Promise.all([
    loadStudentQuestionContext(input.userId),
    loadAccessibleTopicQuestionPool({
      userId: input.userId,
      sourceExamIds:
        input.builderMode === "manual" ? [] : effectiveSourceExamIds,
      subjectIds: input.builderMode === "manual" ? [] : input.subjectIds,
      topicIds: input.builderMode === "manual" ? [] : input.topicIds,
      questionIds:
        input.builderMode === "manual" ? input.manualQuestionIds : undefined,
    }),
  ]);

  let selectedQuestions: CandidateQuestion[] = [];
  let effectiveTopicIds = input.topicIds;

  if (input.builderMode === "manual") {
    const candidateMap = new Map<number, CandidateQuestion>(
      candidatePool.map((q) => [q.id, q]),
    );
    const seenHashes = new Set<string>();
    for (const qId of input.manualQuestionIds ?? []) {
      const candidate = candidateMap.get(qId);
      if (!candidate) {
        return { ok: false, status: 400, error: INSUFFICIENT_QUESTIONS_MESSAGE };
      }
      if (seenHashes.has(candidate.contentHash)) continue;
      seenHashes.add(candidate.contentHash);
      selectedQuestions.push(candidate);
    }
    if (selectedQuestions.length < requestedCount) {
      return { ok: false, status: 400, error: INSUFFICIENT_QUESTIONS_MESSAGE };
    }
  } else {
    let scopedPool = candidatePool;
    if (
      input.builderMode === "daily_practice" &&
      studentContext.weakTopicIds.length > 0 &&
      input.topicIds.length === 0
    ) {
      const weakSet = new Set(studentContext.weakTopicIds);
      const weakCandidates = candidatePool.filter(
        (q) => q.topicId !== null && weakSet.has(q.topicId),
      );
      if (weakCandidates.length >= requestedCount) {
        scopedPool = weakCandidates;
        effectiveTopicIds = studentContext.weakTopicIds;
      }
    }

    const selection = selectAutomaticPaperQuestions({
      candidates: scopedPool,
      requestedCount,
      practiceMode: input.practiceMode,
      difficultyMode: input.difficultyMode,
      historyByQuestionId: studentContext.historyByQuestionId,
      bookmarkedQuestionIds: studentContext.bookmarkedQuestionIds,
      recentPaperQuestionIds: studentContext.recentPaperQuestionIds,
      topicWeaknessByTopicId: studentContext.topicWeaknessByTopicId,
      seed: Date.now() & 0xffffffff,
    });

    if (!selection.ok) {
      return { ok: false, status: 422, error: selection.error };
    }
    selectedQuestions = selection.selected;
  }

  const recommendedMinutes = computeRecommendedDurationMinutes(
    selectedQuestions.length,
    maxAllowed,
    primaryExam.fullExamDurationMinutes,
  );
  let durationMinutes = recommendedMinutes;
  if (input.durationMode === "custom") {
    const requestedMinutes = Math.round(input.customDurationMinutes ?? 0);
    if (
      !Number.isSafeInteger(requestedMinutes) ||
      requestedMinutes < 1 ||
      requestedMinutes > 360
    ) {
      return {
        ok: false,
        status: 400,
        error: "Custom duration must be between 1 and 360 minutes.",
      };
    }
    durationMinutes = requestedMinutes;
  }

  const defaultTitle =
    input.builderMode === "daily_practice"
      ? `${primaryExam.examName} Daily Practice (${selectedQuestions.length}Q)`
      : input.builderMode === "manual"
        ? `${primaryExam.examName} Manual Paper (${selectedQuestions.length}Q)`
        : `${primaryExam.examName} Smart Paper (${selectedQuestions.length}Q)`;
  const title = sanitizePaperTitle(input.title, defaultTitle);

  const actualSourceExamIds = Array.from(
    new Set(selectedQuestions.map((q) => q.examId)),
  );
  const actualSubjectIds = Array.from(
    new Set(
      selectedQuestions
        .map((q) => q.subjectId)
        .filter((id): id is number => id !== null),
    ),
  );
  const actualTopicIds = Array.from(
    new Set(
      selectedQuestions
        .map((q) => q.topicId)
        .filter((id): id is number => id !== null),
    ),
  );

  const { data: insertedPaper, error: insertPaperError } = await supabaseAdmin
    .from("custom_papers")
    .insert({
      user_id: input.userId,
      primary_exam_id: primaryExam.examId,
      title,
      is_saved: Boolean(input.isSaved),
      builder_mode: input.builderMode,
      practice_mode: input.practiceMode,
      difficulty_mode: input.difficultyMode,
      source_exam_ids:
        actualSourceExamIds.length > 0
          ? actualSourceExamIds
          : effectiveSourceExamIds,
      subject_ids:
        input.subjectIds.length > 0 ? input.subjectIds : actualSubjectIds,
      topic_ids:
        effectiveTopicIds.length > 0 ? effectiveTopicIds : actualTopicIds,
      question_count: selectedQuestions.length,
      max_allowed_questions: maxAllowed,
      duration_minutes: durationMinutes,
      duration_mode: input.durationMode,
      marking_scheme: {
        blueprint_id: primaryExam.blueprintId,
        stage_name: primaryExam.stageName,
        marks_per_question: primaryExam.marksPerQuestion,
        negative_marks: primaryExam.negativeMarks,
        unanswered_marks: 0,
        timing_mode: primaryExam.timingMode,
        full_exam_duration_minutes: primaryExam.fullExamDurationMinutes,
      },
      settings_snapshot: {
        primary_exam_slug: primaryExam.examSlug,
        primary_exam_name: primaryExam.examName,
        source_exam_ids: effectiveSourceExamIds,
        subject_ids: input.subjectIds,
        topic_ids: effectiveTopicIds,
        practice_mode: input.practiceMode,
        difficulty_mode: input.difficultyMode,
        duration_mode: input.durationMode,
        duration_minutes: durationMinutes,
        based_on_paper_id: input.basedOnPaperId ?? null,
      },
    })
    .select("id")
    .single();

  if (insertPaperError || !insertedPaper) {
    console.error("Failed to create custom paper:", insertPaperError);
    return {
      ok: false,
      status: 500,
      error: "Unable to create your custom paper right now.",
    };
  }

  const paperId = String(insertedPaper.id);
  const snapshotRows = selectedQuestions.map((question, index) => ({
    paper_id: paperId,
    position: index + 1,
    source_question_id: question.id,
    source_exam_id: question.examId,
    subject_id: question.subjectId,
    topic_id: question.topicId,
    section_name: question.section,
    question_text: question.questionText,
    passage: question.passage,
    option_a: question.optionA,
    option_b: question.optionB,
    option_c: question.optionC,
    option_d: question.optionD,
    correct_option: question.correctOption,
    explanation: question.explanation,
    difficulty: question.difficulty,
    marks_per_question: primaryExam.marksPerQuestion,
    negative_marks: primaryExam.negativeMarks,
  }));

  const { error: insertQuestionsError } = await supabaseAdmin
    .from("custom_paper_questions")
    .insert(snapshotRows);

  if (insertQuestionsError) {
    console.error("Failed to save custom paper questions:", insertQuestionsError);
    await supabaseAdmin.from("custom_papers").delete().eq("id", paperId);
    return {
      ok: false,
      status: 500,
      error: "Unable to assemble questions for this custom paper.",
    };
  }

  // Record Generated (never marks Viewed)
  const { error: generatedRpcError } = await supabaseAdmin.rpc(
    "record_student_question_generated",
    {
      p_user_id: input.userId,
      p_question_ids: selectedQuestions.map((q) => q.id),
    },
  );
  if (generatedRpcError) {
    console.error("Failed to record generated history:", generatedRpcError);
  }

  if (input.builderMode === "daily_practice") {
    const { error: dailyError } = await supabaseAdmin
      .from("student_daily_practice_records")
      .insert({
        user_id: input.userId,
        exam_id: primaryExam.examId,
        practice_date: new Date().toISOString().slice(0, 10),
        paper_id: paperId,
        weak_topic_ids: studentContext.weakTopicIds,
      });
    if (dailyError) {
      console.error("Failed to record daily practice entry:", dailyError);
    }
  }

  return {
    ok: true,
    paperId,
    questionCount: selectedQuestions.length,
    durationMinutes,
  };
}
