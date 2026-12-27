import { NextResponse } from "next/server";
import { isExamSlug } from "@/lib/exams";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

const blueprintFields =
  "id, exam_id, variant_code, variant_name, stage_code, stage_name, paper_code, paper_name, session_code, session_name, duration_minutes, total_questions, total_marks, correct_marks, negative_marks, timing_mode, is_skill_test, display_order, notes, metadata";

const sectionFields =
  "id, blueprint_id, section_code, section_name, question_count, total_marks, duration_minutes, correct_marks, negative_marks, display_order, metadata";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ examSlug: string }> },
) {
  const { examSlug } = await params;
  if (!isExamSlug(examSlug)) {
    return NextResponse.json({ error: "Exam not found." }, { status: 404 });
  }

  const { data: exam, error: examError } = await supabaseAdmin
    .from("exams")
    .select("id")
    .eq("slug", examSlug)
    .eq("is_active", true)
    .maybeSingle();
  if (examError) {
    console.error("Failed to resolve exam blueprints:", examError);
    return NextResponse.json(
      { error: "Unable to load exam papers." },
      { status: 500 },
    );
  }
  if (!exam) {
    return NextResponse.json({ error: "Exam not found." }, { status: 404 });
  }

  const supabase = await createClient();
  const { data: blueprints, error: blueprintError } = await supabase
    .from("exam_blueprints")
    .select(blueprintFields)
    .eq("exam_id", exam.id)
    .order("display_order", { ascending: true })
    .order("id", { ascending: true });
  if (blueprintError) {
    console.error("Failed to load public exam blueprints:", blueprintError);
    return NextResponse.json(
      { error: "Unable to load exam papers." },
      { status: 500 },
    );
  }

  const rows = blueprints ?? [];
  const { data: sections, error: sectionError } = rows.length
    ? await supabase
        .from("exam_blueprint_sections")
        .select(sectionFields)
        .in("blueprint_id", rows.map((blueprint) => blueprint.id))
        .order("display_order", { ascending: true })
        .order("id", { ascending: true })
    : { data: [], error: null };
  if (sectionError) {
    console.error("Failed to load public exam blueprint sections:", sectionError);
    return NextResponse.json(
      { error: "Unable to load exam paper sections." },
      { status: 500 },
    );
  }

  const sectionsByBlueprint = new Map<string, typeof sections>();
  for (const section of sections ?? []) {
    const key = String(section.blueprint_id);
    const existing = sectionsByBlueprint.get(key) ?? [];
    existing.push(section);
    sectionsByBlueprint.set(key, existing);
  }

  return NextResponse.json({
    blueprints: rows.map((blueprint) => ({
      ...blueprint,
      sections: sectionsByBlueprint.get(String(blueprint.id)) ?? [],
    })),
  });
}