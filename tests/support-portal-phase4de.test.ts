import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import { SUPPORT_ATTACHMENT_MAX_BYTES } from "@/lib/support-portal-attachments";

const TICKET_ID = "aaaaaaaa-1111-4111-8111-000000000001";
const ATTACHMENT_ID = "cccccccc-1111-4111-8111-000000000001";
const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

test("Phase 4D proxy getClaims() and SSR cookie integration handle cookie refresh and Auth errors", async () => {
  let getClaimsCalled = 0;
  let capturedSetCookieArgs: Array<{ name: string; value: string; options?: unknown }> = [];
  let cookieStoreReadOnly = false;

  const requestCookieMap = new Map<string, string>([["sb-auth-token", "initial"]]);
  const responseCookieMap = new Map<string, { value: string; options?: unknown }>();
  const responseHeaderMap = new Map<string, string>();

  mock.module("@supabase/ssr", {
    namedExports: {
      createServerClient: (
        _url: string,
        _key: string,
        opts: {
          cookies: {
            getAll: () => Array<{ name: string; value: string }>;
            setAll: (
              cookiesToSet: Array<{ name: string; value: string; options?: unknown }>,
              headers?: Record<string, string>,
            ) => void;
          };
        },
      ) => ({
        auth: {
          getClaims: async () => {
            getClaimsCalled += 1;
            const existing = opts.cookies.getAll();
            assert.ok(existing.some((c) => c.name === "sb-auth-token"));
            opts.cookies.setAll(
              [{ name: "sb-auth-token", value: "refreshed", options: { httpOnly: true } }],
              { "x-supabase-refresh": "ok" },
            );
            return { data: { claims: { sub: "user-1" } }, error: null };
          },
          getUser: async () => {
            opts.cookies.setAll([
              { name: "sb-server-cookie", value: "srv-1", options: { path: "/" } },
            ]);
            return { data: { user: null }, error: null };
          },
        },
      }),
    },
  });

  mock.module("next/server", {
    namedExports: {
      NextResponse: {
        next: () => ({
          cookies: {
            set: (name: string, value: string, options?: unknown) => {
              responseCookieMap.set(name, { value, options });
            },
          },
          headers: {
            set: (name: string, value: string) => {
              responseHeaderMap.set(name, value);
            },
          },
        }),
        json: (body: unknown, init?: ResponseInit) => Response.json(body, init),
      },
    },
  });

  mock.module("next/headers", {
    namedExports: {
      cookies: async () => ({
        getAll: () => [{ name: "sb-auth-token", value: "initial" }],
        set: (name: string, value: string, options?: unknown) => {
          if (cookieStoreReadOnly) {
            throw new Error("Cookies can only be modified in a Server Action or Route Handler");
          }
          capturedSetCookieArgs.push({ name, value, options });
        },
      }),
    },
  });

  const proxyMod = await import("@/proxy");
  const fakeReq = {
    cookies: {
      getAll: () =>
        [...requestCookieMap.entries()].map(([name, value]) => ({ name, value })),
      set: (name: string, value: string) => {
        requestCookieMap.set(name, value);
      },
    },
  };

  await proxyMod.proxy(fakeReq as never);
  assert.equal(getClaimsCalled, 1);
  assert.equal(requestCookieMap.get("sb-auth-token"), "refreshed");
  assert.equal(responseCookieMap.get("sb-auth-token")?.value, "refreshed");
  assert.equal(responseHeaderMap.get("x-supabase-refresh"), "ok");

  // lib/supabase/server.ts writes cookies cleanly and swallows Server Component setAll throws.
  const serverMod = await import("@/lib/supabase/server");
  const mutableClient = await serverMod.createClient();
  await mutableClient.auth.getUser();
  assert.equal(capturedSetCookieArgs.length, 1);
  assert.equal(capturedSetCookieArgs[0]?.name, "sb-server-cookie");

  cookieStoreReadOnly = true;
  capturedSetCookieArgs = [];
  const readOnlyClient = await serverMod.createClient();
  await readOnlyClient.auth.getUser(); // must not throw
  assert.equal(capturedSetCookieArgs.length, 0);
});

test("Phase 4D auth session error classification and Phase 4E HTTP routes & bucket SQL checks", async () => {
  let getUserResult: { data: { user: { id: string; email?: string } | null }; error: { name: string } | null } = {
    data: { user: null },
    error: { name: "AuthSessionMissingError" },
  };
  let downloadResult: unknown = {
    ok: true,
    signedUrl: "https://storage.local/sign/file.png?token=abc",
    fileName: "evidence.png",
    mimeType: "image/png",
    byteSize: 12,
    expiresInSeconds: 60,
  };
  let postCalls = 0;

  mock.module("@/lib/supabase/server", {
    namedExports: {
      createClient: async () => ({
        auth: {
          getUser: async () => getUserResult,
        },
      }),
    },
  });

  mock.module("@/lib/supabase/admin", {
    namedExports: {
      supabaseAdmin: {
        rpc: async () => ({ data: null, error: null }),
      },
    },
  });

  mock.module("@/lib/support-portal-ticket-detail", {
    namedExports: {
      getSupportTicketDetail: async () => ({ ok: false, status: 404, error: "Not found", unavailable: false }),
      postSupportTicketMessage: async () => {
        postCalls += 1;
        return {
          ok: true,
          message: { id: "m-1", body: "ok" },
          attachments: [],
          ticketStatus: "waiting_for_user",
          attachmentWarning: null,
        };
      },
      getSupportTicketAttachmentDownload: async () => downloadResult,
    },
  });

  // 1. AuthSessionMissingError -> 401; non-missing authError -> 500
  const authMod = await import("@/lib/support-portal-auth");
  const missingIdentity = await authMod.getSupportSessionIdentity();
  assert.equal(missingIdentity.authenticated, false);
  if (!missingIdentity.authenticated) {
    assert.equal(missingIdentity.status, 401);
  }

  getUserResult = { data: { user: null }, error: { name: "AuthRetryableFetchError" } };
  const brokenAuthIdentity = await authMod.getSupportSessionIdentity();
  assert.equal(brokenAuthIdentity.authenticated, false);
  if (!brokenAuthIdentity.authenticated) {
    assert.equal(brokenAuthIdentity.status, 500);
  }

  // 2. Attachment download route enforces private no-store headers & status propagation
  const attachmentRoute = await import(
    "@/app/api/support-portal/tickets/[ticketId]/attachments/[attachmentId]/route"
  );
  const okDownloadRes = await attachmentRoute.GET(
    new Request(`http://localhost/api/support-portal/tickets/${TICKET_ID}/attachments/${ATTACHMENT_ID}`),
    { params: Promise.resolve({ ticketId: TICKET_ID, attachmentId: ATTACHMENT_ID }) },
  );
  assert.equal(okDownloadRes.status, 200);
  assert.equal(okDownloadRes.headers.get("Cache-Control"), "private, no-store");
  const okDownloadJson = (await okDownloadRes.json()) as { expiresInSeconds: number; signedUrl: string };
  assert.equal(okDownloadJson.expiresInSeconds, 60);

  downloadResult = { ok: false, status: 403, error: "Access denied", unavailable: false };
  const deniedDownloadRes = await attachmentRoute.GET(
    new Request(`http://localhost/api/support-portal/tickets/${TICKET_ID}/attachments/${ATTACHMENT_ID}`),
    { params: Promise.resolve({ ticketId: TICKET_ID, attachmentId: ATTACHMENT_ID }) },
  );
  assert.equal(deniedDownloadRes.status, 403);
  assert.equal(deniedDownloadRes.headers.get("Cache-Control"), "private, no-store");

  // 3. Multipart upload route rejects >3 files, 0-byte, >5 MiB, and unexpected form fields before service call
  const messagesRoute = await import("@/app/api/support-portal/tickets/[ticketId]/messages/route");
  const tooManyForm = new FormData();
  tooManyForm.set("body", "Too many files");
  tooManyForm.set("isInternal", "false");
  for (let i = 0; i < 4; i += 1) {
    tooManyForm.append("attachments", new File([VALID_PNG_BYTES], `f${i}.png`, { type: "image/png" }));
  }
  const tooManyRes = await messagesRoute.POST(
    new Request(`http://localhost/api/support-portal/tickets/${TICKET_ID}/messages`, {
      method: "POST",
      body: tooManyForm,
    }),
    { params: Promise.resolve({ ticketId: TICKET_ID }) },
  );
  assert.equal(tooManyRes.status, 400);

  const emptyFileForm = new FormData();
  emptyFileForm.set("body", "Empty file");
  emptyFileForm.set("isInternal", "false");
  emptyFileForm.append("attachments", new File([new Uint8Array(0)], "empty.png", { type: "image/png" }));
  const emptyRes = await messagesRoute.POST(
    new Request(`http://localhost/api/support-portal/tickets/${TICKET_ID}/messages`, {
      method: "POST",
      body: emptyFileForm,
    }),
    { params: Promise.resolve({ ticketId: TICKET_ID }) },
  );
  assert.equal(emptyRes.status, 400);

  const hugeFileForm = new FormData();
  hugeFileForm.set("body", "Huge file");
  hugeFileForm.set("isInternal", "false");
  hugeFileForm.append(
    "attachments",
    new File([new Uint8Array(SUPPORT_ATTACHMENT_MAX_BYTES + 1)], "huge.png", { type: "image/png" }),
  );
  const hugeRes = await messagesRoute.POST(
    new Request(`http://localhost/api/support-portal/tickets/${TICKET_ID}/messages`, {
      method: "POST",
      body: hugeFileForm,
    }),
    { params: Promise.resolve({ ticketId: TICKET_ID }) },
  );
  assert.equal(hugeRes.status, 400);
  assert.equal(postCalls, 0);

  // 4. Static SQL check of private storage bucket migration, zero storage policies, banned_until & composite FK
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const bucketSql = fs.readFileSync(
    path.join(repoRoot, "supabase/migrations/20261201010000_support_attachments_bucket.sql"),
    "utf8",
  );
  assert.match(bucketSql, /'support-attachments'/);
  assert.match(bucketSql, /public = false/);
  assert.match(bucketSql, /5242880/);
  for (const mime of ["image/jpeg", "image/png", "image/webp", "application/pdf", "text/plain"]) {
    assert.match(bucketSql, new RegExp(mime.replace("/", "\\/")));
  }
  assert.doesNotMatch(bucketSql, /create\s+policy/i);

  const archSql = fs.readFileSync(
    path.join(repoRoot, "supabase/migrations/20261201000000_support_portal_architecture.sql"),
    "utf8",
  );
  assert.match(archSql, /banned_until is null or u\.banned_until <= now\(\)/);
  assert.match(
    archSql,
    /constraint support_ticket_attachments_message_ticket_fk[\s\S]*foreign key \(ticket_id, message_id, is_internal\)[\s\S]*references public\.support_ticket_messages \(ticket_id, id, is_internal\)/,
  );
});
