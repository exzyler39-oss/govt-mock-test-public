import assert from "node:assert/strict";
import test, { mock } from "node:test";
import {
  SUPPORT_ROLE_PERMISSIONS,
  type SupportPermission,
  type SupportStaffRole,
} from "@/lib/support";
import {
  generateSupportAttachmentStoragePath,
  SUPPORT_ATTACHMENT_BUCKET,
  SUPPORT_ATTACHMENT_MAX_BYTES,
  validateSupportAttachmentFile,
} from "@/lib/support-portal-attachments";
import type { SupportTicketDetailDeps } from "@/lib/support-portal-ticket-detail";
import type { SupportTicketAccessResult } from "@/lib/support-portal-tickets";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_AGENT_ID = "22222222-2222-4222-8222-222222222222";
const MANAGER_ID = "33333333-3333-4333-8333-333333333333";
const STUDENT_ID = "44444444-4444-4444-8444-444444444444";

const TICKET_AGENT_ID = "aaaaaaaa-1111-4111-8111-000000000001";
const TICKET_OTHER_AGENT_ID = "aaaaaaaa-1111-4111-8111-000000000002";
const TICKET_UNASSIGNED_ID = "aaaaaaaa-1111-4111-8111-000000000003";

const MSG_INITIAL_CUSTOMER_ID = "bbbbbbbb-1111-4111-8111-000000000001";
const MSG_INTERNAL_NOTE_ID = "bbbbbbbb-1111-4111-8111-000000000002";

const ATT_AGENT_PUBLIC_ID = "cccccccc-1111-4111-8111-000000000001";
const ATT_OTHER_TICKET_ID = "cccccccc-1111-4111-8111-000000000002";

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

test("Attachment validator rejects invalid MIME types, mismatched extensions, magic-byte spoofs, empty files, and >5MB files", () => {
  const emptyCheck = validateSupportAttachmentFile({
    name: "empty.png",
    mimeType: "image/png",
    bytes: new Uint8Array(0),
  });
  assert.equal(emptyCheck.ok, false);

  const oversizedCheck = validateSupportAttachmentFile({
    name: "big.png",
    mimeType: "image/png",
    bytes: new Uint8Array(SUPPORT_ATTACHMENT_MAX_BYTES + 1),
  });
  assert.equal(oversizedCheck.ok, false);

  const svgCheck = validateSupportAttachmentFile({
    name: "xss.svg",
    mimeType: "image/svg+xml",
    bytes: new TextEncoder().encode("<svg><script>alert(1)</script></svg>"),
  });
  assert.equal(svgCheck.ok, false);

  const spoofedPngCheck = validateSupportAttachmentFile({
    name: "fake.png",
    mimeType: "image/png",
    bytes: new TextEncoder().encode("<html>not a png</html>"),
  });
  assert.equal(spoofedPngCheck.ok, false);

  const mismatchedExtCheck = validateSupportAttachmentFile({
    name: "real-png-named-as.jpg",
    mimeType: "image/png",
    bytes: VALID_PNG_BYTES,
  });
  assert.equal(mismatchedExtCheck.ok, false);

  const validPngCheck = validateSupportAttachmentFile({
    name: "../../secret/screenshot.PNG",
    mimeType: "image/png",
    bytes: VALID_PNG_BYTES,
  });
  assert.equal(validPngCheck.ok, true);
  if (validPngCheck.ok) {
    assert.equal(validPngCheck.file.fileName, "screenshot.PNG");
    assert.equal(validPngCheck.file.mimeType, "image/png");
    assert.equal(validPngCheck.file.extension, "png");
  }

  const generatedPath = generateSupportAttachmentStoragePath(
    TICKET_AGENT_ID,
    MSG_INITIAL_CUSTOMER_ID,
    "png",
    "fixed-uuid-part",
  );
  assert.equal(
    generatedPath,
    `tickets/${TICKET_AGENT_ID}/${MSG_INITIAL_CUSTOMER_ID}/fixed-uuid-part.png`,
  );
  assert.equal(generatedPath.includes(".."), false);

  const validJpegCheck = validateSupportAttachmentFile({
    name: "photo.JPEG",
    mimeType: "image/jpeg",
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
  });
  assert.equal(validJpegCheck.ok, true);
  if (validJpegCheck.ok) {
    assert.equal(validJpegCheck.file.extension, "jpg");
  }

  const validWebpCheck = validateSupportAttachmentFile({
    name: "capture.webp",
    mimeType: "image/webp",
    bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
  });
  assert.equal(validWebpCheck.ok, true);

  const validPdfCheck = validateSupportAttachmentFile({
    name: "receipt.pdf",
    mimeType: "application/pdf",
    bytes: new TextEncoder().encode("%PDF-1.7\n"),
  });
  assert.equal(validPdfCheck.ok, true);

  const validTxtCheck = validateSupportAttachmentFile({
    name: "log.txt",
    mimeType: "text/plain",
    bytes: new TextEncoder().encode("Attempt log UTF-8 ok\n"),
  });
  assert.equal(validTxtCheck.ok, true);

  const nulByteTxtCheck = validateSupportAttachmentFile({
    name: "binary.txt",
    mimeType: "text/plain",
    bytes: new Uint8Array([0x41, 0x00, 0x42]),
  });
  assert.equal(nulByteTxtCheck.ok, false);

  const badUtf8TxtCheck = validateSupportAttachmentFile({
    name: "badutf8.txt",
    mimeType: "text/plain",
    bytes: new Uint8Array([0xff, 0xfe, 0xfd]),
  });
  assert.equal(badUtf8TxtCheck.ok, false);
});

test("Phase 2D detail, public reply, internal notes, signed attachments, and student isolation enforce strict authorization", async () => {
  type TicketRecord = {
    id: string;
    user_id: string;
    subject: string;
    category: string;
    status: string;
    priority: string;
    assigned_to: string | null;
    last_message_at: string | null;
    created_at: string;
    updated_at: string;
  };

  type MessageRecord = {
    id: string;
    ticket_id: string;
    sender_id: string | null;
    sender_type: string;
    sender_role: string | null;
    body: string;
    is_internal: boolean;
    client_submission_id: string | null;
    created_at: string;
  };

  type AttachmentRecord = {
    id: string;
    ticket_id: string;
    message_id: string;
    uploaded_by: string;
    is_internal: boolean;
    storage_bucket: string;
    storage_path: string;
    file_name: string;
    mime_type: string;
    byte_size: number;
    created_at: string;
  };

  const tickets: TicketRecord[] = [
    {
      id: TICKET_AGENT_ID,
      user_id: STUDENT_ID,
      subject: "Mock test result page did not load",
      category: "mock_tests",
      status: "open",
      priority: "normal",
      assigned_to: AGENT_ID,
      last_message_at: "2026-11-30T10:00:00.000Z",
      created_at: "2026-11-30T09:00:00.000Z",
      updated_at: "2026-11-30T10:00:00.000Z",
    },
    {
      id: TICKET_OTHER_AGENT_ID,
      user_id: STUDENT_ID,
      subject: "Other agent private ticket",
      category: "payments",
      status: "in_progress",
      priority: "high",
      assigned_to: OTHER_AGENT_ID,
      last_message_at: "2026-11-30T09:30:00.000Z",
      created_at: "2026-11-30T08:00:00.000Z",
      updated_at: "2026-11-30T09:30:00.000Z",
    },
    {
      id: TICKET_UNASSIGNED_ID,
      user_id: STUDENT_ID,
      subject: "Unassigned student inquiry",
      category: "account",
      status: "open",
      priority: "normal",
      assigned_to: null,
      last_message_at: "2026-11-30T09:00:00.000Z",
      created_at: "2026-11-30T07:00:00.000Z",
      updated_at: "2026-11-30T09:00:00.000Z",
    },
  ];

  const messages: MessageRecord[] = [
    {
      id: MSG_INITIAL_CUSTOMER_ID,
      ticket_id: TICKET_AGENT_ID,
      sender_id: STUDENT_ID,
      sender_type: "customer",
      sender_role: "customer",
      body: "After submitting SSC CGL Mock 1, the screen stayed blank.",
      is_internal: false,
      client_submission_id: null,
      created_at: "2026-11-30T09:00:00.000Z",
    },
    {
      id: MSG_INTERNAL_NOTE_ID,
      ticket_id: TICKET_AGENT_ID,
      sender_id: AGENT_ID,
      sender_type: "admin",
      sender_role: "support_agent",
      body: "Internal note: verify attempt log id before replying.",
      is_internal: true,
      client_submission_id: null,
      created_at: "2026-11-30T09:15:00.000Z",
    },
  ];

  const attachments: AttachmentRecord[] = [
    {
      id: ATT_AGENT_PUBLIC_ID,
      ticket_id: TICKET_AGENT_ID,
      message_id: MSG_INITIAL_CUSTOMER_ID,
      uploaded_by: STUDENT_ID,
      is_internal: false,
      storage_bucket: SUPPORT_ATTACHMENT_BUCKET,
      storage_path: `tickets/${TICKET_AGENT_ID}/${MSG_INITIAL_CUSTOMER_ID}/initial.png`,
      file_name: "blank-screen.png",
      mime_type: "image/png",
      byte_size: VALID_PNG_BYTES.byteLength,
      created_at: "2026-11-30T09:00:00.000Z",
    },
    {
      id: ATT_OTHER_TICKET_ID,
      ticket_id: TICKET_OTHER_AGENT_ID,
      message_id: "bbbbbbbb-2222-4222-8222-000000000099",
      uploaded_by: OTHER_AGENT_ID,
      is_internal: false,
      storage_bucket: SUPPORT_ATTACHMENT_BUCKET,
      storage_path: `tickets/${TICKET_OTHER_AGENT_ID}/msg/other.png`,
      file_name: "other-agent-file.png",
      mime_type: "image/png",
      byte_size: VALID_PNG_BYTES.byteLength,
      created_at: "2026-11-30T09:30:00.000Z",
    },
  ];

  let activeActor: {
    authenticated: boolean;
    userId: string;
    role: SupportStaffRole;
    permissions: readonly SupportPermission[];
  } = {
    authenticated: true,
    userId: AGENT_ID,
    role: "support_agent",
    permissions: SUPPORT_ROLE_PERMISSIONS.support_agent,
  };

  let bucketPublicOverride = false;
  let replyRpcCallCount = 0;
  let committedMessageCount = 0;
  let customerNotificationCount = 0;
  let lastRpcActorId: string | null = null;
  let signedUrlCallCount = 0;
  const ticketLockQueues = new Map<string, Promise<unknown>>();

  let studentSessionUser: { id: string } | null = { id: STUDENT_ID };

  mock.module("@/lib/supabase/server", {
    namedExports: {
      createClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: studentSessionUser },
            error: null,
          }),
        },
      }),
    },
  });

  mock.module("@/lib/supabase/admin", {
    namedExports: {
      supabaseAdmin: {
        from: (table: string) => {
          if (table === "support_tickets") {
            const filters: Array<[string, unknown]> = [];
            const builder = {
              select: () => builder,
              eq: (col: string, val: unknown) => {
                filters.push([col, val]);
                return builder;
              },
              maybeSingle: async () => {
                const found =
                  tickets.find((t) =>
                    filters.every(
                      ([col, val]) => (t as Record<string, unknown>)[col] === val,
                    ),
                  ) ?? null;
                return {
                  data: found ? { id: found.id, status: found.status } : null,
                  error: null,
                };
              },
            };
            return builder;
          }

          if (table === "support_ticket_messages") {
            const eqFilters: Array<[string, unknown]> = [];
            const builder = {
              select: () => builder,
              eq: (col: string, val: unknown) => {
                eqFilters.push([col, val]);
                return builder;
              },
              order: async () => {
                const data = messages.filter((m) =>
                  eqFilters.every(
                    ([col, val]) => (m as Record<string, unknown>)[col] === val,
                  ),
                );
                return { data, error: null };
              },
            };
            return builder;
          }

          throw new Error(`Unexpected direct supabaseAdmin table in test: ${table}`);
        },
      },
    },
  });

  const detailMod = await import("@/lib/support-portal-ticket-detail");
  const studentMessagesRoute = await import(
    "@/app/api/support/tickets/[ticketId]/messages/route"
  );
  const supportMessagesApiRoute = await import(
    "@/app/api/support-portal/tickets/[ticketId]/messages/route"
  );

  const makeDeps = (): SupportTicketDetailDeps => ({
    resolveTicketAccess: async (): Promise<SupportTicketAccessResult> => {
      if (!activeActor.authenticated) {
        return {
          authorized: false,
          status: 401,
          error: "Authentication required.",
          unavailable: false,
        };
      }
      const hasTeam =
        activeActor.role === "support_manager" &&
        activeActor.permissions.includes("support.tickets.view_team");
      if (!hasTeam && !activeActor.permissions.includes("support.tickets.view_assigned")) {
        return {
          authorized: false,
          status: 403,
          error: "You do not have permission to view support tickets.",
          unavailable: false,
        };
      }
      return {
        authorized: true,
        access: {
          userId: activeActor.userId,
          role: activeActor.role,
          scope: hasTeam ? "team" : "assigned",
          canViewUnassigned: hasTeam,
          canViewAssignedStaff: hasTeam,
          canViewStudentsLimited: activeActor.permissions.includes(
            "support.students.view_limited",
          ),
        },
      };
    },
    requirePermission: async (permission) => {
      if (!activeActor.authenticated) {
        return {
          authorized: false,
          status: 401,
          error: "Authentication required.",
        };
      }
      if (!activeActor.permissions.includes(permission)) {
        return {
          authorized: false,
          status: 403,
          error: "Permission denied.",
        };
      }
      return { authorized: true, userId: activeActor.userId };
    },
    store: {
      getTicketById: async (ticketId) => ({
        data: tickets.find((t) => t.id === ticketId) ?? null,
        error: null,
      }),
      listMessagesByTicketId: async (ticketId) => ({
        data: messages.filter((m) => m.ticket_id === ticketId),
        error: null,
      }),
      listAttachmentsByTicketId: async (ticketId) => ({
        data: attachments.filter((a) => a.ticket_id === ticketId),
        error: null,
      }),
      getAttachmentByIdAndTicketId: async ({ attachmentId, ticketId }) => ({
        data:
          attachments.find(
            (a) => a.id === attachmentId && a.ticket_id === ticketId,
          ) ?? null,
        error: null,
      }),
      listProfilesByIds: async (ids) => {
        const catalog = [
          { id: STUDENT_ID, full_name: "Aarav Sharma", username: "aarav" },
          { id: AGENT_ID, full_name: "Agent Alpha", username: "agent_alpha" },
          { id: OTHER_AGENT_ID, full_name: "Agent Beta", username: "agent_beta" },
          { id: MANAGER_ID, full_name: "Manager One", username: "manager_one" },
        ];
        return { data: catalog.filter((p) => ids.includes(p.id)), error: null };
      },
      listStaffRolesByUserIds: async (userIds) => {
        const staff: { user_id: string; role: string }[] = [
          { user_id: AGENT_ID, role: "support_agent" },
          { user_id: OTHER_AGENT_ID, role: "support_agent" },
          { user_id: MANAGER_ID, role: "support_manager" },
        ];
        return { data: staff.filter((s) => userIds.includes(s.user_id)), error: null };
      },
      replyAtomically: async ({
        actorId,
        ticketId,
        body,
        isInternal,
        clientSubmissionId,
      }) => {
        // Simulate PostgreSQL FOR UPDATE row lock serialization per ticketId.
        const previousLock =
          ticketLockQueues.get(ticketId) ?? Promise.resolve();
        const runLocked = previousLock.then(async () => {
          replyRpcCallCount += 1;
          lastRpcActorId = actorId;

          // Yield microtask inside lock so concurrent Promise.all requests test race serialization.
          await new Promise((resolve) => setTimeout(resolve, 10));

          if (clientSubmissionId) {
            const existing = messages.find(
              (m) =>
                m.ticket_id === ticketId &&
                m.sender_id === actorId &&
                m.client_submission_id === clientSubmissionId,
            );
            if (existing) {
              if (
                existing.is_internal !== isInternal ||
                existing.body.trim() !== body.trim()
              ) {
                return {
                  data: null,
                  error: {
                    code: "23505",
                    message:
                      "Duplicate client submission identifier cannot be reused for a different message",
                  },
                };
              }
              const ticket = tickets.find((t) => t.id === ticketId)!;
              return {
                data: { message: existing, ticket, duplicate: true },
                error: null,
              };
            }
          }

          committedMessageCount += 1;
          const nextMsg: MessageRecord = {
            id: `bbbbbbbb-9999-4999-8999-${String(committedMessageCount).padStart(12, "0")}`,
            ticket_id: ticketId,
            sender_id: actorId,
            sender_type: "admin",
            sender_role: activeActor.role,
            body,
            is_internal: isInternal,
            client_submission_id: clientSubmissionId,
            created_at: new Date().toISOString(),
          };
          messages.push(nextMsg);
          const ticket = tickets.find((t) => t.id === ticketId)!;
          if (!isInternal) {
            ticket.status = "waiting_for_user";
            customerNotificationCount += 1;
          }
          return {
            data: { message: nextMsg, ticket, duplicate: false },
            error: null,
          };
        });

        ticketLockQueues.set(
          ticketId,
          runLocked.catch(() => undefined),
        );
        return runLocked;
      },
      insertAttachmentRecord: async (row) => {
        const created: AttachmentRecord = {
          id: `cccccccc-9999-4999-8999-${String(attachments.length + 1).padStart(12, "0")}`,
          ...row,
          created_at: new Date().toISOString(),
        };
        attachments.push(created);
        return { data: created, error: null };
      },
      getStorageBucket: async (bucketName) => ({
        data: { id: bucketName, public: bucketPublicOverride },
        error: null,
      }),
      uploadToBucket: async () => ({ error: null }),
      removeFromBucket: async () => ({ error: null }),
      createSignedDownloadUrl: async ({ path, expiresInSeconds }) => {
        signedUrlCallCount += 1;
        return {
          data: {
            signedUrl: `https://storage.local/sign/${encodeURIComponent(path)}?ttl=${expiresInSeconds}`,
          },
          error: null,
        };
      },
    },
  });

  // 1. Agent accessing assigned ticket succeeds & omits cross-staff assignment metadata
  const agentOwn = await detailMod.getSupportTicketDetail(
    TICKET_AGENT_ID,
    makeDeps(),
  );
  assert.equal(agentOwn.ok, true);
  if (agentOwn.ok) {
    assert.equal(agentOwn.ticket.subject, "Mock test result page did not load");
    assert.match(agentOwn.ticket.description ?? "", /SSC CGL Mock 1/);
    assert.equal(agentOwn.canViewAssignedStaff, false);
    assert.equal(agentOwn.ticket.assignedStaff, null);
    assert.equal(agentOwn.messages.length, 2);
    assert.equal(agentOwn.attachments[0].fileName, "blank-screen.png");
    assert.equal("storagePath" in agentOwn.attachments[0], false);
  }

  // 2 & 3. Agent denied access to another agent's ticket and unassigned ticket (detail + message + download)
  const agentOtherDetail = await detailMod.getSupportTicketDetail(
    TICKET_OTHER_AGENT_ID,
    makeDeps(),
  );
  assert.equal(agentOtherDetail.ok, false);
  if (!agentOtherDetail.ok) assert.equal(agentOtherDetail.status, 403);

  const agentUnassignedDetail = await detailMod.getSupportTicketDetail(
    TICKET_UNASSIGNED_ID,
    makeDeps(),
  );
  assert.equal(agentUnassignedDetail.ok, false);
  if (!agentUnassignedDetail.ok) assert.equal(agentUnassignedDetail.status, 403);

  const agentPostUnassigned = await detailMod.postSupportTicketMessage(
    { ticketId: TICKET_UNASSIGNED_ID, body: "Hi", isInternal: false },
    makeDeps(),
  );
  assert.equal(agentPostUnassigned.ok, false);
  if (!agentPostUnassigned.ok) assert.equal(agentPostUnassigned.status, 403);

  // 4. Manager access governed by verified permissions
  activeActor = {
    authenticated: true,
    userId: MANAGER_ID,
    role: "support_manager",
    permissions: SUPPORT_ROLE_PERMISSIONS.support_manager,
  };
  const managerOtherDetail = await detailMod.getSupportTicketDetail(
    TICKET_OTHER_AGENT_ID,
    makeDeps(),
  );
  assert.equal(managerOtherDetail.ok, true);
  if (managerOtherDetail.ok) {
    assert.equal(managerOtherDetail.canViewAssignedStaff, true);
    assert.equal(managerOtherDetail.ticket.assignedStaff?.displayName, "Agent Beta");
  }

  // Manager lacking support.tickets.view_team cannot access unassigned ticket
  activeActor = {
    authenticated: true,
    userId: MANAGER_ID,
    role: "support_manager",
    permissions: ["support.dashboard.view", "support.tickets.view_assigned"],
  };
  const restrictedManagerUnassigned = await detailMod.getSupportTicketDetail(
    TICKET_UNASSIGNED_ID,
    makeDeps(),
  );
  assert.equal(restrictedManagerUnassigned.ok, false);
  if (!restrictedManagerUnassigned.ok) {
    assert.equal(restrictedManagerUnassigned.status, 403);
  }

  // Restore active agent
  activeActor = {
    authenticated: true,
    userId: AGENT_ID,
    role: "support_agent",
    permissions: SUPPORT_ROLE_PERMISSIONS.support_agent,
  };

  // 5 & 6. Public reply appears in student conversation while internal notes stay hidden from student
  const publicReplyRes = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "We have checked your attempt and restored your result view.",
      isInternal: false,
      attachments: [
        {
          name: "fix-steps.png",
          mimeType: "image/png",
          bytes: VALID_PNG_BYTES,
        },
      ],
    },
    makeDeps(),
  );
  assert.equal(publicReplyRes.ok, true);
  assert.equal(lastRpcActorId, AGENT_ID);

  const studentGetResponse = await studentMessagesRoute.GET(
    new Request(`http://localhost/api/support/tickets/${TICKET_AGENT_ID}/messages`),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(studentGetResponse.status, 200);
  const studentPayload = (await studentGetResponse.json()) as {
    messages: Array<{ body: string; is_internal: boolean }>;
  };
  assert.equal(
    studentPayload.messages.some((m) => m.is_internal === true),
    false,
  );
  assert.equal(
    studentPayload.messages.some((m) =>
      m.body.includes("restored your result view"),
    ),
    true,
  );

  // 7. Internal notes require support.tickets.internal_note permission
  activeActor = {
    authenticated: true,
    userId: AGENT_ID,
    role: "support_agent",
    permissions: ["support.tickets.view_assigned", "support.tickets.reply"],
  };
  const deniedNote = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Trying internal note without permission",
      isInternal: true,
    },
    makeDeps(),
  );
  assert.equal(deniedNote.ok, false);
  if (!deniedNote.ok) assert.equal(deniedNote.status, 403);

  // Restore full agent permissions
  activeActor = {
    authenticated: true,
    userId: AGENT_ID,
    role: "support_agent",
    permissions: SUPPORT_ROLE_PERMISSIONS.support_agent,
  };

  // 8. Actor identity cannot be forged via request payload fields
  const forgedJsonRes = await supportMessagesApiRoute.POST(
    new Request(
      `http://localhost/api/support-portal/tickets/${TICKET_AGENT_ID}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: "Spoofed",
          isInternal: false,
          actorId: MANAGER_ID,
          senderRole: "support_manager",
        }),
      },
    ),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(forgedJsonRes.status, 400);

  const forgedForm = new FormData();
  forgedForm.set("body", "Spoofed multipart");
  forgedForm.set("isInternal", "true");
  forgedForm.set("storagePath", "tickets/arbitrary/evil.png");
  const forgedFormRes = await supportMessagesApiRoute.POST(
    new Request(
      `http://localhost/api/support-portal/tickets/${TICKET_AGENT_ID}/messages`,
      { method: "POST", body: forgedForm },
    ),
    { params: Promise.resolve({ ticketId: TICKET_AGENT_ID }) },
  );
  assert.equal(forgedFormRes.status, 400);

  // 9 & 10. Cross-ticket attachment access is denied & unauthorized users cannot get signed URLs
  signedUrlCallCount = 0;
  const crossTicketDownload = await detailMod.getSupportTicketAttachmentDownload(
    { ticketId: TICKET_AGENT_ID, attachmentId: ATT_OTHER_TICKET_ID },
    makeDeps(),
  );
  assert.equal(crossTicketDownload.ok, false);
  if (!crossTicketDownload.ok) assert.equal(crossTicketDownload.status, 404);
  assert.equal(signedUrlCallCount, 0);

  const otherAgentAttachmentDownload =
    await detailMod.getSupportTicketAttachmentDownload(
      { ticketId: TICKET_OTHER_AGENT_ID, attachmentId: ATT_OTHER_TICKET_ID },
      makeDeps(),
    );
  assert.equal(otherAgentAttachmentDownload.ok, false);
  if (!otherAgentAttachmentDownload.ok) {
    assert.equal(otherAgentAttachmentDownload.status, 403);
  }
  assert.equal(signedUrlCallCount, 0);

  activeActor.authenticated = false;
  const unauthAttachmentDownload =
    await detailMod.getSupportTicketAttachmentDownload(
      { ticketId: TICKET_AGENT_ID, attachmentId: ATT_AGENT_PUBLIC_ID },
      makeDeps(),
    );
  assert.equal(unauthAttachmentDownload.ok, false);
  if (!unauthAttachmentDownload.ok) {
    assert.equal(unauthAttachmentDownload.status, 401);
  }
  assert.equal(signedUrlCallCount, 0);
  activeActor.authenticated = true;

  // Reject if bucket were misconfigured as public
  bucketPublicOverride = true;
  const publicBucketDownload =
    await detailMod.getSupportTicketAttachmentDownload(
      { ticketId: TICKET_AGENT_ID, attachmentId: ATT_AGENT_PUBLIC_ID },
      makeDeps(),
    );
  assert.equal(publicBucketDownload.ok, false);
  if (!publicBucketDownload.ok) assert.equal(publicBucketDownload.status, 500);
  bucketPublicOverride = false;

  // Authorized agent downloads own ticket attachment via short-lived signed URL
  const validDownload = await detailMod.getSupportTicketAttachmentDownload(
    { ticketId: TICKET_AGENT_ID, attachmentId: ATT_AGENT_PUBLIC_ID },
    makeDeps(),
  );
  assert.equal(validDownload.ok, true);
  if (validDownload.ok) {
    assert.equal(validDownload.expiresInSeconds, 60);
    assert.match(validDownload.signedUrl, /https:\/\/storage\.local\/sign\//);
  }

  // 11. Invalid or oversized attachments fail before replyAtomically is invoked
  const callsBeforeBadFile = replyRpcCallCount;
  const badAttachmentPost = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Attached invalid file",
      isInternal: false,
      attachments: [
        {
          name: "payload.html",
          mimeType: "text/html",
          bytes: new TextEncoder().encode("<script>alert(1)</script>"),
        },
      ],
    },
    makeDeps(),
  );
  assert.equal(badAttachmentPost.ok, false);
  if (!badAttachmentPost.ok) assert.equal(badAttachmentPost.status, 400);
  assert.equal(replyRpcCallCount, callsBeforeBadFile);

  // 12. Atomic idempotency: simultaneous duplicate submissions create exactly one message & notification
  const concurrentSubmissionId = "dddddddd-1111-4111-8111-000000000001";
  const countBeforeConcurrent = committedMessageCount;
  const notifBeforeConcurrent = customerNotificationCount;
  const attachmentsBeforeConcurrent = attachments.length;

  const [concurrentA, concurrentB] = await Promise.all([
    detailMod.postSupportTicketMessage(
      {
        ticketId: TICKET_AGENT_ID,
        body: "Concurrent safe public reply",
        isInternal: false,
        clientSubmissionId: concurrentSubmissionId,
        attachments: [
          {
            name: "concurrent.png",
            mimeType: "image/png",
            bytes: VALID_PNG_BYTES,
          },
        ],
      },
      makeDeps(),
    ),
    detailMod.postSupportTicketMessage(
      {
        ticketId: TICKET_AGENT_ID,
        body: "Concurrent safe public reply",
        isInternal: false,
        clientSubmissionId: concurrentSubmissionId,
        attachments: [
          {
            name: "concurrent.png",
            mimeType: "image/png",
            bytes: VALID_PNG_BYTES,
          },
        ],
      },
      makeDeps(),
    ),
  ]);

  const concurrentResults = [concurrentA, concurrentB];
  assert.equal(concurrentResults.filter((r) => r.ok).length, 1);
  const dupConcurrent = concurrentResults.find((r) => !r.ok);
  assert.ok(dupConcurrent && !dupConcurrent.ok);
  if (dupConcurrent && !dupConcurrent.ok) {
    assert.equal(dupConcurrent.status, 409);
    assert.equal(dupConcurrent.duplicate, true);
  }
  assert.equal(committedMessageCount, countBeforeConcurrent + 1);
  assert.equal(customerNotificationCount, notifBeforeConcurrent + 1);
  assert.equal(attachments.length, attachmentsBeforeConcurrent + 1);

  // 13. Sequential retry with same clientSubmissionId is safely deduplicated without side effects
  const seqRetry = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Concurrent safe public reply",
      isInternal: false,
      clientSubmissionId: concurrentSubmissionId,
    },
    makeDeps(),
  );
  assert.equal(seqRetry.ok, false);
  if (!seqRetry.ok) {
    assert.equal(seqRetry.status, 409);
    assert.equal(seqRetry.duplicate, true);
  }
  assert.equal(committedMessageCount, countBeforeConcurrent + 1);
  assert.equal(customerNotificationCount, notifBeforeConcurrent + 1);

  // 14. Reusing same clientSubmissionId with different payload/mode is rejected safely
  const mismatchReuse = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Different text with reused submission ID",
      isInternal: true,
      clientSubmissionId: concurrentSubmissionId,
    },
    makeDeps(),
  );
  assert.equal(mismatchReuse.ok, false);
  if (!mismatchReuse.ok) {
    assert.equal(mismatchReuse.status, 409);
    assert.equal(mismatchReuse.duplicate, true);
  }

  // 15. Different clientSubmissionId creates a separate message cleanly, even with identical body
  const secondSubmissionId = "dddddddd-1111-4111-8111-000000000002";
  const distinctSubmission = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Concurrent safe public reply",
      isInternal: false,
      clientSubmissionId: secondSubmissionId,
    },
    makeDeps(),
  );
  assert.equal(distinctSubmission.ok, true);
  assert.equal(committedMessageCount, countBeforeConcurrent + 2);
  assert.equal(customerNotificationCount, notifBeforeConcurrent + 2);

  // 16. Internal note does not increment customer notifications & invalid clientSubmissionId is rejected 400
  const notifBeforeNote = customerNotificationCount;
  const internalSubmissionId = "dddddddd-1111-4111-8111-000000000003";
  const noteSubmit = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Internal verification complete",
      isInternal: true,
      clientSubmissionId: internalSubmissionId,
    },
    makeDeps(),
  );
  assert.equal(noteSubmit.ok, true);
  assert.equal(customerNotificationCount, notifBeforeNote);

  const malformedIdSubmit = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Bad submission id",
      isInternal: false,
      clientSubmissionId: "not-a-valid-uuid",
    },
    makeDeps(),
  );
  assert.equal(malformedIdSubmit.ok, false);
  if (!malformedIdSubmit.ok) {
    assert.equal(malformedIdSubmit.status, 400);
  }

  // 17. Upload/metadata failures trigger orphan cleanup & closed tickets reject before storage upload
  const closedTicketSnapshot = tickets[0].status;
  tickets[0].status = "closed";
  let closedUploadCalls = 0;
  const closedDeps = makeDeps();
  const closedAttachmentAttempt = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Public reply on closed ticket with file",
      isInternal: false,
      attachments: [{ name: "closed.png", mimeType: "image/png", bytes: VALID_PNG_BYTES }],
    },
    {
      ...closedDeps,
      store: {
        ...closedDeps.store,
        uploadToBucket: async () => {
          closedUploadCalls += 1;
          return { error: null };
        },
      },
    },
  );
  assert.equal(closedAttachmentAttempt.ok, false);
  if (!closedAttachmentAttempt.ok) {
    assert.equal(closedAttachmentAttempt.status, 409);
  }
  assert.equal(closedUploadCalls, 0);
  tickets[0].status = closedTicketSnapshot;

  // Storage upload failure sets warning & skips metadata insert
  let insertCalledOnUploadFailure = false;
  const baseDeps = makeDeps();
  const uploadFailResult = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Reply when storage upload fails",
      isInternal: false,
      attachments: [{ name: "fail.png", mimeType: "image/png", bytes: VALID_PNG_BYTES }],
    },
    {
      ...baseDeps,
      store: {
        ...baseDeps.store,
        uploadToBucket: async () => ({ error: { code: "500", message: "Storage outage" } }),
        insertAttachmentRecord: async () => {
          insertCalledOnUploadFailure = true;
          return { data: null, error: null };
        },
      },
    },
  );
  assert.equal(uploadFailResult.ok, true);
  assert.equal(insertCalledOnUploadFailure, false);
  if (uploadFailResult.ok) {
    assert.equal(uploadFailResult.attachments.length, 0);
    assert.match(uploadFailResult.attachmentWarning ?? "", /failed to save/);
  }

  // Metadata DB insert failure deletes the uploaded orphan object from support-attachments
  const removedOrphanPaths: string[] = [];
  let uploadedOrphanPath = "";
  const orphanResult = await detailMod.postSupportTicketMessage(
    {
      ticketId: TICKET_AGENT_ID,
      body: "Internal note with orphan cleanup",
      isInternal: true,
      attachments: [{ name: "orphan.png", mimeType: "image/png", bytes: VALID_PNG_BYTES }],
    },
    {
      ...baseDeps,
      store: {
        ...baseDeps.store,
        uploadToBucket: async ({ path }) => {
          uploadedOrphanPath = path;
          return { error: null };
        },
        insertAttachmentRecord: async (row) => {
          assert.equal(row.is_internal, true);
          return { data: null, error: { code: "23503", message: "FK violation" } };
        },
        removeFromBucket: async ({ bucket, paths }) => {
          assert.equal(bucket, SUPPORT_ATTACHMENT_BUCKET);
          removedOrphanPaths.push(...paths);
          return { error: null };
        },
      },
    },
  );
  assert.equal(orphanResult.ok, true);
  assert.ok(uploadedOrphanPath.startsWith(`tickets/${TICKET_AGENT_ID}/`));
  assert.deepEqual(removedOrphanPaths, [uploadedOrphanPath]);
  if (orphanResult.ok) {
    assert.equal(orphanResult.attachments.length, 0);
    assert.match(orphanResult.attachmentWarning ?? "", /failed to save/);
  }

  // Clean reference check for unused helper var in test
  studentSessionUser = null;
});
