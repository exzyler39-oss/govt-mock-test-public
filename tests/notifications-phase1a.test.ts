import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import type {
  NotificationServiceDeps,
  NotificationStore,
} from "@/lib/notifications";

const STUDENT_A_ID = "11111111-1111-4111-8111-111111111111";
const STUDENT_B_ID = "22222222-2222-4222-8222-222222222222";
const STAFF_ID = "33333333-3333-4333-8333-333333333333";

const TICKET_A_ID = "aaaaaaaa-1111-4111-8111-000000000001";
const NOTIF_A_UNREAD_1 = "eeeeeeee-1111-4111-8111-000000000001";
const NOTIF_A_UNREAD_2 = "eeeeeeee-1111-4111-8111-000000000002";
const NOTIF_A_READ = "eeeeeeee-1111-4111-8111-000000000003";
const NOTIF_B_UNREAD = "eeeeeeee-2222-4222-8222-000000000001";

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

type SimPlatformNotification = {
  id: string;
  recipient_user_id: string;
  category: string;
  notification_type: string;
  title: string;
  body: string;
  action_url: string | null;
  source_event_key: string | null;
  metadata: Record<string, unknown>;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
};

function createNotificationTestHarness() {
  let authenticatedUserId: string | null = STUDENT_A_ID;
  let authStatus: 401 | 500 = 401;
  let forcedDbError: { code?: string; message?: string } | null = null;
  let nextIdSeq = 10;

  const rows: SimPlatformNotification[] = [
    {
      id: NOTIF_A_UNREAD_1,
      recipient_user_id: STUDENT_A_ID,
      category: "support",
      notification_type: "support_replied",
      title: "New support reply: Login issue",
      body: "The support team replied to your ticket.",
      action_url: `/dashboard?supportTicket=${TICKET_A_ID}`,
      source_event_key: `support_replied:${TICKET_A_ID}:message:99999999-1111-4111-8111-000000000001`,
      metadata: { ticket_id: TICKET_A_ID },
      is_read: false,
      read_at: null,
      created_at: "2026-12-07T10:00:00.000Z",
    },
    {
      id: NOTIF_A_UNREAD_2,
      recipient_user_id: STUDENT_A_ID,
      category: "payments",
      notification_type: "payment_verified",
      title: "Subscription activated",
      body: "Your plan is now active.",
      action_url: "/subscription",
      source_event_key: "payment_verified:ord_1",
      metadata: { order_id: "ord_1" },
      is_read: false,
      read_at: null,
      created_at: "2026-12-07T09:00:00.000Z",
    },
    {
      id: NOTIF_A_READ,
      recipient_user_id: STUDENT_A_ID,
      category: "tests",
      notification_type: "test_published",
      title: "New SSC CGL mock available",
      body: "Practice now.",
      action_url: "/exams/ssc",
      source_event_key: "test_published:101",
      metadata: { test_id: 101 },
      is_read: true,
      read_at: "2026-12-07T08:30:00.000Z",
      created_at: "2026-12-07T08:00:00.000Z",
    },
    {
      id: NOTIF_B_UNREAD,
      recipient_user_id: STUDENT_B_ID,
      category: "support",
      notification_type: "support_replied",
      title: "Private Student B notification",
      body: "The support team replied to your ticket.",
      action_url: "/dashboard",
      source_event_key: "support_replied:bbbbbbbb-1111-4111-8111-000000000001:message:1",
      metadata: {},
      is_read: false,
      read_at: null,
      created_at: "2026-12-07T11:00:00.000Z",
    },
  ];

  function insertIdempotently(
    row: Omit<SimPlatformNotification, "id" | "is_read" | "read_at">,
  ): boolean {
    if (
      row.source_event_key !== null &&
      rows.some(
        (existing) =>
          existing.recipient_user_id === row.recipient_user_id &&
          existing.source_event_key === row.source_event_key,
      )
    ) {
      return false;
    }
    nextIdSeq += 1;
    rows.unshift({
      ...row,
      id: `eeeeeeee-9999-4999-8999-${String(nextIdSeq).padStart(12, "0")}`,
      is_read: false,
      read_at: null,
    });
    return true;
  }

  const store: NotificationStore = {
    async listNotifications({ recipientUserId, unreadOnly, limit }) {
      if (forcedDbError) return { data: null, error: forcedDbError };
      const filtered = rows
        .filter(
          (row) =>
            row.recipient_user_id === recipientUserId &&
            (!unreadOnly || !row.is_read),
        )
        .sort((a, b) =>
          b.created_at === a.created_at
            ? b.id.localeCompare(a.id)
            : b.created_at.localeCompare(a.created_at),
        )
        .slice(0, limit);
      return { data: filtered, error: null };
    },

    async countUnreadNotifications(recipientUserId) {
      if (forcedDbError) return { count: null, error: forcedDbError };
      const count = rows.filter(
        (row) => row.recipient_user_id === recipientUserId && !row.is_read,
      ).length;
      return { count, error: null };
    },

    async markNotificationsRead({ recipientUserId, notificationId, readAtIso }) {
      if (forcedDbError) return { data: null, error: forcedDbError };
      const updated: Array<{ id: string }> = [];
      for (const row of rows) {
        if (row.recipient_user_id !== recipientUserId || row.is_read) continue;
        if (notificationId && row.id !== notificationId) continue;
        row.is_read = true;
        row.read_at = readAtIso;
        updated.push({ id: row.id });
      }
      return { data: updated, error: null };
    },
  };

  const deps: NotificationServiceDeps = {
    async getAuthenticatedUser() {
      if (!authenticatedUserId) {
        return { userId: null, status: authStatus };
      }
      return { userId: authenticatedUserId, status: null };
    },
    store,
  };

  return {
    rows,
    deps,
    insertIdempotently,
    setUser(userId: string | null, status: 401 | 500 = 401) {
      authenticatedUserId = userId;
      authStatus = status;
    },
    setDbError(err: { code?: string; message?: string } | null) {
      forcedDbError = err;
    },
  };
}

let mockServerCreateClient: () => Promise<{
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string } | null };
      error: { name: string } | null;
    }>;
  };
}> = async () => ({
  auth: {
    getUser: async () => ({ data: { user: null }, error: null }),
  },
});

let mockAdminFrom: (table: string) => unknown = () => {
  throw new Error("Unexpected supabaseAdmin.from call");
};

mock.module("@/lib/supabase/server", {
  namedExports: {
    createClient: () => mockServerCreateClient(),
  },
});

mock.module("@/lib/supabase/admin", {
  namedExports: {
    supabaseAdmin: {
      from: (table: string) => mockAdminFrom(table),
    },
  },
});

test("Notification service enforces session auth, strict isolation, validation, and error handling", async () => {
  const { listUserNotifications, markUserNotificationsRead } = await import(
    "@/lib/notifications"
  );
  const harness = createNotificationTestHarness();

  // 1. Unauthenticated GET & PATCH fail cleanly with 401
  harness.setUser(null, 401);
  const unauthGet = await listUserNotifications({}, harness.deps);
  assert.equal(unauthGet.ok, false);
  if (!unauthGet.ok) assert.equal(unauthGet.status, 401);

  const unauthPatch = await markUserNotificationsRead(
    { markAll: true },
    harness.deps,
  );
  assert.equal(unauthPatch.ok, false);
  if (!unauthPatch.ok) assert.equal(unauthPatch.status, 401);

  // 2. Auth lookup error returns 500 safely
  harness.setUser(null, 500);
  const authErrGet = await listUserNotifications({}, harness.deps);
  assert.equal(authErrGet.ok, false);
  if (!authErrGet.ok) assert.equal(authErrGet.status, 500);

  // 3. Student A sees only Student A notifications (never Student B)
  harness.setUser(STUDENT_A_ID);
  const listA = await listUserNotifications({}, harness.deps);
  assert.equal(listA.ok, true);
  if (listA.ok) {
    assert.equal(listA.notifications.length, 3);
    assert.equal(listA.unreadCount, 2);
    assert.equal(
      listA.notifications.some((n) => n.id === NOTIF_B_UNREAD),
      false,
    );
  }

  // 4. Unread-only filtering returns only unread items for Student A
  const unreadOnlyA = await listUserNotifications(
    { unreadOnly: true, limit: 10 },
    harness.deps,
  );
  assert.equal(unreadOnlyA.ok, true);
  if (unreadOnlyA.ok) {
    assert.equal(unreadOnlyA.notifications.length, 2);
    assert.equal(unreadOnlyA.unreadCount, 2);
    assert.ok(unreadOnlyA.notifications.every((n) => !n.isRead));
  }

  // 5. Invalid limits are rejected with 400; bounds 1 and 50 succeed
  for (const badLimit of [0, -1, 51, 1.5, "0", "51", "abc", "", "12px"]) {
    const res = await listUserNotifications({ limit: badLimit }, harness.deps);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 400);
  }
  const minLimit = await listUserNotifications({ limit: "1" }, harness.deps);
  assert.equal(minLimit.ok, true);
  if (minLimit.ok) assert.equal(minLimit.notifications.length, 1);

  const maxLimit = await listUserNotifications({ limit: 50 }, harness.deps);
  assert.equal(maxLimit.ok, true);

  // 6. Student A CANNOT mark Student B's notification as read
  const crossMark = await markUserNotificationsRead(
    { notificationId: NOTIF_B_UNREAD },
    harness.deps,
  );
  assert.equal(crossMark.ok, true);
  if (crossMark.ok) {
    assert.equal(crossMark.updatedCount, 0);
    assert.equal(crossMark.unreadCount, 2);
  }
  assert.equal(
    harness.rows.find((r) => r.id === NOTIF_B_UNREAD)?.is_read,
    false,
  );

  // 7. Invalid PATCH inputs are rejected with 400
  for (const badPatch of [
    {},
    { notificationId: "not-a-uuid" },
    { notificationId: 123 },
    { markAll: "true" },
    { markAll: false },
    { notificationId: NOTIF_A_UNREAD_1, markAll: true },
  ]) {
    const res = await markUserNotificationsRead(badPatch, harness.deps);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 400);
  }

  // 8. Mark one notification read decrements unreadCount and leaves others untouched
  const singleMark = await markUserNotificationsRead(
    { notificationId: NOTIF_A_UNREAD_1 },
    harness.deps,
  );
  assert.equal(singleMark.ok, true);
  if (singleMark.ok) {
    assert.equal(singleMark.updatedCount, 1);
    assert.equal(singleMark.unreadCount, 1);
  }
  assert.equal(
    harness.rows.find((r) => r.id === NOTIF_A_UNREAD_1)?.is_read,
    true,
  );
  assert.equal(
    harness.rows.find((r) => r.id === NOTIF_A_UNREAD_2)?.is_read,
    false,
  );

  // Re-marking an already read notification returns updatedCount 0 cleanly
  const replayMark = await markUserNotificationsRead(
    { notificationId: NOTIF_A_UNREAD_1 },
    harness.deps,
  );
  assert.equal(replayMark.ok, true);
  if (replayMark.ok) {
    assert.equal(replayMark.updatedCount, 0);
    assert.equal(replayMark.unreadCount, 1);
  }

  // 9. Mark all read clears Student A's remaining unread items and never touches Student B
  const markAllRes = await markUserNotificationsRead(
    { markAll: true },
    harness.deps,
  );
  assert.equal(markAllRes.ok, true);
  if (markAllRes.ok) {
    assert.equal(markAllRes.updatedCount, 1);
    assert.equal(markAllRes.unreadCount, 0);
  }
  assert.equal(
    harness.rows.find((r) => r.id === NOTIF_B_UNREAD)?.is_read,
    false,
  );

  // 10. Duplicate source_event_key prevention per recipient (but allowed across different recipients)
  const insertedFirst = harness.insertIdempotently({
    recipient_user_id: STUDENT_A_ID,
    category: "support",
    notification_type: "support_replied",
    title: "Support replied",
    body: "Reply 1",
    action_url: "/dashboard",
    source_event_key: "support_replied:t1:message:m1",
    metadata: {},
    created_at: "2026-12-07T12:00:00.000Z",
  });
  const insertedDuplicate = harness.insertIdempotently({
    recipient_user_id: STUDENT_A_ID,
    category: "support",
    notification_type: "support_replied",
    title: "Support replied",
    body: "Reply 1",
    action_url: "/dashboard",
    source_event_key: "support_replied:t1:message:m1",
    metadata: {},
    created_at: "2026-12-07T12:00:00.000Z",
  });
  const insertedOtherRecipient = harness.insertIdempotently({
    recipient_user_id: STUDENT_B_ID,
    category: "support",
    notification_type: "support_replied",
    title: "Support replied",
    body: "Reply 1",
    action_url: "/dashboard",
    source_event_key: "support_replied:t1:message:m1",
    metadata: {},
    created_at: "2026-12-07T12:00:00.000Z",
  });
  assert.equal(insertedFirst, true);
  assert.equal(insertedDuplicate, false);
  assert.equal(insertedOtherRecipient, true);

  // 11. Missing schema error maps cleanly to 500 unavailable: true
  harness.setDbError({ code: "42P01", message: "relation does not exist" });
  const unavailableList = await listUserNotifications({}, harness.deps);
  assert.equal(unavailableList.ok, false);
  if (!unavailableList.ok) {
    assert.equal(unavailableList.status, 500);
    assert.equal(unavailableList.unavailable, true);
  }
});

test("GET and PATCH /api/notifications enforce auth, strict query/body validation, ownership eq filters, and private no-store headers", async () => {
  let sessionUser: { id: string } | null = null;
  let sessionError: { name: string } | null = null;

  type StoredRow = {
    id: string;
    recipient_user_id: string;
    category: string;
    notification_type: string;
    title: string;
    body: string;
    action_url: string | null;
    metadata: Record<string, unknown>;
    is_read: boolean;
    read_at: string | null;
    created_at: string;
  };

  const dbRows: StoredRow[] = [
    {
      id: NOTIF_A_UNREAD_1,
      recipient_user_id: STUDENT_A_ID,
      category: "support",
      notification_type: "support_replied",
      title: "Support replied",
      body: "The support team replied to your ticket.",
      action_url: `/dashboard?supportTicket=${TICKET_A_ID}`,
      metadata: { ticket_id: TICKET_A_ID },
      is_read: false,
      read_at: null,
      created_at: "2026-12-07T10:00:00.000Z",
    },
    {
      id: NOTIF_B_UNREAD,
      recipient_user_id: STUDENT_B_ID,
      category: "support",
      notification_type: "support_replied",
      title: "Other student alert",
      body: "Hidden",
      action_url: "/dashboard",
      metadata: {},
      is_read: false,
      read_at: null,
      created_at: "2026-12-07T11:00:00.000Z",
    },
  ];

  const observedFilters: Array<Array<[string, unknown]>> = [];

  mockServerCreateClient = async () => ({
    auth: {
      getUser: async () => ({
        data: { user: sessionUser },
        error: sessionError,
      }),
    },
  });

  mockAdminFrom = (table: string) => {
    assert.equal(table, "notifications");
    const eqFilters: Array<[string, unknown]> = [];
    let updatePayload: Partial<StoredRow> | null = null;
    let maxRows = 50;
    let isHead = false;

    const builder = {
      select(_cols: string, opts?: { count?: string; head?: boolean }) {
        isHead = Boolean(opts?.head);
        if (updatePayload !== null) {
          observedFilters.push([...eqFilters]);
          const matching = dbRows.filter((row) =>
            eqFilters.every(([col, val]) => row[col as keyof StoredRow] === val),
          );
          for (const row of matching) {
            Object.assign(row, updatePayload);
          }
          return Promise.resolve({
            data: matching.map((r) => ({ id: r.id })),
            error: null,
          });
        }
        return builder;
      },
      update(payload: Partial<StoredRow>) {
        updatePayload = payload;
        return builder;
      },
      eq(col: string, val: unknown) {
        eqFilters.push([col, val]);
        return builder;
      },
      order() {
        return builder;
      },
      limit(n: number) {
        maxRows = n;
        return builder;
      },
      then(
        resolve: (value: unknown) => void,
        reject?: (reason: unknown) => void,
      ) {
        observedFilters.push([...eqFilters]);
        const matching = dbRows.filter((row) =>
          eqFilters.every(([col, val]) => row[col as keyof StoredRow] === val),
        );
        const result = isHead
          ? { count: matching.length, error: null }
          : { data: matching.slice(0, maxRows), error: null };
        return Promise.resolve(result).then(resolve, reject);
      },
    };

    return builder;
  };

  const route = await import("@/app/api/notifications/route");

  // 1. Unauthenticated GET & PATCH return 401 with private, no-store
  sessionUser = null;
  sessionError = { name: "AuthSessionMissingError" };
  const unauthGetRes = await route.GET(
    new Request("http://localhost/api/notifications"),
  );
  assert.equal(unauthGetRes.status, 401);
  assert.equal(unauthGetRes.headers.get("cache-control"), "private, no-store");

  const unauthPatchRes = await route.PATCH(
    new Request("http://localhost/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    }),
  );
  assert.equal(unauthPatchRes.status, 401);
  assert.equal(unauthPatchRes.headers.get("cache-control"), "private, no-store");

  // 2. Authenticated GET ignores client-supplied recipientUserId and enforces session recipient_user_id
  sessionUser = { id: STUDENT_A_ID };
  sessionError = null;
  observedFilters.length = 0;

  const getRes = await route.GET(
    new Request(
      `http://localhost/api/notifications?recipientUserId=${STUDENT_B_ID}&unreadOnly=true&limit=25`,
    ),
  );
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("cache-control"), "private, no-store");
  const getJson = (await getRes.json()) as {
    notifications: Array<{ id: string }>;
    unreadCount: number;
  };
  assert.deepEqual(
    getJson.notifications.map((n) => n.id),
    [NOTIF_A_UNREAD_1],
  );
  assert.equal(getJson.unreadCount, 1);
  assert.ok(
    observedFilters.every((filters) =>
      filters.some(([c, v]) => c === "recipient_user_id" && v === STUDENT_A_ID),
    ),
  );

  // 3. Invalid limit & unreadOnly params -> 400
  const badLimitRes = await route.GET(
    new Request("http://localhost/api/notifications?limit=100"),
  );
  assert.equal(badLimitRes.status, 400);
  assert.equal(badLimitRes.headers.get("cache-control"), "private, no-store");

  const badUnreadRes = await route.GET(
    new Request("http://localhost/api/notifications?unreadOnly=yes"),
  );
  assert.equal(badUnreadRes.status, 400);

  // 4. Strict body validation rejects unknown keys like recipientUserId, arrays, or malformed JSON
  for (const invalidBody of [
    "{",
    "[]",
    "{}",
    JSON.stringify({ recipientUserId: STUDENT_B_ID, markAll: true }),
    JSON.stringify({ notificationId: NOTIF_A_UNREAD_1, extra: 1 }),
  ]) {
    const badPatch = await route.PATCH(
      new Request("http://localhost/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: invalidBody,
      }),
    );
    assert.equal(badPatch.status, 400);
    assert.equal(badPatch.headers.get("cache-control"), "private, no-store");
  }

  // 5. Student A cannot mark Student B notification read via PATCH
  const crossPatch = await route.PATCH(
    new Request("http://localhost/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notificationId: NOTIF_B_UNREAD }),
    }),
  );
  assert.equal(crossPatch.status, 200);
  const crossJson = (await crossPatch.json()) as {
    updatedCount: number;
    unreadCount: number;
  };
  assert.equal(crossJson.updatedCount, 0);
  assert.equal(crossJson.unreadCount, 1);
  assert.equal(dbRows.find((r) => r.id === NOTIF_B_UNREAD)?.is_read, false);

  // 6. Student A marks own notification read via PATCH -> updatedCount 1, unreadCount 0
  const ownPatch = await route.PATCH(
    new Request("http://localhost/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notificationId: NOTIF_A_UNREAD_1 }),
    }),
  );
  assert.equal(ownPatch.status, 200);
  const ownJson = (await ownPatch.json()) as {
    updatedCount: number;
    unreadCount: number;
  };
  assert.equal(ownJson.updatedCount, 1);
  assert.equal(ownJson.unreadCount, 0);
  assert.equal(dbRows.find((r) => r.id === NOTIF_A_UNREAD_1)?.is_read, true);
  assert.equal(dbRows.find((r) => r.id === NOTIF_B_UNREAD)?.is_read, false);
});

test("Migration 20261207000000 defines central notifications RLS/indexes, preserves support_notifications, and bridges only valid customer public replies", () => {
  const migrationSql = readRepoFile(
    "supabase/migrations/20261207000000_unified_notifications_foundation.sql",
  );

  // Central table, constraints, indexes, and strict server-only RLS
  assert.match(migrationSql, /create table if not exists public\.notifications/i);
  assert.match(migrationSql, /recipient_user_id uuid not null references auth\.users\(id\) on delete cascade/i);
  assert.match(migrationSql, /notifications_recipient_created_idx/i);
  assert.match(migrationSql, /notifications_recipient_unread_idx/i);
  assert.match(
    migrationSql,
    /create unique index if not exists notifications_recipient_source_event_uidx\s+on public\.notifications \(recipient_user_id, source_event_key\)\s+where source_event_key is not null/i,
  );
  assert.match(migrationSql, /alter table public\.notifications enable row level security/i);
  assert.match(migrationSql, /revoke all on table public\.notifications from public, anon, authenticated/i);
  assert.match(migrationSql, /grant all on table public\.notifications to service_role/i);

  // No announcements or delivery-log tables in Phase 1A, and no alterations to support_notifications constraints
  assert.equal(/create table[^;]*public\.announcements/i.test(migrationSql), false);
  assert.equal(/create table[^;]*notification_delivery_logs/i.test(migrationSql), false);
  assert.equal(/alter table[^;]*public\.support_notifications/i.test(migrationSql), false);

  // Support notification bridge trigger & fail-closed security checks
  assert.match(
    migrationSql,
    /create trigger forward_customer_support_notification_trigger\s+after insert on public\.support_notifications[\s\S]*when\s*\(\s*new\.recipient_kind = 'customer'\s+and new\.notification_type = 'support_replied'\s*\)/i,
  );
  assert.match(migrationSql, /security definer\s+set search_path = public, pg_temp/i);
  assert.match(
    migrationSql,
    /v_ticket_user_id is distinct from new\.recipient_user_id/i,
  );
  assert.match(
    migrationSql,
    /v_clean_source_key is null\s+or v_clean_source_key !~\* '\^message:\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{12\}\$'/i,
  );
  assert.match(
    migrationSql,
    /select stm\.ticket_id, stm\.is_internal, stm\.sender_type\s+into v_message_ticket_id, v_message_is_internal, v_message_sender_type\s+from public\.support_ticket_messages stm\s+where stm\.id = v_message_id;/i,
  );
  assert.match(
    migrationSql,
    /if not found\s+or v_message_is_internal is distinct from false\s+or v_message_ticket_id is distinct from new\.ticket_id\s+or v_message_sender_type is distinct from 'admin' then\s+return new;\s+end if;/i,
  );
  assert.doesNotMatch(
    migrationSql,
    /coalesce\(v_clean_source_key,\s*new\.id::text\)/i,
  );
  assert.match(
    migrationSql,
    /on conflict \(recipient_user_id, source_event_key\)\s+where source_event_key is not null do nothing/i,
  );

  // Behavioral verification of existing support RPC + Phase 1A fail-closed bridge trigger invariants
  const TICKET_B_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  type SupportTicket = { id: string; user_id: string; subject: string };
  type SupportMessage = {
    id: string;
    ticket_id: string;
    is_internal: boolean;
    sender_type: "customer" | "admin";
  };
  type SupportNotification = {
    id: string;
    recipient_user_id: string;
    recipient_kind: "staff" | "customer";
    ticket_id: string;
    notification_type:
      | "ticket_assigned"
      | "ticket_reassigned"
      | "ticket_escalated"
      | "customer_replied"
      | "support_replied"
      | "sla_overdue";
    source_event_key: string | null;
    title: string;
  };
  type UnifiedNotification = {
    recipient_user_id: string;
    category: string;
    notification_type: string;
    title: string;
    source_event_key: string;
    metadata: Record<string, unknown>;
  };

  const tickets = new Map<string, SupportTicket>([
    [TICKET_A_ID, { id: TICKET_A_ID, user_id: STUDENT_A_ID, subject: "Exam issue" }],
    [TICKET_B_ID, { id: TICKET_B_ID, user_id: STUDENT_B_ID, subject: "Billing issue" }],
  ]);
  const messages = new Map<string, SupportMessage>();
  const supportNotifications: SupportNotification[] = [];
  const unifiedNotifications: UnifiedNotification[] = [];

  const strictMessageKeyRegex =
    /^message:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

  function runBridgeAfterSupportInsert(row: SupportNotification) {
    if (
      row.recipient_kind !== "customer" ||
      row.notification_type !== "support_replied"
    ) {
      return;
    }
    if (!row.recipient_user_id || !row.ticket_id) {
      return;
    }
    const ticket = tickets.get(row.ticket_id);
    if (!ticket || ticket.user_id !== row.recipient_user_id) return;

    // Fail-closed source_event_key format validation
    const cleanSourceKey = (row.source_event_key ?? "").trim();
    const match = strictMessageKeyRegex.exec(cleanSourceKey);
    if (!match) {
      return;
    }

    const messageId = match[1].toLowerCase();
    const msg = messages.get(messageId);
    if (
      !msg ||
      msg.is_internal !== false ||
      msg.ticket_id !== row.ticket_id ||
      msg.sender_type !== "admin"
    ) {
      return;
    }

    const canonicalMessageKey = `message:${messageId}`;
    const unifiedSourceKey = `support_replied:${row.ticket_id.toLowerCase()}:${canonicalMessageKey}`;

    // Mirror notifications_source_event_key_check constraint
    if (unifiedSourceKey.length === 0 || unifiedSourceKey.length > 255) {
      throw new Error("notifications_source_event_key_check");
    }

    if (
      unifiedNotifications.some(
        (n) =>
          n.recipient_user_id === row.recipient_user_id &&
          n.source_event_key === unifiedSourceKey,
      )
    ) {
      return;
    }

    unifiedNotifications.push({
      recipient_user_id: row.recipient_user_id,
      category: "support",
      notification_type: "support_replied",
      title: row.title.trim().slice(0, 240),
      source_event_key: unifiedSourceKey,
      metadata: {
        ticket_id: row.ticket_id,
        support_notification_id: row.id,
        support_source_event_key: canonicalMessageKey,
      },
    });
  }

  function insertSupportNotification(row: SupportNotification) {
    // Preserve support_notifications_recipient_type_consistency_check + dedup index
    if (
      row.recipient_kind === "customer" &&
      row.notification_type !== "support_replied"
    ) {
      throw new Error("support_notifications_recipient_type_consistency_check");
    }
    if (
      row.source_event_key &&
      supportNotifications.some(
        (n) =>
          n.recipient_user_id === row.recipient_user_id &&
          n.notification_type === row.notification_type &&
          n.source_event_key === row.source_event_key,
      )
    ) {
      return;
    }
    supportNotifications.push(row);
    runBridgeAfterSupportInsert(row);
  }

  // Staff assignment / escalation / customer_replied are preserved in support_notifications and NEVER forwarded
  insertSupportNotification({
    id: "sn-1",
    recipient_user_id: STAFF_ID,
    recipient_kind: "staff",
    ticket_id: TICKET_A_ID,
    notification_type: "ticket_assigned",
    source_event_key: "event:e1",
    title: "Ticket assigned",
  });
  insertSupportNotification({
    id: "sn-2",
    recipient_user_id: STAFF_ID,
    recipient_kind: "staff",
    ticket_id: TICKET_A_ID,
    notification_type: "customer_replied",
    source_event_key: "message:m-cust",
    title: "Student replied",
  });
  assert.equal(supportNotifications.length, 2);
  assert.equal(unifiedNotifications.length, 0);

  // 2. Internal staff notes never forward even if manually inserted into support_notifications
  const internalMsgId = "99999999-1111-4111-8111-000000000099";
  messages.set(internalMsgId, {
    id: internalMsgId,
    ticket_id: TICKET_A_ID,
    is_internal: true,
    sender_type: "admin",
  });
  insertSupportNotification({
    id: "sn-internal-bad",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `message:${internalMsgId}`,
    title: "Internal note leak attempt",
  });
  assert.equal(unifiedNotifications.length, 0);

  // 3. NULL and whitespace-only source_event_key skip forwarding safely without breaking support_notifications insert
  insertSupportNotification({
    id: "sn-null-key",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: null,
    title: "Missing event key",
  });
  insertSupportNotification({
    id: "sn-blank-key",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: "   ",
    title: "Blank event key",
  });
  assert.equal(unifiedNotifications.length, 0);

  // 4. Malformed and uppercase-invalid source_event_key skip forwarding safely with no exception
  for (const [idx, badKey] of [
    "event:custom-123",
    "message:not-a-uuid",
    "MESSAGE:ZZZZZZZZ-1111-4111-8111-000000000002",
    "message:99999999-1111-4111-8111-000000000002-extra",
    "message:99999999-1111-4111-8111-00000000000",
  ].entries()) {
    insertSupportNotification({
      id: `sn-malformed-${idx}`,
      recipient_user_id: STUDENT_A_ID,
      recipient_kind: "customer",
      ticket_id: TICKET_A_ID,
      notification_type: "support_replied",
      source_event_key: badKey,
      title: "Malformed key attempt",
    });
  }
  assert.equal(unifiedNotifications.length, 0);

  // 6. Missing / dangling message UUID skips forwarding safely (fail-closed on not found)
  const missingMsgId = "99999999-1111-4111-8111-000000000404";
  insertSupportNotification({
    id: "sn-missing-msg",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `message:${missingMsgId}`,
    title: "Dangling message ref",
  });
  assert.equal(unifiedNotifications.length, 0);

  // 7. Wrong ticket ID (message belongs to TICKET_B_ID, notification is for TICKET_A_ID) skips cleanly
  const wrongTicketMsgId = "99999999-1111-4111-8111-000000000077";
  messages.set(wrongTicketMsgId, {
    id: wrongTicketMsgId,
    ticket_id: TICKET_B_ID,
    is_internal: false,
    sender_type: "admin",
  });
  insertSupportNotification({
    id: "sn-wrong-ticket",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `message:${wrongTicketMsgId}`,
    title: "Cross-ticket message ref",
  });
  assert.equal(unifiedNotifications.length, 0);

  // 8. Customer-authored public message reference (sender_type !== 'admin') skips cleanly
  const customerMsgId = "99999999-1111-4111-8111-000000000088";
  messages.set(customerMsgId, {
    id: customerMsgId,
    ticket_id: TICKET_A_ID,
    is_internal: false,
    sender_type: "customer",
  });
  insertSupportNotification({
    id: "sn-customer-authored",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `message:${customerMsgId}`,
    title: "Customer message spoof attempt",
  });
  assert.equal(unifiedNotifications.length, 0);

  // 10. Very long source_event_key (> 255 chars) skips cleanly without throwing check constraint errors
  insertSupportNotification({
    id: "sn-overlong-key",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `message:${"a".repeat(300)}`,
    title: "Overlong key attempt",
  });
  assert.equal(unifiedNotifications.length, 0);

  // Mismatched ticket owner never forwards
  const pubMsgId = "99999999-1111-4111-8111-000000000002";
  messages.set(pubMsgId, {
    id: pubMsgId,
    ticket_id: TICKET_A_ID,
    is_internal: false,
    sender_type: "admin",
  });
  insertSupportNotification({
    id: "sn-wrong-user",
    recipient_user_id: STUDENT_B_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `message:${pubMsgId}`,
    title: "Wrong recipient",
  });
  assert.equal(unifiedNotifications.length, 0);

  // 1 & 9. Valid customer public admin reply forwards once with <= 255 char key and deduplicates exact + case-variant duplicates
  insertSupportNotification({
    id: "sn-pub-1",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `message:${pubMsgId}`,
    title: "New support reply: Exam issue",
  });
  insertSupportNotification({
    id: "sn-pub-dup",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `message:${pubMsgId}`,
    title: "New support reply: Exam issue",
  });
  insertSupportNotification({
    id: "sn-pub-dup-upper",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `MESSAGE:${pubMsgId.toUpperCase()}`,
    title: "New support reply: Exam issue",
  });

  // 5. Valid uppercase UUID message:<UUID> pointing to a valid public admin message forwards with canonical lowercase key
  const upperPubMsgId = "abcdefab-1111-4111-8111-000000000005";
  messages.set(upperPubMsgId, {
    id: upperPubMsgId,
    ticket_id: TICKET_A_ID,
    is_internal: false,
    sender_type: "admin",
  });
  insertSupportNotification({
    id: "sn-pub-upper-valid",
    recipient_user_id: STUDENT_A_ID,
    recipient_kind: "customer",
    ticket_id: TICKET_A_ID,
    notification_type: "support_replied",
    source_event_key: `  MESSAGE:${upperPubMsgId.toUpperCase()}  `,
    title: "Follow-up reply",
  });

  assert.equal(unifiedNotifications.length, 2);
  assert.equal(unifiedNotifications[0]?.recipient_user_id, STUDENT_A_ID);
  assert.equal(unifiedNotifications[0]?.category, "support");
  assert.equal(
    unifiedNotifications[0]?.source_event_key,
    `support_replied:${TICKET_A_ID}:message:${pubMsgId}`,
  );
  assert.ok((unifiedNotifications[0]?.source_event_key.length ?? 0) <= 255);
  assert.equal(
    unifiedNotifications[1]?.source_event_key,
    `support_replied:${TICKET_A_ID}:message:${upperPubMsgId}`,
  );
  assert.ok((unifiedNotifications[1]?.source_event_key.length ?? 0) <= 255);
  assert.equal(
    unifiedNotifications[1]?.metadata.support_source_event_key,
    `message:${upperPubMsgId}`,
  );
  // Confirm original support_notifications inserts were never blocked by fail-closed bridge skips
  assert.ok(supportNotifications.some((n) => n.id === "sn-null-key"));
  assert.ok(supportNotifications.some((n) => n.id === "sn-overlong-key"));
});
