import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

const headers = { "Cache-Control": "private, no-store" };
const roles = ["super_admin", "admin", "moderator"] as const;

export async function GET() {
  const authorization = await requireAdminPermission("admins.manage");
  if (!authorization.authorized) {
    return NextResponse.json({ error: authorization.error }, { status: authorization.status, headers });
  }

  const [{ data: assignments, error: rolesError }, { data: users, error: usersError }] = await Promise.all([
    supabaseAdmin.rpc("list_admin_roles", { p_actor_id: authorization.userId }),
    supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 }),
  ]);

  if (rolesError || usersError) {
    console.error("Failed to load admin management data.", { rolesError, usersError });
    return NextResponse.json({ error: "Unable to load admin management data." }, { status: 500, headers });
  }

  const userSummaries = (users?.users ?? []).map((user) => ({
    id: user.id,
    email: user.email ?? null,
    created_at: user.created_at,
    last_sign_in_at: user.last_sign_in_at ?? null,
    full_name:
      typeof user.user_metadata?.full_name === "string"
        ? user.user_metadata.full_name
        : typeof user.user_metadata?.name === "string"
          ? user.user_metadata.name
          : null,
  }));

  return NextResponse.json(
    { assignments: assignments ?? [], users: userSummaries, usersPageLimited: (users?.users?.length ?? 0) >= 200 },
    { headers },
  );
}

export async function POST(request: Request) {
  const authorization = await requireAdminPermission("admins.manage");
  if (!authorization.authorized) {
    return NextResponse.json({ error: authorization.error }, { status: authorization.status, headers });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400, headers });
  }

  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    !("userId" in body) ||
    !("role" in body) ||
    !("isActive" in body)
  ) {
    return NextResponse.json({ error: "Provide a user, role and active status." }, { status: 400, headers });
  }

  const input = body as { userId: unknown; role: unknown; isActive: unknown };
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (
    typeof input.userId !== "string" ||
    !uuidPattern.test(input.userId) ||
    typeof input.role !== "string" ||
    !roles.includes(input.role as (typeof roles)[number]) ||
    typeof input.isActive !== "boolean"
  ) {
    return NextResponse.json({ error: "The admin role assignment is invalid." }, { status: 400, headers });
  }

  const { data, error } = await supabaseAdmin.rpc("set_admin_role", {
    p_actor_id: authorization.userId,
    p_target_user_id: input.userId,
    p_role: input.role,
    p_is_active: input.isActive,
  });

  if (error || data !== true) {
    console.error("Failed to update admin role.", error);
    const message = error?.message?.includes("At least one active super admin")
      ? "At least one active Super Admin must remain."
      : error?.message?.includes("Target user does not exist")
        ? "The selected account no longer exists."
        : "Unable to update this admin role.";
    return NextResponse.json({ error: message }, { status: 400, headers });
  }

  return NextResponse.json({ success: true }, { headers });
}
