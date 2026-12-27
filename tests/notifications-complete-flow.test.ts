import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import {
  applyNotificationMarkAllReadState,
  applyNotificationMarkReadState,
  extractSupportTicketIdFromUrl,
} from "@/lib/notifications-client";
import {
  fetchSupportNotificationsClient,
  formatSupportNotificationBadgeCount,
  getSupportNotificationBadge,
  markSupportNotificationsReadClient,
} from "@/lib/support-notifications-client";
import type { SupportCustomerTicketStore } from "@/lib/support-customer-tickets";

const STUDENT_A_ID = "11111111-1111-4111-8111-111111111111";
const MANAGER_1_ID = "33333333-3333-4333-8333-333333333331";
const MANAGER_2_ID = "33333333-3333-4333-8333-333333333332";
const TICKET_A_ID = "aaaaaaaa-1111-4111-8111-000000000001";
const MSG_PUB_ID = "bbbbbbbb-1111-4111-8111-000000000001";
const MSG_INT_ID = "bbbbbbbb-1111-4111-8111-000000000002";

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

let mockAdminRpc: (fn: string, args: Record<string, unknown>) => Promise<unknown> =
  async () => ({ data: null, error: null });
let mockAdminFrom: (table: string) => unknown = () => ({});
let mockAuthUserId: string | null = MANAGER_1_ID;
let mockAdminAuthorized = true;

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

mock.module("@/lib/supabase/admin", {
  namedExports: {
    supabaseAdmin: {
      rpc: (fn: string, args: Record<string, unknown>) => mockAdminRpc(fn, args),
      from: (table: string) => mockAdminFrom(table),
    },
  },
});

mock.module("@/lib/admin-auth", {
  namedExports: {
    requireAdminPermission: async () =>
      mockAdminAuthorized
        ? { authorized: true, userId: MANAGER_1_ID }
        : { authorized: false, status: 403, error: "Forbidden" },
  },
});

test("Support ticket creation notifies eligible active support_managers, falls back cleanly if RPC pending, and prevents duplicate alerts", async () => {
  const {
    createCustomerSupportTicket,
    selectTicketCreatedManagerRecipients,
  } = await import("@/lib/support-customer-tickets");

  // Multi-manager: excludes creator if creator happens to be a manager, notifies other managers
  assert.deepEqual(
    selectTicketCreatedManagerRecipients(
      [MANAGER_1_ID, MANAGER_2_ID, MANAGER_2_ID],
      MANAGER_1_ID,
    ),
    [MANAGER_2_ID],
  );
  // Distinct student: notifies all eligible active support_managers
  assert.deepEqual(
    selectTicketCreatedManagerRecipients(
      [MANAGER_1_ID, MANAGER_2_ID],
      STUDENT_A_ID,
    ),
    [MANAGER_1_ID, MANAGER_2_ID],
  );
  // Single-manager shared-session testing fallback: still delivers to sole manager
  assert.deepEqual(
    selectTicketCreatedManagerRecipients([MANAGER_1_ID], MANAGER_1_ID),
    [MANAGER_1_ID],
  );

  // 1. Atomic RPC path succeeds directly when DB migration 20261208000000 is active
  let rpcCalled = false;
  let fallbackInsertCalled = false;
  const rpcStore: SupportCustomerTicketStore = {
    async createTicketAtomically({ customerId, subject, category, message }) {
      rpcCalled = true;
      assert.equal(customerId, STUDENT_A_ID);
      assert.equal(subject, "Mock test timer froze");
      assert.equal(category, "technical");
      assert.equal(message, "My mock test froze on Q12.");
      return {
        data: {
          ticket: {
            id: TICKET_A_ID,
            subject,
            category,
            status: "open",
            priority: "normal",
            last_message_at: "2026-12-08T08:00:00.000Z",
            created_at: "2026-12-08T08:00:00.000Z",
            updated_at: "2026-12-08T08:00:00.000Z",
          },
        },
        error: null,
      };
    },
    async insertTicketRow() {
      fallbackInsertCalled = true;
      return { data: null, error: null };
    },
    async insertInitialMessageRow() {
      return { data: null, error: null };
    },
    async deleteIncompleteTicket() {
      return { error: null };
    },
    async insertCreatedEventRow() {
      return { error: null };
    },
    async listEligibleSupportManagerIds() {
      return { data: [], error: null };
    },
    async insertStaffTicketCreatedNotifications() {
      return { error: null };
    },
  };

  const rpcResult = await createCustomerSupportTicket(
    {
      customerId: STUDENT_A_ID,
      subject: "Mock test timer froze",
      category: "technical",
      message: "My mock test froze on Q12.",
    },
    rpcStore,
  );
  assert.equal(rpcResult.ok, true);
  if (rpcResult.ok) {
    assert.equal(rpcResult.notificationStatus, "rpc");
    assert.equal(rpcResult.ticket.id, TICKET_A_ID);
  }
  assert.equal(rpcCalled, true);
  assert.equal(fallbackInsertCalled, false);

  // 2. Fallback path when RPC is not yet deployed emits ticket_created for eligible managers
  const insertedNotifs: Array<Record<string, unknown>> = [];
  let createdEventType = "";
  const fallbackStore: SupportCustomerTicketStore = {
    async createTicketAtomically() {
      return {
        data: null,
        error: {
          code: "PGRST202",
          message: "Could not find the function public.create_support_ticket_atomically",
        },
      };
    },
    async insertTicketRow({ subject, category, nowIso }) {
      return {
        data: {
          id: TICKET_A_ID,
          subject,
          category,
          status: "open",
          priority: "normal",
          last_message_at: nowIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
        error: null,
      };
    },
    async insertInitialMessageRow() {
      return { data: { id: MSG_PUB_ID }, error: null };
    },
    async deleteIncompleteTicket() {
      return { error: null };
    },
    async insertCreatedEventRow({ event_type }: { event_type?: string } & Record<string, unknown>) {
      createdEventType = event_type ?? "created";
      return { error: null };
    },
    async listEligibleSupportManagerIds() {
      return {
        data: [{ user_id: MANAGER_1_ID }, { user_id: MANAGER_2_ID }],
        error: null,
      };
    },
    async insertStaffTicketCreatedNotifications(rows) {
      insertedNotifs.push(...rows);
      return { error: null };
    },
  };

  const fallbackRes = await createCustomerSupportTicket(
    {
      customerId: STUDENT_A_ID,
      subject: "Payment receipt missing",
      category: "payments",
      message: "Charged twice on checkout.",
    },
    fallbackStore,
  );
  assert.equal(fallbackRes.ok, true);
  if (fallbackRes.ok) {
    assert.equal(fallbackRes.notificationStatus, "fallback_sent");
  }
  assert.equal(createdEventType, "created");
  assert.equal(insertedNotifs.length, 2);
  assert.equal(insertedNotifs[0]?.notification_type, "ticket_created");
  assert.equal(insertedNotifs[0]?.recipient_kind, "staff");
  assert.equal(insertedNotifs[0]?.source_event_key, `ticket:${TICKET_A_ID}`);

  // 3. Fallback gracefully continues ticket creation if CHECK constraint blocks ticket_created pre-migration
  const warnings: string[] = [];
  const constraintPendingStore: SupportCustomerTicketStore = {
    ...fallbackStore,
    async insertStaffTicketCreatedNotifications() {
      return {
        error: {
          code: "23514",
          message: 'new row violates check constraint "support_notifications_notification_type_check"',
        },
      };
    },
  };
  const pendingRes = await createCustomerSupportTicket(
    {
      customerId: STUDENT_A_ID,
      subject: "Account verification check",
      category: "account",
      message: "Need verification help.",
    },
    constraintPendingStore,
    (op) => warnings.push(op),
  );
  assert.equal(pendingRes.ok, true);
  if (pendingRes.ok) {
    assert.equal(pendingRes.notificationStatus, "fallback_pending_migration");
  }
  assert.equal(warnings[0], "ticket_created staff notification skipped");
});

test("Staff public reply emits idempotent student notification (even for self-owned test ticket) while internal notes emit zero student notifications", async () => {
  const insertedPlatformRows: Array<Record<string, unknown>> = [];
  const notifStore = {
    async insertNotificationRow(row: Record<string, unknown>) {
      const dup = insertedPlatformRows.some(
        (existing) =>
          existing.recipient_user_id === row.recipient_user_id &&
          existing.source_event_key === row.source_event_key,
      );
      if (dup) {
        return { error: { code: "23505", message: "duplicate key value" } };
      }
      insertedPlatformRows.push(row);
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
  };

  mockAdminRpc = async (fn: string, args: Record<string, unknown>) => {
    if (fn === "admin_reply_support_ticket_atomically") {
      const isInternal = Boolean(args.p_is_internal);
      const msgId = isInternal ? MSG_INT_ID : MSG_PUB_ID;
      return {
        data: {
          message: {
            id: msgId,
            ticket_id: TICKET_A_ID,
            sender_id: args.p_admin_id,
            sender_type: "admin",
            body: args.p_body,
            is_internal: isInternal,
            created_at: "2026-12-08T08:10:00.000Z",
          },
          ticket: {
            id: TICKET_A_ID,
            user_id: STUDENT_A_ID,
            subject: "Billing receipt issue",
          },
        },
        error: null,
      };
    }
    return { data: null, error: null };
  };

  mockAdminFrom = (table: string) => {
    if (table === "notifications") {
      return {
        insert: (row: Record<string, unknown>) => notifStore.insertNotificationRow(row),
      };
    }
    return {
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              id: TICKET_A_ID,
              user_id: STUDENT_A_ID,
              subject: "Billing receipt issue",
              status: "open",
            },
            error: null,
          }),
        }),
      }),
    };
  };

  const { emitSupportReplyNotification } = await import("@/lib/notifications");
  const { postSupportTicketMessage } = await import(
    "@/lib/support-portal-ticket-detail"
  );
  const adminMessagesRoute = await import(
    "@/app/api/admin/support/tickets/[ticketId]/messages/route"
  );

  // 1. Direct helper uses canonical key and prevents duplicates
  const firstDirect = await emitSupportReplyNotification(
    {
      recipientUserId: STUDENT_A_ID,
      ticketId: TICKET_A_ID,
      messageId: MSG_PUB_ID,
      ticketSubject: "Billing receipt issue",
    },
    notifStore as never,
  );
  const dupDirect = await emitSupportReplyNotification(
    {
      recipientUserId: STUDENT_A_ID,
      ticketId: TICKET_A_ID,
      messageId: MSG_PUB_ID,
      ticketSubject: "Billing receipt issue",
    },
    notifStore as never,
  );
  assert.equal(firstDirect.ok, true);
  assert.equal(dupDirect.ok, true);
  assert.equal(dupDirect.duplicate, true);
  assert.equal(insertedPlatformRows.length, 1);
  assert.equal(
    insertedPlatformRows[0]?.action_url,
    `/dashboard?supportTicket=${TICKET_A_ID}`,
  );
  assert.equal(
    insertedPlatformRows[0]?.source_event_key,
    `support_replied:${TICKET_A_ID}:message:${MSG_PUB_ID}`,
  );

  // 2. Support Portal public reply (including self-owned ticket MANAGER_1_ID === user_id) notifies ticket owner
  insertedPlatformRows.length = 0;
  const makeDetailDeps = (ticketOwnerId: string, actorUserId: string) => ({
    resolveTicketAccess: async () => ({
      authorized: true as const,
      access: {
        userId: actorUserId,
        role: "support_manager" as const,
        scope: "team" as const,
        canViewUnassigned: true,
        canViewAssignedStaff: true,
        canViewStudentsLimited: true,
      },
    }),
    requirePermission: async () => ({
      authorized: true as const,
      userId: actorUserId,
      role: "support_manager" as const,
    }),
    notifySupportReply: async (p: {
      recipientUserId: string;
      ticketId: string;
      messageId: string;
      ticketSubject?: string | null;
    }) => emitSupportReplyNotification(p, notifStore as never),
    store: {
      async getTicketById() {
        return {
          data: {
            id: TICKET_A_ID,
            user_id: ticketOwnerId,
            subject: "Self-tested Help Desk query",
            category: "technical",
            status: "open",
            priority: "normal",
            assigned_to: null,
            last_message_at: "2026-12-08T08:00:00.000Z",
            created_at: "2026-12-08T08:00:00.000Z",
            updated_at: "2026-12-08T08:00:00.000Z",
          },
          error: null,
        };
      },
      async listMessagesByTicketId() {
        return { data: [], error: null };
      },
      async listAttachmentsByTicketId() {
        return { data: [], error: null };
      },
      async getAttachmentByIdAndTicketId() {
        return { data: null, error: null };
      },
      async listProfilesByIds() {
        return { data: [], error: null };
      },
      async listStaffRolesByUserIds() {
        return { data: [], error: null };
      },
      async replyAtomically({
        actorId,
        ticketId,
        body,
        isInternal,
      }: {
        actorId: string;
        ticketId: string;
        body: string;
        isInternal: boolean;
      }) {
        return {
          data: {
            message: {
              id: isInternal ? MSG_INT_ID : MSG_PUB_ID,
              ticket_id: ticketId,
              sender_id: actorId,
              sender_type: "admin",
              sender_role: "support_manager",
              body,
              is_internal: isInternal,
              created_at: "2026-12-08T08:05:00.000Z",
            },
            ticket: { status: isInternal ? "open" : "waiting_for_user" },
            duplicate: false,
          },
          error: null,
        };
      },
      async insertAttachmentRecord() {
        return { data: null, error: null };
      },
      async getStorageBucket() {
        return { data: null, error: null };
      },
      async uploadToBucket() {
        return { error: null };
      },
      async removeFromBucket() {
        return { error: null };
      },
      async createSignedDownloadUrl() {
        return { data: null, error: null };
      },
    },
  });

  const portalPublicRes = await postSupportTicketMessage(
    {
      ticketId: TICKET_A_ID,
      body: "We have resolved your issue.",
      isInternal: false,
    },
    makeDetailDeps(MANAGER_1_ID, MANAGER_1_ID),
  );
  assert.equal(portalPublicRes.ok, true);
  assert.equal(insertedPlatformRows.length, 1);
  assert.equal(insertedPlatformRows[0]?.recipient_user_id, MANAGER_1_ID);

  // 3. Support Portal internal note NEVER notifies the student
  const portalInternalRes = await postSupportTicketMessage(
    {
      ticketId: TICKET_A_ID,
      body: "Internal note: escalating to backend.",
      isInternal: true,
    },
    makeDetailDeps(STUDENT_A_ID, MANAGER_1_ID),
  );
  assert.equal(portalInternalRes.ok, true);
  assert.equal(insertedPlatformRows.length, 1);

  // 4. Legacy admin message route emits student notification on public reply only
  insertedPlatformRows.length = 0;
  mockAuthUserId = MANAGER_1_ID;
  mockAdminAuthorized = true;
  const legacyInternal = await adminMessagesRoute.POST(
    new Request(`http://localhost/api/admin/support/tickets/${TICKET_A_ID}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Admin internal note", is_internal: true }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_A_ID }) },
  );
  assert.equal(legacyInternal.status, 200);
  assert.equal(insertedPlatformRows.length, 0);

  const legacyPublic = await adminMessagesRoute.POST(
    new Request(`http://localhost/api/admin/support/tickets/${TICKET_A_ID}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Admin public reply", is_internal: false }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_A_ID }) },
  );
  assert.equal(legacyPublic.status, 200);
  assert.equal(insertedPlatformRows.length, 1);
  assert.equal(insertedPlatformRows[0]?.recipient_user_id, STUDENT_A_ID);
});

test("Client deep-link parsing, Support Portal notification client helpers, and UI components are wired cleanly", async () => {
  assert.equal(
    extractSupportTicketIdFromUrl(`/dashboard?supportTicket=${TICKET_A_ID}`),
    TICKET_A_ID,
  );
  assert.equal(
    extractSupportTicketIdFromUrl(`https://evil.example/dashboard?supportTicket=${TICKET_A_ID}`),
    null,
  );

  assert.equal(formatSupportNotificationBadgeCount(0), "");
  assert.equal(formatSupportNotificationBadgeCount(7), "7");
  assert.equal(formatSupportNotificationBadgeCount(120), "99+");

  assert.deepEqual(getSupportNotificationBadge("ticket_created"), {
    label: "New Ticket",
    tone: "sky",
  });
  assert.deepEqual(getSupportNotificationBadge("customer_replied"), {
    label: "Student Reply",
    tone: "violet",
  });
  assert.deepEqual(getSupportNotificationBadge("ticket_assigned"), {
    label: "Assigned",
    tone: "teal",
  });
  assert.deepEqual(getSupportNotificationBadge("ticket_reassigned"), {
    label: "Reassigned",
    tone: "amber",
  });
  assert.deepEqual(getSupportNotificationBadge("ticket_escalated"), {
    label: "Escalated",
    tone: "rose",
  });

  // Read-state helpers update unread counts accurately
  const readOne = applyNotificationMarkReadState(
    {
      notifications: [
        {
          id: "n1",
          category: "support",
          notificationType: "support_replied",
          title: "Reply",
          body: "",
          actionUrl: `/dashboard?supportTicket=${TICKET_A_ID}`,
          metadata: {},
          isRead: false,
          readAt: null,
          createdAt: "2026-12-08T08:00:00.000Z",
        },
      ],
      unreadCount: 1,
    },
    "n1",
    0,
  );
  assert.equal(readOne.unreadCount, 0);
  assert.equal(readOne.notifications[0]?.isRead, true);

  const readAll = applyNotificationMarkAllReadState({
    notifications: readOne.notifications,
    unreadCount: 2,
  });
  assert.equal(readAll.unreadCount, 0);

  // Support Portal client fetch & mark-read helpers handle 200 and 500 states
  const fetchRes = await fetchSupportNotificationsClient(
    { limit: 8 },
    async () =>
      new Response(
        JSON.stringify({
          notifications: [
            {
              id: "sn1",
              ticketId: TICKET_A_ID,
              notificationType: "ticket_created",
              title: "New support ticket",
              isRead: false,
              readAt: null,
              createdAt: "2026-12-08T08:00:00.000Z",
            },
          ],
          unreadCount: 1,
        }),
        { status: 200 },
      ),
  );
  assert.equal(fetchRes.ok, true);
  if (fetchRes.ok) {
    assert.equal(fetchRes.unreadCount, 1);
    assert.equal(fetchRes.notifications[0]?.notificationType, "ticket_created");
  }

  const patchErr = await markSupportNotificationsReadClient(
    { markAll: true },
    async () => new Response(JSON.stringify({ error: "Service unavailable" }), { status: 500 }),
  );
  assert.equal(patchErr.ok, false);

  // Source wiring checks for UI components and forward SQL migration
  const shellSource = readRepoFile("components/support-portal/SupportWorkspaceShell.tsx");
  assert.match(shellSource, /SupportNotificationBell/);
  assert.match(shellSource, /navBadgePill/);

  const bellSource = readRepoFile("components/notifications/NotificationBell.tsx");
  assert.match(bellSource, /dispatchOpenSupportTicket/);

  const launcherSource = readRepoFile("components/home/HomeSupportLauncher.tsx");
  assert.match(launcherSource, /OPEN_SUPPORT_TICKET_EVENT/);

  const sqlSource = readRepoFile(
    "supabase/migrations/20261208000000_fix_support_and_student_notifications.sql",
  );
  assert.match(sqlSource, /'ticket_created'/);
  assert.match(sqlSource, /create or replace function public\.create_support_ticket_atomically/i);
  assert.match(sqlSource, /create or replace function public\.reply_support_ticket_atomically/i);
  assert.match(sqlSource, /create or replace function public\.reply_customer_support_ticket_atomically/i);
  assert.match(sqlSource, /create or replace function public\.admin_reply_support_ticket_atomically/i);
});
