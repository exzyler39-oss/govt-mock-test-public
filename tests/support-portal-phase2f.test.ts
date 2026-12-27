import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import { SUPPORT_ROLE_PERMISSIONS } from "@/lib/support";
import { getVisibleSupportNavigation } from "@/lib/support-portal-navigation";

const MANAGER_ID = "11111111-1111-4111-8111-000000000001";
const AGENT_ID = "22222222-2222-4222-8222-000000000002";
const REPLACEMENT_ID = "33333333-3333-4333-8333-000000000003";
const STUDENT_USER_ID = "99999999-9999-4999-8999-000000000099";

function readRepoFile(relPath: string): string {
  return fs.readFileSync(
    path.join(path.resolve(import.meta.dirname, ".."), relPath),
    "utf8",
  );
}

test("Phase 2F navigation, pages, and privacy boundaries strictly separate managers from agents", () => {
  const agentNav = getVisibleSupportNavigation(
    SUPPORT_ROLE_PERMISSIONS.support_agent,
  ).map((item) => item.href);
  const managerNav = getVisibleSupportNavigation(
    SUPPORT_ROLE_PERMISSIONS.support_manager,
  ).map((item) => item.href);

  assert.equal(agentNav.includes("/support-portal/team"), false);
  assert.equal(agentNav.includes("/support-portal/reports"), false);
  assert.equal(agentNav.includes("/support-portal/manager"), false);

  assert.equal(managerNav.includes("/support-portal/team"), true);
  assert.equal(managerNav.includes("/support-portal/reports"), true);
  assert.equal(managerNav.includes("/support-portal/manager"), true);

  const teamPage = readRepoFile("app/support-portal/team/page.tsx");
  const reportsPage = readRepoFile("app/support-portal/reports/page.tsx");
  const managerPage = readRepoFile("app/support-portal/manager/page.tsx");
  const teamService = readRepoFile("lib/support-portal-team.ts");
  const reportsService = readRepoFile("lib/support-portal-reports.ts");

  assert.match(teamPage, /requireSupportPagePermission\("support\.team\.view"\)/);
  assert.match(reportsPage, /requireSupportPagePermission\("support\.reports\.view"\)/);
  assert.match(managerPage, /requireSupportPagePermission\("support\.team\.manage"\)/);

  assert.doesNotMatch(teamService, /listUsers/);
  assert.doesNotMatch(reportsService, /listUsers/);
});

test("Phase 2F SQL migration restricts team & aggregate report RPCs to service_role without customer PII", () => {
  const sql = readRepoFile(
    "supabase/migrations/20261202000000_support_portal_team_and_reports.sql",
  );

  for (const fnSignature of [
    "public.list_support_team_overview(uuid)",
    "public.find_support_staff_candidate_by_email(uuid, text)",
    "public.get_support_portal_reports(uuid, timestamptz, timestamptz)",
  ]) {
    assert.ok(sql.includes(`revoke all on function ${fnSignature} from public, anon, authenticated;`));
    assert.ok(sql.includes(`grant execute on function ${fnSignature} to service_role;`));
  }

  assert.match(sql, /has_support_permission\(p_actor_id, 'support\.team\.view'\)/);
  assert.match(sql, /has_support_permission\(p_actor_id, 'support\.team\.manage'\)/);
  assert.match(sql, /has_support_permission\(p_actor_id, 'support\.reports\.view'\)/);
  assert.match(sql, /where lower\(u\.email\) = v_clean_email/);
  assert.match(sql, /sla_due_at is not null/);
  assert.match(sql, /nullif\(/);
  assert.match(sql, /unscheduled_sla_tickets/);
  assert.doesNotMatch(sql, /\bst\.subject\b/);
  assert.doesNotMatch(sql, /\bsupport_ticket_messages\b/);
});

test("Phase 2F team & reports API routes, date-range validation, RBAC, handoff rules, audit logs, and zero customer PII", async () => {
  type ActorMode = "manager" | "agent" | "inactive" | "unauthenticated";
  let actorMode: ActorMode = "manager";
  let candidateMode: "valid" | "missing" | "banned" | "banned_staff" | "already_active" = "valid";
  let lastMutationCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  let forceLastManagerError = false;
  let forceRequireHandoffError = false;
  let reportsNullSlaMode = false;

  mock.module("@/lib/support-portal-auth", {
    namedExports: {
      isSupportSchemaUnavailableError: (err: { code?: string | null } | null | undefined) =>
        typeof err?.code === "string" && ["PGRST202", "42883"].includes(err.code),
      getSupportStaffContext: async () => {
        if (actorMode === "unauthenticated") {
          return {
            authorized: false,
            status: 401,
            error: "Authentication required.",
          };
        }
        if (actorMode === "inactive") {
          return {
            authorized: false,
            status: 403,
            error: "Support access is inactive.",
          };
        }
        const userId = actorMode === "manager" ? MANAGER_ID : AGENT_ID;
        const role = actorMode === "manager" ? "support_manager" : "support_agent";
        return {
          authorized: true,
          context: {
            id: "staff-row-1",
            userId,
            role,
            isActive: true,
            email: `${role}@example.com`,
            fullName: actorMode === "manager" ? "Lead Manager" : "Desk Agent",
            username: actorMode,
            permissions: SUPPORT_ROLE_PERMISSIONS[role],
          },
        };
      },
      requireSupportPermission: async (permission: string) => {
        if (actorMode === "unauthenticated") {
          return {
            authorized: false,
            status: 401,
            error: "Authentication required.",
          };
        }
        if (actorMode === "inactive") {
          return {
            authorized: false,
            status: 403,
            error: "Support access is inactive.",
          };
        }
        const role = actorMode === "manager" ? "support_manager" : "support_agent";
        const perms = SUPPORT_ROLE_PERMISSIONS[role];
        if (!perms.includes(permission as never)) {
          return {
            authorized: false,
            status: 403,
            error: "Permission denied.",
          };
        }
        return {
          authorized: true,
          userId: actorMode === "manager" ? MANAGER_ID : AGENT_ID,
        };
      },
    },
  });

  mock.module("@/lib/supabase/admin", {
    namedExports: {
      supabaseAdmin: {
        rpc: async (fn: string, params: Record<string, unknown>) => {
          lastMutationCalls.push({ fn, params });

          if (fn === "list_support_team_overview") {
            return {
              data: {
                staff: [
                  {
                    id: "st-1",
                    user_id: MANAGER_ID,
                    role: "support_manager",
                    is_active: true,
                    is_banned: false,
                    email: "manager@example.com",
                    full_name: "Lead Manager",
                    username: "leadmgr",
                    invited_by: null,
                    deactivated_at: null,
                    created_at: "2026-11-20T10:00:00.000Z",
                    updated_at: "2026-12-01T10:00:00.000Z",
                    active_ticket_count: 1,
                    escalated_ticket_count: 0,
                    overdue_ticket_count: 0,
                    total_assigned_count: 6,
                    resolved_ticket_count: 5,
                  },
                  {
                    id: "st-2",
                    user_id: AGENT_ID,
                    role: "support_agent",
                    is_active: false,
                    is_banned: false,
                    email: "agent@example.com",
                    full_name: "Desk Agent",
                    username: "deskagent",
                    invited_by: MANAGER_ID,
                    deactivated_at: "2026-12-01T12:00:00.000Z",
                    created_at: "2026-11-21T10:00:00.000Z",
                    updated_at: "2026-12-01T12:00:00.000Z",
                    active_ticket_count: 0,
                    escalated_ticket_count: 0,
                    overdue_ticket_count: 0,
                    total_assigned_count: 9,
                    resolved_ticket_count: 9,
                  },
                ],
                audit_logs: [
                  {
                    id: "audit-1",
                    actor_id: MANAGER_ID,
                    actor_role: "support_manager",
                    actor_name: "Lead Manager",
                    action: "support_staff.updated",
                    target_id: AGENT_ID,
                    target_name: "Desk Agent",
                    metadata: {
                      previous_role: "support_agent",
                      previous_is_active: true,
                      role: "support_agent",
                      is_active: false,
                      reassigned_count: 2,
                      unassigned_count: 0,
                    },
                    created_at: "2026-12-01T12:00:00.000Z",
                  },
                ],
              },
              error: null,
            };
          }

          if (fn === "find_support_staff_candidate_by_email") {
            if (candidateMode === "missing") {
              return { data: null, error: null };
            }
            if (candidateMode === "banned") {
              return {
                data: {
                  user_id: REPLACEMENT_ID,
                  is_banned: true,
                  existing_role: null,
                  existing_is_active: null,
                },
                error: null,
              };
            }
            if (candidateMode === "banned_staff") {
              return {
                data: {
                  user_id: AGENT_ID,
                  is_banned: true,
                  existing_role: "support_agent",
                  existing_is_active: false,
                },
                error: null,
              };
            }
            if (candidateMode === "already_active") {
              return {
                data: {
                  user_id: AGENT_ID,
                  is_banned: false,
                  existing_role: "support_agent",
                  existing_is_active: true,
                },
                error: null,
              };
            }
            return {
              data: {
                user_id: REPLACEMENT_ID,
                is_banned: false,
                existing_role: null,
                existing_is_active: null,
              },
              error: null,
            };
          }

          if (fn === "set_support_staff_role") {
            if (forceLastManagerError) {
              return {
                data: null,
                error: {
                  code: "P0001",
                  message: "At least one active support manager must remain",
                },
              };
            }
            if (forceRequireHandoffError) {
              return {
                data: null,
                error: {
                  code: "P0001",
                  message:
                    "Active assigned tickets must be reassigned to an active support staff member or explicitly unassigned before deactivation",
                },
              };
            }
            return {
              data: {
                staff: {
                  id: "st-3",
                  user_id: params.p_target_user_id,
                  role: params.p_role,
                  is_active: params.p_is_active,
                },
                reassigned_count: params.p_reassign_to ? 3 : 0,
                unassigned_count: params.p_unassign_active_tickets ? 2 : 0,
              },
              error: null,
            };
          }

          if (fn === "get_support_portal_reports") {
            return {
              data: {
                summary: reportsNullSlaMode
                  ? {
                      total_tickets: 4,
                      active_tickets: 3,
                      open_tickets: 2,
                      in_progress_tickets: 1,
                      waiting_for_user_tickets: 0,
                      resolved_tickets: 1,
                      closed_tickets: 0,
                      unassigned_tickets: 2,
                      escalated_tickets: 0,
                      reopened_tickets: 0,
                      total_reopen_events: 0,
                      overdue_active_tickets: 0,
                      unscheduled_sla_tickets: 4,
                      sla_tracked_completed_tickets: 0,
                      sla_met_tickets: 0,
                      sla_breached_tickets: 0,
                      sla_compliance_percent: null,
                      avg_first_response_minutes: null,
                      avg_resolution_minutes: null,
                    }
                  : {
                      total_tickets: 15,
                      active_tickets: 5,
                      open_tickets: 2,
                      in_progress_tickets: 2,
                      waiting_for_user_tickets: 1,
                      resolved_tickets: 7,
                      closed_tickets: 3,
                      unassigned_tickets: 1,
                      escalated_tickets: 2,
                      reopened_tickets: 1,
                      total_reopen_events: 2,
                      overdue_active_tickets: 1,
                      unscheduled_sla_tickets: 2,
                      sla_tracked_completed_tickets: 9,
                      sla_met_tickets: 8,
                      sla_breached_tickets: 1,
                      sla_compliance_percent: 88.9,
                      avg_first_response_minutes: 22.5,
                      avg_resolution_minutes: 185.0,
                    },
                agents: [
                  {
                    user_id: AGENT_ID,
                    role: "support_agent",
                    is_active: true,
                    display_name: "Desk Agent",
                    username: "deskagent",
                    total_tickets: 10,
                    active_tickets: 3,
                    open_tickets: 1,
                    in_progress_tickets: 1,
                    waiting_for_user_tickets: 1,
                    resolved_tickets: 5,
                    closed_tickets: 2,
                    escalated_tickets: 1,
                    overdue_tickets: 1,
                    reopened_tickets: 1,
                    sla_tracked_completed_tickets: 7,
                    sla_met_tickets: 6,
                    sla_breached_tickets: 1,
                    sla_compliance_percent: 85.7,
                    avg_first_response_minutes: 18.0,
                    avg_resolution_minutes: 140.5,
                  },
                ],
                unassigned: {
                  total_tickets: 1,
                  active_tickets: 1,
                  escalated_tickets: 0,
                  overdue_tickets: 0,
                  reopened_tickets: 0,
                },
                other_assigned: {
                  total_tickets: 4,
                  active_tickets: 1,
                  resolved_tickets: 2,
                  closed_tickets: 1,
                  escalated_tickets: 1,
                  overdue_tickets: 0,
                  reopened_tickets: 0,
                },
                by_status: [
                  { key: "resolved", count: 7 },
                  { key: "closed", count: 3 },
                ],
                by_priority: [
                  { key: "normal", count: 10 },
                  { key: "urgent", count: 5 },
                ],
                by_category: [
                  { key: "mock_tests", count: 6 },
                  { key: "Mock Tests", count: 2 },
                  { key: "payments", count: 7 },
                ],
              },
              error: null,
            };
          }

          return { data: null, error: { code: "PGRST202", message: "missing" } };
        },
      },
    },
  });

  const { parseSupportReportRange } = await import("@/lib/support-portal-reports");
  const defaultRange = parseSupportReportRange({ nowMs: Date.UTC(2026, 11, 2, 12, 0, 0) });
  assert.equal(defaultRange.ok, true);
  if (defaultRange.ok) {
    assert.equal(defaultRange.range.key, "30d");
    assert.ok(defaultRange.range.startAt && defaultRange.range.endAt);
  }
  const allTime = parseSupportReportRange({ period: "all" });
  assert.equal(allTime.ok, true);
  if (allTime.ok) {
    assert.equal(allTime.range.startAt, null);
    assert.equal(allTime.range.endAt, null);
  }
  assert.equal(
    parseSupportReportRange({
      period: "custom",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    }).ok,
    true,
  );
  for (const badInput of [
    { period: "5y" },
    { period: "custom", startDate: "2026-11-01" },
    { period: "custom", startDate: "2026-02-31", endDate: "2026-03-02" },
    { period: "custom", startDate: "2026-11-20", endDate: "2026-11-10" },
    { period: "custom", startDate: "2025-01-01", endDate: "2026-12-01" },
    { period: "30d", startDate: "2026-11-01", endDate: "2026-11-15" },
  ]) {
    assert.equal(parseSupportReportRange(badInput).ok, false);
  }

  const teamRoute = await import("@/app/api/support-portal/team/route");
  const reportsRoute = await import("@/app/api/support-portal/reports/route");

  // 1. Authorization checks across unauthenticated, inactive staff, and support_agent
  for (const deniedMode of ["unauthenticated", "inactive", "agent"] as const) {
    actorMode = deniedMode;
    const expectedStatus = deniedMode === "unauthenticated" ? 401 : 403;

    const teamGetRes = await teamRoute.GET();
    assert.equal(teamGetRes.status, expectedStatus);
    assert.equal(teamGetRes.headers.get("Cache-Control"), "private, no-store");

    const teamPostRes = await teamRoute.POST(
      new Request("http://localhost/api/support-portal/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "new@example.com", role: "support_agent" }),
      }),
    );
    assert.equal(teamPostRes.status, expectedStatus);
    assert.equal(teamPostRes.headers.get("Cache-Control"), "private, no-store");

    const teamPatchRes = await teamRoute.PATCH(
      new Request("http://localhost/api/support-portal/team", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUserId: AGENT_ID,
          role: "support_agent",
          isActive: false,
          unassignActiveTickets: true,
        }),
      }),
    );
    assert.equal(teamPatchRes.status, expectedStatus);
    assert.equal(teamPatchRes.headers.get("Cache-Control"), "private, no-store");

    const reportsGetRes = await reportsRoute.GET(
      new Request("http://localhost/api/support-portal/reports?period=30d"),
    );
    assert.equal(reportsGetRes.status, expectedStatus);
    assert.equal(reportsGetRes.headers.get("Cache-Control"), "private, no-store");
  }

  // 2. Authorized manager GET /api/support-portal/team includes inactive staff, workload & audit logs, zero student PII
  actorMode = "manager";
  const teamGetOk = await teamRoute.GET();
  assert.equal(teamGetOk.status, 200);
  assert.equal(teamGetOk.headers.get("Cache-Control"), "private, no-store");
  const teamPayloadText = await teamGetOk.text();
  assert.equal(teamPayloadText.includes(STUDENT_USER_ID), false);
  const teamPayload = JSON.parse(teamPayloadText) as {
    canManage: boolean;
    staff: Array<{ isActive: boolean; activeTicketCount: number }>;
    auditLogs: Array<{ action: string; reassignedCount: number }>;
  };
  assert.equal(teamPayload.canManage, true);
  assert.equal(teamPayload.staff.length, 2);
  assert.equal(teamPayload.staff.some((m) => m.isActive === false), true);
  assert.equal(teamPayload.auditLogs[0]?.action, "support_staff.updated");
  assert.equal(teamPayload.auditLogs[0]?.reassignedCount, 2);

  // 3. Reject unexpected JSON fields & malformed inputs before touching RPCs
  lastMutationCalls = [];
  const unexpectedPostField = await teamRoute.POST(
    new Request("http://localhost/api/support-portal/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "newstaff@example.com",
        role: "support_agent",
        isAdmin: true,
      }),
    }),
  );
  assert.equal(unexpectedPostField.status, 400);
  assert.equal(lastMutationCalls.length, 0);

  const unexpectedPatchField = await teamRoute.PATCH(
    new Request("http://localhost/api/support-portal/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetUserId: AGENT_ID,
        role: "support_agent",
        isActive: true,
        actorId: "spoofed",
      }),
    }),
  );
  assert.equal(unexpectedPatchField.status, 400);
  assert.equal(lastMutationCalls.length, 0);

  const conflictingHandoff = await teamRoute.PATCH(
    new Request("http://localhost/api/support-portal/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetUserId: AGENT_ID,
        role: "support_agent",
        isActive: false,
        reassignTo: REPLACEMENT_ID,
        unassignActiveTickets: true,
      }),
    }),
  );
  assert.equal(conflictingHandoff.status, 400);

  // 4. Add staff via exact-match email lookup & hide non-staff ban status behind uniform 404
  candidateMode = "missing";
  const missingAdd = await teamRoute.POST(
    new Request("http://localhost/api/support-portal/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "unknown@example.com", role: "support_agent" }),
    }),
  );
  assert.equal(missingAdd.status, 404);
  const missingPayload = (await missingAdd.json()) as { error: string };

  candidateMode = "banned";
  const bannedAdd = await teamRoute.POST(
    new Request("http://localhost/api/support-portal/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "banned@example.com", role: "support_agent" }),
    }),
  );
  assert.equal(bannedAdd.status, 404);
  const bannedPayload = (await bannedAdd.json()) as { error: string };
  assert.equal(bannedPayload.error, missingPayload.error);

  candidateMode = "banned_staff";
  const bannedStaffAdd = await teamRoute.POST(
    new Request("http://localhost/api/support-portal/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bannedstaff@example.com", role: "support_agent" }),
    }),
  );
  assert.equal(bannedStaffAdd.status, 409);

  candidateMode = "already_active";
  const dupAdd = await teamRoute.POST(
    new Request("http://localhost/api/support-portal/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "agent@example.com", role: "support_manager" }),
    }),
  );
  assert.equal(dupAdd.status, 409);

  candidateMode = "valid";
  lastMutationCalls = [];
  const okAdd = await teamRoute.POST(
    new Request("http://localhost/api/support-portal/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "  NewAgent@Example.com ", role: "support_agent" }),
    }),
  );
  assert.equal(okAdd.status, 200);
  const addLookupCall = lastMutationCalls.find(
    (c) => c.fn === "find_support_staff_candidate_by_email",
  );
  assert.equal(addLookupCall?.params.p_email, "newagent@example.com");

  // 5. Last-manager protection & mandatory handoff enforcement on PATCH
  forceLastManagerError = true;
  const lastManagerRes = await teamRoute.PATCH(
    new Request("http://localhost/api/support-portal/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetUserId: MANAGER_ID,
        role: "support_agent",
        isActive: true,
      }),
    }),
  );
  assert.equal(lastManagerRes.status, 409);
  forceLastManagerError = false;

  forceRequireHandoffError = true;
  const noHandoffRes = await teamRoute.PATCH(
    new Request("http://localhost/api/support-portal/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetUserId: AGENT_ID,
        role: "support_agent",
        isActive: false,
      }),
    }),
  );
  assert.equal(noHandoffRes.status, 409);
  forceRequireHandoffError = false;

  const validReassignDeactivate = await teamRoute.PATCH(
    new Request("http://localhost/api/support-portal/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetUserId: AGENT_ID,
        role: "support_agent",
        isActive: false,
        reassignTo: REPLACEMENT_ID,
      }),
    }),
  );
  assert.equal(validReassignDeactivate.status, 200);
  const reassignJson = (await validReassignDeactivate.json()) as {
    reassignedCount: number;
    unassignedCount: number;
  };
  assert.equal(reassignJson.reassignedCount, 3);
  assert.equal(reassignJson.unassignedCount, 0);

  const validUnassignDeactivate = await teamRoute.PATCH(
    new Request("http://localhost/api/support-portal/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetUserId: AGENT_ID,
        role: "support_agent",
        isActive: false,
        unassignActiveTickets: true,
      }),
    }),
  );
  assert.equal(validUnassignDeactivate.status, 200);
  const unassignJson = (await validUnassignDeactivate.json()) as {
    reassignedCount: number;
    unassignedCount: number;
  };
  assert.equal(unassignJson.reassignedCount, 0);
  assert.equal(unassignJson.unassignedCount, 2);

  // 6. Reports route: strict query validation, NULL SLA handling, merged categories & zero PII
  const unknownReportQuery = await reportsRoute.GET(
    new Request("http://localhost/api/support-portal/reports?period=30d&studentId=1"),
  );
  assert.equal(unknownReportQuery.status, 400);

  const badDateReport = await reportsRoute.GET(
    new Request(
      "http://localhost/api/support-portal/reports?period=custom&startDate=2026-12-10&endDate=2026-12-01",
    ),
  );
  assert.equal(badDateReport.status, 400);

  reportsNullSlaMode = true;
  const nullSlaRes = await reportsRoute.GET(
    new Request("http://localhost/api/support-portal/reports?period=7d"),
  );
  assert.equal(nullSlaRes.status, 200);
  assert.equal(nullSlaRes.headers.get("Cache-Control"), "private, no-store");
  const nullSlaJson = (await nullSlaRes.json()) as {
    summary: {
      unscheduledSlaTickets: number;
      slaCompliancePercent: number | null;
      avgFirstResponseMinutes: number | null;
    };
  };
  assert.equal(nullSlaJson.summary.unscheduledSlaTickets, 4);
  assert.equal(nullSlaJson.summary.slaCompliancePercent, null);
  assert.equal(nullSlaJson.summary.avgFirstResponseMinutes, null);

  reportsNullSlaMode = false;
  const okReportsRes = await reportsRoute.GET(
    new Request("http://localhost/api/support-portal/reports?period=30d"),
  );
  assert.equal(okReportsRes.status, 200);
  const okReportsText = await okReportsRes.text();
  assert.equal(okReportsText.includes(STUDENT_USER_ID), false);
  assert.equal(okReportsText.includes("@example.com"), false);
  const okReportsJson = JSON.parse(okReportsText) as {
    summary: { totalTickets: number; slaCompliancePercent: number; avgResolutionMinutes: number };
    agents: Array<{ displayName: string; totalTickets: number; slaCompliancePercent: number }>;
    unassigned: { totalTickets: number };
    otherAssigned: { totalTickets: number; resolvedTickets: number; closedTickets: number };
    breakdowns: { byCategory: Array<{ key: string; count: number }> };
  };
  assert.equal(okReportsJson.summary.slaCompliancePercent, 88.9);
  assert.equal(okReportsJson.summary.avgResolutionMinutes, 185);
  assert.equal(okReportsJson.agents[0]?.displayName, "Desk Agent");
  assert.equal(
    okReportsJson.agents[0].totalTickets +
      okReportsJson.unassigned.totalTickets +
      okReportsJson.otherAssigned.totalTickets,
    okReportsJson.summary.totalTickets,
  );
  assert.equal(okReportsJson.otherAssigned.resolvedTickets, 2);
  assert.equal(
    okReportsJson.breakdowns.byCategory.find((c) => c.key === "mock_tests")?.count,
    8,
  );
});
