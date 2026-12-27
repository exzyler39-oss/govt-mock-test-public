import { NextResponse } from "next/server";
import {
  getExamConfiguration,
  getExamFromTestSlug,
  getMockTestNumber,
  getTestRouteIdentifier,
  isTestPublished,
} from "@/lib/exams";
import {
  getAuthenticatedProfileUser,
  profileResponseHeaders,
} from "@/lib/profile-api";
import { isUuid } from "@/lib/support";
import { supabaseAdmin } from "@/lib/supabase/admin";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const IN_PROGRESS_LIMIT = 50;
const TEST_QUERY_CHUNK_SIZE = 200;
const SUMMARY_BATCH_SIZE = 1000;

function getOptionalMetric(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parsePositiveIntParam(
  rawValue: string | null,
  fallback: number,
  name: string,
  max?: number,
): { value: number; error?: undefined } | { value?: undefined; error: string } {
  if (rawValue === null || rawValue === "") return { value: fallback };
  if (!/^\d+$/.test(rawValue)) {
    return { error: `Invalid ${name} parameter.` };
  }
  const parsed = Number(rawValue);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    return {
      error:
        max !== undefined
          ? `The ${name} parameter must be between 1 and ${max}.`
          : `Invalid ${name} parameter.`,
    };
  }
  return { value: parsed };
}

function resolveDisplayName(
  email: string | undefined,
  userMetadata: Record<string, unknown> | undefined,
  profile: { full_name?: string | null; username?: string | null } | null,
) {
  const candidates = [
    profile?.full_name,
    profile?.username,
    userMetadata?.full_name,
    userMetadata?.name,
    email?.split("@")[0],
  ];

  return (
    candidates.find(
      (candidate): candidate is string =>
        typeof candidate === "string" && candidate.trim().length > 0,
    )?.trim() ?? "Student"
  );
}

type TestMetadata = {
  id: number;
  title: string;
  slug: string;
  display_order: number;
  exam_id: number | null;
  stage_name: string | null;
  paper: string | null;
  session: string | null;
  is_published: boolean | null;
};

type SummaryAccumulator = {
  completedTests: number;
  scoreSum: number;
  scoreCount: number;
  bestScore: number | null;
  accuracySum: number;
  accuracyCount: number;
  studyTimeSum: number;
  studyTimeCount: number;
};

function createSummaryAccumulator(): SummaryAccumulator {
  return {
    completedTests: 0,
    scoreSum: 0,
    scoreCount: 0,
    bestScore: null,
    accuracySum: 0,
    accuracyCount: 0,
    studyTimeSum: 0,
    studyTimeCount: 0,
  };
}

function addToSummary(
  acc: SummaryAccumulator,
  score: number | null,
  accuracy: number | null,
  studyTimeSeconds: number | null,
) {
  acc.completedTests += 1;
  if (score !== null) {
    acc.scoreSum += score;
    acc.scoreCount += 1;
    acc.bestScore = acc.bestScore === null ? score : Math.max(acc.bestScore, score);
  }
  if (accuracy !== null && accuracy >= 0 && accuracy <= 100) {
    acc.accuracySum += accuracy;
    acc.accuracyCount += 1;
  }
  if (studyTimeSeconds !== null && studyTimeSeconds >= 0) {
    acc.studyTimeSum += studyTimeSeconds;
    acc.studyTimeCount += 1;
  }
}

function formatSummary(acc: SummaryAccumulator) {
  return {
    completedTests: acc.completedTests,
    averageScore:
      acc.scoreCount > 0 ? Math.round(acc.scoreSum / acc.scoreCount) : null,
    averageAccuracy:
      acc.accuracyCount > 0
        ? Math.round(acc.accuracySum / acc.accuracyCount)
        : null,
    rawAverageAccuracy:
      acc.accuracyCount > 0 ? acc.accuracySum / acc.accuracyCount : null,
    bestScore: acc.bestScore,
    studyTimeSeconds: acc.studyTimeCount > 0 ? acc.studyTimeSum : null,
  };
}

export async function GET(request: Request) {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      {
        error:
          authentication.status === 401
            ? "Authentication required."
            : "Unable to authenticate request.",
      },
      {
        status: authentication.status ?? 500,
        headers: profileResponseHeaders,
      },
    );
  }

  const { user } = authentication;
  const searchParams = new URL(request.url).searchParams;

  const pageParsed = parsePositiveIntParam(
    searchParams.get("page"),
    1,
    "page",
  );
  if (pageParsed.error || pageParsed.value === undefined) {
    return NextResponse.json(
      { error: pageParsed.error ?? "Invalid page parameter." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  const page = pageParsed.value;

  const pageSizeParsed = parsePositiveIntParam(
    searchParams.get("pageSize"),
    DEFAULT_PAGE_SIZE,
    "pageSize",
    MAX_PAGE_SIZE,
  );
  if (pageSizeParsed.error || pageSizeParsed.value === undefined) {
    return NextResponse.json(
      { error: pageSizeParsed.error ?? "Invalid pageSize parameter." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  const pageSize = pageSizeParsed.value;

  const rawExamId = searchParams.get("examId");
  let filterExamId: number | null = null;
  if (rawExamId !== null && rawExamId !== "" && rawExamId !== "all") {
    const parsedExamId = parsePositiveIntParam(rawExamId, 0, "examId");
    if (parsedExamId.error || parsedExamId.value === undefined) {
      return NextResponse.json(
        { error: parsedExamId.error ?? "Invalid examId parameter." },
        { status: 400, headers: profileResponseHeaders },
      );
    }
    filterExamId = parsedExamId.value;
  }

  const rawExamIds = searchParams.get("examIds");
  let filterExamIds: number[] | null = null;
  if (rawExamIds !== null && rawExamIds !== "") {
    const parts = rawExamIds.split(",").map((part) => part.trim());
    const validated: number[] = [];
    for (const part of parts) {
      const parsed = parsePositiveIntParam(part, 0, "examIds");
      if (parsed.error || parsed.value === undefined) {
        return NextResponse.json(
          { error: "Invalid examIds parameter." },
          { status: 400, headers: profileResponseHeaders },
        );
      }
      validated.push(parsed.value);
    }
    filterExamIds = [...new Set(validated)];
  }

  const rawAttemptId = searchParams.get("attemptId");
  let requestedAttemptId: string | null = null;
  if (rawAttemptId !== null && rawAttemptId.trim() !== "") {
    const trimmedAttemptId = rawAttemptId.trim();
    if (!isUuid(trimmedAttemptId)) {
      return NextResponse.json(
        { error: "Invalid attemptId parameter." },
        { status: 400, headers: profileResponseHeaders },
      );
    }
    requestedAttemptId = trimmedAttemptId.toLowerCase();
  }

  try {
    let filteredTestIds: number[] | null = null;
    const examIdsToFilter =
      filterExamId !== null ? [filterExamId] : filterExamIds;
    if (examIdsToFilter && examIdsToFilter.length > 0) {
      const matchedTestIds: number[] = [];
      for (let from = 0; ; from += SUMMARY_BATCH_SIZE) {
        const { data: matchingTests, error: matchingTestsError } = await supabaseAdmin
          .from("tests")
          .select("id")
          .in("exam_id", examIdsToFilter)
          .order("id", { ascending: true })
          .range(from, from + SUMMARY_BATCH_SIZE - 1);

        if (matchingTestsError) {
          console.error(
            "Failed to filter dashboard attempts by exam:",
            matchingTestsError,
          );
          return NextResponse.json(
            { error: "Unable to filter attempts by exam." },
            { status: 500, headers: profileResponseHeaders },
          );
        }

        for (const row of matchingTests ?? []) {
          const testId = getOptionalMetric(row.id);
          if (testId !== null && Number.isSafeInteger(testId) && testId > 0) {
            matchedTestIds.push(testId);
          }
        }
        if (!matchingTests || matchingTests.length < SUMMARY_BATCH_SIZE) break;
      }
      filteredTestIds = matchedTestIds;
    }

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const profilePromise = supabaseAdmin
      .from("profiles")
      .select("full_name, username")
      .eq("id", user.id)
      .maybeSingle();

    const completedSelectColumns =
      "id, test_id, status, score, accuracy, correct_count, wrong_count, unanswered_count, started_at, submitted_at, time_taken_seconds, submission_key";

    const completedPromise =
      filteredTestIds !== null && filteredTestIds.length === 0
        ? Promise.resolve({ data: [], count: 0, error: null })
        : (() => {
            let query = supabaseAdmin
              .from("test_attempts")
              .select(completedSelectColumns, { count: "exact" })
              .eq("user_id", user.id)
              .eq("status", "completed")
              .order("submitted_at", { ascending: false, nullsFirst: false })
              .order("id", { ascending: false })
              .range(from, to);

            if (filteredTestIds) {
              query = query.in("test_id", filteredTestIds);
            }
            return query;
          })();

    const highlightedAttemptPromise = requestedAttemptId
      ? supabaseAdmin
          .from("test_attempts")
          .select(completedSelectColumns)
          .eq("id", requestedAttemptId)
          .eq("user_id", user.id)
          .eq("status", "completed")
          .maybeSingle()
      : Promise.resolve({ data: null, error: null });

    const inProgressPromise =
      page === 1
        ? supabaseAdmin
            .from("test_attempts")
            .select("id, test_id, status, started_at, submission_key")
            .eq("user_id", user.id)
            .eq("status", "in_progress")
            .order("started_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(IN_PROGRESS_LIMIT)
        : Promise.resolve({ data: [], error: null });

    const allCompletedMetricsPromise = (async () => {
      if (page !== 1) return { rows: null, error: null };
      const rows: Array<{
        test_id: number;
        score: number | null;
        accuracy: number | null;
        time_taken_seconds: number | null;
      }> = [];
      for (let offset = 0; ; offset += SUMMARY_BATCH_SIZE) {
        const { data, error } = await supabaseAdmin
          .from("test_attempts")
          .select("test_id, score, accuracy, time_taken_seconds")
          .eq("user_id", user.id)
          .eq("status", "completed")
          .order("id", { ascending: false })
          .range(offset, offset + SUMMARY_BATCH_SIZE - 1);

        if (error) return { rows: null, error };
        rows.push(...(data ?? []));
        if (!data || data.length < SUMMARY_BATCH_SIZE) break;
      }
      return { rows, error: null };
    })();

    const [
      { data: profile, error: profileError },
      completedResult,
      inProgressResult,
      metricsResult,
      highlightedResult,
    ] = await Promise.all([
      profilePromise,
      completedPromise,
      inProgressPromise,
      allCompletedMetricsPromise,
      highlightedAttemptPromise,
    ]);

    if (profileError) {
      console.error("Failed to load dashboard user profile:", profileError);
    }

    if (
      completedResult.error ||
      inProgressResult.error ||
      metricsResult.error ||
      highlightedResult.error
    ) {
      console.error(
        "Failed to load dashboard attempts:",
        completedResult.error ||
          inProgressResult.error ||
          metricsResult.error ||
          highlightedResult.error,
      );
      return NextResponse.json(
        { error: "Unable to load your test attempts." },
        { status: 500, headers: profileResponseHeaders },
      );
    }

    const completedRows = completedResult.data ?? [];
    const inProgressRows = inProgressResult.data ?? [];
    const metricRows = metricsResult.rows ?? [];
    const highlightedRow = highlightedResult.data ?? null;

    const testIds = Array.from(
      new Set(
        [
          ...completedRows,
          ...inProgressRows,
          ...metricRows,
          ...(highlightedRow ? [highlightedRow] : []),
        ]
          .map((attempt) => Number(attempt.test_id))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    );

    const testMap = new Map<number, TestMetadata>();
    for (let index = 0; index < testIds.length; index += TEST_QUERY_CHUNK_SIZE) {
      const chunk = testIds.slice(index, index + TEST_QUERY_CHUNK_SIZE);
      const { data: testData, error: testError } = await supabaseAdmin
        .from("tests")
        .select(
          "id, title, slug, display_order, exam_id, stage_name, paper, session, is_published",
        )
        .in("id", chunk);

      if (testError) {
        console.error("Failed to load dashboard attempt test metadata:", testError);
        return NextResponse.json(
          { error: "Unable to load test details for your attempts." },
          { status: 500, headers: profileResponseHeaders },
        );
      }

      for (const test of testData ?? []) {
        testMap.set(Number(test.id), {
          id: Number(test.id),
          title: String(test.title),
          slug: String(test.slug),
          display_order: Number(test.display_order),
          exam_id: getOptionalMetric(test.exam_id),
          stage_name: test.stage_name ?? null,
          paper: test.paper ?? null,
          session: test.session ?? null,
          is_published:
            typeof test.is_published === "boolean" ? test.is_published : null,
        });
      }
    }

    const resolveAttemptTestInfo = (testId: number) => {
      const test = testMap.get(testId) ?? null;
      const parsedSlug = test ? getExamFromTestSlug(test.slug) : null;
      const mockNumber = test ? getMockTestNumber(test.slug, test.title) : null;
      const mockId =
        test && parsedSlug
          ? getTestRouteIdentifier(
              parsedSlug.examSlug,
              test.slug,
              test.title,
              test.display_order,
            )
          : test?.slug ?? String(testId);
      const safeTitle = test
        ? /\bid-\d+\b/i.test(test.title)
          ? "Mock test"
          : test.title
        : "Test details unavailable";
      const testName =
        parsedSlug && mockNumber !== null
          ? `${getExamConfiguration(parsedSlug.examSlug).name} Mock ${mockNumber}`
          : safeTitle;
      const validExamId =
        test &&
        test.exam_id !== null &&
        Number.isSafeInteger(test.exam_id) &&
        test.exam_id > 0
          ? test.exam_id
          : null;
      const published = test ? isTestPublished(test) : false;
      return { test, parsedSlug, mockId, testName, validExamId, published };
    };

    const formatCompletedAttempt = (attempt: (typeof completedRows)[number]) => {
      const { test, parsedSlug, mockId, testName, validExamId } =
        resolveAttemptTestInfo(Number(attempt.test_id));

      return {
        id: String(attempt.id),
        testId: Number(attempt.test_id),
        status: "completed" as const,
        testName,
        examSlug: parsedSlug?.examSlug ?? null,
        examId: validExamId,
        mockId,
        date: attempt.submitted_at
          ? new Date(attempt.submitted_at).toLocaleDateString("en-IN", {
              day: "2-digit",
              month: "short",
              year: "numeric",
              timeZone: "Asia/Kolkata",
            })
          : "-",
        startedAt: attempt.started_at,
        submittedAt: attempt.submitted_at,
        score: getOptionalMetric(attempt.score),
        accuracy: getOptionalMetric(attempt.accuracy),
        correct: Number(attempt.correct_count || 0),
        wrong: Number(attempt.wrong_count || 0),
        unanswered: Number(attempt.unanswered_count || 0),
        timeTakenSeconds: getOptionalMetric(attempt.time_taken_seconds),
        stage: test?.stage_name ?? null,
        paper: test?.paper ?? null,
        session: test?.session ?? null,
        submissionKey: attempt.submission_key,
      };
    };

    const completedAttempts = completedRows.map(formatCompletedAttempt);
    const highlightedAttempt = highlightedRow
      ? formatCompletedAttempt(highlightedRow)
      : null;

    const inProgressAttempts = inProgressRows.map((attempt) => {
      const { parsedSlug, mockId, testName, validExamId, published } =
        resolveAttemptTestInfo(Number(attempt.test_id));

      return {
        id: String(attempt.id),
        testId: Number(attempt.test_id),
        submissionKey: attempt.submission_key,
        startedAt: attempt.started_at,
        status: "in_progress" as const,
        testName,
        examSlug: parsedSlug?.examSlug ?? null,
        examId: validExamId,
        mockId,
        isPublished: published,
        recoverPath:
          published && parsedSlug && attempt.submission_key
            ? `/api/tests/${parsedSlug.examSlug}/${mockId}/attempt`
            : null,
      };
    });

    let summary = null;
    let examStats: Record<string, ReturnType<typeof formatSummary>> | null = null;
    if (page === 1) {
      const overallAcc = createSummaryAccumulator();
      const filteredAcc = createSummaryAccumulator();
      const byExamAcc = new Map<number, SummaryAccumulator>();
      const selectedFilterSet =
        filterExamId !== null
          ? new Set([filterExamId])
          : filterExamIds !== null
            ? new Set(filterExamIds)
            : null;

      for (const row of metricRows) {
        const test = testMap.get(Number(row.test_id)) ?? null;
        const validExamId =
          test &&
          test.exam_id !== null &&
          Number.isSafeInteger(test.exam_id) &&
          test.exam_id > 0
            ? test.exam_id
            : null;
        const score = getOptionalMetric(row.score);
        const accuracy = getOptionalMetric(row.accuracy);
        const time = getOptionalMetric(row.time_taken_seconds);

        addToSummary(overallAcc, score, accuracy, time);
        if (!selectedFilterSet || (validExamId !== null && selectedFilterSet.has(validExamId))) {
          addToSummary(filteredAcc, score, accuracy, time);
        }
        if (validExamId !== null) {
          const acc = byExamAcc.get(validExamId) ?? createSummaryAccumulator();
          addToSummary(acc, score, accuracy, time);
          byExamAcc.set(validExamId, acc);
        }
      }

      summary = formatSummary(selectedFilterSet ? filteredAcc : overallAcc);
      examStats = Object.fromEntries(
        [...byExamAcc.entries()].map(([id, acc]) => [String(id), formatSummary(acc)]),
      );
    }

    const total = completedResult.count ?? completedAttempts.length;
    const totalPages = Math.ceil(total / pageSize);
    const hasMore = from + completedAttempts.length < total;

    return NextResponse.json(
      {
        user: {
          email: user.email ?? "",
          displayName: resolveDisplayName(user.email, user.user_metadata, profile),
        },
        attempts: completedAttempts,
        completedAttempts,
        inProgressAttempts,
        pagination: {
          page,
          pageSize,
          total,
          totalPages,
          hasMore,
          hasPrevious: page > 1,
        },
        ...(summary ? { summary } : {}),
        ...(examStats ? { examStats } : {}),
        ...(requestedAttemptId
          ? {
              highlightedAttempt,
              highlightedAttemptFound: highlightedAttempt !== null,
            }
          : {}),
      },
      { headers: profileResponseHeaders },
    );
  } catch (error) {
    console.error("Unexpected error loading dashboard attempts:", error);
    return NextResponse.json(
      { error: "Unable to load your test attempts." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
}
