import assert from "node:assert/strict";
import test, { mock } from "node:test";
import {
  SUPPORT_ROLE_PERMISSIONS,
  type SupportPermission,
  type SupportStaffRole,
} from "@/lib/support";
import type { SupportStaffContext } from "@/lib/support-portal-auth";
import type { SupportTicketServiceDeps } from "@/lib/support-portal-tickets";

const AGENT_USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_AGENT_USER_ID = "22222222-2222-4222-8222-222222222222";
const MANAGER_USER_ID = "33333333-3333-4333-8333-333333333333";
const STUDENT_A_ID = "44444444-4444-4444-8444-444444444444";
const STUDENT_B_ID = "55555555-5555-4555-8555-555555555555";
const STUDENT_C_ID = "66666666-6666-4666-8666-666666666666";

type MockTicket = {
  id: string;
  user_id: string;
  subject: string;
  category: string;
  status: "open" | "in_progress" | "waiting_for_user" | "resolved" | "closed";
  assigned_to: string | null;
  last_message_at: string;
  created_at: string;
  updated_at: string;
};

const FIXTURE_TICKETS: readonly MockTicket[] = [
  {
    id: "aaaaaaaa-1111-4111-8111-000000000001",
    user_id: STUDENT_A_ID,
    subject: "Mock test timer paused unexpectedly",
    category: "mock_tests",
    status: "open",
    assigned_to: AGENT_USER_ID,
    last_message_at: "2026-11-30T10:00:00.000Z",
    created_at: "2026-11-29T09:00:00.000Z",
    updated_at: "2026-11-30T10:00:00.000Z",
  },
  {
    id: "aaaaaaaa-1111-4111-8111-000000000002",
    user_id: STUDENT_B_ID,
    subject: "Payment receipt missing from profile",
    category: "payments",
    status: "in_progress",
    assigned_to: AGENT_USER_ID,
    last_message_at: "2026-11-30T09:00:00.000Z",
    created_at: "2026-11-28T09:00:00.000Z",
    updated_at: "2026-11-30T09:00:00.000Z",
  },
  {
    id: "bbbbbbbb-2222-4222-8222-000000000003",
    user_id: STUDENT_C_ID,
    subject: "Unassigned login OTP problem",
    category: "account",
    status: "open",
    assigned_to: null,
    last_message_at: "2026-11-30T11:00:00.000Z",
    created_at: "2026-11-30T11:00:00.000Z",
    updated_at: "2026-11-30T11:00:00.000Z",
  },
  {
    id: "cccccccc-3333-4333-8333-000000000004",
    user_id: STUDENT_C_ID,
    subject: "Assigned to second support agent",
    category: "technical",
    status: "waiting_for_user",
    assigned_to: OTHER_AGENT_USER_ID,
    last_message_at: "2026-11-30T08:00:00.000Z",
    created_at: "2026-11-27T08:00:00.000Z",
    updated_at: "2026-11-30T08:00:00.000Z",
  },
  {
    id: "dddddddd-4444-4444-8444-000000000005",
    user_id: STUDENT_A_ID,
    subject: "Resolved exam category help",
    category: "exam_selection",
    status: "resolved",
    assigned_to: MANAGER_USER_ID,
    last_message_at: "2026-11-30T07:00:00.000Z",
    created_at: "2026-11-26T07:00:00.000Z",
    updated_at: "2026-11-30T07:00:00.000Z",
  },
];

const FIXTURE_PROFILES = [
  { id: STUDENT_A_ID, full_name: "Aarav Sharma", username: "aarav" },
  { id: STUDENT_B_ID, full_name: "Priya Nair", username: "priya" },
  { id: STUDENT_C_ID, full_name: "Rohan Verma", username: "rohan" },
  { id: AGENT_USER_ID, full_name: "Agent Alpha", username: "agent_alpha" },
  { id: OTHER_AGENT_USER_ID, full_name: "Agent Beta", username: "agent_beta" },
  { id: MANAGER_USER_ID, full_name: "Manager One", username: "manager_one" },
];

const FIXTURE_STAFF_ROLES: { user_id: string; role: SupportStaffRole }[] = [
  { user_id: AGENT_USER_ID, role: "support_agent" },
  { user_id: OTHER_AGENT_USER_ID, role: "support_agent" },
  { user_id: MANAGER_USER_ID, role: "support_manager" },
];

function makeStaffContext(
  userId: string,
  role: SupportStaffRole,
  permissions: readonly SupportPermission[] = SUPPORT_ROLE_PERMISSIONS[role],
): SupportStaffContext {
  return {
    id: `staff-${userId}`,
    userId,
    role,
    isActive: true,
    email: `${role}@example.com`,
    fullName: role === "support_manager" ? "Manager One" : "Agent Alpha",
    username: role,
    permissions,
  };
}

test("Phase 2C Support Dashboard & Ticket Queue enforce strict server-side RBAC, filters, pagination, and error hygiene", async () => {
  type AuthMode =
    | { kind: "unauthenticated" }
    | { kind: "unauthorized"; message: string }
    | { kind: "active"; context: SupportStaffContext }
    | { kind: "rpc_error"; code: string; message: string; unavailable: boolean };

  let authMode: AuthMode = { kind: "unauthenticated" };
  let dbError: { code: string; message: string } | null = null;
  let forceStoreLeakOtherTicketsForAgent = false;
  const recordedQueueQueries: Array<{
    assignedToUserId?: string;
    assignment: string;
    search: string;
    from: number;
    to: number;
  }> = [];

  mock.module("@/lib/supabase/server", {
    namedExports: {
      createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
    },
  });
  mock.module("@/lib/supabase/admin", {
    namedExports: {
      supabaseAdmin: {},
    },
  });

  const ticketService = await import("@/lib/support-portal-tickets");

  const makeDeps = (): SupportTicketServiceDeps => ({
    getSupportStaffContext: async () => {
      if (authMode.kind === "unauthenticated") {
        return { authorized: false as const, status: 401 as const, error: "Authentication required." };
      }
      if (authMode.kind === "unauthorized") {
        return { authorized: false as const, status: 403 as const, error: authMode.message };
      }
      if (authMode.kind === "rpc_error") {
        return {
          authorized: false as const,
          status: 500 as const,
          error: authMode.message,
          unavailable: authMode.unavailable,
        };
      }
      return { authorized: true as const, context: authMode.context };
    },
    requireSupportPermission: async (permission: SupportPermission) => {
      if (authMode.kind === "unauthenticated") {
        return { authorized: false as const, status: 401 as const, error: "Authentication required." };
      }
      if (authMode.kind === "unauthorized") {
        return { authorized: false as const, status: 403 as const, error: authMode.message };
      }
      if (authMode.kind === "rpc_error") {
        return {
          authorized: false as const,
          status: 500 as const,
          error: authMode.message,
          unavailable: authMode.unavailable,
        };
      }
      if (!authMode.context.permissions.includes(permission)) {
        return {
          authorized: false as const,
          status: 403 as const,
          error: "Permission denied.",
        };
      }
      return { authorized: true as const, userId: authMode.context.userId };
    },
    store: {
      countTickets: async ({ assignedToUserId, status, unassignedOnly }) => {
        if (dbError) return { count: null, error: dbError };
        const matched = FIXTURE_TICKETS.filter((ticket) => {
          if (assignedToUserId && ticket.assigned_to !== assignedToUserId) {
            return false;
          }
          if (unassignedOnly && ticket.assigned_to !== null) {
            return false;
          }
          if (status && ticket.status !== status) {
            return false;
          }
          return true;
        });
        return { count: matched.length, error: null };
      },
      listTickets: async ({
        assignedToUserId,
        status,
        category,
        search,
        assignment,
        managerUserId,
        from,
        to,
      }) => {
        recordedQueueQueries.push({
          assignedToUserId,
          assignment,
          search,
          from,
          to,
        });
        if (dbError) return { data: null, count: null, error: dbError };

        const filtered = FIXTURE_TICKETS.filter((ticket) => {
          if (
            !forceStoreLeakOtherTicketsForAgent &&
            assignedToUserId &&
            ticket.assigned_to !== assignedToUserId
          ) {
            return false;
          }
          if (!assignedToUserId) {
            if (assignment === "unassigned" && ticket.assigned_to !== null) {
              return false;
            }
            if (assignment === "assigned" && ticket.assigned_to === null) {
              return false;
            }
            if (assignment === "mine" && ticket.assigned_to !== managerUserId) {
              return false;
            }
          }
          if (status && status !== "all" && ticket.status !== status) {
            return false;
          }
          if (category && ticket.category !== category) {
            return false;
          }
          if (search) {
            const needle = search.replace(/^#/, "").toLowerCase();
            if (
              !ticket.id.toLowerCase().startsWith(needle) &&
              !ticket.subject.toLowerCase().includes(needle)
            ) {
              return false;
            }
          }
          return true;
        });

        return {
          data: filtered.slice(from, to + 1),
          count: filtered.length,
          error: null,
        };
      },
      listProfilesByIds: async (ids) => {
        if (dbError) return { data: null, error: dbError };
        return {
          data: FIXTURE_PROFILES.filter((profile) => ids.includes(profile.id)),
          error: null,
        };
      },
      listStaffRolesByUserIds: async (userIds) => {
        if (dbError) return { data: null, error: dbError };
        return {
          data: FIXTURE_STAFF_ROLES.filter((row) => userIds.includes(row.user_id)),
          error: null,
        };
      },
    },
  });

  // 1. Unauthorized users cannot access dashboard or queue data
  authMode = { kind: "unauthenticated" };
  const unauthDash = await ticketService.getSupportDashboardMetrics(makeDeps());
  const unauthQueue = await ticketService.getSupportTicketQueue({}, makeDeps());
  assert.equal(unauthDash.ok, false);
  if (!unauthDash.ok) assert.equal(unauthDash.status, 401);
  assert.equal(unauthQueue.ok, false);
  if (!unauthQueue.ok) assert.equal(unauthQueue.status, 401);

  authMode = { kind: "unauthorized", message: "Active support team access required." };
  const studentQueue = await ticketService.getSupportTicketQueue({}, makeDeps());
  assert.equal(studentQueue.ok, false);
  if (!studentQueue.ok) assert.equal(studentQueue.status, 403);

  // 2. support_agent: dashboard metrics & queue strictly scoped to assigned tickets only
  authMode = {
    kind: "active",
    context: makeStaffContext(AGENT_USER_ID, "support_agent"),
  };

  const agentDash = await ticketService.getSupportDashboardMetrics(makeDeps());
  assert.equal(agentDash.ok, true);
  if (agentDash.ok) {
    assert.equal(agentDash.scope, "assigned");
    assert.equal(agentDash.canViewUnassigned, false);
    assert.equal(agentDash.metrics.unassigned, null);
    assert.equal(agentDash.metrics.total, 2);
    assert.equal(agentDash.metrics.open, 1);
    assert.equal(agentDash.metrics.inProgress, 1);
    assert.equal(agentDash.metrics.waitingForUser, 0);
    assert.equal(agentDash.metrics.resolved, 0);
    assert.equal(agentDash.metrics.closed, 0);
  }

  recordedQueueQueries.length = 0;
  const agentQueue = await ticketService.getSupportTicketQueue({}, makeDeps());
  assert.equal(agentQueue.ok, true);
  if (agentQueue.ok) {
    assert.equal(agentQueue.scope, "assigned");
    assert.equal(agentQueue.canViewAssignedStaff, false);
    assert.equal(agentQueue.total, 2);
    assert.deepEqual(
      agentQueue.tickets.map((t) => t.id),
      [
        "aaaaaaaa-1111-4111-8111-000000000001",
        "aaaaaaaa-1111-4111-8111-000000000002",
      ],
    );
    // Does not leak assignedStaff metadata to agent without team view permissions
    assert.equal(agentQueue.tickets[0].assignedStaff, null);
    // Only safe basic student identity exposed
    assert.deepEqual(agentQueue.tickets[0].student, {
      displayName: "Aarav Sharma",
      username: "aarav",
    });
  }
  assert.equal(recordedQueueQueries[0].assignedToUserId, AGENT_USER_ID);

  // 3. Defense-in-depth: even if store leaked unassigned/other-agent rows, service strips them
  forceStoreLeakOtherTicketsForAgent = true;
  const leakyStoreAttempt = await ticketService.getSupportTicketQueue({}, makeDeps());
  assert.equal(leakyStoreAttempt.ok, true);
  if (leakyStoreAttempt.ok) {
    assert.equal(leakyStoreAttempt.tickets.length, 2);
    assert.equal(
      leakyStoreAttempt.tickets.some((t) => t.id.startsWith("bbbbbbbb") || t.id.startsWith("cccccccc")),
      false,
    );
  }
  forceStoreLeakOtherTicketsForAgent = false;

  // 4. Agent cannot request unassigned filter or another assignee via query params
  const agentUnassignedFilter = await ticketService.getSupportTicketQueue(
    { assignment: "unassigned" },
    makeDeps(),
  );
  assert.equal(agentUnassignedFilter.ok, false);
  if (!agentUnassignedFilter.ok) assert.equal(agentUnassignedFilter.status, 403);

  const agentOtherAssigneeFilter = await ticketService.getSupportTicketQueue(
    { assignedTo: OTHER_AGENT_USER_ID },
    makeDeps(),
  );
  assert.equal(agentOtherAssigneeFilter.ok, false);
  if (!agentOtherAssigneeFilter.ok) assert.equal(agentOtherAssigneeFilter.status, 403);

  // 5. Search & category/status filters & pagination keep agent assignment scope intact
  recordedQueueQueries.length = 0;
  const agentSearchOther = await ticketService.getSupportTicketQueue(
    {
      search: "cccccccc-3333-4333-8333-000000000004",
      status: "waiting_for_user",
      page: "2",
      pageSize: "1",
    },
    makeDeps(),
  );
  assert.equal(agentSearchOther.ok, true);
  if (agentSearchOther.ok) {
    assert.equal(agentSearchOther.tickets.length, 0);
    assert.equal(agentSearchOther.total, 0);
  }
  assert.equal(recordedQueueQueries[0].assignedToUserId, AGENT_USER_ID);
  assert.equal(recordedQueueQueries[0].from, 1);
  assert.equal(recordedQueueQueries[0].to, 1);

  const agentPaginated = await ticketService.getSupportTicketQueue(
    { page: "2", pageSize: "1" },
    makeDeps(),
  );
  assert.equal(agentPaginated.ok, true);
  if (agentPaginated.ok) {
    assert.equal(agentPaginated.page, 2);
    assert.equal(agentPaginated.total, 2);
    assert.equal(agentPaginated.totalPages, 2);
    assert.equal(agentPaginated.tickets.length, 1);
    assert.equal(agentPaginated.tickets[0].id, "aaaaaaaa-1111-4111-8111-000000000002");
  }

  // 6. support_manager: sees team queue + unassigned tickets + assigned staff info
  authMode = {
    kind: "active",
    context: makeStaffContext(MANAGER_USER_ID, "support_manager"),
  };

  const managerDash = await ticketService.getSupportDashboardMetrics(makeDeps());
  assert.equal(managerDash.ok, true);
  if (managerDash.ok) {
    assert.equal(managerDash.scope, "team");
    assert.equal(managerDash.canViewUnassigned, true);
    assert.equal(managerDash.metrics.total, 5);
    assert.equal(managerDash.metrics.open, 2);
    assert.equal(managerDash.metrics.inProgress, 1);
    assert.equal(managerDash.metrics.waitingForUser, 1);
    assert.equal(managerDash.metrics.resolved, 1);
    assert.equal(managerDash.metrics.closed, 0);
    assert.equal(managerDash.metrics.unassigned, 1);
  }

  const managerUnassignedQueue = await ticketService.getSupportTicketQueue(
    { assignment: "unassigned" },
    makeDeps(),
  );
  assert.equal(managerUnassignedQueue.ok, true);
  if (managerUnassignedQueue.ok) {
    assert.equal(managerUnassignedQueue.scope, "team");
    assert.equal(managerUnassignedQueue.canViewAssignedStaff, true);
    assert.equal(managerUnassignedQueue.tickets.length, 1);
    assert.equal(managerUnassignedQueue.tickets[0].id, "bbbbbbbb-2222-4222-8222-000000000003");
    assert.equal(managerUnassignedQueue.tickets[0].assignedStaff, null);
  }

  const managerTeamQueue = await ticketService.getSupportTicketQueue(
    { page: "1", pageSize: "10" },
    makeDeps(),
  );
  assert.equal(managerTeamQueue.ok, true);
  if (managerTeamQueue.ok) {
    assert.equal(managerTeamQueue.total, 5);
    const otherAgentRow = managerTeamQueue.tickets.find(
      (t) => t.id === "cccccccc-3333-4333-8333-000000000004",
    );
    assert.deepEqual(otherAgentRow?.assignedStaff, {
      displayName: "Agent Beta",
      username: "agent_beta",
      role: "support_agent",
    });
  }

  // 7. Database and schema-unavailable errors do not leak sensitive info
  dbError = { code: "PGRST202", message: "secret internal schema cache error" };
  const schemaUnavailable = await ticketService.getSupportTicketQueue({}, makeDeps());
  assert.equal(schemaUnavailable.ok, false);
  if (!schemaUnavailable.ok) {
    assert.equal(schemaUnavailable.status, 500);
    assert.equal(schemaUnavailable.unavailable, true);
    assert.equal(schemaUnavailable.error.includes("secret internal"), false);
  }

  dbError = { code: "XX000", message: "SELECT * FROM sensitive_table failed" };
  const genericDbErr = await ticketService.getSupportDashboardMetrics(makeDeps());
  assert.equal(genericDbErr.ok, false);
  if (!genericDbErr.ok) {
    assert.equal(genericDbErr.status, 500);
    assert.equal(genericDbErr.unavailable, false);
    assert.equal(genericDbErr.error.includes("sensitive_table"), false);
  }
  dbError = null;
});

test("Ticket Queue Clear Filters stays available on unauthorized/invalid URL params and resets cleanly to /support-portal/tickets", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const uiMod = await import("@/lib/support-portal-ui");

  // Default state has no active filters
  const defaultState = uiMod.createDefaultSupportQueueFilters();
  assert.equal(uiMod.hasActiveSupportQueueFilters(defaultState), false);

  // Agent opens ?assignment=unassigned (server returns 403, Clear Filters stays visible)
  const agentUnauthorizedUrl = uiMod.parseSupportQueueUrlState({
    assignment: "unassigned",
  });
  assert.equal(agentUnauthorizedUrl.assignment, "unassigned");
  assert.equal(uiMod.hasActiveSupportQueueFilters(agentUnauthorizedUrl), true);

  // Invalid / extra / unauthorized query params keep Clear Filters visible
  const invalidParamsCases = [
    { assignedTo: OTHER_AGENT_USER_ID },
    { assignment: "bogus" },
    { page: "0" },
    { page: "2" },
    { status: "not_a_status" },
    { category: "unknown_cat" },
    { hasExtraParams: true },
  ];
  for (const rawCase of invalidParamsCases) {
    const parsed = uiMod.parseSupportQueueUrlState(rawCase);
    assert.equal(uiMod.hasActiveSupportQueueFilters(parsed), true);
  }

  // Manager filters keep working cleanly
  const managerUrl = uiMod.parseSupportQueueUrlState({
    status: "open",
    category: "account",
    assignment: "unassigned",
    page: "1",
  });
  assert.equal(uiMod.hasActiveSupportQueueFilters(managerUrl), true);
  assert.equal(
    uiMod.buildSupportQueueApiParams(managerUrl, true).toString(),
    "page=1&pageSize=20&status=open&category=account&assignment=unassigned",
  );

  // Clear Filters produces default query params without unauthorized/invalid params
  const resetParams = uiMod.buildSupportQueueApiParams(defaultState, true);
  assert.equal(resetParams.toString(), "page=1&pageSize=20");
  assert.equal(resetParams.has("assignment"), false);
  assert.equal(resetParams.has("assignedTo"), false);

  // Verify SupportTicketQueueClient navigates to /support-portal/tickets and triggers fresh fetch on Clear
  const clientSource = fs.readFileSync(
    path.join(
      path.resolve(import.meta.dirname, ".."),
      "components/support-portal/SupportTicketQueueClient.tsx",
    ),
    "utf8",
  );
  assert.match(clientSource, /router\.replace\(SUPPORT_TICKET_QUEUE_PATH\)/);
  assert.match(clientSource, /Clear all filters/);
  assert.match(clientSource, /Clear filters/);
});
