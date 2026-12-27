import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import {
  SUPPORT_ROLE_PERMISSIONS,
  type SupportPermission,
  type SupportStaffRole,
} from "@/lib/support";
import {
  evaluateSupportSla,
  getAllowedNextSupportStatuses,
  SUPPORT_SLA_TARGET_HOURS,
  validateSupportLifecycleTransition,
} from "@/lib/support-portal-lifecycle";
import type {
  SupportOperationsDeps,
  SupportOperationsStore,
} from "@/lib/support-portal-operations";
import type { SupportTicketAccessResult } from "@/lib/support-portal-tickets";

const MANAGER_ID = "33333333-3333-4333-8333-333333333333";
const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_AGENT_ID = "22222222-2222-4222-8222-222222222222";
const INACTIVE_STAFF_ID = "55555555-5555-4555-8555-555555555555";
const STUDENT_ID = "44444444-4444-4444-8444-444444444444";

const TICKET_AGENT_ID = "aaaaaaaa-1111-4111-8111-000000000001";
const TICKET_OTHER_AGENT_ID = "aaaaaaaa-1111-4111-8111-000000000002";
const TICKET_UNASSIGNED_ID = "aaaaaaaa-1111-4111-8111-000000000003";
const TICKET_MISSING_ID = "aaaaaaaa-1111-4111-8111-999999999999";

const NOTIF_AGENT_UNREAD_ID = "eeeeeeee-1111-4111-8111-000000000001";
const NOTIF_OTHER_AGENT_ID = "eeeeeeee-1111-4111-8111-000000000002";
const NOTIF_CUSTOMER_ID = "eeeeeeee-1111-4111-8111-000000000003";

test("SLA policy targets and transition matrix enforce Phase 2E lifecycle rules", () => {
  assert.deepEqual(SUPPORT_SLA_TARGET_HOURS, {
    urgent: 4,
    high: 12,
    normal: 24,
    low: 48,
  });

  const nowMs = Date.UTC(2026, 11, 2, 12, 0, 0);
  assert.equal(
    evaluateSupportSla({
      priority: "urgent",
      status: "open",
      slaDueAt: new Date(nowMs - 60_000).toISOString(),
      nowMs,
    }).state,
    "overdue",
  );
  assert.equal(
    evaluateSupportSla({
      priority: "high",
      status: "in_progress",
      slaDueAt: new Date(nowMs + 45 * 60_000).toISOString(),
      nowMs,
    }).state,
    "due_soon",
  );
  assert.equal(
    evaluateSupportSla({
      priority: "normal",
      status: "open",
      slaDueAt: new Date(nowMs + 8 * 3600_000).toISOString(),
      nowMs,
    }).state,
    "on_track",
  );
  assert.equal(
    evaluateSupportSla({
      priority: "low",
      status: "resolved",
      slaDueAt: new Date(nowMs - 3600_000).toISOString(),
      nowMs,
    }).state,
    "completed",
  );
  assert.equal(
    evaluateSupportSla({
      priority: "low",
      status: "open",
      slaDueAt: null,
      nowMs,
    }).state,
    "unscheduled",
  );

  // Agents cannot close tickets, reopen closed tickets, or resolve/close escalated tickets.
  assert.equal(
    validateSupportLifecycleTransition({
      currentStatus: "in_progress",
      nextStatus: "closed",
      actorRole: "support_agent",
      isEscalatedAfterUpdate: false,
    }).ok,
    false,
  );
  assert.equal(
    validateSupportLifecycleTransition({
      currentStatus: "closed",
      nextStatus: "open",
      actorRole: "support_agent",
      isEscalatedAfterUpdate: false,
    }).ok,
    false,
  );
  assert.deepEqual(
    getAllowedNextSupportStatuses({
      currentStatus: "closed",
      actorRole: "support_agent",
      isEscalatedAfterUpdate: false,
    }),
    [],
  );

  // Managers can reopen closed -> open | in_progress, but cannot skip directly to closed -> resolved.
  assert.deepEqual(
    getAllowedNextSupportStatuses({
      currentStatus: "closed",
      actorRole: "support_manager",
      isEscalatedAfterUpdate: false,
    }),
    ["open", "in_progress"],
  );
  const directClosedToResolved = validateSupportLifecycleTransition({
    currentStatus: "closed",
    nextStatus: "resolved",
    actorRole: "support_manager",
    isEscalatedAfterUpdate: false,
  });
  assert.equal(directClosedToResolved.ok, false);
  if (!directClosedToResolved.ok) {
    assert.equal(directClosedToResolved.status, 409);
  }

  // Escalated tickets cannot resolve/close until escalation is cleared.
  const resolveWhileEscalated = validateSupportLifecycleTransition({
    currentStatus: "in_progress",
    nextStatus: "resolved",
    actorRole: "support_manager",
    isEscalatedAfterUpdate: true,
  });
  assert.equal(resolveWhileEscalated.ok, false);
  if (!resolveWhileEscalated.ok) {
    assert.equal(resolveWhileEscalated.status, 409);
  }
});

test("Phase 2E assignment, lifecycle, escalation, SLA, and notification isolation", async () => {
  let currentActor: {
    userId: string;
    role: SupportStaffRole;
    permissions?: SupportPermission[];
  } = { userId: MANAGER_ID, role: "support_manager" };

  type SimTicket = {
    id: string;
    status: string;
    priority: string;
    assigned_to: string | null;
    is_escalated: boolean;
    escalated_at: string | null;
    escalation_reason: string | null;
    sla_due_at: string | null;
    resolved_at: string | null;
    closed_at: string | null;
    reopened_at: string | null;
    reopened_count: number;
    created_at: string;
    updated_at: string;
  };

  type SimNotification = {
    id: string;
    recipient_kind: "customer" | "staff";
    recipient_user_id: string;
    ticket_id: string;
    notification_type: string;
    title: string;
    dedupe_key: string | null;
    is_read: boolean;
    read_at: string | null;
    created_at: string;
  };

  const baseCreated = "2026-12-01T10:00:00.000Z";
  const tickets: SimTicket[] = [
    {
      id: TICKET_AGENT_ID,
      status: "open",
      priority: "normal",
      assigned_to: AGENT_ID,
      is_escalated: false,
      escalated_at: null,
      escalation_reason: null,
      sla_due_at: "2026-12-02T10:00:00.000Z",
      resolved_at: null,
      closed_at: null,
      reopened_at: null,
      reopened_count: 0,
      created_at: baseCreated,
      updated_at: baseCreated,
    },
    {
      id: TICKET_OTHER_AGENT_ID,
      status: "in_progress",
      priority: "high",
      assigned_to: OTHER_AGENT_ID,
      is_escalated: false,
      escalated_at: null,
      escalation_reason: null,
      sla_due_at: "2026-12-01T22:00:00.000Z",
      resolved_at: null,
      closed_at: null,
      reopened_at: null,
      reopened_count: 0,
      created_at: baseCreated,
      updated_at: baseCreated,
    },
    {
      id: TICKET_UNASSIGNED_ID,
      status: "open",
      priority: "low",
      assigned_to: null,
      is_escalated: false,
      escalated_at: null,
      escalation_reason: null,
      sla_due_at: null,
      resolved_at: null,
      closed_at: null,
      reopened_at: null,
      reopened_count: 0,
      created_at: baseCreated,
      updated_at: baseCreated,
    },
  ];

  const staffMembers = [
    { user_id: MANAGER_ID, role: "support_manager", is_active: true },
    { user_id: AGENT_ID, role: "support_agent", is_active: true },
    { user_id: OTHER_AGENT_ID, role: "support_agent", is_active: true },
    { user_id: INACTIVE_STAFF_ID, role: "support_agent", is_active: false },
  ];

  const profiles = [
    { id: MANAGER_ID, full_name: "Meera Manager", username: "meera_mgr" },
    { id: AGENT_ID, full_name: "Aarav Agent", username: "aarav_sup" },
    { id: OTHER_AGENT_ID, full_name: "Neha Support", username: "neha_sup" },
    { id: INACTIVE_STAFF_ID, full_name: "Inactive User", username: "old_sup" },
  ];

  const notifications: SimNotification[] = [
    {
      id: NOTIF_AGENT_UNREAD_ID,
      recipient_kind: "staff",
      recipient_user_id: AGENT_ID,
      ticket_id: TICKET_AGENT_ID,
      notification_type: "ticket_assigned",
      title: "Ticket assigned to you",
      dedupe_key: "seed:agent:1",
      is_read: false,
      read_at: null,
      created_at: "2026-12-01T10:05:00.000Z",
    },
    {
      id: NOTIF_OTHER_AGENT_ID,
      recipient_kind: "staff",
      recipient_user_id: OTHER_AGENT_ID,
      ticket_id: TICKET_OTHER_AGENT_ID,
      notification_type: "ticket_assigned",
      title: "Other agent ticket notification",
      dedupe_key: "seed:other:1",
      is_read: false,
      read_at: null,
      created_at: "2026-12-01T10:06:00.000Z",
    },
    {
      id: NOTIF_CUSTOMER_ID,
      recipient_kind: "customer",
      recipient_user_id: STUDENT_ID,
      ticket_id: TICKET_AGENT_ID,
      notification_type: "support_reply",
      title: "Student notification row",
      dedupe_key: "seed:student:1",
      is_read: false,
      read_at: null,
      created_at: "2026-12-01T10:07:00.000Z",
    },
  ];

  let nextEventSeq = 1;
  let lastAssignActorId: string | null = null;
  let lastUpdateActorId: string | null = null;
  let forceSchemaUnavailable = false;
  let assignQueue: Promise<unknown> = Promise.resolve();

  function insertNotificationDedup(entry: Omit<SimNotification, "id" | "is_read" | "read_at" | "created_at">) {
    if (
      entry.dedupe_key &&
      notifications.some(
        (existing) =>
          existing.recipient_kind === entry.recipient_kind &&
          existing.recipient_user_id === entry.recipient_user_id &&
          existing.dedupe_key === entry.dedupe_key,
      )
    ) {
      return;
    }
    notifications.unshift({
      ...entry,
      id: `eeeeeeee-9999-4999-8999-${String(notifications.length + 1).padStart(12, "0")}`,
      is_read: false,
      read_at: null,
      created_at: new Date().toISOString(),
    });
  }

  mock.module("@/lib/supabase/server", {
    namedExports: {
      createClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: { id: currentActor.userId } },
            error: null,
          }),
        },
      }),
    },
  });

  let adminRpcHandler: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }> =
    async () => {
      throw new Error("Unexpected unmocked supabaseAdmin.rpc call");
    };

  mock.module("@/lib/supabase/admin", {
    namedExports: {
      supabaseAdmin: {
        from: () => {
          throw new Error("Unexpected unmocked supabaseAdmin.from call");
        },
        rpc: async (fn: string, args: Record<string, unknown>) =>
          adminRpcHandler(fn, args),
      },
    },
  });

  const opsMod = await import("@/lib/support-portal-operations");

  function computeSlaDueIso(createdAtIso: string, priority: string): string {
    const hours =
      SUPPORT_SLA_TARGET_HOURS[
        (priority as keyof typeof SUPPORT_SLA_TARGET_HOURS) ?? "normal"
      ] ?? 24;
    return new Date(new Date(createdAtIso).getTime() + hours * 3600_000).toISOString();
  }

  const store: SupportOperationsStore = {
    async getTicketLifecycleRow(ticketId) {
      if (forceSchemaUnavailable) {
        return { data: null, error: { code: "PGRST202", message: "Missing fn" } };
      }
      const found = tickets.find((t) => t.id === ticketId) ?? null;
      return {
        data: found
          ? {
              id: found.id,
              status: found.status,
              priority: found.priority,
              assigned_to: found.assigned_to,
              is_escalated: found.is_escalated,
            }
          : null,
        error: null,
      };
    },

    async assignAtomically({ actorId, ticketId, assigneeId, reason }) {
      const run = assignQueue.then(async () => {
        if (forceSchemaUnavailable) {
          return { data: null, error: { code: "PGRST202", message: "Missing fn" } };
        }
        lastAssignActorId = actorId;
        const actor = staffMembers.find((s) => s.user_id === actorId && s.is_active);
        if (!actor || actor.role !== "support_manager") {
          return {
            data: null,
            error: {
              code: "42501",
              message: "Ticket assignment permission required",
            },
          };
        }
        if (assigneeId !== null) {
          const target = staffMembers.find(
            (s) => s.user_id === assigneeId && s.is_active,
          );
          if (!target) {
            return {
              data: null,
              error: {
                code: "22023",
                message: "Support assignee is not an active support staff member",
              },
            };
          }
        }
        const ticket = tickets.find((t) => t.id === ticketId);
        if (!ticket) {
          return {
            data: null,
            error: { code: "P0002", message: "Support ticket not found" },
          };
        }

        const previous = ticket.assigned_to;
        if (previous === assigneeId) {
          return {
            data: {
              changed: false,
              previous_assignee: previous,
              new_assignee: assigneeId,
              ticket,
            },
            error: null,
          };
        }

        ticket.assigned_to = assigneeId;
        ticket.sla_due_at = ticket.sla_due_at ?? computeSlaDueIso(ticket.created_at, ticket.priority);
        ticket.updated_at = new Date().toISOString();

        const eventId = `evt-${nextEventSeq++}`;
        if (assigneeId && assigneeId !== actorId) {
          insertNotificationDedup({
            recipient_kind: "staff",
            recipient_user_id: assigneeId,
            ticket_id: ticket.id,
            notification_type: previous ? "ticket_reassigned" : "ticket_assigned",
            title: previous
              ? "Ticket reassigned to you"
              : "Ticket assigned to you",
            dedupe_key: `event:${eventId}`,
          });
        }
        void reason;

        return {
          data: {
            changed: true,
            previous_assignee: previous,
            new_assignee: assigneeId,
            ticket,
          },
          error: null,
        };
      });
      assignQueue = run.catch(() => undefined);
      return run;
    },

    async updateAtomically({
      actorId,
      ticketId,
      status,
      priority,
      escalate,
      escalationReason,
    }) {
      lastUpdateActorId = actorId;
      const ticket = tickets.find((t) => t.id === ticketId);
      if (!ticket) {
        return { data: null, error: { code: "P0002", message: "Support ticket not found" } };
      }

      const actor = staffMembers.find((s) => s.user_id === actorId && s.is_active);
      if (!actor) {
        return { data: null, error: { code: "42501", message: "Inactive support staff" } };
      }

      const prevStatus = ticket.status;
      const nextStatus = status ?? prevStatus;
      const nextPriority = priority ?? ticket.priority;

      if (nextPriority !== ticket.priority) {
        ticket.priority = nextPriority;
        ticket.sla_due_at = computeSlaDueIso(ticket.created_at, nextPriority);
      }

      if (escalate === true && !ticket.is_escalated) {
        ticket.is_escalated = true;
        ticket.escalated_at = new Date().toISOString();
        ticket.escalation_reason = escalationReason;
        const eventId = `evt-${nextEventSeq++}`;
        for (const mgr of staffMembers.filter(
          (m) => m.is_active && m.role === "support_manager" && m.user_id !== actorId,
        )) {
          insertNotificationDedup({
            recipient_kind: "staff",
            recipient_user_id: mgr.user_id,
            ticket_id: ticket.id,
            notification_type: "ticket_escalated",
            title: "Ticket escalated for manager review",
            dedupe_key: `event:${eventId}:mgr:${mgr.user_id}`,
          });
        }
      } else if (escalate === false && ticket.is_escalated) {
        if (actor.role !== "support_manager") {
          return {
            data: null,
            error: {
              code: "42501",
              message: "Only a support manager can clear ticket escalation",
            },
          };
        }
        ticket.is_escalated = false;
        ticket.escalated_at = null;
        ticket.escalation_reason = null;
      }

      if (nextStatus !== prevStatus) {
        if (prevStatus === "resolved" || prevStatus === "closed") {
          ticket.reopened_at = new Date().toISOString();
          ticket.reopened_count += 1;
          ticket.resolved_at = null;
          ticket.closed_at = null;
        }
        ticket.status = nextStatus;
        if (nextStatus === "resolved") {
          ticket.resolved_at = new Date().toISOString();
        } else if (nextStatus === "closed") {
          ticket.closed_at = new Date().toISOString();
        }
      }

      ticket.updated_at = new Date().toISOString();
      return { data: { ticket }, error: null };
    },

    async listActiveSupportStaffRows() {
      return {
        data: staffMembers
          .filter((s) => s.is_active)
          .map((s) => ({ user_id: s.user_id, role: s.role })),
        error: null,
      };
    },

    async listProfilesByIds(ids) {
      return {
        data: profiles.filter((p) => ids.includes(p.id)),
        error: null,
      };
    },

    async listStaffNotifications({ recipientUserId, unreadOnly, limit }) {
      const filtered = notifications.filter(
        (n) =>
          n.recipient_kind === "staff" &&
          n.recipient_user_id === recipientUserId &&
          (!unreadOnly || !n.is_read),
      );
      return { data: filtered.slice(0, limit), error: null };
    },

    async countUnreadStaffNotifications(recipientUserId) {
      const count = notifications.filter(
        (n) =>
          n.recipient_kind === "staff" &&
          n.recipient_user_id === recipientUserId &&
          !n.is_read,
      ).length;
      return { count, error: null };
    },

    async markStaffNotificationsRead({ recipientUserId, notificationId, readAtIso }) {
      const updated: Array<{ id: string }> = [];
      for (const n of notifications) {
        if (
          n.recipient_kind === "staff" &&
          n.recipient_user_id === recipientUserId &&
          !n.is_read &&
          (notificationId === null || n.id === notificationId)
        ) {
          n.is_read = true;
          n.read_at = readAtIso;
          updated.push({ id: n.id });
        }
      }
      return { data: updated, error: null };
    },
  };

  function makeDeps(): SupportOperationsDeps {
    const perms =
      currentActor.permissions ?? SUPPORT_ROLE_PERMISSIONS[currentActor.role];

    return {
      async resolveTicketAccess(): Promise<SupportTicketAccessResult> {
        const isTeam = perms.includes("support.tickets.view_team");
        return {
          authorized: true,
          access: {
            userId: currentActor.userId,
            role: currentActor.role,
            scope: isTeam ? "team" : "assigned",
            canViewUnassigned: isTeam,
            canViewAssignedStaff: perms.includes("support.team.view"),
            canViewStudentsLimited: perms.includes("support.students.view_limited"),
          },
        };
      },
      async requirePermission(permission: SupportPermission) {
        if (!perms.includes(permission)) {
          return {
            authorized: false,
            status: 403,
            error: "Missing permission",
            unavailable: false,
          };
        }
        return {
          authorized: true,
          userId: currentActor.userId,
        };
      },
      store,
    };
  }

  // 1. Agent cannot assign tickets or list assignable staff.
  currentActor = { userId: AGENT_ID, role: "support_agent" };
  const agentAssignDenied = await opsMod.assignSupportTicket(
    { ticketId: TICKET_UNASSIGNED_ID, assigneeId: AGENT_ID },
    makeDeps(),
  );
  assert.equal(agentAssignDenied.ok, false);
  if (!agentAssignDenied.ok) assert.equal(agentAssignDenied.status, 403);

  const agentStaffListDenied = await opsMod.listAssignableSupportStaff(makeDeps());
  assert.equal(agentStaffListDenied.ok, false);
  if (!agentStaffListDenied.ok) assert.equal(agentStaffListDenied.status, 403);

  // 2. Manager sees only active support_staff in assignable picker and can assign/reassign.
  currentActor = { userId: MANAGER_ID, role: "support_manager" };
  const staffPicker = await opsMod.listAssignableSupportStaff(makeDeps());
  assert.equal(staffPicker.ok, true);
  if (staffPicker.ok) {
    assert.equal(staffPicker.staff.length, 3);
    assert.equal(
      staffPicker.staff.some((s) => s.userId === INACTIVE_STAFF_ID),
      false,
    );
  }

  // Assigning to inactive staff is rejected cleanly with 400.
  const assignInactive = await opsMod.assignSupportTicket(
    { ticketId: TICKET_UNASSIGNED_ID, assigneeId: INACTIVE_STAFF_ID },
    makeDeps(),
  );
  assert.equal(assignInactive.ok, false);
  if (!assignInactive.ok) assert.equal(assignInactive.status, 400);

  // Manager assigns unassigned ticket to AGENT_ID -> generates notification & sets SLA.
  const assignSuccess = await opsMod.assignSupportTicket(
    { ticketId: TICKET_UNASSIGNED_ID, assigneeId: AGENT_ID, reason: "Queue triage" },
    makeDeps(),
  );
  assert.equal(assignSuccess.ok, true);
  assert.equal(lastAssignActorId, MANAGER_ID);
  if (assignSuccess.ok) {
    assert.equal(assignSuccess.changed, true);
    assert.equal(assignSuccess.newAssignee, AGENT_ID);
    assert.ok(assignSuccess.slaDueAt);
  }

  // Reassigning serialized concurrently with staff deactivation lets only active assignment win.
  const concurrentPromiseA = opsMod.assignSupportTicket(
    { ticketId: TICKET_UNASSIGNED_ID, assigneeId: OTHER_AGENT_ID },
    makeDeps(),
  );
  // Deactivate OTHER_AGENT_ID while second assignment to same target runs after lock:
  staffMembers.find((s) => s.user_id === AGENT_ID)!.is_active = false;
  const concurrentPromiseB = opsMod.assignSupportTicket(
    { ticketId: TICKET_UNASSIGNED_ID, assigneeId: AGENT_ID },
    makeDeps(),
  );
  const [resA, resB] = await Promise.all([concurrentPromiseA, concurrentPromiseB]);
  assert.equal(resA.ok, true);
  assert.equal(resB.ok, false);
  if (!resB.ok) assert.equal(resB.status, 400);
  // Restore AGENT_ID active state.
  staffMembers.find((s) => s.user_id === AGENT_ID)!.is_active = true;

  // Missing ticket -> 404.
  const missingAssign = await opsMod.assignSupportTicket(
    { ticketId: TICKET_MISSING_ID, assigneeId: AGENT_ID },
    makeDeps(),
  );
  assert.equal(missingAssign.ok, false);
  if (!missingAssign.ok) assert.equal(missingAssign.status, 404);

  // 3. Agent lifecycle boundaries: cannot update another agent's ticket or unassigned ticket.
  currentActor = { userId: AGENT_ID, role: "support_agent" };
  const otherAgentLifecycle = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_OTHER_AGENT_ID, status: "resolved" },
    makeDeps(),
  );
  assert.equal(otherAgentLifecycle.ok, false);
  if (!otherAgentLifecycle.ok) assert.equal(otherAgentLifecycle.status, 403);

  // Agent updates own ticket priority to urgent -> recalculates 4h SLA from created_at.
  const agentPriority = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, status: "in_progress", priority: "urgent" },
    makeDeps(),
  );
  assert.equal(agentPriority.ok, true);
  assert.equal(lastUpdateActorId, AGENT_ID);
  if (agentPriority.ok) {
    assert.equal(agentPriority.ticket.status, "in_progress");
    assert.equal(agentPriority.ticket.priority, "urgent");
    assert.equal(
      agentPriority.ticket.slaDueAt,
      computeSlaDueIso(baseCreated, "urgent"),
    );
  }

  // Escalation reason validation & escalation by agent -> notifies managers (<> actor).
  const emptyEscalationReason = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, escalate: true, escalationReason: "   " },
    makeDeps(),
  );
  assert.equal(emptyEscalationReason.ok, false);
  if (!emptyEscalationReason.ok) assert.equal(emptyEscalationReason.status, 400);

  const tooLongEscalationReason = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, escalate: true, escalationReason: "x".repeat(501) },
    makeDeps(),
  );
  assert.equal(tooLongEscalationReason.ok, false);
  if (!tooLongEscalationReason.ok) assert.equal(tooLongEscalationReason.status, 400);

  const agentEscalate = await opsMod.updateSupportTicketLifecycle(
    {
      ticketId: TICKET_AGENT_ID,
      escalate: true,
      escalationReason: "Payment settlement mismatch requires finance review",
    },
    makeDeps(),
  );
  assert.equal(agentEscalate.ok, true);
  if (agentEscalate.ok) {
    assert.equal(agentEscalate.ticket.isEscalated, true);
  }

  // Agent cannot clear escalation (403) and escalated ticket cannot resolve (409).
  const agentClearDenied = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, escalate: false },
    makeDeps(),
  );
  assert.equal(agentClearDenied.ok, false);
  if (!agentClearDenied.ok) assert.equal(agentClearDenied.status, 403);

  const agentResolveEscalated = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, status: "resolved" },
    makeDeps(),
  );
  assert.equal(agentResolveEscalated.ok, false);
  if (!agentResolveEscalated.ok) assert.equal(agentResolveEscalated.status, 409);

  // 4. Manager clears escalation, closes ticket, verifies agent cannot reopen closed, then manager reopens.
  currentActor = { userId: MANAGER_ID, role: "support_manager" };
  const managerClearAndClose = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, escalate: false, status: "closed" },
    makeDeps(),
  );
  assert.equal(managerClearAndClose.ok, true);
  if (managerClearAndClose.ok) {
    assert.equal(managerClearAndClose.ticket.isEscalated, false);
    assert.equal(managerClearAndClose.ticket.status, "closed");
    assert.ok(managerClearAndClose.ticket.closedAt);
  }

  currentActor = { userId: AGENT_ID, role: "support_agent" };
  const agentReopenDenied = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, status: "open" },
    makeDeps(),
  );
  assert.equal(agentReopenDenied.ok, false);
  if (!agentReopenDenied.ok) assert.equal(agentReopenDenied.status, 403);

  currentActor = { userId: MANAGER_ID, role: "support_manager" };
  const managerReopen = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, status: "in_progress" },
    makeDeps(),
  );
  assert.equal(managerReopen.ok, true);
  if (managerReopen.ok) {
    assert.equal(managerReopen.ticket.status, "in_progress");
    assert.equal(managerReopen.ticket.reopenedCount, 1);
    assert.ok(managerReopen.ticket.reopenedAt);
    assert.equal(managerReopen.ticket.closedAt, null);
  }

  // 5. Notification isolation & mark-read behavior:
  // Manager sees escalation alert, never agent/customer notifications.
  const managerInbox = await opsMod.listSupportNotifications({}, makeDeps());
  assert.equal(managerInbox.ok, true);
  if (managerInbox.ok) {
    assert.ok(
      managerInbox.notifications.some((n) => n.notificationType === "ticket_escalated"),
    );
    assert.equal(
      managerInbox.notifications.some(
        (n) => n.id === NOTIF_AGENT_UNREAD_ID || n.id === NOTIF_CUSTOMER_ID,
      ),
      false,
    );
  }

  // Agent sees only their own staff notifications, never OTHER_AGENT or customer rows.
  currentActor = { userId: AGENT_ID, role: "support_agent" };
  const agentInboxBefore = await opsMod.listSupportNotifications({}, makeDeps());
  assert.equal(agentInboxBefore.ok, true);
  if (agentInboxBefore.ok) {
    assert.equal(agentInboxBefore.unreadCount, 2); // seed + ticket_assigned
    assert.equal(
      agentInboxBefore.notifications.some(
        (n) => n.id === NOTIF_OTHER_AGENT_ID || n.id === NOTIF_CUSTOMER_ID,
      ),
      false,
    );
  }

  // Agent trying to mark ANOTHER agent's notification read does NOT mutate OTHER_AGENT's notification.
  await opsMod.markSupportNotificationsRead(
    { notificationId: NOTIF_OTHER_AGENT_ID },
    makeDeps(),
  );
  assert.equal(
    notifications.find((n) => n.id === NOTIF_OTHER_AGENT_ID)?.is_read,
    false,
  );

  // Agent marking their own notification read succeeds & invalid payload -> 400.
  const badMark = await opsMod.markSupportNotificationsRead(
    { notificationId: "not-a-uuid" },
    makeDeps(),
  );
  assert.equal(badMark.ok, false);
  if (!badMark.ok) assert.equal(badMark.status, 400);

  const singleMark = await opsMod.markSupportNotificationsRead(
    { notificationId: NOTIF_AGENT_UNREAD_ID },
    makeDeps(),
  );
  assert.equal(singleMark.ok, true);
  if (singleMark.ok) {
    assert.equal(singleMark.updatedCount, 1);
    assert.equal(singleMark.unreadCount, 1);
  }

  const markAll = await opsMod.markSupportNotificationsRead(
    { markAll: true },
    makeDeps(),
  );
  assert.equal(markAll.ok, true);
  if (markAll.ok) {
    assert.equal(markAll.updatedCount, 1);
    assert.equal(markAll.unreadCount, 0);
  }
  assert.equal(
    notifications.find((n) => n.id === NOTIF_OTHER_AGENT_ID)?.is_read,
    false,
  );

  // 6. Schema unavailability maps cleanly to 500 unavailable: true without throwing.
  forceSchemaUnavailable = true;
  currentActor = { userId: MANAGER_ID, role: "support_manager" };
  const unavailableRes = await opsMod.assignSupportTicket(
    { ticketId: TICKET_UNASSIGNED_ID, assigneeId: AGENT_ID },
    makeDeps(),
  );
  assert.equal(unavailableRes.ok, false);
  if (!unavailableRes.ok) {
    assert.equal(unavailableRes.status, 500);
    assert.equal(unavailableRes.unavailable, true);
  }
  forceSchemaUnavailable = false;

  // 7. Regression: closed -> resolved AND closed ticket assignment/unassignment are rejected with 409 both pre-RPC and if RPC raises transition error.
  tickets[0].status = "closed";
  tickets[0].closed_at = "2026-12-01T14:00:00.000Z";
  currentActor = { userId: MANAGER_ID, role: "support_manager" };
  const closedAssignRes = await opsMod.assignSupportTicket(
    { ticketId: TICKET_AGENT_ID, assigneeId: OTHER_AGENT_ID },
    makeDeps(),
  );
  assert.equal(closedAssignRes.ok, false);
  if (!closedAssignRes.ok) {
    assert.equal(closedAssignRes.status, 409);
  }
  const closedUnassignRes = await opsMod.assignSupportTicket(
    { ticketId: TICKET_AGENT_ID, assigneeId: null },
    makeDeps(),
  );
  assert.equal(closedUnassignRes.ok, false);
  if (!closedUnassignRes.ok) {
    assert.equal(closedUnassignRes.status, 409);
  }
  const closedToResolvedRes = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, status: "resolved" },
    makeDeps(),
  );
  assert.equal(closedToResolvedRes.ok, false);
  if (!closedToResolvedRes.ok) {
    assert.equal(closedToResolvedRes.status, 409);
  }

  // Simulate RPC returning explicit closed->resolved rejection directly (bypassing TS guard).
  const directRpcErrorDeps: SupportOperationsDeps = {
    ...makeDeps(),
    store: {
      ...store,
      getTicketLifecycleRow: async () => ({
        data: {
          id: TICKET_AGENT_ID,
          status: "open",
          priority: "normal",
          assigned_to: AGENT_ID,
          is_escalated: false,
        },
        error: null,
      }),
      updateAtomically: async () => ({
        data: null,
        error: {
          code: "P0001",
          message:
            "Closed tickets cannot transition directly to resolved; reopen to open or in_progress first",
        },
      }),
    },
  };
  const rpcRejectedTransition = await opsMod.updateSupportTicketLifecycle(
    { ticketId: TICKET_AGENT_ID, status: "resolved" },
    directRpcErrorDeps,
  );
  assert.equal(rpcRejectedTransition.ok, false);
  if (!rpcRejectedTransition.ok) {
    assert.equal(rpcRejectedTransition.status, 409);
  }

  // 8. Regression: concurrent actor deactivation after TS pre-check still fails 403 inside atomic RPC.
  const raceDeactivatedDeps: SupportOperationsDeps = {
    ...makeDeps(),
    store: {
      ...store,
      assignAtomically: async ({ actorId, ticketId, assigneeId, reason }) => {
        // Deactivate the acting manager right before the RPC lock validates actor permission.
        staffMembers.find((s) => s.user_id === actorId)!.is_active = false;
        return store.assignAtomically({ actorId, ticketId, assigneeId, reason });
      },
      updateAtomically: async (params) => {
        staffMembers.find((s) => s.user_id === params.actorId)!.is_active = false;
        return store.updateAtomically(params);
      },
    },
  };
  const deactivatedAssignRes = await opsMod.assignSupportTicket(
    { ticketId: TICKET_UNASSIGNED_ID, assigneeId: AGENT_ID },
    raceDeactivatedDeps,
  );
  assert.equal(deactivatedAssignRes.ok, false);
  if (!deactivatedAssignRes.ok) {
    assert.equal(deactivatedAssignRes.status, 403);
  }
  staffMembers.find((s) => s.user_id === MANAGER_ID)!.is_active = true;

  // 9. Regression: student reply POST calls reply_customer_support_ticket_atomically,
  // reopens resolved tickets, notifies assigned active staff (or managers if unassigned),
  // and deduplicates notifications.
  tickets[0].status = "resolved";
  tickets[0].resolved_at = "2026-12-01T13:00:00.000Z";
  tickets[0].closed_at = null;
  tickets[0].assigned_to = AGENT_ID;
  tickets[0].reopened_count = 0;

  const phase2aSqlSource = fs.readFileSync(
    path.resolve(
      import.meta.dirname,
      "../supabase/migrations/20261201000000_support_portal_architecture.sql",
    ),
    "utf8",
  );
  const eventCheckMatch = phase2aSqlSource.match(
    /event_type text not null check \(\s*event_type in \(([\s\S]*?)\)\s*\)/,
  );
  assert.ok(eventCheckMatch, "support_ticket_events CHECK constraint must exist");
  const allowedSqlEventTypes = new Set(
    Array.from(eventCheckMatch[1].matchAll(/'([a-z_]+)'/g)).map((m) => m[1]),
  );

  const ticketEvents: Array<{
    ticket_id: string;
    actor_id: string;
    actor_type: string;
    event_type: string;
  }> = [];

  let customerRpcCalls = 0;
  const recordedCustomerRpcArgs: Array<Record<string, unknown>> = [];
  adminRpcHandler = async (fn, args) => {
    assert.equal(fn, "reply_customer_support_ticket_atomically");
    customerRpcCalls += 1;
    recordedCustomerRpcArgs.push(args);
    const customerId = args.p_customer_id as string;
    const ticketId = args.p_ticket_id as string;
    const cleanBody = String(args.p_body ?? "").trim();

    const target = tickets.find((t) => t.id === ticketId);
    if (!target || customerId !== STUDENT_ID) {
      return { data: null, error: { message: "Support request not found" } };
    }
    if (target.status === "closed") {
      return {
        data: null,
        error: { message: "This request is closed. Create a new request to get help." },
      };
    }

    const wasResolved = target.status === "resolved";
    const wasWaitingForUser = target.status === "waiting_for_user";
    if (wasResolved) {
      target.status = "open";
      target.resolved_at = null;
      target.closed_at = null;
      target.reopened_at = new Date().toISOString();
      target.reopened_count += 1;
    } else if (wasWaitingForUser) {
      target.status = "open";
    }
    target.updated_at = new Date().toISOString();

    const msgId = `mmmmmmmm-1111-4111-8111-${String(customerRpcCalls).padStart(12, "0")}`;
    const dedupeKey = `message:${msgId}`;

    // Enforce SQL CHECK constraint on event_type at simulation insert time.
    assert.ok(
      allowedSqlEventTypes.has("customer_replied"),
      "CHECK constraint must permit customer_replied",
    );
    ticketEvents.push({
      ticket_id: target.id,
      actor_id: customerId,
      actor_type: "customer",
      event_type: "customer_replied",
    });
    if (wasResolved) {
      assert.ok(allowedSqlEventTypes.has("reopened"));
      ticketEvents.push({
        ticket_id: target.id,
        actor_id: customerId,
        actor_type: "customer",
        event_type: "reopened",
      });
    } else if (wasWaitingForUser) {
      assert.ok(allowedSqlEventTypes.has("status_changed"));
      ticketEvents.push({
        ticket_id: target.id,
        actor_id: customerId,
        actor_type: "customer",
        event_type: "status_changed",
      });
    }

    if (
      target.assigned_to &&
      staffMembers.some((s) => s.user_id === target.assigned_to && s.is_active)
    ) {
      insertNotificationDedup({
        recipient_kind: "staff",
        recipient_user_id: target.assigned_to,
        ticket_id: target.id,
        notification_type: "customer_replied",
        title: "Student replied: Support request",
        dedupe_key: dedupeKey,
      });
    } else {
      for (const mgr of staffMembers.filter(
        (s) => s.is_active && s.role === "support_manager",
      )) {
        insertNotificationDedup({
          recipient_kind: "staff",
          recipient_user_id: mgr.user_id,
          ticket_id: target.id,
          notification_type: "customer_replied",
          title: "Student replied: Support request",
          dedupe_key: dedupeKey,
        });
      }
    }

    return {
      data: {
        message: {
          id: msgId,
          ticket_id: ticketId,
          sender_type: "customer",
          body: cleanBody,
          is_internal: false,
          created_at: new Date().toISOString(),
        },
        ticket: target,
      },
      error: null,
    };
  };

  // Switch session user to STUDENT_ID for calling the student reply API route.
  currentActor = { userId: STUDENT_ID, role: "support_agent" };
  const studentReplyRoute = await import(
    "@/app/api/support/tickets/[ticketId]/messages/route"
  );

  // Forged customerId / senderId keys in request body are rejected 400 and never reach the RPC.
  const callsBeforeSpoof = customerRpcCalls;
  const spoofCustomerIdRes = await studentReplyRoute.POST(
    new Request(`http://localhost/api/support/tickets/${TICKET_AGENT_ID}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "Attempting customerId spoof",
        customerId: OTHER_AGENT_ID,
      }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(spoofCustomerIdRes.status, 400);
  assert.equal(customerRpcCalls, callsBeforeSpoof);

  // Query-supplied ?customerId=... cannot override session-derived p_customer_id.
  tickets[0].status = "waiting_for_user";
  tickets[0].reopened_at = null;
  tickets[0].reopened_count = 0;
  const waitingReplyRes = await studentReplyRoute.POST(
    new Request(
      `http://localhost/api/support/tickets/${TICKET_AGENT_ID}/messages?customerId=${OTHER_AGENT_ID}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Reply while waiting for user" }),
      },
    ),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(waitingReplyRes.status, 200);
  assert.equal(recordedCustomerRpcArgs.at(-1)?.p_customer_id, STUDENT_ID);
  assert.equal(tickets[0].status, "open");
  assert.equal(tickets[0].reopened_count, 0);
  assert.equal(tickets[0].reopened_at, null);
  assert.ok(
    ticketEvents.some(
      (ev) =>
        ev.ticket_id === TICKET_AGENT_ID &&
        ev.actor_id === STUDENT_ID &&
        ev.event_type === "status_changed",
    ),
  );

  // Resolved ticket reply reopens to open, increments reopened_count, and records reopened event.
  tickets[0].status = "resolved";
  tickets[0].resolved_at = "2026-12-01T13:00:00.000Z";

  const customerNotifCountBeforeReply = notifications.filter(
    (n) => n.recipient_kind === "customer",
  ).length;
  const studentAssignedReplyRes = await studentReplyRoute.POST(
    new Request(`http://localhost/api/support/tickets/${TICKET_AGENT_ID}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Follow-up screenshot info" }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(studentAssignedReplyRes.status, 200);
  const assignedReplyPayload = (await studentAssignedReplyRes.json()) as {
    message?: { sender_type: string; is_internal: boolean; body: string };
  };
  assert.equal(assignedReplyPayload.message?.sender_type, "customer");
  assert.equal(assignedReplyPayload.message?.is_internal, false);
  assert.equal(recordedCustomerRpcArgs.at(-1)?.p_customer_id, STUDENT_ID);
  assert.equal(tickets[0].status, "open");
  assert.equal(tickets[0].resolved_at, null);
  assert.equal(tickets[0].reopened_count, 1);
  assert.ok(tickets[0].reopened_at);
  assert.ok(
    ticketEvents.some(
      (ev) =>
        ev.ticket_id === TICKET_AGENT_ID &&
        ev.actor_id === STUDENT_ID &&
        ev.event_type === "customer_replied",
    ),
  );
  assert.ok(
    ticketEvents.some(
      (ev) =>
        ev.ticket_id === TICKET_AGENT_ID &&
        ev.actor_id === STUDENT_ID &&
        ev.event_type === "reopened",
    ),
  );
  assert.ok(
    notifications.some(
      (n) =>
        n.recipient_user_id === AGENT_ID &&
        n.notification_type === "customer_replied" &&
        n.ticket_id === TICKET_AGENT_ID,
    ),
  );
  assert.equal(
    notifications.some(
      (n) =>
        n.recipient_user_id === OTHER_AGENT_ID &&
        n.notification_type === "customer_replied" &&
        n.ticket_id === TICKET_AGENT_ID,
    ),
    false,
  );
  assert.equal(
    notifications.filter((n) => n.recipient_kind === "customer").length,
    customerNotifCountBeforeReply,
  );

  // Unassigned ticket customer reply notifies active manager only (not arbitrary agents).
  const managerCountBefore = notifications.filter(
    (n) =>
      n.recipient_user_id === MANAGER_ID &&
      n.notification_type === "customer_replied",
  ).length;
  const unassignedFreshId = "aaaaaaaa-1111-4111-8111-000000000099";
  tickets.push({
    id: unassignedFreshId,
    status: "open",
    priority: "normal",
    assigned_to: null,
    is_escalated: false,
    escalated_at: null,
    escalation_reason: null,
    sla_due_at: null,
    resolved_at: null,
    closed_at: null,
    reopened_at: null,
    reopened_count: 0,
    created_at: baseCreated,
    updated_at: baseCreated,
  });

  const studentTrulyUnassignedRes = await studentReplyRoute.POST(
    new Request(`http://localhost/api/support/tickets/${unassignedFreshId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Fresh unassigned inquiry" }),
    }),
    { params: Promise.resolve({ ticketId: unassignedFreshId }) },
  );
  assert.equal(studentTrulyUnassignedRes.status, 200);
  const managerCountAfter = notifications.filter(
    (n) =>
      n.recipient_user_id === MANAGER_ID &&
      n.notification_type === "customer_replied" &&
      n.ticket_id === unassignedFreshId,
  ).length;
  assert.equal(managerCountAfter, 1);
  assert.equal(managerCountBefore >= 0, true);
  assert.equal(
    notifications.some(
      (n) =>
        n.recipient_kind === "customer" &&
        n.ticket_id === unassignedFreshId,
    ),
    false,
  );

  // Closed ticket rejects student reply with 409.
  tickets.find((t) => t.id === unassignedFreshId)!.status = "closed";
  const closedReplyRes = await studentReplyRoute.POST(
    new Request(`http://localhost/api/support/tickets/${unassignedFreshId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Trying to reply when closed" }),
    }),
    { params: Promise.resolve({ ticketId: unassignedFreshId }) },
  );
  assert.equal(closedReplyRes.status, 409);

  // Explicit RPC error message mapping regressions for customer reply API:
  // - "Support ticket not found" & "Support request not found" -> 404
  // - "Closed tickets cannot receive public replies until reopened" & "This request is closed..." -> 409
  // - "Message must be between ..." -> 400
  // - Unexpected DB/RPC error -> 500
  const savedHandler = adminRpcHandler;
  const errorCases: Array<{ message: string; expectedStatus: number }> = [
    { message: "Support ticket not found", expectedStatus: 404 },
    { message: "Support request not found", expectedStatus: 404 },
    {
      message: "Closed tickets cannot receive public replies until reopened",
      expectedStatus: 409,
    },
    {
      message: "This request is closed. Create a new request to get help.",
      expectedStatus: 409,
    },
    {
      message: "Message must be between 1 and 5000 characters",
      expectedStatus: 400,
    },
    { message: "unexpected postgres failure", expectedStatus: 500 },
  ];

  for (const testCase of errorCases) {
    adminRpcHandler = async (fn, args) => {
      assert.equal(fn, "reply_customer_support_ticket_atomically");
      assert.equal(args.p_customer_id, STUDENT_ID);
      return { data: null, error: { message: testCase.message } };
    };
    const res = await studentReplyRoute.POST(
      new Request(`http://localhost/api/support/tickets/${TICKET_AGENT_ID}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Valid body length" }),
      }),
      { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
    );
    assert.equal(
      res.status,
      testCase.expectedStatus,
      `Expected ${testCase.expectedStatus} for RPC error "${testCase.message}"`,
    );
  }
  adminRpcHandler = savedHandler;
});

test("SQL migrations enforce deterministic actor locking, complete transition matrix, and customer reply notifications", () => {
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const phase2aSql = fs.readFileSync(
    path.join(repoRoot, "supabase/migrations/20261201000000_support_portal_architecture.sql"),
    "utf8",
  );
  const idempotencySql = fs.readFileSync(
    path.join(repoRoot, "supabase/migrations/20261201020000_support_message_idempotency.sql"),
    "utf8",
  );
  const forwardHardeningSql = fs.readFileSync(
    path.join(repoRoot, "supabase/migrations/20261201030000_support_customer_reply_and_hardening.sql"),
    "utf8",
  );

  // 1. Actor locks acquired before permission/ticket checks across all operational RPCs.
  for (const sqlText of [phase2aSql, forwardHardeningSql]) {
    assert.match(sqlText, /unnest\(array\[p_actor_id, p_assignee_id\]\)[\s\S]*order by u[\s\S]*pg_advisory_xact_lock[\s\S]*has_support_permission\(p_actor_id, 'support\.tickets\.assign'\)/);
    assert.match(sqlText, /unnest\(array\[\s*p_actor_id,\s*p_target_user_id,[\s\S]*order by u[\s\S]*pg_advisory_xact_lock[\s\S]*has_support_permission\(p_actor_id, 'support\.team\.manage'\)/);
    assert.match(sqlText, /pg_advisory_xact_lock\(\s*hashtextextended\('support-staff-member:' \|\| p_actor_id::text, 0\)\s*\)[\s\S]*is_active_support_staff\(p_actor_id\)/);
  }
  assert.match(idempotencySql, /pg_advisory_xact_lock\(\s*hashtextextended\('support-staff-member:' \|\| p_actor_id::text, 0\)\s*\)[\s\S]*has_support_permission\(p_actor_id, v_required_permission\)/);

  // 2. Lifecycle transition matrix explicitly blocks closed -> resolved in SQL.
  assert.match(phase2aSql, /Closed tickets cannot transition directly to resolved/);
  assert.match(forwardHardeningSql, /Closed tickets cannot transition directly to resolved/);
  assert.match(forwardHardeningSql, /if v_next_status not in \('open', 'in_progress'\)/);

  // 3. Forward migration safely drops & recreates event_type CHECK constraint with customer_replied,
  // and reply_customer_support_ticket_atomically transitions waiting_for_user -> open cleanly.
  assert.match(forwardHardeningSql, /conrelid = 'public\.support_ticket_events'::regclass[\s\S]*pg_get_constraintdef\(oid\) ilike '%event_type%'/);
  assert.match(forwardHardeningSql, /add constraint support_ticket_events_event_type_check/);
  assert.match(forwardHardeningSql, /'customer_replied'/);
  assert.doesNotMatch(forwardHardeningSql, /delete from public\.support_ticket_events/i);
  assert.doesNotMatch(forwardHardeningSql, /truncate/i);
  for (const sqlText of [phase2aSql, forwardHardeningSql]) {
    assert.match(sqlText, /v_is_returning_to_queue := v_ticket\.status = 'waiting_for_user';/);
    assert.match(sqlText, /elsif v_is_returning_to_queue then[\s\S]*'status_changed'/);
  }

  // 4. Stale 4-arg reply_support_ticket_atomically is dropped and only 5-arg + customer RPC are granted to service_role.
  assert.match(idempotencySql, /drop function if exists public\.reply_support_ticket_atomically\(uuid, uuid, text, boolean\);/);
  assert.match(forwardHardeningSql, /drop function if exists public\.reply_support_ticket_atomically\(uuid, uuid, text, boolean\);/);
  for (const sig of [
    "is_active_support_staff(uuid)",
    "has_support_permission(uuid, text)",
    "get_support_staff_context(uuid)",
    "assign_support_ticket_atomically(uuid, uuid, uuid, text)",
    "reply_support_ticket_atomically(uuid, uuid, text, boolean, uuid)",
    "reply_customer_support_ticket_atomically(uuid, uuid, text)",
    "update_support_ticket_atomically(uuid, uuid, text, text, boolean, text)",
    "set_support_staff_role(uuid, uuid, text, boolean, uuid, boolean)",
  ]) {
    const escaped = sig.replace(/[()]/g, "\\$&");
    assert.match(
      forwardHardeningSql,
      new RegExp(`revoke all on function public\\.${escaped} from public, anon, authenticated;`),
    );
    assert.match(
      forwardHardeningSql,
      new RegExp(`grant execute on function public\\.${escaped} to service_role;`),
    );
  }

  // 5. Internal notes never emit customer notifications across all definitions, and 5-arg signature is used in TS.
  assert.match(phase2aSql, /if not p_is_internal and v_ticket\.user_id is not null and v_ticket\.user_id <> p_actor_id then/);
  assert.match(idempotencySql, /if not p_is_internal and v_ticket\.user_id is not null and v_ticket\.user_id <> p_actor_id then/);
  assert.match(forwardHardeningSql, /if not p_is_internal and v_ticket\.user_id is not null and v_ticket\.user_id <> p_actor_id then/);

  const detailLibSource = fs.readFileSync(
    path.join(repoRoot, "lib/support-portal-ticket-detail.ts"),
    "utf8",
  );
  assert.match(
    detailLibSource,
    /"reply_support_ticket_atomically",\s*\{[\s\S]*p_client_submission_id:\s*clientSubmissionId/,
  );
});

test("Phase 2E API routes enforce strict JSON keys and return private no-store headers", async () => {
  let assignCalls = 0;
  let updateCalls = 0;

  mock.module("@/lib/support-portal-operations", {
    namedExports: {
      assignSupportTicket: async () => {
        assignCalls += 1;
        return {
          ok: true,
          changed: true,
          previousAssignee: null,
          newAssignee: AGENT_ID,
          slaDueAt: "2026-12-02T10:00:00.000Z",
        };
      },
      updateSupportTicketLifecycle: async () => {
        updateCalls += 1;
        return {
          ok: true,
          ticket: {
            id: TICKET_AGENT_ID,
            status: "in_progress",
            priority: "normal",
            isEscalated: false,
            escalatedAt: null,
            escalationReason: null,
            slaDueAt: "2026-12-02T10:00:00.000Z",
            resolvedAt: null,
            closedAt: null,
            reopenedAt: null,
            reopenedCount: 0,
            updatedAt: "2026-12-01T12:00:00.000Z",
          },
        };
      },
      listAssignableSupportStaff: async () => ({ ok: true, staff: [] }),
      listSupportNotifications: async () => ({
        ok: true,
        notifications: [],
        unreadCount: 0,
      }),
      markSupportNotificationsRead: async () => ({
        ok: true,
        updatedCount: 1,
        unreadCount: 0,
      }),
    },
  });

  const forwardedSubmissions: Array<Record<string, unknown>> = [];
  const seenSubmissionIds = new Set<string>();

  mock.module("@/lib/support-portal-ticket-detail", {
    namedExports: {
      getSupportTicketDetail: async () => ({
        ok: false,
        status: 404,
        error: "Support ticket not found.",
        unavailable: false,
      }),
      postSupportTicketMessage: async (payload: {
        ticketId: string;
        body: unknown;
        isInternal: unknown;
        clientSubmissionId?: unknown;
      }) => {
        forwardedSubmissions.push(payload);
        const key = String(payload.clientSubmissionId ?? "");
        if (seenSubmissionIds.has(key)) {
          return {
            ok: false,
            status: 409,
            error: "This message was already submitted.",
            unavailable: false,
            duplicate: true,
          };
        }
        seenSubmissionIds.add(key);
        return {
          ok: true,
          message: {
            id: "bbbbbbbb-9999-4999-8999-000000000001",
            ticketId: payload.ticketId,
            senderType: "staff",
            senderDisplayName: "Agent",
            senderRoleLabel: "Support Agent",
            body: String(payload.body ?? ""),
            isInternal: Boolean(payload.isInternal),
            createdAt: "2026-12-01T12:00:00.000Z",
          },
          attachments: [],
          ticketStatus: "waiting_for_user",
          attachmentWarning: null,
        };
      },
    },
  });

  const assignRoute = await import(
    "@/app/api/support-portal/tickets/[ticketId]/assign/route"
  );
  const ticketRoute = await import(
    "@/app/api/support-portal/tickets/[ticketId]/route"
  );
  const notificationsRoute = await import(
    "@/app/api/support-portal/notifications/route"
  );
  const staffMessagesRoute = await import(
    "@/app/api/support-portal/tickets/[ticketId]/messages/route"
  );

  // Reject extra spoofed keys like actorId on assignment route.
  const spoofAssignRes = await assignRoute.POST(
    new Request("http://localhost/api/support-portal/tickets/1/assign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assigneeId: AGENT_ID, actorId: MANAGER_ID }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(spoofAssignRes.status, 400);
  assert.equal(spoofAssignRes.headers.get("Cache-Control"), "private, no-store");
  assert.equal(assignCalls, 0);

  // Valid assignment payload forwards cleanly.
  const validAssignRes = await assignRoute.POST(
    new Request("http://localhost/api/support-portal/tickets/1/assign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assigneeId: AGENT_ID, reason: "Triage" }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(validAssignRes.status, 200);
  assert.equal(assignCalls, 1);

  // Reject spoofed keys like escalatedBy on ticket PATCH route.
  const spoofPatchRes = await ticketRoute.PATCH(
    new Request("http://localhost/api/support-portal/tickets/1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in_progress", escalatedBy: MANAGER_ID }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(spoofPatchRes.status, 400);
  assert.equal(updateCalls, 0);

  // Notifications PATCH route rejects unexpected keys & GET passes no-store header.
  const badNotifPatch = await notificationsRoute.PATCH(
    new Request("http://localhost/api/support-portal/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true, recipientUserId: OTHER_AGENT_ID }),
    }),
  );
  assert.equal(badNotifPatch.status, 400);

  const getNotifRes = await notificationsRoute.GET(
    new Request("http://localhost/api/support-portal/notifications?unreadOnly=true"),
  );
  assert.equal(getNotifRes.status, 200);
  assert.equal(getNotifRes.headers.get("Cache-Control"), "private, no-store");

  // Support staff message route forwards clientSubmissionId (JSON & FormData) and surfaces 409 duplicate cleanly.
  const jsonSubId = "dddddddd-7777-4777-8777-000000000001";
  const firstStaffJsonRes = await staffMessagesRoute.POST(
    new Request(`http://localhost/api/support-portal/tickets/${TICKET_AGENT_ID}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "Public reply with idempotency key",
        isInternal: false,
        clientSubmissionId: jsonSubId,
      }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(firstStaffJsonRes.status, 201);
  assert.equal(forwardedSubmissions.at(-1)?.clientSubmissionId, jsonSubId);

  const dupStaffJsonRes = await staffMessagesRoute.POST(
    new Request(`http://localhost/api/support-portal/tickets/${TICKET_AGENT_ID}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "Public reply with idempotency key",
        isInternal: false,
        clientSubmissionId: jsonSubId,
      }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(dupStaffJsonRes.status, 409);
  const dupPayload = (await dupStaffJsonRes.json()) as { duplicate?: boolean };
  assert.equal(dupPayload.duplicate, true);

  const formSubId = "dddddddd-7777-4777-8777-000000000002";
  const staffForm = new FormData();
  staffForm.set("body", "Multipart internal note");
  staffForm.set("isInternal", "true");
  staffForm.set("clientSubmissionId", formSubId);
  const staffFormRes = await staffMessagesRoute.POST(
    new Request(`http://localhost/api/support-portal/tickets/${TICKET_AGENT_ID}/messages`, {
      method: "POST",
      body: staffForm,
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(staffFormRes.status, 201);
  assert.equal(forwardedSubmissions.at(-1)?.clientSubmissionId, formSubId);
});

test("SQL migration 20261201040000 and staging verification SQL enforce lifecycle hardening and explicit negative checks", () => {
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const migration04Sql = fs.readFileSync(
    path.join(
      repoRoot,
      "supabase/migrations/20261201040000_support_lifecycle_and_admin_hardening.sql",
    ),
    "utf8",
  );
  const stagingVerifyPath = path.join(
    repoRoot,
    "tests/sql/support-portal-staging-verification.sql",
  );
  const stagingVerifySql = fs.existsSync(stagingVerifyPath)
    ? fs.readFileSync(stagingVerifyPath, "utf8")
    : null;

  // 1. Forward migration enforces closed-ticket assignment rejection in assign_support_ticket_atomically.
  assert.match(
    migration04Sql,
    /create or replace function public\.assign_support_ticket_atomically\([\s\S]*if v_ticket\.status = 'closed' then[\s\S]*Reopen closed tickets before changing assignment/,
  );

  // 2. Public reply reopening a resolved ticket emits both public_reply_sent and reopened events; internal notes do not reopen.
  assert.match(
    migration04Sql,
    /create or replace function public\.reply_support_ticket_atomically\([\s\S]*v_is_reopening := \(not p_is_internal\) and v_ticket\.status = 'resolved';[\s\S]*'public_reply_sent'[\s\S]*if v_is_reopening then[\s\S]*'reopened'[\s\S]*staff_public_reply/,
  );

  // 3. Legacy admin RPCs preserve admin_roles separation (has_admin_permission + is_active_staff) and never check support_staff for admin actors.
  assert.match(
    migration04Sql,
    /create or replace function public\.admin_update_support_ticket_atomically\([\s\S]*has_admin_permission\(p_admin_id, 'support\.manage'\)[\s\S]*is_active_staff\(p_assigned_to\)[\s\S]*Clear escalation in the Support Portal before resolving or closing an escalated ticket/,
  );
  assert.match(
    migration04Sql,
    /create or replace function public\.admin_reply_support_ticket_atomically\([\s\S]*has_admin_permission\(p_admin_id, 'support\.manage'\)[\s\S]*Closed tickets cannot receive public replies until reopened/,
  );
  for (const sig of [
    "assign_support_ticket_atomically(uuid, uuid, uuid, text)",
    "reply_support_ticket_atomically(uuid, uuid, text, boolean, uuid)",
    "admin_update_support_ticket_atomically(uuid, uuid, text, text, boolean, uuid)",
    "admin_reply_support_ticket_atomically(uuid, uuid, text, boolean)",
  ]) {
    const escaped = sig.replace(/[()]/g, "\\$&");
    assert.match(
      migration04Sql,
      new RegExp(`revoke all on function public\\.${escaped} from public, anon, authenticated;`),
    );
    assert.match(
      migration04Sql,
      new RegExp(`grant execute on function public\\.${escaped} to service_role;`),
    );
  }

  // 4. Optional local staging verification SQL checks (skipped in sanitized public snapshot when internal SQL is omitted).
  if (stagingVerifySql) {
    assert.doesNotMatch(stagingVerifySql, /exception\s+when\s+others\s+then\s+null/i);
    assert.match(stagingVerifySql, /c\.relrowsecurity/);
    for (const tbl of [
      "support_staff",
      "support_ticket_assignment_history",
      "support_ticket_events",
      "support_audit_logs",
      "support_notifications",
      "support_ticket_attachments",
    ]) {
      assert.match(stagingVerifySql, new RegExp(tbl));
    }
    for (const fnName of [
      "is_active_support_staff",
      "has_support_permission",
      "get_support_staff_context",
      "assign_support_ticket_atomically",
      "reply_support_ticket_atomically",
      "reply_customer_support_ticket_atomically",
      "update_support_ticket_atomically",
      "set_support_staff_role",
      "admin_update_support_ticket_atomically",
      "admin_reply_support_ticket_atomically",
    ]) {
      assert.match(stagingVerifySql, new RegExp(`public\\.${fnName}\\(`));
    }
    assert.match(stagingVerifySql, /storage\.objects/);
    assert.match(stagingVerifySql, /At least one active support manager must remain/);
    assert.match(stagingVerifySql, /interval '4 hours'/);
    assert.match(stagingVerifySql, /interval '12 hours'/);
    assert.match(stagingVerifySql, /interval '24 hours'/);
    assert.match(stagingVerifySql, /interval '48 hours'/);
    assert.match(stagingVerifySql, /foreign_key_violation/);
  }

  // 5. Forward migration 050000 locks admin_roles FOR SHARE in deterministic order, skips no-ops, and aligns SLA backfill.
  const migration05Sql = fs.readFileSync(
    path.join(
      repoRoot,
      "supabase/migrations/20261201050000_admin_support_concurrency_and_sla_hardening.sql",
    ),
    "utf8",
  );
  assert.match(
    migration05Sql,
    /create or replace function public\.admin_update_support_ticket_atomically\([\s\S]*order by ar\.user_id\s+for share;[\s\S]*has_admin_permission\(p_admin_id, 'support\.manage'\)[\s\S]*return jsonb_build_object\('ticket', to_jsonb\(v_ticket\)\);[\s\S]*else coalesce\(v_ticket\.sla_due_at, v_next_sla\)/,
  );
  assert.match(
    migration05Sql,
    /create or replace function public\.admin_reply_support_ticket_atomically\([\s\S]*order by ar\.user_id\s+for share;[\s\S]*has_admin_permission\(p_admin_id, 'support\.manage'\)/,
  );
  for (const sig of [
    "admin_update_support_ticket_atomically(uuid, uuid, text, text, boolean, uuid)",
    "admin_reply_support_ticket_atomically(uuid, uuid, text, boolean)",
  ]) {
    const escaped = sig.replace(/[()]/g, "\\$&");
    assert.match(
      migration05Sql,
      new RegExp(`revoke all on function public\\.${escaped} from public, anon, authenticated;`),
    );
    assert.match(
      migration05Sql,
      new RegExp(`grant execute on function public\\.${escaped} to service_role;`),
    );
  }

  // Staging SQL unconditionally seeds rollback-scoped admin_roles and exercises both admin RPCs functionally.
  if (stagingVerifySql) {
    assert.doesNotMatch(
      stagingVerifySql,
      /if exists \(select 1 from public\.admin_roles where user_id = v_mgr/i,
    );
    assert.match(stagingVerifySql, /insert into public\.admin_roles/);
    assert.match(stagingVerifySql, /v_res := public\.admin_reply_support_ticket_atomically\(/);
    assert.match(stagingVerifySql, /SQL-ONLY \/ TWO-SESSION PSQL CHECKS/);
    assert.match(stagingVerifySql, /REQUIRES REAL STAGING SUPABASE AUTH \+ NEXT\.JS RUNTIME/);
  }
});
