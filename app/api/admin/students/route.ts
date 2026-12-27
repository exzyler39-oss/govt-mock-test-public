import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const authorization = await requireAdminPermission("students.view");
  if (!authorization.authorized) {
    return NextResponse.json({ error: authorization.error }, { status: authorization.status, headers });
  }

  const url = new URL(request.url);
  const search = (url.searchParams.get("search") ?? "").trim().toLowerCase();
  if (search.length > 100) {
    return NextResponse.json({ error: "Search text is too long." }, { status: 400, headers });
  }

  const [{ data: profiles, error: profilesError }, { data: authUsers, error: authError }] = await Promise.all([
    supabaseAdmin
      .from("profiles")
      .select("id, full_name, username, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(200),
    supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 }),
  ]);

  if (profilesError || authError) {
    console.error("Failed to load student directory.", { profilesError, authError });
    return NextResponse.json({ error: "Unable to load student accounts." }, { status: 500, headers });
  }

  const authById = new Map((authUsers?.users ?? []).map((user) => [user.id, user]));
  const students = (profiles ?? []).map((profile) => {
    const authUser = authById.get(profile.id);
    return {
      id: profile.id,
      full_name: profile.full_name,
      username: profile.username,
      email: authUser?.email ?? null,
      created_at: profile.created_at,
      last_sign_in_at: authUser?.last_sign_in_at ?? null,
      is_banned: Boolean(authUser?.banned_until && Date.parse(authUser.banned_until) > Date.now()),
    };
  }).filter((student) => {
    if (!search) return true;
    return [student.full_name ?? "", student.username ?? "", student.email ?? "", student.id]
      .some((value) => value.toLowerCase().includes(search));
  });

  return NextResponse.json(
    { students, isLimited: (profiles?.length ?? 0) >= 200 || (authUsers?.users?.length ?? 0) >= 200 },
    { headers },
  );
}

export async function POST(request: Request) {
  const authorization = await requireAdminPermission("students.manage");
  if (!authorization.authorized) {
    return NextResponse.json({ error: authorization.error }, { status: authorization.status, headers });
  }

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400, headers }); }

  if (!body || typeof body !== "object" || !("userId" in body) || typeof body.userId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.userId) ||
      !("action" in body) || !["ban", "unban"].includes(String(body.action)) ||
      (body.action === "ban" && (!("duration" in body) || !["24h", "7d", "30d"].includes(String((body as Record<string, unknown>).duration))))) {
    return NextResponse.json({ error: "A valid account action, user ID and ban duration are required." }, { status: 400, headers });
  }

  const targetUserId = body.userId;
  const action = body.action as "ban" | "unban";
  if (targetUserId === authorization.userId) {
    return NextResponse.json({ error: "You cannot change your own account status here." }, { status: 400, headers });
  }

  const { data: targetAdmin, error: targetAdminError } = await supabaseAdmin
    .from("admin_roles").select("user_id").eq("user_id", targetUserId).maybeSingle();
  if (targetAdminError) {
    console.error("Unable to verify target account role.", targetAdminError);
    return NextResponse.json({ error: "Unable to verify this account." }, { status: 500, headers });
  }
  if (targetAdmin) {
    return NextResponse.json({ error: "Admin and moderator accounts cannot be changed from student management." }, { status: 403, headers });
  }

  const banDuration = action === "unban" ? "none" : ({
    "24h": "24h", "7d": "168h", "30d": "720h",
  } as const)[String((body as Record<string, unknown>).duration) as "24h" | "7d" | "30d"];

  const { error: intentAuditError } = await supabaseAdmin.from("admin_audit_logs").insert({
    admin_user_id: authorization.userId,
    action: action === "ban" ? "student.ban_requested" : "student.unban_requested",
    target_type: "student",
    target_id: targetUserId,
    metadata: { duration: action === "ban" ? (body as Record<string, unknown>).duration : null },
  });
  if (intentAuditError) {
    console.error("Student account action could not be audit-logged.", intentAuditError);
    return NextResponse.json({ error: "Audit logging is unavailable; no account change was made." }, { status: 500, headers });
  }

  const { data: updatedUser, error: updateError } = await supabaseAdmin.auth.admin.updateUserById(
    targetUserId,
    { ban_duration: banDuration },
  );
  if (updateError || !updatedUser.user) {
    console.error("Student account status update failed.", updateError);
    await supabaseAdmin.from("admin_audit_logs").insert({
      admin_user_id: authorization.userId,
      action: "student.account_action_failed",
      target_type: "student",
      target_id: targetUserId,
      metadata: { requested_action: action, reason: "auth_admin_update_failed" },
    });
    return NextResponse.json({ error: "Unable to update this student account. The failed attempt was recorded." }, { status: 400, headers });
  }

  const { error: completionAuditError } = await supabaseAdmin.from("admin_audit_logs").insert({
    admin_user_id: authorization.userId,
    action: action === "ban" ? "student.banned" : "student.unbanned",
    target_type: "student",
    target_id: targetUserId,
    metadata: { duration: action === "ban" ? (body as Record<string, unknown>).duration : null },
  });
  if (completionAuditError) {
    console.error("Student account changed but completion audit write failed.", completionAuditError);
    return NextResponse.json({ error: "Account status changed. The request is recorded, but completion logging failed; please contact a super admin." }, { status: 500, headers });
  }

  return NextResponse.json({
    user: {
      id: updatedUser.user.id,
      banned_until: updatedUser.user.banned_until ?? null,
      is_banned: Boolean(updatedUser.user.banned_until && Date.parse(updatedUser.user.banned_until) > Date.now()),
    },
  }, { headers });
}
