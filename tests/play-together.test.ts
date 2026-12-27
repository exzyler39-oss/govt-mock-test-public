import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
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
} from "@/lib/play-together/types";

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

test("Play Together plan eligibility strictly allows Plus & Pro and rejects Starter/free/legacy", () => {
  assert.equal(canPlanUsePlayTogether("plus"), true);
  assert.equal(canPlanUsePlayTogether("PLUS"), true);
  assert.equal(canPlanUsePlayTogether("pro"), true);
  assert.equal(canPlanUsePlayTogether("Pro"), true);

  assert.equal(canPlanUsePlayTogether("starter"), false);
  assert.equal(canPlanUsePlayTogether("STARTER"), false);
  assert.equal(canPlanUsePlayTogether("free"), false);
  assert.equal(canPlanUsePlayTogether("monthly"), false);
  assert.equal(canPlanUsePlayTogether("yearly"), false);
  assert.equal(canPlanUsePlayTogether(null), false);
  assert.equal(canPlanUsePlayTogether(undefined), false);
  assert.equal(canPlanUsePlayTogether(""), false);
});

test("Room code normalization, cryptographic generation, and countdown calculation work securely", () => {
  assert.equal(normalizeRoomCode("  gmt-7k9p2 "), "GMT7K9P2");
  assert.equal(isValidRoomCodeFormat("gmt7k9p2"), true);
  assert.equal(isValidRoomCodeFormat("GMT7291"), true);
  assert.equal(isValidRoomCodeFormat("BADCODE"), false);
  assert.equal(isValidRoomCodeFormat("GMT"), false);
  assert.equal(getPlayTogetherRoomCodeValidationError("GMT7K9P2"), null);
  assert.match(
    getPlayTogetherRoomCodeValidationError("DEMOREF9") ?? "",
    /referral coupon/i,
  );
  assert.match(
    getPlayTogetherRoomCodeValidationError("GMT") ?? "",
    /GMT/i,
  );

  const generated = new Set<string>();
  for (let i = 0; i < 50; i += 1) {
    const code = generatePlayTogetherRoomCode();
    assert.equal(isValidRoomCodeFormat(code), true);
    assert.equal(code.startsWith("GMT"), true);
    assert.equal(code.length, 8);
    generated.add(code);
  }
  assert.equal(generated.size >= 45, true);

  assert.equal(
    computeRoomRemainingSeconds("2026-12-19T12:10:00.000Z", Date.parse("2026-12-19T12:00:00.000Z")),
    600,
  );
  assert.equal(
    computeRoomRemainingSeconds("2026-12-19T11:55:00.000Z", Date.parse("2026-12-19T12:00:00.000Z")),
    0,
  );
});

test("Room comparison ranking sorts completed participants accurately without exposing private answers", () => {
  const attempts = new Map([
    [
      "att-1",
      {
        id: "att-1",
        status: "completed",
        score: 142.5,
        accuracy: 88.5,
        correct_count: 75,
        wrong_count: 15,
        unanswered_count: 10,
        time_taken_seconds: 2800,
        submitted_at: "2026-12-19T12:46:40.000Z",
      },
    ],
    [
      "att-2",
      {
        id: "att-2",
        status: "completed",
        score: 142.5,
        accuracy: 88.5,
        correct_count: 75,
        wrong_count: 15,
        unanswered_count: 10,
        time_taken_seconds: 2650,
        submitted_at: "2026-12-19T12:44:10.000Z",
      },
    ],
  ]);

  const entries = computeRoomComparisonEntries(
    [
      {
        id: "p-1",
        userId: "u-1",
        displayName: "Aarav",
        role: "host",
        participationState: "completed",
        attemptId: "att-1",
      },
      {
        id: "p-2",
        userId: "u-2",
        displayName: "Bhavna",
        role: "member",
        participationState: "completed",
        attemptId: "att-2",
      },
      {
        id: "p-3",
        userId: "u-3",
        displayName: "Chirag",
        role: "member",
        participationState: "in_test",
        attemptId: "att-3",
      },
      {
        id: "p-4",
        userId: "u-4",
        displayName: "LeftUser",
        role: "member",
        participationState: "left",
        attemptId: null,
      },
    ],
    attempts,
    "u-1",
  );

  assert.equal(entries.length, 3);
  assert.equal(entries[0].displayName, "Bhavna");
  assert.equal(entries[0].rank, 1);
  assert.equal(entries[1].displayName, "Aarav");
  assert.equal(entries[1].rank, 2);
  assert.equal(entries[1].isCurrentUser, true);
  assert.equal(entries[2].displayName, "Chirag");
  assert.equal(entries[2].rank, null);
  assert.equal(entries[2].score, null);
  assert.equal("answers" in entries[0], false);
});

test("RPC error mapper classifies Starter rejection, concurrency conflicts, and pending schema safely", () => {
  assert.equal(
    isPlayTogetherSchemaUnavailableError({
      code: "PGRST205",
      message: "Could not find the table 'public.play_together_rooms' in the schema cache",
    }),
    true,
  );

  assert.equal(
    mapPlayTogetherRpcError({
      message: "Active Plus or Pro subscription required for Play Together",
    }).status,
    403,
  );
  assert.equal(
    mapPlayTogetherRpcError({
      message: "Room is full (maximum 3 students)",
    }).status,
    409,
  );
  assert.equal(
    mapPlayTogetherRpcError({
      message: "Test already in progress — new participants cannot join",
    }).status,
    409,
  );
  assert.equal(
    mapPlayTogetherRpcError({
      message: "All participants must mark Ready before starting",
    }).status,
    409,
  );
});

test("Play Together API routes enforce auth, Starter rejection (403), Plus/Pro access, and reconnection invariants", async () => {
  let currentUserId: string | null = "starter-user-1";
  let currentPlanCode: "starter" | "plus" | "pro" | null = "starter";
  let joinAttemptCount = 0;

  mock.module("@/lib/supabase/server", {
    namedExports: {
      createClient: async () => ({
        auth: {
          getUser: async () =>
            currentUserId
              ? {
                  data: {
                    user: {
                      id: currentUserId,
                      user_metadata: { full_name: "Test Student" },
                    },
                  },
                  error: null,
                }
              : { data: { user: null }, error: null },
        },
      }),
    },
  });

  mock.module("@/lib/supabase/admin", {
    namedExports: {
      supabaseAdmin: {},
    },
  });

  mock.module("@/lib/play-together/service", {
    namedExports: {
      getPlayTogetherEligibility: async (userId: string | null) => {
        if (!userId) {
          return {
            eligible: false,
            reason: "unauthenticated",
            planCode: null,
            planName: null,
            message: "Sign in required.",
          };
        }
        if (currentPlanCode === "starter") {
          return {
            eligible: false,
            reason: "starter_plan",
            planCode: "starter",
            planName: "Starter",
            message: "Starter plan cannot access Play Together.",
          };
        }
        return {
          eligible: true,
          reason: "eligible",
          planCode: currentPlanCode,
          planName: currentPlanCode === "pro" ? "Pro" : "Plus",
          message: "Eligible",
        };
      },
      resolveSafeStudentDisplayName: async () => "Test Student",
      getActiveAndRecentPlayTogetherRooms: async () => ({
        schemaUnavailable: false,
        activeRoom: null,
        recentRooms: [],
      }),
      createPlayTogetherRoom: async () => ({
        status: 201,
        room: {
          id: "room-uuid-1",
          roomCode: "GMT7K9P2",
          hostUserId: currentUserId ?? "",
          examId: 1,
          examSlug: "ssc-cgl",
          examName: "SSC CGL",
          testId: 101,
          mockIdentifier: "id-101",
          testTitle: "SSC CGL Mock 1",
          durationSeconds: 3600,
          status: "waiting",
          maxParticipants: 3,
          minParticipants: 2,
          expiresAt: "2026-12-20T00:00:00.000Z",
          startedAt: null,
          endsAt: null,
          completedAt: null,
          cancelledAt: null,
          createdAt: "2026-12-19T22:00:00.000Z",
        },
      }),
      joinPlayTogetherRoom: async (_uid: string, _name: string, code: string) => {
        joinAttemptCount += 1;
        if (joinAttemptCount > 1) {
          return {
            status: 409,
            error: "Test already in progress — new participants cannot join",
          };
        }
        return {
          status: 200,
          room: {
            id: "room-uuid-1",
            roomCode: code,
            hostUserId: "host-1",
            examId: 1,
            examSlug: "ssc-cgl",
            examName: "SSC CGL",
            testId: 101,
            mockIdentifier: "id-101",
            testTitle: "SSC CGL Mock 1",
            durationSeconds: 3600,
            status: "waiting",
            maxParticipants: 3,
            minParticipants: 2,
            expiresAt: "2026-12-20T00:00:00.000Z",
            startedAt: null,
            endsAt: null,
            completedAt: null,
            cancelledAt: null,
            createdAt: "2026-12-19T22:00:00.000Z",
          },
        };
      },
      listPlayTogetherExamCatalog: async () => ({ exams: [] }),
    },
  });

  const createRoomRoute = await import("@/app/api/play-together/rooms/route");
  const joinRoomRoute = await import("@/app/api/play-together/rooms/join/route");
  const hubRoute = await import("@/app/api/play-together/route");

  // Starter user rejected on create & join
  const starterCreateRes = await createRoomRoute.POST(
    new Request("http://localhost:3000/api/play-together/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ examSlug: "ssc-cgl", mockId: "id-101" }),
    }),
  );
  assert.equal(starterCreateRes.status, 403);

  const starterJoinRes = await joinRoomRoute.POST(
    new Request("http://localhost:3000/api/play-together/rooms/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomCode: "GMT7K9P2" }),
    }),
  );
  assert.equal(starterJoinRes.status, 403);

  // Plus user allowed to create & join
  currentPlanCode = "plus";
  const plusCreateRes = await createRoomRoute.POST(
    new Request("http://localhost:3000/api/play-together/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ examSlug: "ssc-cgl", mockId: "id-101" }),
    }),
  );
  assert.equal(plusCreateRes.status, 201);

  // Pro user allowed to join while waiting, blocked once in progress
  currentPlanCode = "pro";
  const proJoinOk = await joinRoomRoute.POST(
    new Request("http://localhost:3000/api/play-together/rooms/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomCode: "GMT7K9P2" }),
    }),
  );
  assert.equal(proJoinOk.status, 200);

  const lateJoinRejected = await joinRoomRoute.POST(
    new Request("http://localhost:3000/api/play-together/rooms/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomCode: "GMT7K9P2" }),
    }),
  );
  assert.equal(lateJoinRejected.status, 409);

  // Unauthenticated caller cannot create room and hub returns authenticated: false
  currentUserId = null;
  const guestCreateRes = await createRoomRoute.POST(
    new Request("http://localhost:3000/api/play-together/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ examSlug: "ssc-cgl", mockId: "id-101" }),
    }),
  );
  assert.equal(guestCreateRes.status, 401);

  const guestHubRes = await hubRoute.GET();
  assert.equal(guestHubRes.status, 200);
  const guestHubBody = (await guestHubRes.json()) as { authenticated: boolean };
  assert.equal(guestHubBody.authenticated, false);
});

test("Migration, subscription comparison, UI placements, and attempt-sync contracts are intact", () => {
  const migrationSql = readRepoFile(
    "supabase/migrations/20261219000000_play_together_rooms.sql",
  );
  const subscriptionPage = readRepoFile("app/subscription/page.tsx");
  const homePage = readRepoFile("app/page.tsx");
  const dashboardPage = readRepoFile("app/dashboard/page.tsx");
  const proxyFile = readRepoFile("proxy.ts");
  const attemptRoute = readRepoFile(
    "app/api/tests/[examSlug]/[mockId]/attempt/route.ts",
  );
  const mockEngine = readRepoFile("components/MockTestEngine.tsx");

  // Database security, uniqueness, concurrency locks, RLS & Realtime contracts
  assert.match(migrationSql, /max_participants integer not null default 3 check \(max_participants between 2 and 3\)/);
  assert.match(migrationSql, /min_participants integer not null default 2 check \(min_participants = 2\)/);
  assert.match(migrationSql, /play_together_participants_room_user_unique unique \(room_id, user_id\)/);
  assert.match(migrationSql, /play_together_participants_one_host_uidx/);
  assert.match(migrationSql, /play_together_participants_attempt_uidx/);
  assert.match(migrationSql, /lower\(p\.code\) in \('plus', 'pro'\)/);
  assert.match(migrationSql, /can_user_access_test/);
  assert.match(migrationSql, /for update/);
  assert.match(migrationSql, /set search_path = public, pg_temp/);
  assert.match(migrationSql, /revoke all on table public\.play_together_rooms from public, anon, authenticated/);
  assert.match(migrationSql, /grant select \(\s*id,\s*room_id,\s*user_id,\s*display_name,\s*role,\s*is_ready,\s*participation_state,/);
  assert.doesNotMatch(
    migrationSql.slice(migrationSql.indexOf("grant select (")),
    /attempt_id|submission_key/,
  );
  assert.match(migrationSql, /alter publication supabase_realtime add table public\.play_together_rooms/);
  assert.match(migrationSql, /alter publication supabase_realtime add table public\.play_together_participants/);

  // Subscription page Play Together feature matrix & card indicators
  assert.match(subscriptionPage, /id="play-together-comparison"/);
  assert.match(subscriptionPage, /Create Private Room/);
  assert.match(subscriptionPage, /Join Private Room/);
  assert.match(subscriptionPage, /Play with 2–3 Students/);
  assert.match(subscriptionPage, /Compare Results/);
  assert.match(subscriptionPage, /Not Included/);

  // Placement & route integration
  assert.match(homePage, /PlayTogetherPromoCard variant="home"/);
  assert.match(dashboardPage, /PlayTogetherPromoCard variant="dashboard"/);
  assert.match(proxyFile, /"\/play-together\/:path\*"/);

  // Synchronized test attempt integration preserves exam mode, clock skew tolerance & lifecycle sync
  assert.match(attemptRoute, /resolvePlayTogetherAttemptForStart/);
  assert.match(attemptRoute, /syncPlayTogetherAttemptLifecycle/);
  assert.match(attemptRoute, /ATTEMPT_CLOCK_SKEW_TOLERANCE_MS/);
  assert.match(attemptRoute, /getSupabaseServerNowMs\(\)/);
  assert.match(attemptRoute, /requestedAnswerVisibilityMode = playTogetherRoomCode[\s\S]*"exam"/);
  assert.match(mockEngine, /playTogetherRoomCode/);
  assert.match(mockEngine, /serverClockOffsetRef/);
});
