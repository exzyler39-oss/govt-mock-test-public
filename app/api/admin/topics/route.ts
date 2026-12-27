import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

const headers = { "Cache-Control": "private, no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export async function GET(request: Request) {
  const auth = await requireAdminPermission("questions.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  const examIdParam = new URL(request.url).searchParams.get("examId");
  const filterExamId =
    examIdParam && /^\d+$/.test(examIdParam) ? Number(examIdParam) : null;

  let subjectsQuery = supabaseAdmin
    .from("exam_subjects")
    .select("*")
    .order("display_order", { ascending: true })
    .order("id", { ascending: true });
  let topicsQuery = supabaseAdmin
    .from("exam_topics")
    .select("*")
    .order("display_order", { ascending: true })
    .order("id", { ascending: true });

  if (filterExamId !== null) {
    subjectsQuery = subjectsQuery.eq("exam_id", filterExamId);
    topicsQuery = topicsQuery.eq("exam_id", filterExamId);
  }

  const [examsRes, subjectsRes, topicsRes] = await Promise.all([
    supabaseAdmin
      .from("exams")
      .select("id, name, slug, is_active")
      .order("display_order", { ascending: true }),
    subjectsQuery,
    topicsQuery,
  ]);

  if (examsRes.error || subjectsRes.error || topicsRes.error) {
    return NextResponse.json(
      { error: "Unable to load subjects and topics." },
      { status: 500, headers },
    );
  }

  return NextResponse.json(
    {
      exams: examsRes.data ?? [],
      subjects: subjectsRes.data ?? [],
      topics: topicsRes.data ?? [],
    },
    { headers },
  );
}

export async function POST(request: Request) {
  const auth = await requireAdminPermission("questions.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400, headers });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400, headers });
  }

  const entity = body.entity === "subject" ? "subject" : "topic";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description =
    typeof body.description === "string" && body.description.trim()
      ? body.description.trim()
      : null;
  const slug = toSlug(typeof body.slug === "string" && body.slug.trim() ? body.slug : name);
  const examId = Number(body.exam_id ?? body.examId);

  if (!name || !slug || !Number.isSafeInteger(examId) || examId <= 0) {
    return NextResponse.json(
      { error: "Exam, name, and valid slug are required." },
      { status: 400, headers },
    );
  }

  if (entity === "subject") {
    const { data, error } = await supabaseAdmin
      .from("exam_subjects")
      .insert({
        exam_id: examId,
        name,
        slug,
        description,
        is_active: true,
      })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json(
        { error: "Unable to create subject (check for duplicate slug)." },
        { status: 409, headers },
      );
    }
    return NextResponse.json({ subject: data }, { status: 201, headers });
  }

  const subjectId = Number(body.subject_id ?? body.subjectId);
  if (!Number.isSafeInteger(subjectId) || subjectId <= 0) {
    return NextResponse.json(
      { error: "Subject is required for a topic." },
      { status: 400, headers },
    );
  }

  const { data, error } = await supabaseAdmin
    .from("exam_topics")
    .insert({
      exam_id: examId,
      subject_id: subjectId,
      name,
      slug,
      description,
      is_active: true,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json(
      { error: "Unable to create topic (check for duplicate slug)." },
      { status: 409, headers },
    );
  }
  return NextResponse.json({ topic: data }, { status: 201, headers });
}
