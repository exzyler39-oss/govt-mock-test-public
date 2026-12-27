import assert from "node:assert/strict";
import test, { mock } from "node:test";

const MANAGER_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_AGENT_ID = "22222222-2222-4222-8222-222222222222";
const INACTIVE_STAFF_ID = "55555555-5555-4555-8555-555555555555";
const STUDENT_ID = "44444444-4444-4444-8444-444444444444";
const TICKET_AGENT_ID = "aaaaaaaa-1111-4111-8111-000000000001";

test("Legacy admin support PATCH and POST routes delegate to hardened admin RPCs with strict error mapping", async () => {
  let adminAuthOutcome:
    | { authorized: true; userId: string }
    | { authorized: false; error: string; status: number } = {
    authorized: true,
    userId: MANAGER_ID,
  };
  const rpcResponseQueue: Array<{
    data: unknown;
    error: { message: string; code?: string } | null;
  }> = [];
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];

  mock.module("@/lib/supabase/server", {
    namedExports: {
      createClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: null }, error: null }),
        },
      }),
    },
  });

  mock.module("@/lib/admin-auth", {
    namedExports: {
      requireAdminPermission: async (permission: string) => {
        assert.equal(permission, "support.manage");
        return adminAuthOutcome;
      },
    },
  });

  mock.module("@/lib/supabase/admin", {
    namedExports: {
      supabaseAdmin: {
        rpc: async (fn: string, args: Record<string, unknown>) => {
          rpcCalls.push({ fn, args });
          return (
            rpcResponseQueue.shift() ?? {
              data: null,
              error: { message: "No mock RPC response queued" },
            }
          );
        },
      },
    },
  });

  const adminTicketRoute = await import(
    "@/app/api/admin/support/tickets/[ticketId]/route"
  );
  const adminMessagesRoute = await import(
    "@/app/api/admin/support/tickets/[ticketId]/messages/route"
  );

  // 1. Auth failure returns 403 directly without calling RPC.
  adminAuthOutcome = {
    authorized: false,
    error: "Forbidden",
    status: 403,
  };
  const deniedPatch = await adminTicketRoute.PATCH(
    new Request(`http://localhost/api/admin/support/tickets/${TICKET_AGENT_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "resolved" }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(deniedPatch.status, 403);
  assert.equal(rpcCalls.length, 0);

  adminAuthOutcome = {
    authorized: true,
    userId: MANAGER_ID,
  };

  // 2. PATCH delegates to admin_update_support_ticket_atomically and maps 409/400/200 cleanly.
  rpcResponseQueue.push({
    data: null,
    error: {
      code: "P0001",
      message:
        "Clear escalation in the Support Portal before resolving or closing an escalated ticket",
    },
  });
  const escalatedCloseRes = await adminTicketRoute.PATCH(
    new Request(`http://localhost/api/admin/support/tickets/${TICKET_AGENT_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "closed" }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(escalatedCloseRes.status, 409);
  assert.equal(rpcCalls[0]?.fn, "admin_update_support_ticket_atomically");
  assert.equal(rpcCalls[0]?.args.p_admin_id, MANAGER_ID);

  rpcResponseQueue.push({
    data: null,
    error: {
      code: "P0001",
      message: "Tickets can only be assigned to an active staff member",
    },
  });
  const badAssigneeRes = await adminTicketRoute.PATCH(
    new Request(`http://localhost/api/admin/support/tickets/${TICKET_AGENT_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assigned_to: INACTIVE_STAFF_ID }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(badAssigneeRes.status, 400);

  rpcResponseQueue.push({
    data: {
      ticket: {
        id: TICKET_AGENT_ID,
        user_id: STUDENT_ID,
        subject: "Billing issue",
        category: "billing",
        priority: "urgent",
        status: "in_progress",
        assigned_to: OTHER_AGENT_ID,
        last_message_at: "2026-12-01T12:00:00.000Z",
        created_at: "2026-12-01T10:00:00.000Z",
        updated_at: "2026-12-01T12:00:00.000Z",
        extra_internal_field: "must_be_filtered",
      },
    },
    error: null,
  });
  const okPatchRes = await adminTicketRoute.PATCH(
    new Request(`http://localhost/api/admin/support/tickets/${TICKET_AGENT_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "in_progress",
        priority: "urgent",
        assigned_to: OTHER_AGENT_ID,
      }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(okPatchRes.status, 200);
  const okPatchBody = (await okPatchRes.json()) as { ticket: Record<string, unknown> };
  assert.equal(okPatchBody.ticket.status, "in_progress");
  assert.equal("extra_internal_field" in okPatchBody.ticket, false);

  // 3. POST message delegates to admin_reply_support_ticket_atomically, rejecting closed public reply with 409.
  rpcResponseQueue.push({
    data: null,
    error: {
      code: "P0001",
      message: "Closed tickets cannot receive public replies until reopened",
    },
  });
  const closedAdminPost = await adminMessagesRoute.POST(
    new Request(`http://localhost/api/admin/support/tickets/${TICKET_AGENT_ID}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Public reply on closed ticket", is_internal: false }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(closedAdminPost.status, 409);
  assert.equal(rpcCalls.at(-1)?.fn, "admin_reply_support_ticket_atomically");

  rpcResponseQueue.push({
    data: {
      message: {
        id: "mmmmmmmm-2222-4222-8222-000000000001",
        ticket_id: TICKET_AGENT_ID,
        sender_type: "admin",
        body: "Admin reply from legacy route",
        is_internal: false,
        created_at: "2026-12-01T12:05:00.000Z",
      },
    },
    error: null,
  });
  const okAdminPost = await adminMessagesRoute.POST(
    new Request(`http://localhost/api/admin/support/tickets/${TICKET_AGENT_ID}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Admin reply from legacy route", is_internal: false }),
    }),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(okAdminPost.status, 200);
  const okAdminPostBody = (await okAdminPost.json()) as {
    message: { sender_type: string; body: string };
  };
  assert.equal(okAdminPostBody.message.sender_type, "admin");
  assert.equal(okAdminPostBody.message.body, "Admin reply from legacy route");
});
