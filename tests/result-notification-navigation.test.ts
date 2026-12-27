import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import {
  dispatchOpenResultAttempt,
  extractResultAttemptIdFromUrl,
  OPEN_RESULT_ATTEMPT_EVENT,
  resolveNotificationActionUrl,
} from "@/lib/notifications-client";

const USER_A_ID = "11111111-1111-4111-8111-111111111111";
const USER_B_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_RECENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ATTEMPT_OLDER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ATTEMPT_OTHER_USER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ATTEMPT_UNKNOWN_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

type AttemptRow = {
  id: string;
  user_id: string;
  test_id: number;
  status: string;
  score: number | null;
  accuracy: number | null;
  correct_count: number;
  wrong_count: number;
  unanswered_count: number;
  started_at: string | null;
  submitted_at: string | null;
  time_taken_seconds: number | null;
  submission_key: string | null;
};

type TestRow = {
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

const sampleTests: TestRow[] = [
  {
    id: 101,
    title: "SSC CGL Tier-I Mock Test — 01",
    slug: "ssc-cgl-mock-01",
    display_order: 1,
    exam_id: 7,
    stage_name: "Tier-I",
    paper: "Full Mock",
    session: null,
    is_published: true,
  },
  {
    id: 102,
    title: "SSC CHSL Tier-I Mock Test — 02",
    slug: "ssc-chsl-mock-02",
    display_order: 2,
    exam_id: 9,
    stage_name: "Tier-I",
    paper: "Full Mock",
    session: null,
    is_published: true,
  },
];

const sampleAttempts: AttemptRow[] = [
  {
    id: ATTEMPT_RECENT_ID,
    user_id: USER_A_ID,
    test_id: 102,
    status: "completed",
    score: 120,
    accuracy: 80,
    correct_count: 65,
    wrong_count: 10,
    unanswered_count: 25,
    started_at: "2026-12-20T09:00:00Z",
    submitted_at: "2026-12-20T10:00:00Z",
    time_taken_seconds: 3200,
    submission_key: "sub-recent-key",
  },
  {
    id: ATTEMPT_OLDER_ID,
    user_id: USER_A_ID,
    test_id: 101,
    status: "completed",
    score: 0,
    accuracy: 0,
    correct_count: 0,
    wrong_count: 0,
    unanswered_count: 100,
    started_at: "2026-12-19T09:00:00Z",
    submitted_at: "2026-12-19T09:10:00Z",
    time_taken_seconds: 600,
    submission_key: "sub-older-zero-score-key",
  },
  {
    id: ATTEMPT_OTHER_USER_ID,
    user_id: USER_B_ID,
    test_id: 101,
    status: "completed",
    score: 150,
    accuracy: 92,
    correct_count: 78,
    wrong_count: 4,
    unanswered_count: 18,
    started_at: "2026-12-20T08:00:00Z",
    submitted_at: "2026-12-20T08:55:00Z",
    time_taken_seconds: 2800,
    submission_key: "sub-other-user-key",
  },
];

let activeUserId: string | null = USER_A_ID;

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

let mocksInstalled = false;

function installRouteMocks() {
  if (mocksInstalled) return;
  mocksInstalled = true;

  mock.module("@/lib/profile-api", {
    namedExports: {
      profileResponseHeaders: { "Cache-Control": "no-store" },
      async getAuthenticatedProfileUser() {
        if (!activeUserId) {
          return { user: null, status: 401 as const };
        }
        return {
          user: {
            id: activeUserId,
            email: "student@example.com",
            user_metadata: { full_name: "Student Tester" },
          },
          status: null,
        };
      },
    },
  });

  mock.module("@/lib/supabase/admin", {
    namedExports: {
      supabaseAdmin: {
        from(table: string) {
          const filters: Array<{ kind: "eq" | "in"; col: string; val: unknown }> = [];
          let rangeBounds: [number, number] | null = null;
          let countRequested = false;

          const execute = () => {
            if (table === "profiles") {
              return {
                data: { full_name: "Student Tester", username: "student1" },
                error: null,
              };
            }

            if (table === "tests") {
              let rows = [...sampleTests];
              for (const filter of filters) {
                if (filter.kind === "eq") {
                  rows = rows.filter(
                    (row) => row[filter.col as keyof TestRow] === filter.val,
                  );
                } else if (filter.kind === "in" && Array.isArray(filter.val)) {
                  const set = new Set(filter.val);
                  rows = rows.filter((row) =>
                    set.has(row[filter.col as keyof TestRow]),
                  );
                }
              }
              return { data: rows, error: null };
            }

            if (table === "test_attempts") {
              let rows = [...sampleAttempts];
              for (const filter of filters) {
                if (filter.kind === "eq") {
                  rows = rows.filter((row) => {
                    const current = row[filter.col as keyof AttemptRow];
                    if (typeof current === "string" && typeof filter.val === "string") {
                      return current.toLowerCase() === filter.val.toLowerCase();
                    }
                    return current === filter.val;
                  });
                } else if (filter.kind === "in" && Array.isArray(filter.val)) {
                  const set = new Set(filter.val);
                  rows = rows.filter((row) =>
                    set.has(row[filter.col as keyof AttemptRow]),
                  );
                }
              }

              rows.sort((a, b) =>
                String(b.submitted_at ?? "").localeCompare(String(a.submitted_at ?? "")),
              );

              const totalCount = rows.length;
              if (rangeBounds) {
                rows = rows.slice(rangeBounds[0], rangeBounds[1] + 1);
              }
              return {
                data: rows,
                count: countRequested ? totalCount : null,
                error: null,
              };
            }

            return { data: [], error: null };
          };

          const builder = {
            select(_columns: string, options?: { count?: string }) {
              if (options?.count === "exact") {
                countRequested = true;
              }
              return builder;
            },
            eq(col: string, val: unknown) {
              filters.push({ kind: "eq", col, val });
              return builder;
            },
            in(col: string, val: unknown[]) {
              filters.push({ kind: "in", col, val });
              return builder;
            },
            order() {
              return builder;
            },
            range(from: number, to: number) {
              rangeBounds = [from, to];
              return builder;
            },
            limit() {
              return builder;
            },
            maybeSingle() {
              const res = execute();
              const rows = Array.isArray(res.data) ? res.data : [];
              return Promise.resolve({
                data: rows[0] ?? null,
                error: res.error,
              });
            },
            then<TResult1 = ReturnType<typeof execute>>(
              onfulfilled?: ((value: ReturnType<typeof execute>) => TResult1 | PromiseLike<TResult1>) | null,
            ) {
              return Promise.resolve(execute()).then(onfulfilled ?? undefined);
            },
          };

          return builder;
        },
      },
    },
  });
}

test("Result notification client helpers normalize legacy URLs, validate attemptId, and dispatch navigation events", () => {
  assert.equal(
    extractResultAttemptIdFromUrl(`/dashboard?attemptId=${ATTEMPT_OLDER_ID.toUpperCase()}`),
    ATTEMPT_OLDER_ID,
  );
  assert.equal(
    extractResultAttemptIdFromUrl("/test/ssc-cgl/ssc-cgl-mock-01/result"),
    null,
  );
  assert.equal(
    extractResultAttemptIdFromUrl("https://evil.example/dashboard?attemptId=123"),
    null,
  );

  // Legacy persisted result_available notification pointing to broken /test/.../result is healed via metadata.attempt_id
  assert.equal(
    resolveNotificationActionUrl({
      notificationType: "result_available",
      actionUrl: "/test/ssc-cgl/ssc-cgl-mock-01/result",
      metadata: { attempt_id: ATTEMPT_OLDER_ID, test_id: 101 },
    }),
    `/dashboard?attemptId=${ATTEMPT_OLDER_ID}`,
  );

  // Descriptive notification without attempt_id preserves /dashboard
  assert.equal(
    resolveNotificationActionUrl({
      notificationType: "result_available",
      actionUrl: "/dashboard",
      metadata: { submission_id: "44444444-4444-4444-8444-444444444444" },
    }),
    "/dashboard",
  );

  const dispatched: Array<{ type: string; detail: unknown }> = [];
  const originalWindow = globalThis.window;
  (globalThis as unknown as { window: unknown }).window = {
    dispatchEvent(event: Event & { detail?: unknown }) {
      dispatched.push({ type: event.type, detail: event.detail });
      return true;
    },
  };

  try {
    dispatchOpenResultAttempt(`/dashboard?attemptId=${ATTEMPT_OLDER_ID}`);
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0]?.type, OPEN_RESULT_ATTEMPT_EVENT);
    assert.deepEqual(dispatched[0]?.detail, { attemptId: ATTEMPT_OLDER_ID });
  } finally {
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  }
});

test("Server notifications emitter and reader resolve result_available links to Dashboard attemptId", async () => {
  installRouteMocks();
  const notificationsMod = await import("@/lib/notifications");

  assert.equal(
    notificationsMod.buildAttemptResultNotificationUrl(ATTEMPT_OLDER_ID),
    `/dashboard?attemptId=${ATTEMPT_OLDER_ID}`,
  );
  assert.equal(
    notificationsMod.buildAttemptResultNotificationUrl("bad/attempt"),
    "/dashboard",
  );

  const insertedRows: Array<Record<string, unknown>> = [];
  const emitRes = await notificationsMod.emitAttemptResultNotification(
    {
      userId: USER_A_ID,
      attemptId: ATTEMPT_OLDER_ID,
      testId: 101,
      testTitle: "SSC CGL Tier-I Mock Test — 01",
      examSlug: "ssc-cgl",
      mockIdentifier: "ssc-cgl-mock-01",
      score: 0,
      isDescriptive: false,
    },
    {
      async insertNotificationRow(row) {
        insertedRows.push(row);
        return { error: null };
      },
      async insertNotificationBatch() {
        return { error: null };
      },
      async findExistingRecipientsForEvent() {
        return { data: [], error: null };
      },
      async listExamSubscriberUserIds() {
        return { data: [], error: null };
      },
    },
  );

  assert.equal(emitRes.ok, true);
  assert.equal(insertedRows.length, 1);
  assert.equal(insertedRows[0]?.action_url, `/dashboard?attemptId=${ATTEMPT_OLDER_ID}`);
  assert.equal(
    insertedRows[0]?.body,
    "Your test evaluation and scorecard are now available. Score: 0.",
  );

  const listed = await notificationsMod.listUserNotifications(
    { limit: 10 },
    {
      async getAuthenticatedUser() {
        return { userId: USER_A_ID, status: null };
      },
      store: {
        async listNotifications() {
          return {
            data: [
              {
                id: "notif-legacy-1",
                category: "results",
                notification_type: "result_available",
                title: "Result ready: SSC CGL Tier-I Mock Test — 01",
                body: "Your test evaluation and scorecard are now available. Score: 0.",
                action_url: "/test/ssc-cgl/ssc-cgl-mock-01/result",
                metadata: { attempt_id: ATTEMPT_OLDER_ID, test_id: 101 },
                is_read: false,
                read_at: null,
                created_at: "2026-12-19T09:11:00Z",
              },
            ],
            error: null,
          };
        },
        async countUnreadNotifications() {
          return { count: 1, error: null };
        },
        async markNotificationsRead() {
          return { data: [], error: null };
        },
      },
    },
  );

  assert.equal(listed.ok, true);
  if (listed.ok) {
    assert.equal(listed.notifications[0]?.actionUrl, `/dashboard?attemptId=${ATTEMPT_OLDER_ID}`);
  }
});

test("GET /api/dashboard/attempts locates owner attemptId across pagination/exam filters and enforces ownership", async () => {
  installRouteMocks();
  const route = await import("@/app/api/dashboard/attempts/route");

  activeUserId = USER_A_ID;

  // 1. Malformed attemptId returns 400
  const invalidRes = await route.GET(
    new Request("http://localhost:3000/api/dashboard/attempts?attemptId=not-a-uuid"),
  );
  assert.equal(invalidRes.status, 400);

  // 2. Paginated/filtered request still returns older exact attemptId with Score: 0 and canonical mockId
  const paginatedFilteredRes = await route.GET(
    new Request(
      `http://localhost:3000/api/dashboard/attempts?page=1&pageSize=1&examId=9&attemptId=${ATTEMPT_OLDER_ID}`,
    ),
  );
  assert.equal(paginatedFilteredRes.status, 200);
  const paginatedPayload = (await paginatedFilteredRes.json()) as {
    completedAttempts: Array<{ id: string }>;
    highlightedAttempt?: {
      id: string;
      examSlug: string | null;
      mockId: string;
      score: number | null;
      submissionKey: string | null;
    } | null;
    highlightedAttemptFound?: boolean;
  };
  assert.equal(paginatedPayload.completedAttempts.length, 1);
  assert.equal(paginatedPayload.completedAttempts[0]?.id, ATTEMPT_RECENT_ID);
  assert.equal(paginatedPayload.highlightedAttemptFound, true);
  assert.equal(paginatedPayload.highlightedAttempt?.id, ATTEMPT_OLDER_ID);
  assert.equal(paginatedPayload.highlightedAttempt?.examSlug, "ssc-cgl");
  assert.equal(paginatedPayload.highlightedAttempt?.mockId, "mock-01");
  assert.equal(paginatedPayload.highlightedAttempt?.score, 0);
  assert.equal(
    paginatedPayload.highlightedAttempt?.submissionKey,
    "sub-older-zero-score-key",
  );

  // 3. Another user's attemptId must NOT leak and must report not found
  const otherUserRes = await route.GET(
    new Request(
      `http://localhost:3000/api/dashboard/attempts?page=1&attemptId=${ATTEMPT_OTHER_USER_ID}`,
    ),
  );
  assert.equal(otherUserRes.status, 200);
  const otherPayload = (await otherUserRes.json()) as {
    highlightedAttempt?: unknown;
    highlightedAttemptFound?: boolean;
  };
  assert.equal(otherPayload.highlightedAttempt, null);
  assert.equal(otherPayload.highlightedAttemptFound, false);

  // 4. Non-existent attemptId reports not found cleanly
  const missingRes = await route.GET(
    new Request(
      `http://localhost:3000/api/dashboard/attempts?page=1&attemptId=${ATTEMPT_UNKNOWN_ID}`,
    ),
  );
  assert.equal(missingRes.status, 200);
  const missingPayload = (await missingRes.json()) as {
    highlightedAttempt?: unknown;
    highlightedAttemptFound?: boolean;
  };
  assert.equal(missingPayload.highlightedAttempt, null);
  assert.equal(missingPayload.highlightedAttemptFound, false);
});

test("Notification components and Dashboard wire deep-link scroll and highlight behavior", () => {
  const bellSource = readRepoFile("components/notifications/NotificationBell.tsx");
  const centerSource = readRepoFile(
    "components/notifications/NotificationsCenterClient.tsx",
  );
  const dashboardSource = readRepoFile("app/dashboard/page.tsx");

  assert.match(bellSource, /resolveNotificationActionUrl/);
  assert.match(bellSource, /dispatchOpenResultAttempt/);
  assert.match(centerSource, /resolveNotificationActionUrl/);
  assert.match(centerSource, /dispatchOpenResultAttempt/);

  assert.match(dashboardSource, /OPEN_RESULT_ATTEMPT_EVENT/);
  assert.match(dashboardSource, /extractResultAttemptIdFromUrl/);
  assert.match(dashboardSource, /scrollIntoView/);
  assert.match(dashboardSource, /data-highlighted/);
  assert.match(dashboardSource, /Opened from Notification/);
});
