import { NextResponse } from "next/server";
import {
  getTestRuntimeConfig,
  isExamSlug,
  isTestPublished,
  isValidBranchSelection,
} from "@/lib/exams";
import {
  getSectionTimingIdentities,
  getSectionTimingIdentity,
  type SectionTimingRecord,
} from "@/lib/section-timing";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  canUserAccessTest,
  resolveMockTestReference,
} from "@/lib/test-access";

type RouteContext = {
  params: Promise<{ examSlug: string; mockId: string }>;
};

type TimingRow = SectionTimingRecord & {
  active_time_seconds: number;
  last_active_at: string | null;
};

type QuestionTimingRow = {
  id: string;
  attempt_id: string;
  question_id: number;
  section_key: string;
  section_name: string;
  active_time_seconds: number;
  visit_count: number;
  first_viewed_at: string | null;
  last_viewed_at: string;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const responseHeaders = { "Cache-Control": "private, no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: responseHeaders });
}

async function loadActiveAttempt(
  examSlug: string,
  mockId: string,
  attemptId: string,
  submissionKey: string,
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { response: json({ error: "Sign in to save test timing." }, 401) };
  }
  if (
    !isExamSlug(examSlug) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(mockId)
  ) {
    return { response: json({ error: "Mock test not found." }, 404) };
  }

  const resolvedTest = await resolveMockTestReference(examSlug, mockId);
  if (!resolvedTest || !isTestPublished(resolvedTest.test)) {
    return { response: json({ error: "Mock test not found." }, 404) };
  }
  const [access, attemptResult] = await Promise.all([
    canUserAccessTest(user.id, resolvedTest.test.id),
    supabaseAdmin
      .from("test_attempts")
      .select(
        "id, test_id, user_id, submission_key, started_at, status, config_snapshot",
      )
      .eq("id", attemptId)
      .eq("user_id", user.id)
      .eq("test_id", resolvedTest.test.id)
      .eq("submission_key", submissionKey)
      .maybeSingle(),
  ]);
  if ("error" in access) {
    return { response: json({ error: "Unable to verify test access." }, 500) };
  }
  if (!access.allowed) {
    return { response: json({ error: "Premium access required." }, 403) };
  }

  const { data: attempt, error: attemptError } = attemptResult;
  if (attemptError) {
    console.error("Failed to verify attempt for timing:", attemptError);
    return {
      response: json({ error: "Unable to verify this test attempt." }, 500),
    };
  }
  if (!attempt) {
    return {
      response: json(
        { error: "Test attempt not found.", code: "attempt_inactive" },
        404,
      ),
    };
  }
  if (attempt.status !== "in_progress") {
    return {
      response: json(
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
      response: json(
        { error: "The attempt's captured section configuration is unavailable." },
        409,
      ),
    };
  }

  const config = getTestRuntimeConfig(attempt.config_snapshot);
  const identities = getSectionTimingIdentities(config);
  if (
    identities.length === 0 ||
    !isValidBranchSelection(config, config.selectedBranch)
  ) {
    return {
      response: json(
        { error: "The attempt's captured section configuration is invalid." },
        409,
      ),
    };
  }

  const startedAt = Date.parse(attempt.started_at);
  const maximumSeconds =
    config.timingMode === "sectional"
      ? config.sections.reduce(
          (sum, section) => sum + (section.durationSeconds ?? 0),
          0,
        )
      : config.durationSeconds ?? 0;
  if (
    !Number.isFinite(startedAt) ||
    startedAt > Date.now() ||
    maximumSeconds <= 0
  ) {
    return {
      response: json(
        { error: "The attempt's time configuration is invalid." },
        409,
      ),
    };
  }

  return { user, attempt, config, identities, response: null };
}

function isTimingRow(value: unknown): value is TimingRow {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.attempt_id === "string" &&
    typeof value.section_key === "string" &&
    typeof value.section_name === "string" &&
    typeof value.active_time_seconds === "number" &&
    Number.isSafeInteger(value.active_time_seconds) &&
    value.active_time_seconds >= 0 &&
    (value.last_active_at === null ||
      (typeof value.last_active_at === "string" &&
        Number.isFinite(Date.parse(value.last_active_at))))
  );
}

function isQuestionTimingRow(value: unknown): value is QuestionTimingRow {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.attempt_id === "string" &&
    typeof value.question_id === "number" &&
    Number.isSafeInteger(value.question_id) &&
    value.question_id > 0 &&
    typeof value.section_key === "string" &&
    typeof value.section_name === "string" &&
    typeof value.active_time_seconds === "number" &&
    Number.isSafeInteger(value.active_time_seconds) &&
    value.active_time_seconds >= 0 &&
    typeof value.visit_count === "number" &&
    Number.isSafeInteger(value.visit_count) &&
    value.visit_count >= 0 &&
    (value.first_viewed_at === null ||
      (typeof value.first_viewed_at === "string" &&
        Number.isFinite(Date.parse(value.first_viewed_at)))) &&
    typeof value.last_viewed_at === "string" &&
    Number.isFinite(Date.parse(value.last_viewed_at))
  );
}

export async function GET(request: Request, { params }: RouteContext) {
  const { examSlug, mockId } = await params;
  const url = new URL(request.url);
  const attemptId = url.searchParams.get("attemptId") ?? "";
  const submissionKey = url.searchParams.get("submissionKey") ?? "";
  if (!uuidPattern.test(attemptId) || !uuidPattern.test(submissionKey)) {
    return json({ error: "The attempt identifiers are invalid." }, 400);
  }

  const context = await loadActiveAttempt(
    examSlug,
    mockId,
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
    console.error("Failed to load attempt timing checkpoints:", {
      section: sectionResult.error,
      question: questionResult.error,
    });
    return json({ error: "Unable to load saved test timing." }, 500);
  }

  const validKeys = new Set(
    context.identities.map((identity) => identity.sectionKey),
  );
  const timings = (sectionResult.data ?? []).filter((row): row is TimingRow => {
    if (!isTimingRow(row)) {
      console.error("Ignoring malformed section timing row.");
      return false;
    }
    return validKeys.has(row.section_key);
  });
  const questionTimings = (questionResult.data ?? []).filter(
    (row): row is QuestionTimingRow => {
      if (!isQuestionTimingRow(row)) {
        console.error("Ignoring malformed question timing row.");
        return false;
      }
      return validKeys.has(row.section_key);
    },
  );
  return json({ timings, questionTimings });
}

export async function POST(request: Request, { params }: RouteContext) {
  const { examSlug, mockId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid timing checkpoint." }, 400);
  }
  if (!isRecord(body)) {
    return json({ error: "Invalid timing checkpoint." }, 400);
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
    !uuidPattern.test(attemptId) ||
    typeof submissionKey !== "string" ||
    !uuidPattern.test(submissionKey) ||
    typeof checkpointId !== "string" ||
    !uuidPattern.test(checkpointId) ||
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
    !Number.isFinite(Date.parse(lastViewedAt)) ||
    (activeSeconds === 0 && visitCount === 0) ||
    (visitCount === 0 && firstViewedAt !== null) ||
    (visitCount === 1 && firstViewedAt === null)
  ) {
    return json({ error: "Invalid timing checkpoint." }, 400);
  }

  const checkpointMilliseconds = Date.parse(lastViewedAt);
  const firstViewedMilliseconds =
    firstViewedAt === null ? null : Date.parse(firstViewedAt);
  const now = Date.now();
  if (
    checkpointMilliseconds > now + 30_000 ||
    checkpointMilliseconds < now - 24 * 60 * 60 * 1000
  ) {
    return json(
      { error: "The checkpoint timestamp is outside the valid range." },
      400,
    );
  }

  const context = await loadActiveAttempt(
    examSlug,
    mockId,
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
    return json({ error: "The section is not part of this attempt." }, 400);
  }

  const { data: question, error: questionError } = await supabaseAdmin
    .from("questions")
    .select("id, section")
    .eq("id", questionId)
    .eq("test_id", context.attempt.test_id)
    .maybeSingle();
  if (questionError) {
    console.error("Failed to validate timing checkpoint question:", questionError);
    return json({ error: "Unable to validate the active question." }, 500);
  }
  if (!question) {
    return json({ error: "The active question is not part of this test." }, 400);
  }

  const questionIdentity = getSectionTimingIdentity(
    context.config,
    typeof question.section === "string" ? question.section : null,
  );
  if (questionIdentity?.sectionKey !== identity.sectionKey) {
    return json(
      { error: "The active question does not belong to the requested section." },
      400,
    );
  }

  const startedAt = Date.parse(context.attempt.started_at);
  const maximumSeconds =
    context.config.timingMode === "sectional"
      ? context.config.sections.reduce(
          (sum, section) => sum + (section.durationSeconds ?? 0),
          0,
        )
      : context.config.durationSeconds ?? 0;
  const deadline = startedAt + maximumSeconds * 1000;
  if (
    checkpointMilliseconds < startedAt ||
    checkpointMilliseconds > deadline + 2000 ||
    (firstViewedMilliseconds !== null &&
      (firstViewedMilliseconds < startedAt ||
        firstViewedMilliseconds > checkpointMilliseconds)) ||
    activeSeconds >
      Math.floor((checkpointMilliseconds - startedAt) / 1000) + 2
  ) {
    return json(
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
    console.error("Failed to save question and section timing:", saveError);
    return json({ error: "Unable to save test timing." }, 500);
  }
  if (typeof duplicate !== "boolean") {
    console.error("The timing checkpoint RPC returned an invalid response.");
    return json({ error: "Unable to verify saved test timing." }, 500);
  }
  return json({ checkpointId, duplicate });
}
