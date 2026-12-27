import { NextResponse } from "next/server";
import {
  normalizeExamCategories,
  type ExamCategoryRecord,
} from "@/lib/exam-sections";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const revalidate = 300;

type CatalogCategory = {
  code: string;
  name: string;
  description: string | null;
  display_order: number;
};

type ExamNode = {
  id: number;
  parent_exam_id: number | null;
  slug: string;
  name: string;
  description: string | null;
  display_order: number;
  categories: CatalogCategory[];
  children: ExamNode[];
};

export async function GET() {
  const [groupsResult, examsResult, categoriesResult] = await Promise.all([
    supabaseAdmin
      .from("exam_groups")
      .select("id, slug, name, description, display_order")
      .eq("is_active", true)
      .order("display_order", { ascending: true }),
    supabaseAdmin
      .from("exams")
      .select(
        "id, exam_group_id, parent_exam_id, slug, name, description, display_order",
      )
      .eq("is_active", true)
      .order("display_order", { ascending: true }),
    supabaseAdmin
      .from("exam_test_categories")
      .select("exam_id, code, name, description, display_order")
      .order("display_order", { ascending: true }),
  ]);
  const { data: groups, error: groupsError } = groupsResult;

  if (groupsError) {
    console.error("Failed to load public exam groups:", groupsError);
    return NextResponse.json(
      { error: "The exam catalogue could not be loaded." },
      { status: 500 },
    );
  }

  const { data: exams, error: examsError } = examsResult;

  if (examsError) {
    console.error("Failed to load public exams:", examsError);
    return NextResponse.json(
      { error: "The exam catalogue could not be loaded." },
      { status: 500 },
    );
  }

  const activeExamIds = new Set((exams ?? []).map((exam) => exam.id));
  const { data: rawCategories, error: categoriesError } = categoriesResult;
  const examCategories =
    activeExamIds.size > 0
      ? (rawCategories ?? []).filter((category) =>
          activeExamIds.has(category.exam_id),
        )
      : [];

  if (categoriesError) {
    console.error("Failed to load public exam categories:", categoriesError);
    return NextResponse.json(
      { error: "The exam catalogue could not be loaded." },
      { status: 500 },
    );
  }

  const categoriesByExam = new Map<number, CatalogCategory[]>();
  for (const category of examCategories ?? []) {
    const categories = categoriesByExam.get(category.exam_id) ?? [];
    categories.push({
      code: category.code,
      name: category.name,
      description: category.description,
      display_order: category.display_order,
    });
    categoriesByExam.set(category.exam_id, categories);
  }

  for (const exam of exams ?? []) {
    const existingCategories: ExamCategoryRecord[] =
      categoriesByExam.get(exam.id) ?? [];
    categoriesByExam.set(exam.id, normalizeExamCategories(existingCategories));
  }

  const nodes = new Map<number, ExamNode>();
  for (const exam of exams ?? []) {
    nodes.set(exam.id, {
      id: exam.id,
      parent_exam_id: exam.parent_exam_id,
      slug: exam.slug,
      name: exam.name,
      description: exam.description,
      display_order: exam.display_order,
      categories: categoriesByExam.get(exam.id) ?? [],
      children: [],
    });
  }

  const examsByGroup = new Map<number, ExamNode[]>();
  for (const exam of exams ?? []) {
    const node = nodes.get(exam.id);
    if (!node) continue;

    if (exam.parent_exam_id !== null) {
      const parent = nodes.get(exam.parent_exam_id);
      if (parent) {
        parent.children.push(node);
        continue;
      }
    }

    const groupExams = examsByGroup.get(exam.exam_group_id) ?? [];
    groupExams.push(node);
    examsByGroup.set(exam.exam_group_id, groupExams);
  }

  const response = NextResponse.json({
    groups: (groups ?? []).map((group) => ({
      ...group,
      exams: (examsByGroup.get(group.id) ?? []).sort(
        (left, right) => left.display_order - right.display_order,
      ),
    })),
  });
  response.headers.set(
    "Cache-Control",
    "public, max-age=0, s-maxage=60, must-revalidate",
  );
  return response;
}
