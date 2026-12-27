import { NextResponse } from "next/server";
import {
  getTestRuntimeConfig,
  type ExamSlug,
} from "@/lib/exams";
import {
  loadExamBlueprints,
  mapQuestionsToBlueprintSections,
  prepareTestWithBlueprint,
} from "@/lib/exam-blueprints";
import {
  isCorrectQuestionAnswer,
  scoreTest,
  type MockQuestion,
} from "@/lib/mock-tests";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

type RouteContext = {
  params: Promise<{ studentId: string }>;
};

type AttemptRow = {
  id: string | number;
  test_id: number;
  status: string;
  score: number | string | null;
  accuracy: number | string | null;
  correct_count: number | string | null;
  wrong_count: number | string | null;
  unanswered_count: number | string | null;
  time_taken_seconds: number | string | null;
  started_at: string | null;
  submitted_at: string | null;
  created_at: string;
};

type PerformanceAttempt = AttemptRow & {
  answers: unknown;
  config_snapshot: unknown;
};

type MetricAccumulator = {
  sum: number;
  count: number;
  maximum: number | null;
};

type BreakdownAccumulator = {
  id: string;
  name: string;
  attempts: number;
  total: number;
  correct: number;
  incorrect: number;
  skipped: number;
  score: number;
};

const responseHeaders = { "Cache-Control": "private, no-store" };
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PERFORMANCE_ATTEMPT_LIMIT = 200;
const PAGE_SIZE = 500;

const activityFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function getActivityDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = activityFormatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  return year && month && day ? `${year}-${month}-${day}` : null;
}

function getAnswerMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] =>
        entry[0].length > 0 && typeof entry[1] === "string",
    ),
  );
}

function createMetric(): MetricAccumulator {
  return { sum: 0, count: 0, maximum: null };
}

function addMetric(metric: MetricAccumulator, value: unknown) {
  const number = getNumber(value);
  if (number === null) return;
  metric.sum += number;
  metric.count += 1;
  metric.maximum =
    metric.maximum === null ? number : Math.max(metric.maximum, number);
}

function metricValue(metric: MetricAccumulator) {
  return metric.count > 0 ? metric.sum / metric.count : null;
}

function metricTotal(metric: MetricAccumulator) {
  return metric.count > 0 ? metric.sum : null;
}

function getStreakSummary(dateCounts: Map<string, number>) {
  const dates = [...dateCounts.keys()].sort().reverse();
  if (dates.length === 0) {
    return { current: 0, longest: 0, recentActivity: [] };
  }

  const today = getActivityDate(new Date().toISOString());
  const toDayNumber = (value: string) =>
    Math.floor(Date.parse(`${value}T00:00:00Z`) / 86_400_000);
  const todayNumber = today ? toDayNumber(today) : 0;
  let current = 0;
  let longest = 0;
  let previous: number | null = null;
  let run = 0;

  for (const date of dates) {
    const day = toDayNumber(date);
    if (previous === null || previous - day > 1) run = 1;
    else run += 1;
    longest = Math.max(longest, run);
    previous = day;
  }

  const latestActivityOffset = dates[0]
    ? todayNumber - toDayNumber(dates[0])
    : null;
  if (
    latestActivityOffset !== null &&
    latestActivityOffset >= 0 &&
    latestActivityOffset <= 1
  ) {
    current = 1;
    for (let index = 1; index < dates.length; index += 1) {
      if (toDayNumber(dates[index - 1]) - toDayNumber(dates[index]) !== 1) {
        break;
      }
      current += 1;
    }
  }

  const recentActivity = Array.from({ length: 14 }, (_, index) => {
    const date = new Date((todayNumber - 13 + index) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    return { date, attempts: dateCounts.get(date) ?? 0 };
  });

  return { current, longest, recentActivity };
}

function createBreakdown(
  map: Map<string, BreakdownAccumulator>,
  id: string,
  name: string,
) {
  const existing = map.get(id);
  if (existing) return existing;
  const created: BreakdownAccumulator = {
    id,
    name,
    attempts: 0,
    total: 0,
    correct: 0,
    incorrect: 0,
    skipped: 0,
    score: 0,
  };
  map.set(id, created);
  return created;
}

function toBreakdownRows(map: Map<string, BreakdownAccumulator>) {
  return [...map.values()]
    .map((item) => ({
      ...item,
      accuracy:
        item.correct + item.incorrect > 0
          ? (item.correct / (item.correct + item.incorrect)) * 100
          : null,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

async function loadQuestionsForTests(testIds: number[]) {
  const questions: Array<MockQuestion & { test_id: number }> = [];
  for (let index = 0; index < testIds.length; index += 25) {
    const testIdChunk = testIds.slice(index, index + 25);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseAdmin
        .from("questions")
        .select("*")
        .in("test_id", testIdChunk)
        .order("test_id", { ascending: true })
        .order("question_number", { ascending: true })
        .range(from, from + 999);
      if (error) throw error;
      questions.push(
        ...((data ?? []) as Array<MockQuestion & { test_id: number }>),
      );
      if (!data || data.length < 1000) break;
    }
  }
  return questions;
}

async function loadQuestionTopicMappings(questionIds: number[]) {
  const mappings: Array<{ question_id: number; topic_id: number }> = [];
  for (let index = 0; index < questionIds.length; index += 500) {
    const questionChunk = questionIds.slice(index, index + 500);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseAdmin
        .from("question_topic_mappings")
        .select("question_id, topic_id")
        .in("question_id", questionChunk)
        .range(from, from + 999);
      if (error) throw error;
      mappings.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
  }
  return mappings;
}

async function loadPerformance(
  studentId: string,
  completedTests: number,
) {
  const { data: attempts, count, error: attemptsError } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id, test_id, status, score, accuracy, correct_count, wrong_count, unanswered_count, time_taken_seconds, started_at, submitted_at, created_at, answers, config_snapshot",
      { count: "exact" },
    )
    .eq("user_id", studentId)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(PERFORMANCE_ATTEMPT_LIMIT);

  if (attemptsError) throw attemptsError;
  const performanceAttempts = (attempts ?? []) as PerformanceAttempt[];
  const testIds = [...new Set(performanceAttempts.map((attempt) => Number(attempt.test_id)))];
  if (testIds.length === 0) {
    return {
      sampleSize: 0,
      completedTests,
      limited: false,
      sections: [],
      subjects: [],
      topics: [],
      trends: [],
    };
  }

  const { data: tests, error: testsError } = await supabaseAdmin
    .from("tests")
    .select("*")
    .in("id", testIds);
  if (testsError) throw testsError;
  const testRows = tests ?? [];
  const testById = new Map<number, Record<string, unknown>>(
    testRows.map((test) => [Number(test.id), test as Record<string, unknown>]),
  );
  const examIds = [
    ...new Set(
      testRows
        .map((test) => getNumber(test.exam_id))
        .filter((id): id is number => id !== null),
    ),
  ];
  const { data: exams, error: examsError } = examIds.length
    ? await supabaseAdmin
        .from("exams")
        .select("id, name, slug")
        .in("id", examIds)
    : { data: [], error: null };
  if (examsError) throw examsError;
  const examById = new Map(
    (exams ?? []).map((exam) => [Number(exam.id), exam]),
  );

  const questions = await loadQuestionsForTests(testIds);
  const questionIds = [
    ...new Set(
      questions
        .map((question) => getNumber(question.id))
        .filter((id): id is number => id !== null),
    ),
  ];
  const [mappings, topicResult, subjectResult] = await Promise.all([
    questionIds.length
      ? loadQuestionTopicMappings(questionIds)
      : Promise.resolve([]),
    examIds.length
      ? supabaseAdmin
          .from("exam_topics")
          .select("id, exam_id, subject_id, name")
          .in("exam_id", examIds)
      : Promise.resolve({ data: [], error: null }),
    examIds.length
      ? supabaseAdmin
          .from("exam_subjects")
          .select("id, exam_id, name")
          .in("exam_id", examIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (topicResult.error) throw topicResult.error;
  if (subjectResult.error) throw subjectResult.error;

  const topicById = new Map(
    (topicResult.data ?? []).map((topic) => [Number(topic.id), topic]),
  );
  const subjectById = new Map(
    (subjectResult.data ?? []).map((subject) => [Number(subject.id), subject]),
  );
  const topicIdsByQuestion = new Map<number, number[]>();
  for (const mapping of mappings) {
    const questionId = Number(mapping.question_id);
    const topicId = Number(mapping.topic_id);
    if (!topicIdsByQuestion.has(questionId)) {
      topicIdsByQuestion.set(questionId, []);
    }
    topicIdsByQuestion.get(questionId)?.push(topicId);
  }
  const questionsByTest = new Map<number, Array<MockQuestion & { test_id: number }>>();
  for (const question of questions) {
    const testId = Number(question.test_id);
    if (!questionsByTest.has(testId)) questionsByTest.set(testId, []);
    questionsByTest.get(testId)?.push(question);
  }

  const sectionTotals = new Map<string, BreakdownAccumulator>();
  const subjectTotals = new Map<string, BreakdownAccumulator>();
  const topicTotals = new Map<string, BreakdownAccumulator>();
  const blueprintsByExam = new Map<number, Awaited<ReturnType<typeof loadExamBlueprints>>>();

  for (const attempt of performanceAttempts) {
    const test = testById.get(Number(attempt.test_id));
    if (!test) continue;
    const examId = getNumber(test.exam_id);
    const exam = examId === null ? null : examById.get(examId) ?? null;
    const rawQuestions = questionsByTest.get(Number(attempt.test_id)) ?? [];
    let blueprint = null;
    let preparedTest = test;
    if (examId !== null) {
      let blueprintResult = blueprintsByExam.get(examId);
      if (!blueprintResult) {
        blueprintResult = await loadExamBlueprints(examId);
        blueprintsByExam.set(examId, blueprintResult);
      }
      if (blueprintResult.error || !blueprintResult.blueprints) {
        throw new Error(
          blueprintResult.error ?? "Unable to load exam blueprint.",
        );
      }
      const prepared = prepareTestWithBlueprint(
        test,
        blueprintResult.blueprints,
        typeof exam?.slug === "string" ? (exam.slug as ExamSlug) : undefined,
      );
      blueprint = prepared.blueprint;
      preparedTest = prepared.test;
    }

    const mappedQuestions = mapQuestionsToBlueprintSections(
      rawQuestions,
      blueprint,
    );
    const savedConfig = isRecord(attempt.config_snapshot)
      ? getTestRuntimeConfig(attempt.config_snapshot)
      : getTestRuntimeConfig(preparedTest);
    const answers = getAnswerMap(attempt.answers);
    const result = scoreTest(mappedQuestions, answers, savedConfig);
    for (const section of result.sections) {
      if (section.responseType === "descriptive") continue;
      const key = `${examId ?? "unknown"}:${section.name}`;
      const total = createBreakdown(
        sectionTotals,
        key,
        exam?.name ? `${exam.name} · ${section.name}` : section.name,
      );
      total.attempts += 1;
      total.total += section.total;
      total.correct += section.correct;
      total.incorrect += section.wrong;
      total.skipped += section.unanswered;
      total.score += section.score;
    }

    if (savedConfig.isDescriptiveTest) continue;
    for (const question of mappedQuestions) {
      const responseType =
        typeof question.response_type === "string"
          ? question.response_type
          : "";
      if (/\b(descriptive|written|text|essay|letter|precis)\b/i.test(responseType)) {
        continue;
      }
      const answer =
        answers[String(question.id)] ??
        answers[String(question.question_number)];
      const hasCorrectAnswer = typeof question.correct_option === "string";
      if (answer && !hasCorrectAnswer) continue;
      const isCorrect = answer
        ? isCorrectQuestionAnswer(question, answer)
        : false;
      const questionId = Number(question.id);
      const linkedTopicIds = [
        ...new Set(topicIdsByQuestion.get(questionId) ?? []),
      ];
      const linkedSubjectIds = new Set<number>();
      for (const topicId of linkedTopicIds) {
        const topic = topicById.get(topicId);
        if (!topic || Number(topic.exam_id) !== examId) continue;
        const topicKey = `${examId ?? "unknown"}:${topicId}`;
        const topicAggregate = createBreakdown(
          topicTotals,
          topicKey,
          exam?.name ? `${exam.name} · ${topic.name}` : topic.name,
        );
        topicAggregate.attempts += 1;
        topicAggregate.total += 1;
        if (!answer) topicAggregate.skipped += 1;
        else if (isCorrect) topicAggregate.correct += 1;
        else topicAggregate.incorrect += 1;

        const subjectId = Number(topic.subject_id);
        const subject = subjectById.get(subjectId);
        if (subject && Number(subject.exam_id) === examId) {
          linkedSubjectIds.add(subjectId);
        }
      }
      for (const subjectId of linkedSubjectIds) {
        const subject = subjectById.get(subjectId);
        if (!subject) continue;
        const subjectKey = `${examId ?? "unknown"}:${subjectId}`;
        const subjectAggregate = createBreakdown(
          subjectTotals,
          subjectKey,
          exam?.name ? `${exam.name} · ${subject.name}` : subject.name,
        );
        subjectAggregate.attempts += 1;
        subjectAggregate.total += 1;
        if (!answer) subjectAggregate.skipped += 1;
        else if (isCorrect) subjectAggregate.correct += 1;
        else subjectAggregate.incorrect += 1;
      }
    }
  }

  const testNameById = new Map(
    testRows.map((test) => [Number(test.id), String(test.title ?? "Test")]),
  );
  const trends = performanceAttempts
    .slice(0, 12)
    .map((attempt) => ({
      attemptId: String(attempt.id),
      testName: testNameById.get(Number(attempt.test_id)) ?? "Test details unavailable",
      completedAt: attempt.submitted_at ?? attempt.created_at,
      score: getNumber(attempt.score),
      accuracy: getNumber(attempt.accuracy),
    }));

  return {
    sampleSize: performanceAttempts.length,
    completedTests: count ?? completedTests,
    limited: (count ?? completedTests) > performanceAttempts.length,
    sections: toBreakdownRows(sectionTotals),
    subjects: toBreakdownRows(subjectTotals),
    topics: toBreakdownRows(topicTotals),
    trends,
  };
}

export async function GET(_request: Request, { params }: RouteContext) {
  const [studentPermission, resultsPermission, answersPermission] =
    await Promise.all([
      requireAdminPermission("students.view"),
      requireAdminPermission("results.view"),
      requireAdminPermission("answers.review"),
    ]);
  const denied = !studentPermission.authorized
    ? studentPermission
    : !resultsPermission.authorized
      ? resultsPermission
      : !answersPermission.authorized
        ? answersPermission
        : null;
  if (denied && !denied.authorized) {
    return NextResponse.json(
      { error: denied.error },
      { status: denied.status, headers: responseHeaders },
    );
  }
  if (!studentPermission.authorized) {
    return NextResponse.json(
      { error: studentPermission.error },
      { status: studentPermission.status, headers: responseHeaders },
    );
  }

  const { studentId } = await params;
  if (!uuidPattern.test(studentId)) {
    return NextResponse.json(
      { error: "Student not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  try {
    const [profileResult, authResult] = await Promise.all([
      supabaseAdmin
        .from("profiles")
        .select("id, full_name, username, avatar_url, created_at, updated_at")
        .eq("id", studentId)
        .maybeSingle(),
      supabaseAdmin.auth.admin.getUserById(studentId),
    ]);

    if (profileResult.error || authResult.error) {
      const error = profileResult.error ?? authResult.error;
      console.error("Student 360 identity lookup failed.", {
        code: error?.code ?? "unknown",
      });
      return NextResponse.json(
        { error: "Unable to load this student profile." },
        { status: 500, headers: responseHeaders },
      );
    }

    const profile = profileResult.data;
    const authUser = authResult.data.user;
    if (!profile && !authUser) {
      return NextResponse.json(
        { error: "Student not found." },
        { status: 404, headers: responseHeaders },
      );
    }

    const metrics = {
      score: createMetric(),
      accuracy: createMetric(),
      correct: createMetric(),
      incorrect: createMetric(),
      skipped: createMetric(),
      timeTaken: createMetric(),
    };
    const dateCounts = new Map<string, number>();
    const recentRows: AttemptRow[] = [];
    let totalAttempts = 0;
    let completedTests = 0;
    let lastActivityAt: string | null = null;

    for (let from = 0; ; from += PAGE_SIZE) {
      const { data: page, error } = await supabaseAdmin
        .from("test_attempts")
        .select(
          "id, test_id, status, score, accuracy, correct_count, wrong_count, unanswered_count, time_taken_seconds, started_at, submitted_at, created_at",
        )
        .eq("user_id", studentId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, from + PAGE_SIZE - 1);
      if (error) {
        console.error("Student 360 attempt summary query failed.", {
          code: error.code,
        });
        return NextResponse.json(
          { error: "Unable to load student performance history." },
          { status: 500, headers: responseHeaders },
        );
      }
      const rows = (page ?? []) as AttemptRow[];
      totalAttempts += rows.length;
      for (const attempt of rows) {
        if (recentRows.length < 10) recentRows.push(attempt);
        if (attempt.status === "completed") {
          completedTests += 1;
          addMetric(metrics.score, attempt.score);
          const accuracy = getNumber(attempt.accuracy);
          if (accuracy !== null && accuracy >= 0 && accuracy <= 100) {
            addMetric(metrics.accuracy, accuracy);
          }
          addMetric(metrics.correct, attempt.correct_count);
          addMetric(metrics.incorrect, attempt.wrong_count);
          addMetric(metrics.skipped, attempt.unanswered_count);
          addMetric(metrics.timeTaken, attempt.time_taken_seconds);
        }
        const activityTimestamp =
          attempt.status === "completed"
            ? attempt.submitted_at ?? attempt.started_at
            : attempt.started_at ?? attempt.submitted_at;
        if (attempt.status !== "abandoned") {
          const date = getActivityDate(activityTimestamp);
          if (date) dateCounts.set(date, (dateCounts.get(date) ?? 0) + 1);
        }
        if (!lastActivityAt && activityTimestamp) {
          lastActivityAt = activityTimestamp;
        }
      }
      if (rows.length < PAGE_SIZE) break;
    }

    const [
      selectedExamsResult,
      preferencesResult,
      savedQuestionsResult,
      descriptiveSubmissionsResult,
    ] = await Promise.all([
      supabaseAdmin
        .from("user_exam_selections")
        .select("exam_id, created_at")
        .eq("user_id", studentId)
        .order("created_at", { ascending: true }),
      supabaseAdmin
        .from("user_preferences")
        .select("primary_exam_id")
        .eq("user_id", studentId)
        .maybeSingle(),
      supabaseAdmin.rpc("get_admin_student_saved_questions_count", {
        p_actor_id: studentPermission.userId,
        p_student_id: studentId,
      }),
      supabaseAdmin.rpc("get_admin_student_descriptive_submissions", {
        p_actor_id: studentPermission.userId,
        p_student_id: studentId,
        p_attempt_id: null,
        p_limit: 25,
      }),
    ]);
    if (selectedExamsResult.error) {
      console.error("Student 360 selected exam query failed.", {
        code: selectedExamsResult.error.code,
      });
    }
    if (preferencesResult.error) {
      console.error("Student 360 primary exam query failed.", {
        code: preferencesResult.error.code,
      });
    }
    if (savedQuestionsResult.error) {
      console.error("Student 360 saved-question count query failed.", {
        code: savedQuestionsResult.error.code,
      });
    }
    const selectedExamRows = selectedExamsResult.data ?? [];
    const selectedExamIds = [
      ...new Set(
        selectedExamRows
          .map((selection) => getNumber(selection.exam_id))
          .filter((id): id is number => id !== null),
      ),
    ];
    const { data: selectedExamDetails, error: selectedExamDetailsError } =
      selectedExamIds.length > 0
        ? await supabaseAdmin
            .from("exams")
            .select("id, name")
            .in("id", selectedExamIds)
        : { data: [], error: null };
    if (selectedExamDetailsError) {
      console.error("Student 360 selected exam metadata query failed.", {
        code: selectedExamDetailsError.code,
      });
    }
    const selectedExamById = new Map(
      (selectedExamDetails ?? []).map((exam) => [
        Number(exam.id),
        exam.name,
      ]),
    );
    const primaryExamId = getNumber(preferencesResult.data?.primary_exam_id);
    const dashboardError = Boolean(
      selectedExamsResult.error ||
        preferencesResult.error ||
        savedQuestionsResult.error ||
        selectedExamDetailsError,
    );

    const recentTestIds = [...new Set(recentRows.map((attempt) => Number(attempt.test_id)))];
    const { data: recentTests, error: recentTestsError } = recentTestIds.length
      ? await supabaseAdmin
          .from("tests")
          .select("id, title, exam_id")
          .in("id", recentTestIds)
      : { data: [], error: null };
    if (recentTestsError) {
      console.error("Student 360 recent test metadata query failed.", {
        code: recentTestsError.code,
      });
      return NextResponse.json(
        { error: "Unable to load recent test details." },
        { status: 500, headers: responseHeaders },
      );
    }
    const recentExamIds = [
      ...new Set(
        (recentTests ?? [])
          .map((test) => Number(test.exam_id))
          .filter(Number.isSafeInteger),
      ),
    ];
    const { data: recentExams, error: recentExamsError } = recentExamIds.length
      ? await supabaseAdmin
          .from("exams")
          .select("id, name")
          .in("id", recentExamIds)
      : { data: [], error: null };
    if (recentExamsError) {
      console.error("Student 360 recent exam metadata query failed.", {
        code: recentExamsError.code,
      });
      return NextResponse.json(
        { error: "Unable to load recent test details." },
        { status: 500, headers: responseHeaders },
      );
    }
    const testById = new Map(
      (recentTests ?? []).map((test) => [Number(test.id), test]),
    );
    const examById = new Map(
      (recentExams ?? []).map((exam) => [Number(exam.id), exam.name]),
    );

    let performance = null;
    let performanceError = false;
    try {
      performance = await loadPerformance(studentId, completedTests);
    } catch (error) {
      performanceError = true;
      console.error("Student 360 performance breakdown failed.", {
        code:
          error && typeof error === "object" && "code" in error
            ? String(error.code)
            : "unknown",
      });
    }

    return NextResponse.json(
      {
        student: {
          id: studentId,
          fullName: profile?.full_name ?? null,
          username: profile?.username ?? null,
          email: authUser?.email ?? null,
          avatarAvailable: Boolean(
            profile?.avatar_url &&
              profile.avatar_url.startsWith(`${studentId}/`),
          ),
          createdAt: profile?.created_at ?? authUser?.created_at ?? null,
          updatedAt: profile?.updated_at ?? null,
          lastSignInAt: authUser?.last_sign_in_at ?? null,
          lastActivityAt,
          bannedUntil: authUser?.banned_until ?? null,
          isBanned: Boolean(
            authUser?.banned_until &&
              Date.parse(authUser.banned_until) > Date.now(),
          ),
        },
        summary: {
          totalAttempts,
          completedTests,
          averageScore: metricValue(metrics.score),
          highestScore: metrics.score.maximum,
          scoreDataAttempts: metrics.score.count,
          averageAccuracy: metricValue(metrics.accuracy),
          accuracyDataAttempts: metrics.accuracy.count,
          correct: metricTotal(metrics.correct),
          correctDataAttempts: metrics.correct.count,
          incorrect: metricTotal(metrics.incorrect),
          incorrectDataAttempts: metrics.incorrect.count,
          skipped: metricTotal(metrics.skipped),
          skippedDataAttempts: metrics.skipped.count,
          totalQuestionsAttempted:
            metrics.correct.count > 0 &&
            metrics.correct.count === metrics.incorrect.count
              ? metrics.correct.sum + metrics.incorrect.sum
              : null,
          timeTakenSeconds: metricTotal(metrics.timeTaken),
          timeDataAttempts: metrics.timeTaken.count,
        },
        progress: getStreakSummary(dateCounts),
        dashboard: {
          selectedExams: selectedExamRows.map((selection) => {
            const examId = Number(selection.exam_id);
            return {
              id: examId,
              name: selectedExamById.get(examId) ?? null,
              selectedAt: selection.created_at,
              isPrimary: primaryExamId === examId,
            };
          }),
          savedQuestionsCount: savedQuestionsResult.error
            ? null
            : Number(savedQuestionsResult.data ?? 0),
          error: dashboardError,
        },
        descriptiveSubmissions: (() => {
          const raw = descriptiveSubmissionsResult.data;
          const payload =
            raw && typeof raw === "object" && !Array.isArray(raw)
              ? (raw as { submissions?: unknown[]; limited?: boolean })
              : null;
          return {
            available: !descriptiveSubmissionsResult.error && Boolean(payload),
            limited: Boolean(payload?.limited),
            items: Array.isArray(payload?.submissions) ? payload.submissions : [],
          };
        })(),
        recentAttempts: recentRows.map((attempt) => {
          const test = testById.get(Number(attempt.test_id));
          return {
            id: String(attempt.id),
            status: attempt.status,
            score: getNumber(attempt.score),
            accuracy: getNumber(attempt.accuracy),
            createdAt: attempt.created_at,
            startedAt: attempt.started_at,
            submittedAt: attempt.submitted_at,
            testName: test?.title ?? null,
            examName:
              test?.exam_id === null || test?.exam_id === undefined
                ? null
                : examById.get(Number(test.exam_id)) ?? null,
          };
        }),
        performance,
        performanceError,
      },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("Student 360 overview failed.", {
      code:
        error && typeof error === "object" && "code" in error
          ? String(error.code)
          : "unknown",
    });
    return NextResponse.json(
      { error: "Unable to load the student overview." },
      { status: 500, headers: responseHeaders },
    );
  }
}
