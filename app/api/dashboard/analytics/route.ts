import { NextResponse } from "next/server";
import {
  getExamConfiguration,
  getExamFromTestSlug,
  getTestRuntimeConfig,
  type TestRuntimeConfig,
} from "@/lib/exams";
import {
  mapQuestionsToBlueprintSections,
  loadExamBlueprints,
  prepareTestWithBlueprint,
} from "@/lib/exam-blueprints";
import { scoreTest, type MockQuestion, type SectionScore } from "@/lib/mock-tests";
import {
  getQuestionSectionTimingSections,
  getSectionTimingIdentity,
} from "@/lib/section-timing";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { supabaseAdmin } from "@/lib/supabase/admin";

const HISTORY_LIMIT = 500;
const PAGE_SIZE = 1000;
const DATE_RANGES = ["7d", "30d", "90d", "all"] as const;
type DateRange = (typeof DATE_RANGES)[number];

type AttemptRow = {
  id: string | number;
  test_id: number;
  score: number | null;
  accuracy: number | null;
  correct_count: number | null;
  wrong_count: number | null;
  unanswered_count: number | null;
  time_taken_seconds: number | null;
  started_at: string | null;
  submitted_at: string | null;
  answers: unknown;
  config_snapshot: unknown;
};

type TestRow = Record<string, unknown> & {
  id: number;
  title: string;
  slug: string;
};

type QuestionRow = MockQuestion & { test_id: number };

type AttemptSection = {
  identity: string;
  examId: number | null;
  examName: string;
  sectionKey: string;
  name: string;
  total: number;
  correct: number;
  wrong: number;
  unanswered: number;
  accuracy: number;
  score: number;
  activeTimeSeconds: number | null;
};

type AnalyticsAttempt = {
  id: string;
  testId: number;
  examId: number | null;
  examName: string;
  examSlug: string | null;
  testName: string;
  completedAt: string | null;
  score: number | null;
  accuracy: number | null;
  correct: number;
  wrong: number;
  unanswered: number;
  timeTakenSeconds: number | null;
  sections: AttemptSection[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getPositiveInteger(value: unknown): number | null {
  const parsed = getFiniteNumber(value);
  return parsed !== null && Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : null;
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

function getDateRangeStart(range: DateRange): string | null {
  if (range === "all") return null;
  const days = Number(range.slice(0, -1));
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return start.toISOString();
}

function getConfigurationScope(
  examSlug: string | null,
  examId: number | null,
  testId: number,
  config: TestRuntimeConfig,
): string {
  const configuration = [
    config.blueprintId,
    config.variantCode,
    config.stageCode,
    config.paperCode,
    config.sessionCode,
  ].filter((part): part is string => Boolean(part));
  const sectionConfiguration =
    config.sections.length > 0
      ? config.sections.map((section) => [
          section.slug,
          section.name,
          section.responseType,
          section.questionCount,
          section.durationSeconds,
          section.marksPerQuestion,
          section.negativeMarks,
          section.unansweredMarks,
          section.qualifyingOnly,
          section.qualificationThresholdPercent,
        ])
      : config.sectionTimingSections.map((section) => section.sectionKey);
  const scope =
    configuration.length > 0 || sectionConfiguration.length > 0
      ? JSON.stringify([
          configuration,
          config.timingMode,
          config.durationSeconds,
          sectionConfiguration,
        ])
      : `test-${testId}`;
  const examScope = examId === null ? `test-${testId}` : `exam-${examId}`;
  return `${examScope}|${examSlug ?? "unknown-exam"}|${scope}|${config.selectedBranch ?? ""}`;
}

function getSectionIdentity(
  scope: string,
  sectionKey: string,
): string {
  return `${scope}::${sectionKey}`;
}

function emptyAnalytics(range: DateRange, completedTests: number) {
  return NextResponse.json(
    {
      range,
      summary: {
        completedTests,
        includedAttempts: 0,
        averageScore: null,
        averageAccuracy: null,
        totalCorrect: 0,
        totalWrong: 0,
        totalUnanswered: 0,
        totalWallClockSeconds: 0,
        wallClockAttemptCount: 0,
        averageWallClockSeconds: null,
        totalSectionActiveSeconds: null,
      },
      sections: [],
      attempts: [],
      frequency: [],
      limited: false,
    },
    { headers: profileResponseHeaders },
  );
}

export async function GET(request: Request) {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: "Authentication required." },
      {
        status: authentication.status ?? 401,
        headers: profileResponseHeaders,
      },
    );
  }

  const requestedRange = new URL(request.url).searchParams.get("range") ?? "30d";
  if (!DATE_RANGES.includes(requestedRange as DateRange)) {
    return NextResponse.json(
      { error: "A valid analytics date range is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  const range = requestedRange as DateRange;
  const { user } = authentication;
  const requestedExamIds = new URL(request.url).searchParams.get("examIds");
  let filterExamIds: number[] | null = null;
  if (requestedExamIds !== null) {
    const parsedExamIds = requestedExamIds.split(",").map((value) =>
      getPositiveInteger(value),
    );
    if (
      parsedExamIds.length === 0 ||
      parsedExamIds.some((examId) => examId === null)
    ) {
      return NextResponse.json(
        { error: "A valid exam filter is required." },
        { status: 400, headers: profileResponseHeaders },
      );
    }
    filterExamIds = [...new Set(parsedExamIds as number[])];
  }

  try {
    let filteredTestIds: number[] | null = null;
    if (filterExamIds) {
      filteredTestIds = [];
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data: tests, error: filteredTestsError } = await supabaseAdmin
          .from("tests")
          .select("id")
          .in("exam_id", filterExamIds)
          .order("id", { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (filteredTestsError) {
          console.error("Dashboard analytics exam filter query failed:", filteredTestsError);
          return NextResponse.json(
            { error: "Unable to filter dashboard analytics by exam." },
            { status: 500, headers: profileResponseHeaders },
          );
        }
        filteredTestIds.push(
          ...(tests ?? [])
            .map((test) => getPositiveInteger(test.id))
            .filter((testId): testId is number => testId !== null),
        );
        if (!tests || tests.length < PAGE_SIZE) break;
      }
      if (filteredTestIds.length === 0) return emptyAnalytics(range, 0);
    }

    let attemptsQuery = supabaseAdmin
      .from("test_attempts")
      .select(
        "id, test_id, score, accuracy, correct_count, wrong_count, unanswered_count, time_taken_seconds, started_at, submitted_at, answers, config_snapshot",
        { count: "exact" },
      )
      .eq("user_id", user.id)
      .eq("status", "completed")
      .order("submitted_at", { ascending: false })
      .order("id", { ascending: false })
      .range(0, HISTORY_LIMIT - 1);

    const rangeStart = getDateRangeStart(range);
    if (rangeStart) attemptsQuery = attemptsQuery.gte("submitted_at", rangeStart);
    if (filteredTestIds) {
      attemptsQuery = attemptsQuery.in("test_id", filteredTestIds);
    }

    const { data: attemptData, error: attemptsError, count } =
      await attemptsQuery;
    if (attemptsError) {
      console.error("Dashboard analytics attempt query failed:", attemptsError);
      return NextResponse.json(
        { error: "Unable to load dashboard analytics." },
        { status: 500, headers: profileResponseHeaders },
      );
    }

    const attempts = (attemptData ?? []) as AttemptRow[];
    const testIds = [...new Set(attempts.map((attempt) => Number(attempt.test_id)))];
    if (attempts.length === 0) {
      return emptyAnalytics(range, count ?? 0);
    }

    const [testsResult, timingsResult, questionsResult] = await Promise.all([
      supabaseAdmin.from("tests").select("*").in("id", testIds),
      supabaseAdmin
        .from("attempt_section_timings")
        .select("attempt_id, section_key, section_name, active_time_seconds")
        .in(
          "attempt_id",
          attempts.map((attempt) => String(attempt.id)),
        ),
      (async () => {
        const questions: QuestionRow[] = [];
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await supabaseAdmin
            .from("questions")
            .select(
              "id, test_id, question_number, section, question_text, option_a, option_b, option_c, option_d, correct_option",
            )
            .in("test_id", testIds)
            .order("test_id", { ascending: true })
            .order("question_number", { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
          if (error) return { questions: null, error };
          questions.push(...((data ?? []) as QuestionRow[]));
          if (!data || data.length < PAGE_SIZE) break;
        }
        return { questions, error: null };
      })(),
    ]);

    if (testsResult.error) {
      console.error("Dashboard analytics supporting query failed:", {
        tests: testsResult.error,
      });
      return NextResponse.json(
        { error: "Unable to load dashboard analytics." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    if (questionsResult.error) {
      console.error(
        "Dashboard analytics question query failed:",
        questionsResult.error,
      );
    }
    if (timingsResult.error) {
      console.error(
        "Dashboard analytics timing query failed:",
        timingsResult.error,
      );
    }
    const timingRows = timingsResult.error ? [] : timingsResult.data ?? [];

    const tests = (testsResult.data ?? []) as TestRow[];
    const testById = new Map(tests.map((test) => [Number(test.id), test]));
    const questionsByTest = new Map<number, MockQuestion[]>();
    for (const question of questionsResult.questions ?? []) {
      const testId = Number(question.test_id);
      const testQuestions = questionsByTest.get(testId) ?? [];
      testQuestions.push(question);
      questionsByTest.set(testId, testQuestions);
    }

    const examIds = [
      ...new Set(
        tests
          .map((test) => Number(test.exam_id))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    ];
    const [examMetadataResult, blueprintResults] = await Promise.all([
      examIds.length
        ? supabaseAdmin.from("exams").select("id, name").in("id", examIds)
        : Promise.resolve({ data: [], error: null }),
      Promise.all(
        examIds.map(async (examId) => [
          examId,
          await loadExamBlueprints(examId),
        ] as const),
      ),
    ]);
    if (examMetadataResult.error) {
      console.error("Dashboard analytics exam metadata query failed:", examMetadataResult.error);
    }
    const examNameById = new Map(
      (examMetadataResult.data ?? []).map((exam) => [
        Number(exam.id),
        String(exam.name),
      ]),
    );
    const blueprintsByExam = new Map(
      blueprintResults.map(([examId, result]) => [
        examId,
        result.blueprints ?? [],
      ]),
    );

    const timingByAttempt = new Map<
      string,
      Array<{ section_key: string; section_name: string; active_time_seconds: number }>
    >();
    for (const timing of timingRows) {
      const key = String(timing.attempt_id);
      const records = timingByAttempt.get(key) ?? [];
      const activeSeconds = getFiniteNumber(timing.active_time_seconds);
      if (
        typeof timing.section_key === "string" &&
        typeof timing.section_name === "string" &&
        activeSeconds !== null &&
        activeSeconds >= 0
      ) {
        records.push({
          section_key: timing.section_key,
          section_name: timing.section_name,
          active_time_seconds: activeSeconds,
        });
        timingByAttempt.set(key, records);
      }
    }

    const sectionAggregate = new Map<
      string,
      {
        identity: string;
        examId: number | null;
        examName: string;
        sectionKey: string;
        name: string;
        attemptCount: number;
        correct: number;
        wrong: number;
        unanswered: number;
        scoreTotal: number;
        activeTimeTotal: number;
        timedAttemptCount: number;
        accuracyAttemptCount: number;
        accuracyTotal: number;
      }
    >();
    const analyticsAttempts: AnalyticsAttempt[] = [];

    for (const attempt of attempts) {
      const testId = Number(attempt.test_id);
      const test = testById.get(testId);

      const testSlug = typeof test?.slug === "string" ? test.slug : null;
      const examIdentity = testSlug ? getExamFromTestSlug(testSlug) : null;
      const examSlug = examIdentity?.examSlug ?? null;
      const examId = getPositiveInteger(test?.exam_id);
      const examName =
        (examId === null ? null : examNameById.get(examId)) ??
        (examSlug ? getExamConfiguration(examSlug).name : "Other exam");
      const blueprints = examId === null ? [] : blueprintsByExam.get(examId) ?? [];
      const prepared = test
        ? prepareTestWithBlueprint(test, blueprints, examSlug ?? undefined)
        : { blueprint: null, test: {} as Record<string, unknown> };
      const configuredTest = prepared.test;
      const config = isRecord(attempt.config_snapshot)
        ? getTestRuntimeConfig(attempt.config_snapshot)
        : getTestRuntimeConfig(configuredTest);
      const mappedQuestions = mapQuestionsToBlueprintSections(
        questionsResult.error ? [] : questionsByTest.get(testId) ?? [],
        prepared.blueprint,
      );
      const sectionTimingConfig =
        config.sections.length === 0 &&
        config.sectionTimingSections.length === 0
          ? {
              ...config,
              sectionTimingSections: getQuestionSectionTimingSections(
                config,
                mappedQuestions,
              ),
            }
          : config;
      const calculatedScore = scoreTest(
        mappedQuestions,
        getAnswerMap(attempt.answers),
        config,
      );
      const configurationScope = getConfigurationScope(
        examSlug,
        examId,
        testId,
        sectionTimingConfig,
      );
      const attemptTimingByKey = new Map(
        (timingByAttempt.get(String(attempt.id)) ?? []).map((timing) => [
          timing.section_key,
          timing.active_time_seconds,
        ]),
      );
      const sections: AttemptSection[] = calculatedScore.sections.flatMap(
        (section: SectionScore) => {
          const identity = getSectionTimingIdentity(
            sectionTimingConfig,
            section.name,
          );
          if (!identity) return [];
          const activeTimeSeconds =
            attemptTimingByKey.get(identity.sectionKey) ?? null;
          const sectionIdentity = getSectionIdentity(
            configurationScope,
            identity.sectionKey,
          );
          const aggregate = sectionAggregate.get(sectionIdentity) ?? {
            identity: sectionIdentity,
            examId,
            examName,
            sectionKey: identity.sectionKey,
            name: section.name,
            attemptCount: 0,
            correct: 0,
            wrong: 0,
            unanswered: 0,
            scoreTotal: 0,
            activeTimeTotal: 0,
            timedAttemptCount: 0,
            accuracyAttemptCount: 0,
            accuracyTotal: 0,
          };
          aggregate.attemptCount += 1;
          aggregate.correct += section.correct;
          aggregate.wrong += section.wrong;
          aggregate.unanswered += section.unanswered;
          aggregate.scoreTotal += section.score;
          if (section.correct + section.wrong > 0) {
            aggregate.accuracyAttemptCount += 1;
            aggregate.accuracyTotal += section.accuracy;
          }
          if (activeTimeSeconds !== null) {
            aggregate.timedAttemptCount += 1;
            aggregate.activeTimeTotal += activeTimeSeconds;
          }
          sectionAggregate.set(sectionIdentity, aggregate);
          return [{
            identity: sectionIdentity,
            examId,
            examName,
            sectionKey: identity.sectionKey,
            name: section.name,
            total: section.total,
            correct: section.correct,
            wrong: section.wrong,
            unanswered: section.unanswered,
            accuracy: section.accuracy,
            score: section.score,
            activeTimeSeconds,
          }];
        },
      );

      analyticsAttempts.push({
        id: String(attempt.id),
        testId,
        examId,
        examName,
        examSlug,
        testName: typeof test?.title === "string"
          ? test.title
          : "Test details unavailable",
        completedAt: attempt.submitted_at,
        score: getFiniteNumber(attempt.score),
        accuracy: getFiniteNumber(attempt.accuracy),
        correct: Number(attempt.correct_count ?? 0),
        wrong: Number(attempt.wrong_count ?? 0),
        unanswered: Number(attempt.unanswered_count ?? 0),
        timeTakenSeconds: getFiniteNumber(attempt.time_taken_seconds),
        sections,
      });
    }

    const chronologicalAttempts = analyticsAttempts
      .slice()
      .sort(
        (left, right) =>
          Date.parse(left.completedAt ?? "") - Date.parse(right.completedAt ?? ""),
      );
    const scores = chronologicalAttempts.flatMap((attempt) =>
      attempt.score === null ? [] : [attempt.score],
    );
    const accuracies = chronologicalAttempts.flatMap((attempt) =>
      attempt.accuracy === null ? [] : [attempt.accuracy],
    );
    const validTimes = chronologicalAttempts.flatMap((attempt) =>
      attempt.timeTakenSeconds === null ? [] : [attempt.timeTakenSeconds],
    );
    const totalSectionActiveSeconds = timingRows.length
      ? timingRows.reduce((total, timing) => {
          const seconds = getFiniteNumber(timing.active_time_seconds);
          return seconds !== null && seconds >= 0 ? total + seconds : total;
        }, 0)
      : null;
    const frequencyByDate = new Map<string, number>();
    for (const attempt of chronologicalAttempts) {
      if (!attempt.completedAt) continue;
      const date = new Date(attempt.completedAt);
      if (!Number.isFinite(date.getTime())) continue;
      const dateKey = date.toISOString().slice(0, 10);
      frequencyByDate.set(dateKey, (frequencyByDate.get(dateKey) ?? 0) + 1);
    }

    const sections = [...sectionAggregate.values()]
      .map((section) => ({
        identity: section.identity,
        examId: section.examId,
        examName: section.examName,
        sectionKey: section.sectionKey,
        name: section.name,
        attemptCount: section.attemptCount,
        correct: section.correct,
        wrong: section.wrong,
        unanswered: section.unanswered,
        totalScore: section.scoreTotal,
        averageScore:
          section.attemptCount > 0
            ? section.scoreTotal / section.attemptCount
            : null,
        accuracy:
          section.correct + section.wrong > 0
            ? (section.correct / (section.correct + section.wrong)) * 100
            : null,
        averageAccuracy:
          section.accuracyAttemptCount > 0
            ? section.accuracyTotal / section.accuracyAttemptCount
            : null,
        activeTimeSeconds:
          section.timedAttemptCount > 0 ? section.activeTimeTotal : null,
        averageActiveTimeSeconds:
          section.timedAttemptCount > 0
            ? section.activeTimeTotal / section.timedAttemptCount
            : null,
        timedAttemptCount: section.timedAttemptCount,
      }))
      .sort((left, right) => left.name.localeCompare(right.name));

    return NextResponse.json(
      {
        range,
        summary: {
          completedTests: count ?? attempts.length,
          includedAttempts: analyticsAttempts.length,
          averageScore:
            scores.length > 0
              ? scores.reduce((sum, value) => sum + value, 0) / scores.length
              : null,
          averageAccuracy:
            accuracies.length > 0
              ? accuracies.reduce((sum, value) => sum + value, 0) /
                accuracies.length
              : null,
          totalCorrect: analyticsAttempts.reduce(
            (sum, attempt) => sum + attempt.correct,
            0,
          ),
          totalWrong: analyticsAttempts.reduce(
            (sum, attempt) => sum + attempt.wrong,
            0,
          ),
          totalUnanswered: analyticsAttempts.reduce(
            (sum, attempt) => sum + attempt.unanswered,
            0,
          ),
          totalWallClockSeconds:
            validTimes.length > 0
              ? validTimes.reduce((sum, value) => sum + value, 0)
              : null,
          wallClockAttemptCount: validTimes.length,
          averageWallClockSeconds:
            validTimes.length > 0
              ? validTimes.reduce((sum, value) => sum + value, 0) /
                validTimes.length
              : null,
          totalSectionActiveSeconds,
        },
        sections,
        attempts: chronologicalAttempts,
        frequency: [...frequencyByDate.entries()].map(([date, value]) => ({
          date,
          attempts: value,
        })),
        limited: (count ?? attempts.length) > HISTORY_LIMIT,
        timingUnavailable: Boolean(timingsResult.error),
        sectionScoringUnavailable: Boolean(questionsResult.error),
      },
      { headers: profileResponseHeaders },
    );
  } catch (error) {
    console.error("Unexpected error loading dashboard analytics:", error);
    return NextResponse.json(
      { error: "Unable to load dashboard analytics." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
}
