import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import {
  applyNotificationMarkAllReadState,
  applyNotificationMarkReadState,
  fetchNotificationsClient,
  formatNotificationBadgeCount,
  getNotificationCategoryLabel,
  markNotificationsReadClient,
  sanitizeNotificationActionUrl,
} from "@/lib/notifications-client";

const STUDENT_A_ID = "11111111-1111-4111-8111-111111111111";
const STUDENT_B_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const SUBMISSION_ID = "44444444-4444-4444-8444-444444444444";
const ATTEMPT_ID = "55555555-5555-4555-8555-555555555555";
const ORDER_ID = "66666666-6666-4666-8666-666666666666";
const FAILED_ORDER_ID = "77777777-7777-4777-8777-777777777777";

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

let mockAuthUserId: string | null = STUDENT_A_ID;
let mockAdminAuth: { authorized: true; userId: string } | { authorized: false; status: 401 | 403 | 500; error: string } = {
  authorized: true,
  userId: ADMIN_ID,
};
let mockForceNotificationTableMissing = false;

type StoredNotification = {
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

const storedNotifications: StoredNotification[] = [];
const storedPaymentOrders = new Map<
  string,
  {
    id: string;
    user_id: string;
    provider_order_id: string;
    amount: number;
    currency: string;
    status: string;
    provider_payment_id: string | null;
    metadata: Record<string, unknown>;
  }
>([
  [
    "order_sub_1",
    {
      id: ORDER_ID,
      user_id: STUDENT_A_ID,
      provider_order_id: "order_sub_1",
      amount: 499,
      currency: "INR",
      status: "pending",
      provider_payment_id: null,
      metadata: { purpose: "subscription" },
    },
  ],
  [
    "order_fail_1",
    {
      id: FAILED_ORDER_ID,
      user_id: STUDENT_B_ID,
      provider_order_id: "order_fail_1",
      amount: 499,
      currency: "INR",
      status: "pending",
      provider_payment_id: null,
      metadata: { purpose: "subscription" },
    },
  ],
]);

const webhookEvents = new Map<string, { processed: boolean }>();

function insertNotificationMemory(row: Record<string, unknown>) {
  if (mockForceNotificationTableMissing) {
    return { error: { code: "42P01", message: "relation does not exist" } };
  }
  const sourceKey =
    typeof row.source_event_key === "string" ? row.source_event_key : null;
  const recipientUserId = String(row.recipient_user_id ?? "");
  if (
    sourceKey &&
    storedNotifications.some(
      (n) =>
        n.recipient_user_id === recipientUserId &&
        n.source_event_key === sourceKey,
    )
  ) {
    return { error: { code: "23505", message: "duplicate key value" } };
  }
  storedNotifications.push({
    id: `eeeeeeee-0000-4000-8000-${String(storedNotifications.length + 1).padStart(12, "0")}`,
    recipient_user_id: recipientUserId,
    category: String(row.category),
    notification_type: String(row.notification_type),
    title: String(row.title),
    body: String(row.body ?? ""),
    action_url: typeof row.action_url === "string" ? row.action_url : null,
    source_event_key: sourceKey,
    metadata:
      row.metadata && typeof row.metadata === "object"
        ? (row.metadata as Record<string, unknown>)
        : {},
    is_read: false,
    read_at: null,
    created_at: new Date().toISOString(),
  });
  return { error: null };
}

mock.module("@/lib/supabase/server", {
  namedExports: {
    createClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: mockAuthUserId ? { id: mockAuthUserId } : null },
          error: null,
        }),
      },
    }),
  },
});

mock.module("@/lib/admin-auth", {
  namedExports: {
    requireAdminPermission: async () => mockAdminAuth,
  },
});

mock.module("@/lib/payments/payment-order-state", {
  namedExports: {
    transitionPaymentOrderStatus: async (
      orderId: string,
      targetStatus: string,
      providerPaymentId: string | null = null,
    ) => {
      for (const order of storedPaymentOrders.values()) {
        if (order.id === orderId) {
          order.status = targetStatus;
          if (providerPaymentId) {
            order.provider_payment_id = providerPaymentId;
          }
          return {
            order_id: order.id,
            previous_status: "pending",
            status: targetStatus,
            provider_payment_id: providerPaymentId,
            paid_at: targetStatus === "paid" ? new Date().toISOString() : null,
          };
        }
      }
      throw new Error("Order not found");
    },
  },
});

mock.module("@/lib/payments/subscription-activation", {
  namedExports: {
    activateSubscriptionForPaidOrder: async (orderId: string) => ({
      order_id: orderId,
      subscription_id: "sub-1",
      payment_status: "paid",
      subscription_status: "active",
      start_date: null,
      end_date: null,
    }),
  },
});

mock.module("@/lib/payments/razorpay", {
  namedExports: {
    verifyRazorpayWebhookSignature: () => true,
    getRazorpayTestConfig: () => ({
      keyId: "rzp_test_demo",
      verifyCheckoutSignature: () => true,
      client: {
        orders: {
          fetch: async (orderId: string) => ({
            id: orderId,
            amount: 49900,
            currency: "INR",
          }),
        },
        payments: {
          fetch: async (paymentId: string) => ({
            id: paymentId,
            order_id: "order_sub_1",
            status: "captured",
            captured: true,
            amount: 49900,
            currency: "INR",
            created_at: 1700000000,
          }),
        },
      },
    }),
    getRazorpayTestClient: () => ({
      orders: {
        fetch: async (orderId: string) => ({
          id: orderId,
          amount: 49900,
          currency: "INR",
          status: "paid",
        }),
        fetchPayments: async (orderId: string) => ({
          items: [
            {
              id: "pay_captured_1",
              order_id: orderId,
              status: "captured",
              captured: true,
              amount: 49900,
              currency: "INR",
            },
          ],
        }),
      },
    }),
  },
});

mock.module("@/lib/supabase/admin", {
  namedExports: {
    supabaseAdmin: {
      rpc: async (fnName: string, params: Record<string, unknown>) => {
        if (fnName === "set_admin_test_publish_status") {
          return {
            data: { id: params.p_test_id, is_published: params.p_is_published },
            error: null,
          };
        }
        if (fnName === "evaluate_descriptive_submission") {
          return {
            data: {
              id: params.p_submission_id,
              status: "evaluated",
              awarded_marks: params.p_awarded_marks,
            },
            error: null,
          };
        }
        if (fnName === "get_admin_descriptive_submissions") {
          return {
            data: {
              submissions: [
                {
                  id: SUBMISSION_ID,
                  user_id: STUDENT_A_ID,
                  blueprint_id: 901,
                  blueprint: {
                    stage_name: "Mains",
                    paper_name: "GS Paper II",
                  },
                },
              ],
            },
            error: null,
          };
        }
        return { data: null, error: null };
      },
      from: (table: string) => {
        const filters: Array<[string, unknown]> = [];
        const inFilters: Array<[string, unknown[]]> = [];
        let insertPayload: unknown = null;
        let updatePayload: Record<string, unknown> | null = null;
        let isHead = false;
        let maxRows = 50;

        const builder: Record<string, unknown> = {
          select(_cols?: string, opts?: { count?: string; head?: boolean }) {
            isHead = Boolean(opts?.head);
            if (updatePayload !== null && table === "notifications") {
              const matching = storedNotifications.filter((n) =>
                filters.every(
                  ([col, val]) => n[col as keyof StoredNotification] === val,
                ),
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
          insert(payload: unknown) {
            insertPayload = payload;
            if (table === "notifications") {
              if (Array.isArray(payload)) {
                for (const item of payload) {
                  const res = insertNotificationMemory(
                    item as Record<string, unknown>,
                  );
                  if (res.error) return Promise.resolve({ error: res.error });
                }
                return Promise.resolve({ error: null });
              }
              return Promise.resolve(
                insertNotificationMemory(payload as Record<string, unknown>),
              );
            }
            if (table === "payment_webhook_events") {
              const evt = payload as { event_id: string };
              webhookEvents.set(evt.event_id, { processed: false });
              return Promise.resolve({ error: null });
            }
            return Promise.resolve({ error: null });
          },
          update(payload: Record<string, unknown>) {
            updatePayload = payload;
            return builder;
          },
          eq(col: string, val: unknown) {
            filters.push([col, val]);
            return builder;
          },
          in(col: string, vals: unknown[]) {
            inFilters.push([col, vals]);
            return builder;
          },
          order() {
            return builder;
          },
          limit(n: number) {
            maxRows = n;
            return builder;
          },
          maybeSingle() {
            if (table === "tests") {
              return Promise.resolve({
                data: {
                  id: 42,
                  title: "SSC CGL Tier-I Full Mock 42",
                  slug: "mock-42",
                  exam_id: 7,
                },
                error: null,
              });
            }
            if (table === "exams") {
              return Promise.resolve({
                data: { slug: "ssc-cgl" },
                error: null,
              });
            }
            if (table === "payment_orders") {
              const orderKey = filters.find(
                ([col]) => col === "provider_order_id",
              )?.[1];
              const userFilter = filters.find(([col]) => col === "user_id")?.[1];
              const order =
                typeof orderKey === "string"
                  ? storedPaymentOrders.get(orderKey) ?? null
                  : null;
              if (order && userFilter && order.user_id !== userFilter) {
                return Promise.resolve({ data: null, error: null });
              }
              return Promise.resolve({ data: order, error: null });
            }
            if (table === "payment_webhook_events") {
              const eventId = filters.find(([col]) => col === "event_id")?.[1];
              const evt =
                typeof eventId === "string"
                  ? webhookEvents.get(eventId) ?? null
                  : null;
              return Promise.resolve({ data: evt, error: null });
            }
            return Promise.resolve({ data: null, error: null });
          },
          then(
            resolve: (value: unknown) => void,
            reject?: (reason: unknown) => void,
          ) {
            if (table === "user_exam_selections") {
              const examFilter = filters.find(([col]) => col === "exam_id")?.[1];
              const users =
                examFilter === 7
                  ? [
                      { user_id: STUDENT_A_ID },
                      { user_id: STUDENT_B_ID },
                      { user_id: STUDENT_A_ID },
                    ]
                  : [];
              return Promise.resolve({ data: users, error: null }).then(
                resolve,
                reject,
              );
            }
            if (table === "payment_webhook_events" && updatePayload !== null) {
              const eventId = filters.find(([col]) => col === "event_id")?.[1];
              if (typeof eventId === "string" && updatePayload.processed === true) {
                webhookEvents.set(eventId, { processed: true });
              }
              return Promise.resolve({ error: null }).then(resolve, reject);
            }
            if (table === "notifications") {
              if (mockForceNotificationTableMissing) {
                return Promise.resolve({
                  data: null,
                  count: null,
                  error: { code: "42P01", message: "relation does not exist" },
                }).then(resolve, reject);
              }
              const matching = storedNotifications.filter((n) => {
                const eqOk = filters.every(
                  ([col, val]) => n[col as keyof StoredNotification] === val,
                );
                const inOk = inFilters.every(([col, vals]) =>
                  vals.includes(n[col as keyof StoredNotification]),
                );
                return eqOk && inOk;
              });
              const res = isHead
                ? { count: matching.length, error: null }
                : { data: matching.slice(0, maxRows), error: null };
              return Promise.resolve(res).then(resolve, reject);
            }
            void insertPayload;
            return Promise.resolve({ data: [], error: null }).then(
              resolve,
              reject,
            );
          },
        };
        return builder;
      },
    },
  },
});

test("Client notification helpers enforce badge formatting, safe relative URLs, state transitions, and fetch error handling", async () => {
  assert.equal(formatNotificationBadgeCount(0), "");
  assert.equal(formatNotificationBadgeCount(-3), "");
  assert.equal(formatNotificationBadgeCount(7), "7");
  assert.equal(formatNotificationBadgeCount(99), "99");
  assert.equal(formatNotificationBadgeCount(125), "99+");

  assert.equal(getNotificationCategoryLabel("support"), "Support");
  assert.equal(getNotificationCategoryLabel("tests"), "New Test");
  assert.equal(getNotificationCategoryLabel("results"), "Result");
  assert.equal(getNotificationCategoryLabel("payments"), "Payment");
  assert.equal(getNotificationCategoryLabel("other"), "Update");

  assert.equal(
    sanitizeNotificationActionUrl(" /dashboard?supportTicket=123 "),
    "/dashboard?supportTicket=123",
  );
  assert.equal(sanitizeNotificationActionUrl("https://evil.test"), null);
  assert.equal(sanitizeNotificationActionUrl("//evil.test/phish"), null);
  assert.equal(sanitizeNotificationActionUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeNotificationActionUrl(""), null);

  const initialState = {
    unreadCount: 2,
    notifications: [
      {
        id: "n1",
        category: "support",
        notificationType: "support_replied",
        title: "Reply 1",
        body: "Body 1",
        actionUrl: "/dashboard",
        metadata: {},
        isRead: false,
        readAt: null,
        createdAt: "2026-12-07T10:00:00.000Z",
      },
      {
        id: "n2",
        category: "tests",
        notificationType: "test_published",
        title: "Mock 2",
        body: "Body 2",
        actionUrl: "/exams",
        metadata: {},
        isRead: false,
        readAt: null,
        createdAt: "2026-12-07T09:00:00.000Z",
      },
    ],
  };

  const afterSingle = applyNotificationMarkReadState(initialState, "n1", 1);
  assert.equal(afterSingle.unreadCount, 1);
  assert.equal(afterSingle.notifications[0]?.isRead, true);
  assert.equal(afterSingle.notifications[1]?.isRead, false);

  const afterAll = applyNotificationMarkAllReadState(afterSingle);
  assert.equal(afterAll.unreadCount, 0);
  assert.ok(afterAll.notifications.every((n) => n.isRead));

  const mockSuccessFetch = (async () =>
    new Response(
      JSON.stringify({ notifications: afterSingle.notifications, unreadCount: 1 }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as unknown as typeof fetch;
  const loaded = await fetchNotificationsClient(
    { unreadOnly: true, limit: 8 },
    mockSuccessFetch,
  );
  assert.equal(loaded.ok, true);
  if (loaded.ok) {
    assert.equal(loaded.notifications.length, 2);
    assert.equal(loaded.unreadCount, 1);
  }

  const mockUnavailableFetch = (async () =>
    new Response(
      JSON.stringify({
        error: "Notifications are temporarily unavailable while database setup completes.",
        unavailable: true,
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    )) as unknown as typeof fetch;
  const failed = await fetchNotificationsClient({}, mockUnavailableFetch);
  assert.equal(failed.ok, false);
  if (!failed.ok) {
    assert.equal(failed.status, 500);
    assert.equal(failed.unavailable, true);
  }

  const patchRes = await markNotificationsReadClient(
    { markAll: true },
    (async () =>
      new Response(JSON.stringify({ updatedCount: 1, unreadCount: 0 }), {
        status: 200,
      })) as unknown as typeof fetch,
  );
  assert.equal(patchRes.ok, true);
  if (patchRes.ok) {
    assert.equal(patchRes.updatedCount, 1);
    assert.equal(patchRes.unreadCount, 0);
  }
});

test("Notification event emitters validate fields, deduplicate, and never throw on missing schema", async () => {
  const {
    buildNotificationInsertRow,
    emitAttemptResultNotification,
    emitDescriptiveResultNotification,
    emitPaymentStatusNotification,
    emitTestPublishedNotifications,
  } = await import("@/lib/notifications");

  assert.equal(
    buildNotificationInsertRow({
      recipientUserId: "bad-id",
      category: "tests",
      notificationType: "test_published",
      title: "Invalid user",
    }),
    null,
  );
  assert.equal(
    buildNotificationInsertRow({
      recipientUserId: STUDENT_A_ID,
      category: "tests",
      notificationType: "test_published",
      title: "   ",
    }),
    null,
  );
  const safeRow = buildNotificationInsertRow({
    recipientUserId: STUDENT_A_ID,
    category: "results",
    notificationType: "result_available",
    title: "Result ready",
    actionUrl: "https://external.example.com",
    sourceEventKey: "result_available:1",
  });
  assert.equal(safeRow?.action_url, null);

  storedNotifications.length = 0;
  mockForceNotificationTableMissing = false;

  // Objective attempt result emits notification; descriptive attempt does not until evaluated
  const objRes = await emitAttemptResultNotification({
    userId: STUDENT_A_ID,
    attemptId: ATTEMPT_ID,
    testId: 42,
    testTitle: "SSC CGL Mock 42",
    examSlug: "ssc-cgl",
    mockIdentifier: "mock-42",
    score: 142.5,
    isDescriptive: false,
  });
  assert.equal(objRes.ok, true);

  const descAttemptRes = await emitAttemptResultNotification({
    userId: STUDENT_A_ID,
    attemptId: "88888888-8888-4888-8888-888888888888",
    testId: 43,
    testTitle: "UPSC Mains Paper",
    isDescriptive: true,
  });
  assert.equal(descAttemptRes.ok, true);
  assert.equal(storedNotifications.length, 1);
  assert.equal(
    storedNotifications[0]?.action_url,
    `/dashboard?attemptId=${ATTEMPT_ID}`,
  );

  // Duplicate attempt notification is cleanly ignored
  const dupObjRes = await emitAttemptResultNotification({
    userId: STUDENT_A_ID,
    attemptId: ATTEMPT_ID,
    testId: 42,
    testTitle: "SSC CGL Mock 42",
    isDescriptive: false,
  });
  assert.equal(dupObjRes.ok, true);
  assert.equal(dupObjRes.duplicate, true);
  assert.equal(storedNotifications.length, 1);

  // Tip payment verified + descriptive + test publish emitters
  await emitDescriptiveResultNotification({
    userId: STUDENT_B_ID,
    submissionId: SUBMISSION_ID,
    stageName: "Mains",
    paperName: "Essay",
    awardedMarks: 120,
    blueprintId: 11,
  });
  await emitPaymentStatusNotification({
    userId: STUDENT_A_ID,
    orderId: "tip-ord-1",
    status: "paid",
    purpose: "tip",
  });
  await emitTestPublishedNotifications({
    testId: 42,
    testTitle: "SSC CGL Mock 42",
    examId: 7,
    examSlug: "ssc-cgl",
    mockIdentifier: "mock-42",
  });
  assert.equal(storedNotifications.length, 5);

  // Missing table (42P01) must never throw
  mockForceNotificationTableMissing = true;
  const missingRes = await emitPaymentStatusNotification({
    userId: STUDENT_A_ID,
    orderId: "ord-missing-table",
    status: "failed",
  });
  assert.equal(missingRes.ok, false);
  mockForceNotificationTableMissing = false;
});

test("Admin test publish, descriptive evaluation, subscription verify, and Razorpay webhook emit deduplicated ownership-scoped notifications safely", async () => {
  storedNotifications.length = 0;
  mockForceNotificationTableMissing = false;
  const adminTests = await import("@/app/api/admin/tests/route");
  const adminAnswers = await import("@/app/api/admin/answers/route");
  const subVerify = await import("@/app/api/subscription/verify/route");
  const razorpayWebhook = await import("@/app/api/webhooks/razorpay/route");
  const notificationsRoute = await import("@/app/api/notifications/route");

  // 1. Unauthorized admin publish fails with 403 and emits nothing
  mockAdminAuth = { authorized: false, status: 403, error: "Forbidden" };
  const unauthPublishRes = await adminTests.PATCH(
    new Request("http://localhost/api/admin/tests", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: 42, isPublished: true }),
    }),
  );
  assert.equal(unauthPublishRes.status, 403);
  assert.equal(storedNotifications.length, 0);

  // 2. Authorized admin publish notifies exam subscribers; republish dedups cleanly
  mockAdminAuth = { authorized: true, userId: ADMIN_ID };
  const pubRes = await adminTests.PATCH(
    new Request("http://localhost/api/admin/tests", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: 42, isPublished: true }),
    }),
  );
  assert.equal(pubRes.status, 200);
  assert.equal(
    storedNotifications.filter((n) => n.notification_type === "test_published").length,
    2,
  );
  await adminTests.PATCH(
    new Request("http://localhost/api/admin/tests", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: 42, isPublished: true }),
    }),
  );
  assert.equal(
    storedNotifications.filter((n) => n.notification_type === "test_published").length,
    2,
  );

  // 3. Descriptive evaluation notifies Student A (never Admin)
  const evalRes = await adminAnswers.PATCH(
    new Request("http://localhost/api/admin/answers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: SUBMISSION_ID, marks: 112, notes: "Strong structure" }),
    }),
  );
  assert.equal(evalRes.status, 200);
  const studentAResults = storedNotifications.filter(
    (n) => n.recipient_user_id === STUDENT_A_ID && n.category === "results",
  );
  assert.equal(studentAResults.length, 1);
  assert.equal(
    storedNotifications.some((n) => n.recipient_user_id === ADMIN_ID),
    false,
  );

  // 4. Subscription verify + Razorpay captured webhook deduplicate on order.id for Student A
  mockAuthUserId = STUDENT_A_ID;
  const verifyRes = await subVerify.POST(
    new Request("http://localhost/api/subscription/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        razorpay_order_id: "order_sub_1",
        razorpay_payment_id: "pay_captured_1",
        razorpay_signature: "a".repeat(64),
      }),
    }),
  );
  assert.equal(verifyRes.status, 200);

  const webhookPaidRes = await razorpayWebhook.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_paid_1",
      },
      body: JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_captured_1",
              order_id: "order_sub_1",
              status: "captured",
              captured: true,
              amount: 49900,
              currency: "INR",
            },
          },
          order: {
            entity: {
              id: "order_sub_1",
              amount: 49900,
              currency: "INR",
              status: "paid",
            },
          },
        },
      }),
    }),
  );
  assert.equal(webhookPaidRes.status, 200);
  assert.equal(
    storedNotifications.filter(
      (n) => n.recipient_user_id === STUDENT_A_ID && n.notification_type === "payment_verified",
    ).length,
    1,
  );

  // 5. Razorpay failed webhook creates payment_failed strictly for order owner (Student B)
  const webhookFailRes = await razorpayWebhook.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_fail_1",
      },
      body: JSON.stringify({
        event: "payment.failed",
        payload: {
          payment: {
            entity: {
              id: "pay_failed_1",
              order_id: "order_fail_1",
              status: "failed",
              captured: false,
              amount: 49900,
              currency: "INR",
            },
          },
        },
      }),
    }),
  );
  assert.equal(webhookFailRes.status, 200);
  assert.equal(
    storedNotifications.filter(
      (n) => n.recipient_user_id === STUDENT_B_ID && n.notification_type === "payment_failed",
    ).length,
    1,
  );

  // 6. Access control & mark-read lifecycle: Student A & Student B notification isolation, single mark-read, mark-all-read, unreadCount
  mockAuthUserId = STUDENT_A_ID;
  const studentAGet = await notificationsRoute.GET(
    new Request(`http://localhost/api/notifications?recipientUserId=${STUDENT_B_ID}`),
  );
  assert.equal(studentAGet.status, 200);
  const studentAJson = (await studentAGet.json()) as {
    notifications: Array<{ id: string; notificationType: string; actionUrl: string | null }>;
    unreadCount: number;
  };
  assert.equal(
    studentAJson.notifications.some((n) => n.notificationType === "payment_failed"),
    false,
  );
  const initialStudentAUnread = studentAJson.unreadCount;
  assert.ok(initialStudentAUnread >= 2);

  // Student B cannot mark Student A's notifications read
  const studentAFirstId = studentAJson.notifications[0]?.id;
  assert.ok(studentAFirstId);
  mockAuthUserId = STUDENT_B_ID;
  const crossPatchRes = await notificationsRoute.PATCH(
    new Request("http://localhost/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notificationId: studentAFirstId }),
    }),
  );
  assert.equal(crossPatchRes.status, 200);
  const crossPatchJson = (await crossPatchRes.json()) as { updatedCount: number };
  assert.equal(crossPatchJson.updatedCount, 0);

  // Student A marks one notification read -> unreadCount decrements by 1; mark-all-read clears remainder
  mockAuthUserId = STUDENT_A_ID;
  const singleMarkRes = await notificationsRoute.PATCH(
    new Request("http://localhost/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notificationId: studentAFirstId }),
    }),
  );
  assert.equal(singleMarkRes.status, 200);
  const singleMarkJson = (await singleMarkRes.json()) as {
    updatedCount: number;
    unreadCount: number;
  };
  assert.equal(singleMarkJson.updatedCount, 1);
  assert.equal(singleMarkJson.unreadCount, initialStudentAUnread - 1);

  const markAllRes = await notificationsRoute.PATCH(
    new Request("http://localhost/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    }),
  );
  assert.equal(markAllRes.status, 200);
  const markAllJson = (await markAllRes.json()) as {
    updatedCount: number;
    unreadCount: number;
  };
  assert.equal(markAllJson.updatedCount, initialStudentAUnread - 1);
  assert.equal(markAllJson.unreadCount, 0);

  // 7. Primary workflows still succeed when notifications table is unavailable (42P01)
  mockForceNotificationTableMissing = true;
  const resilientPublish = await adminTests.PATCH(
    new Request("http://localhost/api/admin/tests", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: 42, isPublished: true }),
    }),
  );
  assert.equal(resilientPublish.status, 200);
  mockForceNotificationTableMissing = false;
});

test("SiteNavigation bell, /notifications page, /dashboard?supportTicket deep-link, and proxy integration preserve security and responsive UI contracts", () => {
  const siteNav = readRepoFile("components/SiteNavigation.tsx");
  const bell = readRepoFile("components/notifications/NotificationBell.tsx");
  const bellCss = readRepoFile("components/notifications/NotificationBell.module.css");
  const center = readRepoFile("components/notifications/NotificationsCenterClient.tsx");
  const centerCss = readRepoFile("components/notifications/NotificationsCenter.module.css");
  const page = readRepoFile("app/notifications/page.tsx");
  const proxy = readRepoFile("proxy.ts");
  const dashboard = readRepoFile("app/dashboard/page.tsx");
  const launcher = readRepoFile("components/home/HomeSupportLauncher.tsx");
  const supportCenter = readRepoFile("components/SupportCenter.tsx");

  assert.match(proxy, /"\/notifications\/:path\*"/);
  assert.match(siteNav, /NotificationBell/);
  assert.match(siteNav, /pathname === "\/notifications"/);
  assert.match(siteNav, /href="\/notifications"/);

  assert.match(bell, /formatNotificationBadgeCount/);
  assert.match(bell, /href="\/notifications"/);
  assert.match(bell, /markNotificationsReadClient/);
  assert.match(bell, /Mark all read/);
  assert.match(bell, /Loading notifications\.\.\./);
  assert.match(bell, /Unable to load updates/);
  assert.match(bell, /all caught up/);
  assert.match(bell, /resolveNotificationActionUrl/);
  assert.match(bell, /detail\?\.source === "bell"/);
  assert.doesNotMatch(bell, /recipientUserId/i);

  assert.match(center, /NotificationsCenterClient/);
  assert.match(center, /All/);
  assert.match(center, /Unread/);
  assert.match(center, /Mark all as read/);
  assert.match(center, /Mark as read/);
  assert.match(center, /detail\?\.source === "center"/);
  assert.doesNotMatch(center, /recipientUserId/i);

  // /dashboard?supportTicket=<uuid> action URL mounts HomeSupportLauncher and opens matching ticket conversation
  assert.match(dashboard, /HomeSupportLauncher/);
  assert.match(launcher, /searchParams\?\.get\("supportTicket"\)/);
  assert.match(launcher, /isUuid\(rawSupportTicket\)/);
  assert.match(launcher, /requestedTicketId=\{activeRequestedTicketId\}/);
  assert.match(supportCenter, /requestedTicketId/);
  assert.match(supportCenter, /await loadConversation\(matched\)/);

  assert.match(page, /NotificationsCenterClient/);
  assert.match(bellCss, /@media \(max-width: 640px\)/);
  assert.match(centerCss, /@media \(max-width: 640px\)/);
});
