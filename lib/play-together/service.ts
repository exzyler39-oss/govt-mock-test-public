import "server-only";

import {
  getTestRuntimeConfig,
  isExamSlug,
  isTestPublished,
  type TestRuntimeConfig,
} from "@/lib/exams";
import {
  loadExamBlueprints,
  mapQuestionsToBlueprintSections,
  prepareTestWithBlueprint,
} from "@/lib/exam-blueprints";
import {
  createSectionTimerState,
  scoreTest,
  validateTestForPublication,
  type MockQuestion,
} from "@/lib/mock-tests";
import { emitAttemptResultNotification } from "@/lib/notifications";
import { START_CLOCK_SKEW_TOLERANCE_MS } from "@/lib/premium-status";
import { getAuthoritativePremiumMembership } from "@/lib/premium-status.server";
import { getQuestionSectionTimingSections } from "@/lib/section-timing";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerNowMs } from "@/lib/supabase/clock";
import {
  canUserAccessTest,
  getTestDisplayNumber,
  resolveMockTestReference,
} from "@/lib/test-access";
import {
  canPlanUsePlayTogether,
  computeRoomComparisonEntries,
  computeRoomRemainingSeconds,
  generatePlayTogetherRoomCode,
  getPlayTogetherRoomCodeValidationError,
  isPlayTogetherSchemaUnavailableError,
  isValidRoomCodeFormat,
  mapPlayTogetherRpcError,
  normalizeRoomCode,
  type ComparisonSourceAttempt,
  type PlayTogetherComparisonEntry,
  type PlayTogetherEligibility,
  type PlayTogetherParticipationState,
  type PlayTogetherParticipantSummary,
  type PlayTogetherRoomSnapshot,
  type PlayTogetherRoomStatus,
  type PlayTogetherRoomSummary,
} from "./types";

type RoomRow = {
  id: string;
  room_code: string;
  host_user_id: string;
  exam_id: number;
  exam_slug: string;
  exam_name: string;
  test_id: number;
  mock_identifier: string;
  test_title: string;
  duration_seconds: number;
  status: PlayTogetherRoomStatus;
  max_participants: number;
  min_participants: number;
  expires_at: string;
  started_at: string | null;
  ends_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
};

type ParticipantRow = {
  id: string;
  room_id: string;
  user_id: string;
  display_name: string;
  role: "host" | "member";
  is_ready: boolean;
  participation_state: PlayTogetherParticipationState;
  attempt_id: string | null;
  submission_key: string | null;
  joined_at: string;
  left_at: string | null;
  last_seen_at: string;
  completed_at: string | null;
};

export type PlayTogetherCatalogTestItem = {
  id: number;
  slug: string;
  mockIdentifier: string;
  title: string;
  durationMinutes: number;
  durationSeconds: number;
  totalQuestions: number | null;
  accessType: "free" | "premium";
  accessible: boolean;
};

export type PlayTogetherCatalogExamItem = {
  id: number;
  slug: string;
  name: string;
  tests: PlayTogetherCatalogTestItem[];
};

function unwrapSingleRpcRow<T>(data: T | T[] | null): T | null {
  if (Array.isArray(data)) return data[0] ?? null;
  return data;
}

function mapRoomRow(row: RoomRow): PlayTogetherRoomSummary {
  return {
    id: String(row.id),
    roomCode: String(row.room_code),
    hostUserId: String(row.host_user_id),
    examId: Number(row.exam_id),
    examSlug: String(row.exam_slug),
    examName: String(row.exam_name),
    testId: Number(row.test_id),
    mockIdentifier: String(row.mock_identifier),
    testTitle: String(row.test_title),
    durationSeconds: Number(row.duration_seconds),
    status: row.status,
    maxParticipants: Number(row.max_participants),
    minParticipants: Number(row.min_participants),
    expiresAt: String(row.expires_at),
    startedAt: row.started_at ? String(row.started_at) : null,
    endsAt: row.ends_at ? String(row.ends_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    cancelledAt: row.cancelled_at ? String(row.cancelled_at) : null,
    createdAt: String(row.created_at),
  };
}

function sanitizeDisplayName(value: unknown): string {
  if (typeof value !== "string") return "Student";
  const cleaned = value
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  if (!cleaned || cleaned.includes("@")) {
    return "Student";
  }
  return cleaned;
}

export async function resolveSafeStudentDisplayName(
  userId: string,
  userMetadata?: Record<string, unknown> | null,
): Promise<string> {
  try {
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("full_name, username")
      .eq("id", userId)
      .maybeSingle();

    const candidate =
      sanitizeDisplayName(profile?.full_name) !== "Student"
        ? sanitizeDisplayName(profile?.full_name)
        : sanitizeDisplayName(profile?.username) !== "Student"
          ? sanitizeDisplayName(profile?.username)
          : sanitizeDisplayName(userMetadata?.full_name);

    return candidate;
  } catch {
    return sanitizeDisplayName(userMetadata?.full_name);
  }
}

export async function getPlayTogetherEligibility(
  userId: string | null | undefined,
): Promise<PlayTogetherEligibility> {
  if (!userId) {
    return {
      eligible: false,
      reason: "unauthenticated",
      planCode: null,
      planName: null,
      message: "Sign in with a Plus or Pro subscription to use Play Together.",
    };
  }

  try {
    const [membership, subscriptionsResult] = await Promise.all([
      getAuthoritativePremiumMembership(userId),
      supabaseAdmin
        .from("subscriptions")
        .select("id, plan_id, status, start_date, end_date, updated_at, created_at")
        .eq("user_id", userId),
    ]);

    if (subscriptionsResult.error) {
      throw subscriptionsResult.error;
    }

    const subscriptionRows = subscriptionsResult.data ?? [];
    const planIds = [...new Set(subscriptionRows.map((row) => row.plan_id))];
    const { data: plans, error: plansError } = planIds.length
      ? await supabaseAdmin
          .from("plans")
          .select("id, code, name")
          .in("id", planIds)
      : { data: [], error: null };

    if (plansError) {
      throw plansError;
    }

    const planMap = new Map(
      (plans ?? []).map((plan) => [String(plan.id), plan]),
    );
    const now = getSupabaseServerNowMs();

    const activeSubscriptions = subscriptionRows
      .map((sub) => {
        const plan = planMap.get(String(sub.plan_id));
        const startsAt = sub.start_date ? Date.parse(sub.start_date) : 0;
        const endsAt = sub.end_date ? Date.parse(sub.end_date) : null;
        const isActive =
          sub.status.toLowerCase() === "active" &&
          startsAt <= now + START_CLOCK_SKEW_TOLERANCE_MS &&
          (endsAt === null || endsAt > now);
        return {
          ...sub,
          isActive,
          planCode: plan?.code?.trim().toLowerCase() ?? null,
          planName: plan?.name ?? null,
        };
      })
      .filter((sub) => sub.isActive);

    const eligibleSub =
      activeSubscriptions.find((sub) => canPlanUsePlayTogether(sub.planCode)) ??
      null;

    if (membership.isPremium && eligibleSub) {
      return {
        eligible: true,
        reason: "eligible",
        planCode: eligibleSub.planCode,
        planName: eligibleSub.planName,
        message: "Play Together is unlocked on your subscription.",
      };
    }

    const starterOrOtherActive =
      activeSubscriptions[0] ??
      (membership.isPremium && membership.planCode
        ? {
            planCode: membership.planCode.toLowerCase(),
            planName: membership.planName,
          }
        : null);

    if (
      starterOrOtherActive?.planCode === "starter" ||
      (membership.isPremium && starterOrOtherActive)
    ) {
      return {
        eligible: false,
        reason: "starter_plan",
        planCode: starterOrOtherActive.planCode,
        planName: starterOrOtherActive.planName,
        message:
          "Play Together is exclusive to Plus (₹249) and Pro (₹379) subscribers. Starter accounts cannot create or join rooms.",
      };
    }

    return {
      eligible: false,
      reason: "inactive_subscription",
      planCode: membership.planCode?.toLowerCase() ?? null,
      planName: membership.planName ?? null,
      message:
        "An active Plus (₹249) or Pro (₹379) subscription is required to use Play Together.",
    };
  } catch (error) {
    if (isPlayTogetherSchemaUnavailableError(error)) {
      return {
        eligible: false,
        reason: "schema_unavailable",
        planCode: null,
        planName: null,
        message: "Play Together database setup is pending migration.",
      };
    }
    throw error;
  }
}

async function resolveObjectiveMockTestForRoom(
  examSlug: string,
  mockIdentifier: string,
  userId: string,
) {
  if (!isExamSlug(examSlug)) {
    return { error: "Selected exam was not found.", status: 404 as const };
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(mockIdentifier)) {
    return { error: "Selected mock test was not found.", status: 404 as const };
  }

  const resolved = await resolveMockTestReference(examSlug, mockIdentifier);
  if (!resolved || !isTestPublished(resolved.test)) {
    return { error: "Selected mock test is not available.", status: 404 as const };
  }

  const [{ data: examRow }, blueprintResult, questionsResult, access, displayNumber] =
    await Promise.all([
      supabaseAdmin
        .from("exams")
        .select("id, name, slug")
        .eq("id", resolved.examId)
        .maybeSingle(),
      loadExamBlueprints(resolved.examId),
      supabaseAdmin
        .from("questions")
        .select("*")
        .eq("test_id", resolved.test.id)
        .order("question_number", { ascending: true }),
      canUserAccessTest(userId, resolved.test.id),
      getTestDisplayNumber(resolved.test, resolved.examId),
    ]);

  if ("error" in access) {
    return { error: "Unable to verify test access.", status: 500 as const };
  }
  if (!access.allowed) {
    return {
      error: "Your account does not have access to this mock test.",
      status: 403 as const,
    };
  }
  if (blueprintResult.error || !blueprintResult.blueprints) {
    return { error: "Unable to load exam blueprint.", status: 500 as const };
  }
  if (questionsResult.error) {
    return { error: "Unable to load test questions.", status: 500 as const };
  }

  const prepared = prepareTestWithBlueprint(
    resolved.test,
    blueprintResult.blueprints,
    examSlug,
  );
  const configuredTest = prepared.test;
  const runtimeConfig = getTestRuntimeConfig(configuredTest);
  const questions = mapQuestionsToBlueprintSections(
    (questionsResult.data ?? []) as MockQuestion[],
    prepared.blueprint,
  );

  if (runtimeConfig.isDescriptiveTest || runtimeConfig.isSkillTest) {
    return {
      error:
        "Descriptive and skill-only tests are not supported in Play Together. Choose an objective mock test.",
      status: 400 as const,
    };
  }

  const validation = validateTestForPublication(
    configuredTest,
    questions,
    examSlug,
    runtimeConfig,
  );
  if (!validation.valid) {
    return {
      error: "Selected mock test configuration is incomplete for live play.",
      status: 422 as const,
    };
  }

  const durationSeconds =
    runtimeConfig.timingMode === "sectional"
      ? runtimeConfig.sections.reduce(
          (sum, section) => sum + (section.durationSeconds ?? 0),
          0,
        )
      : runtimeConfig.durationSeconds ?? 0;

  if (!Number.isSafeInteger(durationSeconds) || durationSeconds <= 0) {
    return {
      error: "Selected mock test does not have a valid duration configured.",
      status: 422 as const,
    };
  }

  const numberLabel =
    displayNumber.number !== null
      ? `Mock Test ${displayNumber.number}`
      : String(configuredTest.title ?? resolved.canonicalIdentifier);

  return {
    examId: resolved.examId,
    examSlug,
    examName:
      typeof examRow?.name === "string" && examRow.name.trim()
        ? examRow.name.trim()
        : examSlug.toUpperCase(),
    test: configuredTest,
    testId: Number(configuredTest.id),
    mockIdentifier: resolved.canonicalIdentifier,
    testTitle:
      typeof configuredTest.title === "string" && configuredTest.title.trim()
        ? configuredTest.title.trim()
        : numberLabel,
    durationSeconds,
    runtimeConfig,
    questions,
  };
}

export async function listPlayTogetherExamCatalog(userId: string): Promise<{
  exams: PlayTogetherCatalogExamItem[];
}> {
  const { data: examRows, error: examsError } = await supabaseAdmin
    .from("exams")
    .select("id, slug, name, display_order")
    .eq("is_active", true)
    .order("display_order", { ascending: true });

  if (examsError) {
    throw new Error("Unable to load exams for Play Together.");
  }

  const supportedExams = (examRows ?? []).filter((exam) =>
    isExamSlug(String(exam.slug)),
  );
  if (supportedExams.length === 0) {
    return { exams: [] };
  }

  const examIds = supportedExams.map((exam) => Number(exam.id));
  const { data: testRows, error: testsError } = await supabaseAdmin
    .from("tests")
    .select("*")
    .in("exam_id", examIds)
    .order("display_order", { ascending: true })
    .order("id", { ascending: true });

  if (testsError) {
    throw new Error("Unable to load mock tests for Play Together.");
  }

  const publishedTests = (testRows ?? []).filter((test) => isTestPublished(test));
  if (publishedTests.length === 0) {
    return { exams: [] };
  }

  const [blueprintsByExam, accessEntries] = await Promise.all([
    Promise.all(
      examIds.map(async (examId) => {
        const res = await loadExamBlueprints(examId);
        return [examId, res.blueprints ?? []] as const;
      }),
    ),
    Promise.all(
      publishedTests.map(async (test) => {
        if (test.access_type !== "premium") {
          return [Number(test.id), true] as const;
        }
        const access = await canUserAccessTest(userId, Number(test.id));
        return [
          Number(test.id),
          "error" in access ? false : access.allowed,
        ] as const;
      }),
    ),
  ]);

  const blueprintMap = new Map(blueprintsByExam);
  const accessMap = new Map(accessEntries);

  const examsWithTests: PlayTogetherCatalogExamItem[] = [];

  for (const exam of supportedExams) {
    const examId = Number(exam.id);
    const examSlug = String(exam.slug);
    const examTests = publishedTests.filter(
      (test) => Number(test.exam_id) === examId,
    );

    const preparedTests: PlayTogetherCatalogTestItem[] = [];
    examTests.forEach((test, index) => {
      const prepared = prepareTestWithBlueprint(
        test,
        blueprintMap.get(examId) ?? [],
        examSlug,
      );
      const config = getTestRuntimeConfig(prepared.test);
      if (config.isDescriptiveTest || config.isSkillTest) {
        return;
      }

      const durationSeconds =
        config.timingMode === "sectional"
          ? config.sections.reduce(
              (sum, section) => sum + (section.durationSeconds ?? 0),
              0,
            )
          : config.durationSeconds ?? 0;

      if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        return;
      }

      const slug = String(test.slug ?? "");
      const title = String(test.title ?? `Mock Test ${index + 1}`);
      const mockIdentifier = `id-${Number(test.id)}`;

      preparedTests.push({
        id: Number(test.id),
        slug,
        mockIdentifier,
        title,
        durationMinutes: Math.max(1, Math.round(durationSeconds / 60)),
        durationSeconds,
        totalQuestions:
          typeof config.totalQuestions === "number"
            ? config.totalQuestions
            : null,
        accessType: test.access_type === "premium" ? "premium" : "free",
        accessible: accessMap.get(Number(test.id)) === true,
      });
    });

    if (preparedTests.length > 0) {
      examsWithTests.push({
        id: examId,
        slug: examSlug,
        name: String(exam.name),
        tests: preparedTests,
      });
    }
  }

  return { exams: examsWithTests };
}

async function ensureNoBlockingSoloAttempt(
  userId: string,
  testId: number,
  options?: {
    roomQuestions?: MockQuestion[];
    fallbackConfig?: TestRuntimeConfig;
    examSlug?: string;
    mockIdentifier?: string;
    testTitle?: string;
  },
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: soloAttempt, error } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id, submission_key, started_at, status, answers, config_snapshot",
    )
    .eq("user_id", userId)
    .eq("test_id", testId)
    .eq("status", "in_progress")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      status: 500,
      error: "Unable to verify existing mock test attempts.",
    };
  }
  if (!soloAttempt) return { ok: true };

  const { data: linkedPart } = await supabaseAdmin
    .from("play_together_participants")
    .select("room_id")
    .eq("attempt_id", soloAttempt.id)
    .maybeSingle();

  if (linkedPart) {
    const { data: linkedRoom } = await supabaseAdmin
      .from("play_together_rooms")
      .select("id, status, ends_at")
      .eq("id", linkedPart.room_id)
      .maybeSingle();

    const nowMsForRoom = getSupabaseServerNowMs();
    const roomStillActive =
      linkedRoom &&
      linkedRoom.status === "in_progress" &&
      (!linkedRoom.ends_at || Date.parse(String(linkedRoom.ends_at)) > nowMsForRoom);

    if (roomStillActive) {
      return {
        ok: false,
        status: 409,
        error:
          "You already have an active Play Together test in progress for this mock test.",
      };
    }
    // Otherwise linked Play Together room already ended; fall through to auto-finalize if expired.
  }

  const startedAtMs = Date.parse(String(soloAttempt.started_at));
  const snapshot =
    soloAttempt.config_snapshot &&
    typeof soloAttempt.config_snapshot === "object" &&
    !Array.isArray(soloAttempt.config_snapshot)
      ? getTestRuntimeConfig(
          soloAttempt.config_snapshot as Record<string, unknown>,
        )
      : options?.fallbackConfig ?? null;

  const maximumSeconds =
    snapshot?.timingMode === "sectional"
      ? snapshot.sections.reduce(
          (sum, section) => sum + (section.durationSeconds ?? 0),
          0,
        )
      : snapshot?.durationSeconds ?? 0;

  const nowMs = getSupabaseServerNowMs();
  const isExpired =
    Number.isFinite(startedAtMs) &&
    maximumSeconds > 0 &&
    nowMs >= startedAtMs + maximumSeconds * 1000;

  if (!isExpired) {
    return {
      ok: false,
      status: 409,
      error:
        "You currently have an active solo attempt on this mock test. Submit or quit that solo test first before using it in Play Together.",
    };
  }

  if (options?.roomQuestions && snapshot) {
    const savedAnswers =
      soloAttempt.answers &&
      typeof soloAttempt.answers === "object" &&
      !Array.isArray(soloAttempt.answers)
        ? (soloAttempt.answers as Record<string, string>)
        : {};
    const scoring = snapshot.isDescriptiveTest
      ? null
      : scoreTest(options.roomQuestions, savedAnswers, snapshot);

    await supabaseAdmin
      .from("test_attempts")
      .update({
        ...(scoring
          ? {
              score: scoring.score,
              correct_count: scoring.correct,
              wrong_count: scoring.wrong,
              unanswered_count: scoring.unanswered,
              accuracy: scoring.accuracy,
            }
          : {}),
        time_taken_seconds: maximumSeconds,
        submitted_at: new Date(
          startedAtMs + maximumSeconds * 1000,
        ).toISOString(),
        status: "completed",
      })
      .eq("id", soloAttempt.id)
      .eq("status", "in_progress");

    return { ok: true };
  }

  return {
    ok: false,
    status: 409,
    error:
      "You have an unfinalized solo attempt on this mock test. Open the test once to finalize it before joining Play Together.",
  };
}

export async function createPlayTogetherRoom(
  userId: string,
  displayName: string,
  examSlug: string,
  mockIdentifier: string,
) {
  const eligibility = await getPlayTogetherEligibility(userId);
  if (!eligibility.eligible) {
    return {
      status: eligibility.reason === "schema_unavailable" ? 503 : 403,
      error: eligibility.message,
    } as const;
  }

  const resolved = await resolveObjectiveMockTestForRoom(
    examSlug,
    mockIdentifier,
    userId,
  );
  if ("error" in resolved) {
    return { status: resolved.status, error: resolved.error } as const;
  }

  const soloCheck = await ensureNoBlockingSoloAttempt(userId, resolved.testId, {
    roomQuestions: resolved.questions,
    fallbackConfig: resolved.runtimeConfig,
  });
  if (!soloCheck.ok) {
    return { status: soloCheck.status, error: soloCheck.error } as const;
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const roomCode = generatePlayTogetherRoomCode();
    const { data, error } = await supabaseAdmin.rpc(
      "create_play_together_room",
      {
        p_host_user_id: userId,
        p_room_code: roomCode,
        p_exam_id: resolved.examId,
        p_exam_slug: resolved.examSlug,
        p_exam_name: resolved.examName,
        p_test_id: resolved.testId,
        p_mock_identifier: resolved.mockIdentifier,
        p_test_title: resolved.testTitle,
        p_duration_seconds: resolved.durationSeconds,
        p_display_name: displayName,
        p_expires_minutes: 120,
      },
    );

    if (!error) {
      const row = unwrapSingleRpcRow(data as RoomRow | RoomRow[] | null);
      if (!row) {
        return { status: 500, error: "Unable to create Play Together room." } as const;
      }
      return { status: 201, room: mapRoomRow(row) } as const;
    }

    if ((error as { code?: string }).code === "23505") {
      continue;
    }

    const mapped = mapPlayTogetherRpcError(error);
    return { status: mapped.status, error: mapped.message } as const;
  }

  return {
    status: 500,
    error: "Unable to allocate a unique room code. Please try again.",
  } as const;
}

export async function joinPlayTogetherRoom(
  userId: string,
  displayName: string,
  rawRoomCode: string,
) {
  const eligibility = await getPlayTogetherEligibility(userId);
  if (!eligibility.eligible) {
    return {
      status: eligibility.reason === "schema_unavailable" ? 503 : 403,
      error: eligibility.message,
    } as const;
  }

  const normalizedCode = normalizeRoomCode(rawRoomCode);
  const codeValidationError =
    getPlayTogetherRoomCodeValidationError(normalizedCode);
  if (codeValidationError) {
    return {
      status: 400,
      error: codeValidationError,
    } as const;
  }

  // Pre-check solo attempt conflict only if room exists cleanly
  const { data: preRoom } = await supabaseAdmin
    .from("play_together_rooms")
    .select("test_id, status")
    .eq("room_code", normalizedCode)
    .maybeSingle();

  if (preRoom && preRoom.status === "waiting") {
    const soloCheck = await ensureNoBlockingSoloAttempt(
      userId,
      Number(preRoom.test_id),
    );
    if (!soloCheck.ok) {
      return { status: soloCheck.status, error: soloCheck.error } as const;
    }
  }

  const { data, error } = await supabaseAdmin.rpc("join_play_together_room", {
    p_user_id: userId,
    p_room_code: normalizedCode,
    p_display_name: displayName,
  });

  if (error) {
    if ((error.message ?? "").toLowerCase().includes("has expired")) {
      await supabaseAdmin
        .from("play_together_rooms")
        .update({ status: "expired" })
        .eq("room_code", normalizedCode)
        .eq("status", "waiting");
    }
    const mapped = mapPlayTogetherRpcError(error);
    return { status: mapped.status, error: mapped.message } as const;
  }

  const row = unwrapSingleRpcRow(data as RoomRow | RoomRow[] | null);
  if (!row) {
    return { status: 404, error: "Room not found." } as const;
  }
  return { status: 200, room: mapRoomRow(row) } as const;
}

export async function provisionSynchronizedAttemptsForRoom(
  roomRow: RoomRow,
) {
  const { data: participants, error: participantsError } = await supabaseAdmin
    .from("play_together_participants")
    .select("*")
    .eq("room_id", roomRow.id)
    .eq("participation_state", "in_test");

  if (participantsError || !participants) {
    throw new Error("Unable to load participants for synchronized start.");
  }

  const unlinked = (participants as ParticipantRow[]).filter(
    (part) => !part.attempt_id,
  );
  if (unlinked.length === 0) return;

  const resolvedTest = await resolveMockTestReference(
    roomRow.exam_slug,
    roomRow.mock_identifier,
  );
  if (!resolvedTest) {
    throw new Error("Unable to load room mock test configuration.");
  }

  const [questionsResult, blueprintResult] = await Promise.all([
    supabaseAdmin
      .from("questions")
      .select("*")
      .eq("test_id", resolvedTest.test.id)
      .order("question_number", { ascending: true }),
    loadExamBlueprints(resolvedTest.examId),
  ]);

  if (questionsResult.error || blueprintResult.error || !blueprintResult.blueprints) {
    throw new Error("Unable to load questions or blueprint for synchronized room start.");
  }

  const prepared = prepareTestWithBlueprint(
    resolvedTest.test,
    blueprintResult.blueprints,
    roomRow.exam_slug,
  );
  const configuredTest = prepared.test;
  const runtimeConfig = getTestRuntimeConfig(configuredTest);
  const typedQuestions = mapQuestionsToBlueprintSections(
    (questionsResult.data ?? []) as MockQuestion[],
    prepared.blueprint,
  );

  const startedAtIso = roomRow.started_at ?? new Date().toISOString();
  const startedAtMs = Date.parse(startedAtIso);
  const initialTimerState = createSectionTimerState(runtimeConfig, startedAtMs);
  const configSnapshot = {
    ...runtimeConfig,
    selectedBranch: null,
    sectionTimingSections: getQuestionSectionTimingSections(
      { ...runtimeConfig, selectedBranch: null },
      typedQuestions,
    ),
    ...(initialTimerState ? { sectionTimerState: initialTimerState } : {}),
  };

  await Promise.all(
    unlinked.map(async (participant) => {
      await ensureNoBlockingSoloAttempt(
        participant.user_id,
        Number(roomRow.test_id),
        {
          roomQuestions: typedQuestions,
          fallbackConfig: runtimeConfig,
        },
      );

      const submissionKey = crypto.randomUUID();
      const { data: attemptRow, error: insertError } = await supabaseAdmin
        .from("test_attempts")
        .insert({
          user_id: participant.user_id,
          test_id: Number(roomRow.test_id),
          submission_key: submissionKey,
          started_at: startedAtIso,
          status: "in_progress",
          answer_visibility_mode: "exam",
          answers: {},
          config_snapshot: configSnapshot,
          submitted_at: null,
        })
        .select("id, submission_key")
        .maybeSingle();

      let finalAttemptId = attemptRow?.id ? String(attemptRow.id) : null;
      let finalSubmissionKey = attemptRow?.submission_key
        ? String(attemptRow.submission_key)
        : null;

      if (insertError?.code === "23505") {
        // Concurrent start race or already provisioned attempt for this exact user & test
        const { data: existingSyncAttempt } = await supabaseAdmin
          .from("test_attempts")
          .select("id, submission_key")
          .eq("user_id", participant.user_id)
          .eq("test_id", Number(roomRow.test_id))
          .eq("status", "in_progress")
          .order("started_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (existingSyncAttempt?.id && existingSyncAttempt?.submission_key) {
          finalAttemptId = String(existingSyncAttempt.id);
          finalSubmissionKey = String(existingSyncAttempt.submission_key);
        }
      } else if (insertError || !attemptRow) {
        console.error(
          "Failed provisioning Play Together attempt:",
          insertError,
        );
        return;
      }

      if (!finalAttemptId || !finalSubmissionKey) {
        return;
      }

      await supabaseAdmin
        .from("play_together_participants")
        .update({
          attempt_id: finalAttemptId,
          submission_key: finalSubmissionKey,
          last_seen_at: new Date().toISOString(),
        })
        .eq("id", participant.id)
        .is("attempt_id", null);
    }),
  );
}

async function finalizeExpiredInProgressRoomIfNeeded(
  roomRow: RoomRow,
  participants: ParticipantRow[],
): Promise<{ room: RoomRow; participants: ParticipantRow[] }> {
  const nowMs = getSupabaseServerNowMs();
  if (
    roomRow.status !== "in_progress" ||
    !roomRow.ends_at ||
    Date.parse(roomRow.ends_at) > nowMs
  ) {
    return { room: roomRow, participants };
  }

  const stillInTest = participants.filter(
    (part) => part.participation_state === "in_test",
  );

  if (stillInTest.length > 0) {
    const resolvedTest = await resolveMockTestReference(
      roomRow.exam_slug,
      roomRow.mock_identifier,
    );
    const [questionsResult, blueprintResult] = resolvedTest
      ? await Promise.all([
          supabaseAdmin
            .from("questions")
            .select("*")
            .eq("test_id", resolvedTest.test.id)
            .order("question_number", { ascending: true }),
          loadExamBlueprints(resolvedTest.examId),
        ])
      : [{ data: null, error: null }, { blueprints: null, error: null }];

    const prepared =
      resolvedTest && blueprintResult.blueprints
        ? prepareTestWithBlueprint(
            resolvedTest.test,
            blueprintResult.blueprints,
            roomRow.exam_slug,
          )
        : null;
    const fallbackConfig = prepared
      ? getTestRuntimeConfig(prepared.test)
      : null;
    const typedQuestions =
      prepared && questionsResult.data
        ? mapQuestionsToBlueprintSections(
            questionsResult.data as MockQuestion[],
            prepared.blueprint,
          )
        : [];

    for (const part of stillInTest) {
      if (!part.attempt_id) {
        await supabaseAdmin
          .from("play_together_participants")
          .update({ participation_state: "abandoned" })
          .eq("id", part.id)
          .eq("participation_state", "in_test");
        continue;
      }

      const { data: attempt } = await supabaseAdmin
        .from("test_attempts")
        .select("id, submission_key, started_at, status, answers, config_snapshot")
        .eq("id", part.attempt_id)
        .eq("user_id", part.user_id)
        .maybeSingle();

      if (attempt && attempt.status === "in_progress" && fallbackConfig) {
        const snapshot =
          attempt.config_snapshot &&
          typeof attempt.config_snapshot === "object" &&
          !Array.isArray(attempt.config_snapshot)
            ? getTestRuntimeConfig(
                attempt.config_snapshot as Record<string, unknown>,
              )
            : fallbackConfig;

        const savedAnswers =
          attempt.answers &&
          typeof attempt.answers === "object" &&
          !Array.isArray(attempt.answers)
            ? (attempt.answers as Record<string, string>)
            : {};

        const scoring = snapshot.isDescriptiveTest
          ? null
          : scoreTest(typedQuestions, savedAnswers, snapshot);

        const submittedAt = roomRow.ends_at;
        const { data: updatedAttempt } = await supabaseAdmin
          .from("test_attempts")
          .update({
            ...(scoring
              ? {
                  score: scoring.score,
                  correct_count: scoring.correct,
                  wrong_count: scoring.wrong,
                  unanswered_count: scoring.unanswered,
                  accuracy: scoring.accuracy,
                }
              : {}),
            time_taken_seconds: Number(roomRow.duration_seconds),
            submitted_at: submittedAt,
            status: "completed",
          })
          .eq("id", attempt.id)
          .eq("status", "in_progress")
          .select("id, submitted_at")
          .maybeSingle();

        if (updatedAttempt) {
          await emitAttemptResultNotification({
            userId: part.user_id,
            attemptId: updatedAttempt.id,
            testId: Number(roomRow.test_id),
            testTitle: roomRow.test_title,
            examSlug: roomRow.exam_slug,
            mockIdentifier: roomRow.mock_identifier,
            score: scoring?.score ?? null,
            isDescriptive: false,
          });
        }

        await supabaseAdmin
          .from("play_together_participants")
          .update({
            participation_state: "completed",
            completed_at: submittedAt,
          })
          .eq("id", part.id)
          .eq("participation_state", "in_test");
      } else if (attempt?.status === "completed") {
        await supabaseAdmin
          .from("play_together_participants")
          .update({
            participation_state: "completed",
            completed_at: roomRow.ends_at,
          })
          .eq("id", part.id)
          .eq("participation_state", "in_test");
      }
    }
  }

  const completedAt = roomRow.ends_at;
  await supabaseAdmin
    .from("play_together_rooms")
    .update({
      status: "completed",
      completed_at: completedAt,
    })
    .eq("id", roomRow.id)
    .eq("status", "in_progress");

  const [{ data: refreshedRoom }, { data: refreshedParts }] = await Promise.all([
    supabaseAdmin
      .from("play_together_rooms")
      .select("*")
      .eq("id", roomRow.id)
      .single(),
    supabaseAdmin
      .from("play_together_participants")
      .select("*")
      .eq("room_id", roomRow.id)
      .order("joined_at", { ascending: true }),
  ]);

  return {
    room: (refreshedRoom as RoomRow | null) ?? roomRow,
    participants: (refreshedParts as ParticipantRow[] | null) ?? participants,
  };
}

export async function getPlayTogetherRoomSnapshot(
  userId: string,
  roomCodeRaw: string,
): Promise<
  | { status: 200; snapshot: PlayTogetherRoomSnapshot }
  | { status: number; error: string }
> {
  const normalizedCode = normalizeRoomCode(roomCodeRaw);
  if (!isValidRoomCodeFormat(normalizedCode)) {
    return { status: 400, error: "Invalid room code." };
  }

  const { data: roomData, error: roomError } = await supabaseAdmin
    .from("play_together_rooms")
    .select("*")
    .eq("room_code", normalizedCode)
    .maybeSingle();

  if (roomError) {
    const mapped = mapPlayTogetherRpcError(roomError);
    return { status: mapped.status, error: mapped.message };
  }
  if (!roomData) {
    return { status: 404, error: "Room not found." };
  }

  let room = roomData as RoomRow;

  if (room.status === "waiting" && Date.parse(room.expires_at) <= getSupabaseServerNowMs()) {
    const { data: expiredRoom } = await supabaseAdmin
      .from("play_together_rooms")
      .update({ status: "expired" })
      .eq("id", room.id)
      .eq("status", "waiting")
      .select("*")
      .maybeSingle();
    if (expiredRoom) {
      room = expiredRoom as RoomRow;
    }
  }

  const { data: partsData, error: partsError } = await supabaseAdmin
    .from("play_together_participants")
    .select("*")
    .eq("room_id", room.id)
    .order("joined_at", { ascending: true });

  if (partsError) {
    return { status: 500, error: "Unable to load room participants." };
  }

  let participants = (partsData ?? []) as ParticipantRow[];
  const membership = participants.find((part) => part.user_id === userId);
  if (!membership || membership.participation_state === "left") {
    return {
      status: 403,
      error: "This room is private. Join using the valid room code first.",
    };
  }

  if (room.status === "waiting" || room.status === "in_progress") {
    const eligibility = await getPlayTogetherEligibility(userId);
    if (!eligibility.eligible) {
      return {
        status: eligibility.reason === "schema_unavailable" ? 503 : 403,
        error: eligibility.message,
      };
    }
  }

  if (room.status === "in_progress") {
    const reconciled = await finalizeExpiredInProgressRoomIfNeeded(
      room,
      participants,
    );
    room = reconciled.room;
    participants = reconciled.participants;
  }

  const activeParticipant =
    participants.find((part) => part.user_id === userId) ?? membership;

  const visibleParticipants = participants.filter(
    (part) => part.participation_state !== "left",
  );

  const attemptIds = visibleParticipants
    .map((part) => part.attempt_id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);

  const attemptsById = new Map<string, ComparisonSourceAttempt>();
  if (attemptIds.length > 0) {
    const { data: attemptRows } = await supabaseAdmin
      .from("test_attempts")
      .select(
        "id, status, score, accuracy, correct_count, wrong_count, unanswered_count, time_taken_seconds, submitted_at",
      )
      .in("id", attemptIds)
      .eq("status", "completed");

    for (const row of (attemptRows ?? []) as ComparisonSourceAttempt[]) {
      attemptsById.set(row.id, row);
    }
  }

  const comparison: PlayTogetherComparisonEntry[] =
    room.status === "in_progress" || room.status === "completed"
      ? computeRoomComparisonEntries(
          visibleParticipants.map((part) => ({
            id: part.id,
            userId: part.user_id,
            displayName: part.display_name,
            role: part.role,
            participationState: part.participation_state,
            attemptId: part.attempt_id,
          })),
          attemptsById,
          userId,
        )
      : [];

  const joinedCount = visibleParticipants.filter(
    (part) => part.participation_state === "joined",
  ).length;
  const allReady =
    joinedCount >= room.min_participants &&
    visibleParticipants
      .filter((part) => part.participation_state === "joined")
      .every((part) => part.is_ready);

  let startBlockedReason: string | null = null;
  if (room.status === "waiting") {
    if (joinedCount < room.min_participants) {
      startBlockedReason = `Waiting for at least ${room.min_participants} participants (${joinedCount}/${room.min_participants} joined).`;
    } else if (!allReady) {
      startBlockedReason = "All participants must mark Ready before starting.";
    }
  }

  const nowMs = getSupabaseServerNowMs();

  return {
    status: 200,
    snapshot: {
      room: mapRoomRow(room),
      participants: visibleParticipants.map(
        (part): PlayTogetherParticipantSummary => ({
          id: part.id,
          userId: part.user_id,
          displayName: part.display_name,
          role: part.role,
          isReady: part.is_ready,
          participationState: part.participation_state,
          joinedAt: part.joined_at,
          completedAt: part.completed_at,
          isCurrentUser: part.user_id === userId,
        }),
      ),
      currentUser: {
        userId,
        role: activeParticipant.role,
        isReady: activeParticipant.is_ready,
        participationState: activeParticipant.participation_state,
        attemptId: activeParticipant.attempt_id,
        submissionKey: activeParticipant.submission_key,
      },
      comparison,
      canStart:
        room.status === "waiting" &&
        activeParticipant.role === "host" &&
        joinedCount >= room.min_participants &&
        allReady,
      startBlockedReason,
      serverNow: new Date(nowMs).toISOString(),
      remainingSeconds: computeRoomRemainingSeconds(room.ends_at, nowMs),
    },
  };
}

export async function getActiveAndRecentPlayTogetherRooms(userId: string) {
  try {
    await supabaseAdmin.rpc("expire_stale_play_together_rooms");

    const { data: memberships, error } = await supabaseAdmin
      .from("play_together_participants")
      .select("room_id, role, participation_state, joined_at")
      .eq("user_id", userId)
      .in("participation_state", ["joined", "in_test", "completed", "abandoned"])
      .order("joined_at", { ascending: false })
      .limit(10);

    if (error) {
      if (isPlayTogetherSchemaUnavailableError(error)) {
        return { schemaUnavailable: true, activeRoom: null, recentRooms: [] };
      }
      throw error;
    }

    const roomIds = (memberships ?? []).map((m) => String(m.room_id));
    if (roomIds.length === 0) {
      return { schemaUnavailable: false, activeRoom: null, recentRooms: [] };
    }

    const { data: rooms, error: roomsError } = await supabaseAdmin
      .from("play_together_rooms")
      .select("*")
      .in("id", roomIds)
      .order("created_at", { ascending: false });

    if (roomsError) {
      throw roomsError;
    }

    const roomMap = new Map(
      (rooms ?? []).map((r) => [String(r.id), mapRoomRow(r as RoomRow)]),
    );
    const nowMs = getSupabaseServerNowMs();

    let activeRoom: PlayTogetherRoomSummary | null = null;
    const recentRooms: PlayTogetherRoomSummary[] = [];

    for (const membership of memberships ?? []) {
      const room = roomMap.get(String(membership.room_id));
      if (!room) continue;
      const isWaitingActive =
        room.status === "waiting" &&
        membership.participation_state === "joined" &&
        Date.parse(room.expiresAt) > nowMs;
      const isInProgressActive =
        room.status === "in_progress" &&
        (membership.participation_state === "in_test" ||
          membership.participation_state === "completed") &&
        (!room.endsAt || Date.parse(room.endsAt) > nowMs);

      if (!activeRoom && (isWaitingActive || isInProgressActive)) {
        activeRoom = room;
      } else if (room.status === "completed") {
        recentRooms.push(room);
      }
    }

    return {
      schemaUnavailable: false,
      activeRoom,
      recentRooms: recentRooms.slice(0, 5),
    };
  } catch (error) {
    if (isPlayTogetherSchemaUnavailableError(error)) {
      return { schemaUnavailable: true, activeRoom: null, recentRooms: [] };
    }
    throw error;
  }
}

export async function setParticipantReadyState(
  userId: string,
  roomCodeRaw: string,
  isReady: boolean,
) {
  const eligibility = await getPlayTogetherEligibility(userId);
  if (!eligibility.eligible) {
    return {
      status: eligibility.reason === "schema_unavailable" ? 503 : 403,
      error: eligibility.message,
    } as const;
  }

  const normalizedCode = normalizeRoomCode(roomCodeRaw);
  const { data: room } = await supabaseAdmin
    .from("play_together_rooms")
    .select("id")
    .eq("room_code", normalizedCode)
    .maybeSingle();

  if (!room) {
    return { status: 404, error: "Room not found." } as const;
  }

  const { error } = await supabaseAdmin.rpc("set_play_together_ready", {
    p_user_id: userId,
    p_room_id: room.id,
    p_is_ready: isReady,
  });

  if (error) {
    if ((error.message ?? "").toLowerCase().includes("has expired")) {
      await supabaseAdmin
        .from("play_together_rooms")
        .update({ status: "expired" })
        .eq("id", room.id)
        .eq("status", "waiting");
    }
    const mapped = mapPlayTogetherRpcError(error);
    return { status: mapped.status, error: mapped.message } as const;
  }

  return getPlayTogetherRoomSnapshot(userId, normalizedCode);
}

export async function startPlayTogetherRoomSession(
  userId: string,
  roomCodeRaw: string,
) {
  const eligibility = await getPlayTogetherEligibility(userId);
  if (!eligibility.eligible) {
    return {
      status: eligibility.reason === "schema_unavailable" ? 503 : 403,
      error: eligibility.message,
    } as const;
  }

  const normalizedCode = normalizeRoomCode(roomCodeRaw);
  const { data: roomLookup } = await supabaseAdmin
    .from("play_together_rooms")
    .select("id, test_id")
    .eq("room_code", normalizedCode)
    .maybeSingle();

  if (!roomLookup) {
    return { status: 404, error: "Room not found." } as const;
  }

  // Ensure no active unfinalized solo attempt on any participant blocks synchronized attempt creation.
  const { data: joinedParts } = await supabaseAdmin
    .from("play_together_participants")
    .select("user_id")
    .eq("room_id", roomLookup.id)
    .eq("participation_state", "joined");

  for (const part of joinedParts ?? []) {
    const soloCheck = await ensureNoBlockingSoloAttempt(
      String(part.user_id),
      Number(roomLookup.test_id),
    );
    if (!soloCheck.ok) {
      return {
        status: soloCheck.status,
        error:
          String(part.user_id) === userId
            ? soloCheck.error
            : "Another participant currently has an active solo attempt on this test. Ask them to submit or quit it first.",
      } as const;
    }
  }

  const { data: startedData, error: startError } = await supabaseAdmin.rpc(
    "start_play_together_room",
    {
      p_user_id: userId,
      p_room_id: roomLookup.id,
    },
  );

  if (startError) {
    if ((startError.message ?? "").toLowerCase().includes("has expired")) {
      await supabaseAdmin
        .from("play_together_rooms")
        .update({ status: "expired" })
        .eq("id", roomLookup.id)
        .eq("status", "waiting");
    }
    const mapped = mapPlayTogetherRpcError(startError);
    return { status: mapped.status, error: mapped.message } as const;
  }

  const startedRoom = unwrapSingleRpcRow(
    startedData as RoomRow | RoomRow[] | null,
  );
  if (!startedRoom) {
    return { status: 500, error: "Unable to start Play Together room." } as const;
  }

  await provisionSynchronizedAttemptsForRoom(startedRoom);

  return getPlayTogetherRoomSnapshot(userId, normalizedCode);
}

export async function leavePlayTogetherRoomSession(
  userId: string,
  roomCodeRaw: string,
) {
  const normalizedCode = normalizeRoomCode(roomCodeRaw);
  const { data: room } = await supabaseAdmin
    .from("play_together_rooms")
    .select("id")
    .eq("room_code", normalizedCode)
    .maybeSingle();

  if (!room) {
    return { status: 404, error: "Room not found." } as const;
  }

  const { data, error } = await supabaseAdmin.rpc("leave_play_together_room", {
    p_user_id: userId,
    p_room_id: room.id,
  });

  if (error) {
    const mapped = mapPlayTogetherRpcError(error);
    return { status: mapped.status, error: mapped.message } as const;
  }

  return { status: 200, result: data } as const;
}

export async function cancelPlayTogetherRoomSession(
  userId: string,
  roomCodeRaw: string,
) {
  const normalizedCode = normalizeRoomCode(roomCodeRaw);
  const { data: room } = await supabaseAdmin
    .from("play_together_rooms")
    .select("id")
    .eq("room_code", normalizedCode)
    .maybeSingle();

  if (!room) {
    return { status: 404, error: "Room not found." } as const;
  }

  const { error } = await supabaseAdmin.rpc("cancel_play_together_room", {
    p_user_id: userId,
    p_room_id: room.id,
  });

  if (error) {
    const mapped = mapPlayTogetherRpcError(error);
    return { status: mapped.status, error: mapped.message } as const;
  }

  return getPlayTogetherRoomSnapshot(userId, normalizedCode);
}
