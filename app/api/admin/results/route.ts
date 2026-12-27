import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
const headers = { "Cache-Control": "private, no-store" };
export async function GET() {
  const auth = await requireAdminPermission("results.view");
  if (!auth.authorized) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  const { data: attempts, error } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id,user_id,test_id,score,correct_count,wrong_count,unanswered_count,accuracy,time_taken_seconds,started_at,submitted_at,created_at,status",
    )
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) {
    console.error("Results analytics query failed.", error);
    return NextResponse.json(
      { error: "Unable to load results analytics." },
      { status: 500, headers },
    );
  }
  const attemptRows = attempts ?? [];
  const testIds = [...new Set(attemptRows.map((x) => x.test_id).filter(Boolean))];
  const userIds = [...new Set(attemptRows.map((x) => x.user_id).filter(Boolean))];
  const [{ data: tests, error: testError }, { data: profiles, error: profileError }] =
    await Promise.all([
      testIds.length
        ? supabaseAdmin.from("tests").select("id,title").in("id", testIds)
        : Promise.resolve({ data: [], error: null }),
      userIds.length
        ? supabaseAdmin
            .from("profiles")
            .select("id,full_name,username")
            .in("id", userIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
  if (testError || profileError) { console.error("Results analytics query failed.", testError || profileError); return NextResponse.json({ error: "Unable to load results analytics." }, { status: 500, headers }); }
  const testById = new Map((tests ?? []).map((x) => [x.id, x.title]));
  const profileById = new Map((profiles ?? []).map((x) => [x.id, x]));
  const rows = attemptRows.map((x) => ({
    ...x,
    test_title: testById.get(x.test_id) ?? "Test unavailable",
    student_name:
      profileById.get(x.user_id)?.full_name ??
      profileById.get(x.user_id)?.username ??
      "Student",
  }));
  const completedRows = rows.filter((x) => x.status === "completed");
  const validAccuracies = completedRows.flatMap((x) => {
    if (x.accuracy === null || x.accuracy === undefined || x.accuracy === "") return [];
    const value = Number(x.accuracy);
    return Number.isFinite(value) && value >= 0 && value <= 100 ? [value] : [];
  });
  const validScores = completedRows.flatMap((x) => {
    if (x.score === null || x.score === undefined || x.score === "") return [];
    const value = Number(x.score);
    return Number.isFinite(value) ? [value] : [];
  });
  const averageAccuracy = validAccuracies.length
    ? Math.round(
        (validAccuracies.reduce((sum, value) => sum + value, 0) /
          validAccuracies.length) *
          10,
      ) / 10
    : null;
  const averageScore = validScores.length
    ? Math.round(
        (validScores.reduce((sum, value) => sum + value, 0) /
          validScores.length) *
          100,
      ) / 100
    : null;
  return NextResponse.json(
    {
      attempts: rows,
      summary: {
        attempts: rows.length,
        completedAttempts: completedRows.length,
        averageAccuracy,
        averageScore,
      },
      limited: rows.length === 300,
    },
    { headers },
  );
}
