import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

const headers = { "Cache-Control": "private, no-store" };
export async function GET() {
  const auth = await requireAdminPermission("exam.manage");
  if (!auth.authorized) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  const [groups, exams, subjects, topics] = await Promise.all([
    supabaseAdmin.from("exam_groups").select("id,slug,name,description,display_order,is_active").order("display_order"),
    supabaseAdmin.from("exams").select("id,exam_group_id,parent_exam_id,name,slug,description,display_order,is_active").order("display_order"),
    supabaseAdmin.from("exam_subjects").select("id,exam_id,name,slug,description,display_order,is_active").order("display_order"),
    supabaseAdmin.from("exam_topics").select("id,exam_id,subject_id,name,slug,description,display_order,is_active").order("display_order"),
  ]);
  const error = groups.error || exams.error || subjects.error || topics.error;
  if (error) { console.error("Admin exam catalogue query failed.", error); return NextResponse.json({ error: "Unable to load exam catalogue." }, { status: 500, headers }); }
  return NextResponse.json({ groups: groups.data ?? [], exams: exams.data ?? [], subjects: subjects.data ?? [], topics: topics.data ?? [] }, { headers });
}
