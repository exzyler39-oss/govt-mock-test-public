import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET() {
  const authorization = await requireAdminPermission("dashboard.view");
  if (!authorization.authorized) {
    return NextResponse.json(
      { error: authorization.error },
      { status: authorization.status, headers: responseHeaders },
    );
  }

  const [
    students,
    exams,
    tests,
    questions,
    completedAttempts,
    abandonedAttempts,
    paidOrderTotal,
    activeSubscriptions,
    openTickets,
    privateMetrics,
  ] = await Promise.all([
    supabaseAdmin.from("profiles").select("id", { count: "exact", head: true }),
    supabaseAdmin.from("exams").select("id", { count: "exact", head: true }),
    supabaseAdmin.from("tests").select("id", { count: "exact", head: true }),
    supabaseAdmin.from("questions").select("id", { count: "exact", head: true }),
    supabaseAdmin.from("test_attempts").select("id", { count: "exact", head: true }).eq("status", "completed"),
    supabaseAdmin.from("test_attempts").select("id", { count: "exact", head: true }).eq("status", "abandoned"),
    supabaseAdmin.rpc("get_admin_paid_order_total"),
    supabaseAdmin.from("subscriptions").select("id", { count: "exact", head: true }).eq("status", "active"),
    supabaseAdmin.from("support_tickets").select("id", { count: "exact", head: true }).in("status", ["open", "in_progress"]),
    supabaseAdmin.rpc("get_admin_dashboard_private_metrics", { p_user_id: authorization.userId }),
  ]);

  const errors = [
    students.error, exams.error, tests.error, questions.error,
    completedAttempts.error, abandonedAttempts.error,
    paidOrderTotal.error, activeSubscriptions.error, openTickets.error,
    privateMetrics.error,
  ].filter(Boolean);

  if (errors.length) {
    console.error("Admin overview query failed.", errors);
    return NextResponse.json(
      { error: "Unable to load the admin overview." },
      { status: 500, headers: responseHeaders },
    );
  }

  const isModerator = privateMetrics.data?.role === "moderator";
  const revenue = Number(paidOrderTotal.data ?? 0);

  return NextResponse.json(
    {
      role: privateMetrics.data?.role ?? "staff",
      metrics: {
        students: students.count ?? 0,
        exams: exams.count ?? 0,
        tests: tests.count ?? 0,
        questions: questions.count ?? 0,
        attempts: completedAttempts.count ?? 0,
        completedAttempts: completedAttempts.count ?? 0,
        abandonedAttempts: abandonedAttempts.count ?? 0,
        revenue: isModerator ? 0 : revenue,
        activeSubscriptions: isModerator ? 0 : activeSubscriptions.count ?? 0,
        openTickets: openTickets.count ?? 0,
        descriptiveSubmissions: Number(privateMetrics.data?.descriptiveSubmissions ?? 0),
      },
      revenueIsLimited: false,
    },
    { headers: responseHeaders },
  );
}
