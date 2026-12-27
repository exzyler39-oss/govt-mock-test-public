import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { getAdminReferralsDashboardData } from "@/lib/referrals/admin-service";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const auth = await requireAdminPermission("referrals.view");
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: responseHeaders },
    );
  }

  const url = new URL(request.url);
  const search = (url.searchParams.get("search") ?? "").trim();
  if (search.length > 100) {
    return NextResponse.json(
      { error: "Search query is too long." },
      { status: 400, headers: responseHeaders },
    );
  }

  const [dashboard, settingsPermRes, managePermRes, paymentManagePermRes] =
    await Promise.all([
      getAdminReferralsDashboardData(search),
      supabaseAdmin.rpc("has_admin_permission", {
        p_user_id: auth.userId,
        p_permission: "settings.manage",
      }),
      supabaseAdmin.rpc("has_admin_permission", {
        p_user_id: auth.userId,
        p_permission: "referrals.manage",
      }),
      supabaseAdmin.rpc("has_admin_permission", {
        p_user_id: auth.userId,
        p_permission: "payments.manage",
      }),
    ]);

  return NextResponse.json(
    {
      ...dashboard,
      permissions: {
        canManageReferrals: managePermRes.data === true,
        canManageSettings: settingsPermRes.data === true,
        canManagePayments: paymentManagePermRes.data === true,
      },
    },
    { status: 200, headers: responseHeaders },
  );
}
