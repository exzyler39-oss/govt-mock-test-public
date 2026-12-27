import { NextResponse } from "next/server";
import { getTestRuntimeConfig } from "@/lib/exams";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

type RouteContext = {
  params: Promise<{ studentId: string }>;
};

const responseHeaders = { "Cache-Control": "private, no-store" };
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getFiniteNumber(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET(request: Request, { params }: RouteContext) {
  const [studentPermission, resultsPermission] = await Promise.all([
    requireAdminPermission("students.view"),
    requireAdminPermission("results.view"),
  ]);
  const denied = [studentPermission, resultsPermission].find(
    (result) => !result.authorized,
  );
  if (denied && !denied.authorized) {
    return NextResponse.json(
      { error: denied.error },
      { status: denied.status, headers: responseHeaders },
    );
  }

  const { studentId } = await params;
  if (!uuidPattern.test(studentId)) {
    return NextResponse.json(
      { error: "Student not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  const searchParams = new URL(request.url).searchParams;
  const page = Number(searchParams.get("page") ?? "1");
  const pageSize = Number(
    searchParams.get("pageSize") ?? String(DEFAULT_PAGE_SIZE),
  );
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > MAX_PAGE_SIZE
  ) {
    return NextResponse.json(
      { error: "Invalid test-history page." },
      { status: 400, headers: responseHeaders },
    );
  }

  const from = (page - 1) * pageSize;
  const { data: attempts, count, error } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id, test_id, status, score, accuracy, correct_count, wrong_count, unanswered_count, time_taken_seconds, started_at, submitted_at, created_at, config_snapshot",
      { count: "exact" },
    )
    .eq("user_id", studentId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) {
    console.error("Student 360 test history query failed.", {
      code: error.code,
    });
    return NextResponse.json(
      { error: "Unable to load test history." },
      { status: 500, headers: responseHeaders },
    );
  }

  const testIds = [...new Set((attempts ?? []).map((attempt) => Number(attempt.test_id)))];
  const { data: tests, error: testsError } = testIds.length
    ? await supabaseAdmin
        .from("tests")
        .select("*")
        .in("id", testIds)
    : { data: [], error: null };
  if (testsError) {
    console.error("Student 360 history test metadata query failed.", {
      code: testsError.code,
    });
    return NextResponse.json(
      { error: "Unable to load test history details." },
      { status: 500, headers: responseHeaders },
    );
  }

  const examIds = [
    ...new Set(
      (tests ?? [])
        .map((test) => Number(test.exam_id))
        .filter(Number.isSafeInteger),
    ),
  ];
  const { data: exams, error: examsError } = examIds.length
    ? await supabaseAdmin
        .from("exams")
        .select("id, name")
        .in("id", examIds)
    : { data: [], error: null };
  if (examsError) {
    console.error("Student 360 history exam metadata query failed.", {
      code: examsError.code,
    });
    return NextResponse.json(
      { error: "Unable to load test history details." },
      { status: 500, headers: responseHeaders },
    );
  }

  const testById = new Map(
    (tests ?? []).map((test) => [Number(test.id), test]),
  );
  const examById = new Map(
    (exams ?? []).map((exam) => [Number(exam.id), exam.name]),
  );
  const total = count ?? 0;

  return NextResponse.json(
    {
      attempts: (attempts ?? []).map((attempt) => {
        const test = testById.get(Number(attempt.test_id));
        const snapshot = isRecord(attempt.config_snapshot)
          ? attempt.config_snapshot
          : null;
        const config = snapshot
          ? getTestRuntimeConfig(snapshot)
          : test
            ? getTestRuntimeConfig(test)
            : null;
        return {
          id: String(attempt.id),
          status: attempt.status,
          score: getFiniteNumber(attempt.score),
          maximumMarks: config?.totalMarks ?? null,
          accuracy: getFiniteNumber(attempt.accuracy),
          correct: getFiniteNumber(attempt.correct_count),
          incorrect: getFiniteNumber(attempt.wrong_count),
          skipped: getFiniteNumber(attempt.unanswered_count),
          timeTakenSeconds: getFiniteNumber(attempt.time_taken_seconds),
          createdAt: attempt.created_at,
          startedAt: attempt.started_at,
          submittedAt: attempt.submitted_at,
          testName:
            typeof test?.title === "string" ? test.title : "Test details unavailable",
          examName:
            test?.exam_id === null || test?.exam_id === undefined
              ? null
              : examById.get(Number(test.exam_id)) ?? null,
        };
      }),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
    { headers: responseHeaders },
  );
}
