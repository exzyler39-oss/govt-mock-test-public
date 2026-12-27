import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function GET() {
  const authorization = await requireAdminPermission("audit.view");
  if (!authorization.authorized) {
    return NextResponse.json(
      { error: authorization.error },
      { status: authorization.status, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const { data, error } = await supabaseAdmin.rpc("list_admin_audit_logs", {
    p_actor_id: authorization.userId,
    p_limit: 100,
  });

  if (error) {
    console.error("Failed to load admin audit logs.", error);
    return NextResponse.json(
      { error: "Unable to load audit history." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  return NextResponse.json(
    { logs: data ?? [] },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
