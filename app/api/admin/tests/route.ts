import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { emitTestPublishedNotifications } from "@/lib/notifications";
import { invalidatePublicCatalogAndTestCaches } from "@/lib/public-tests-cache";
import { supabaseAdmin } from "@/lib/supabase/admin";

const headers = { "Cache-Control": "private, no-store" };

type SectionInput = {
  name: string;
  question_count: number;
  duration_minutes: number | null;
  marks_per_question: number;
  negative_marks: number;
  qualifying_only: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toSlugSegment(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function normalizeSections(
  raw: unknown,
  fallbackMarks: number,
  fallbackNegative: number,
  fallbackTotalQuestions: number,
): SectionInput[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [
      {
        name: "Section I",
        question_count: fallbackTotalQuestions,
        duration_minutes: null,
        marks_per_question: fallbackMarks,
        negative_marks: fallbackNegative,
        qualifying_only: false,
      },
    ];
  }

  return raw
    .map((entry, idx) => {
      if (!isRecord(entry)) return null;
      const name =
        typeof entry.name === "string" && entry.name.trim()
          ? entry.name.trim()
          : `Section ${idx + 1}`;
      const questionCount = Math.max(
        1,
        Math.round(Number(entry.question_count ?? fallbackTotalQuestions) || 1),
      );
      const rawDuration = entry.duration_minutes;
      const rawDurationSeconds = entry.duration_seconds;
      const durationMinutes =
        rawDuration !== null &&
        rawDuration !== undefined &&
        rawDuration !== "" &&
        Number(rawDuration) > 0
          ? Math.round(Number(rawDuration))
          : rawDurationSeconds !== null &&
              rawDurationSeconds !== undefined &&
              rawDurationSeconds !== "" &&
              Number(rawDurationSeconds) > 0
            ? Math.max(1, Math.round(Number(rawDurationSeconds) / 60))
            : null;
      const marksPerQ = Number(entry.marks_per_question ?? fallbackMarks);
      const negativePerQ = Number(entry.negative_marks ?? fallbackNegative);
      return {
        name,
        question_count: questionCount,
        duration_minutes: durationMinutes,
        marks_per_question:
          Number.isFinite(marksPerQ) && marksPerQ > 0 ? marksPerQ : fallbackMarks,
        negative_marks:
          Number.isFinite(negativePerQ) && negativePerQ >= 0
            ? negativePerQ
            : fallbackNegative,
        qualifying_only: entry.qualifying_only === true,
      };
    })
    .filter((item): item is SectionInput => item !== null);
}

export async function GET(request: Request) {
  const auth = await requireAdminPermission("tests.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  const examIdParam = new URL(request.url).searchParams.get("examId");
  const filterExamId =
    examIdParam && /^\d+$/.test(examIdParam) ? Number(examIdParam) : null;

  let testsQuery = supabaseAdmin
    .from("tests")
    .select(
      "id,exam_id,title,slug,duration_minutes,total_questions,marks_per_question,negative_marks,is_published,access_type,stage_name,paper,session,total_marks,section_count,section_names,sections,timing_mode,section_order_sequential,allow_section_navigation,configuration_verified,content_category,exam_year,exam_shift,paper_label,display_order,difficulty_level,created_at",
    )
    .order("created_at", { ascending: false })
    .limit(300);

  if (filterExamId !== null) {
    testsQuery = testsQuery.eq("exam_id", filterExamId);
  }

  const [testsRes, examsRes, blueprintsRes, bpSectionsRes, categoriesRes, qCountsRes, attemptsRes] =
    await Promise.all([
      testsQuery,
      supabaseAdmin
        .from("exams")
        .select("id,name,slug,display_order,is_active")
        .order("display_order", { ascending: true })
        .order("name", { ascending: true }),
      supabaseAdmin
        .from("exam_blueprints")
        .select("*")
        .order("exam_id", { ascending: true })
        .order("display_order", { ascending: true }),
      supabaseAdmin
        .from("exam_blueprint_sections")
        .select("*")
        .order("display_order", { ascending: true }),
      supabaseAdmin
        .from("exam_test_categories")
        .select("exam_id,code,name,display_order")
        .order("display_order", { ascending: true }),
      supabaseAdmin.from("questions").select("test_id"),
      supabaseAdmin.from("test_attempts").select("test_id"),
    ]);

  if (testsRes.error || examsRes.error) {
    console.error("Admin test catalogue query failed.", testsRes.error || examsRes.error);
    return NextResponse.json({ error: "Unable to load tests." }, { status: 500, headers });
  }

  const sectionsByBp = new Map<string, Array<Record<string, unknown>>>();
  for (const s of bpSectionsRes.data ?? []) {
    const key = String(s.blueprint_id);
    const list = sectionsByBp.get(key) ?? [];
    list.push(s as Record<string, unknown>);
    sectionsByBp.set(key, list);
  }

  const blueprints = (blueprintsRes.data ?? []).map((bp) => ({
    ...bp,
    sections: sectionsByBp.get(String(bp.id)) ?? [],
  }));

  const questionCounts: Record<number, number> = {};
  for (const row of qCountsRes.data ?? []) {
    const tid = Number(row.test_id);
    questionCounts[tid] = (questionCounts[tid] ?? 0) + 1;
  }

  const attemptCounts: Record<number, number> = {};
  for (const row of attemptsRes.data ?? []) {
    const tid = Number(row.test_id);
    attemptCounts[tid] = (attemptCounts[tid] ?? 0) + 1;
  }

  return NextResponse.json(
    {
      tests: testsRes.data ?? [],
      exams: examsRes.data ?? [],
      blueprints,
      categories: categoriesRes.data ?? [],
      questionCounts,
      attemptCounts,
      limited: (testsRes.data?.length ?? 0) === 300,
    },
    { headers },
  );
}

export async function POST(request: Request) {
  const auth = await requireAdminPermission("tests.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400, headers });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ error: "Invalid test payload." }, { status: 400, headers });
  }

  const examId = Number(body.exam_id ?? body.examId);
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const contentCategory =
    typeof body.content_category === "string" && body.content_category.trim()
      ? body.content_category.trim()
      : "general_mock";
  const accessType = body.access_type === "premium" ? "premium" : "free";
  const difficultyLevel =
    body.difficulty_level === "easy" || body.difficulty_level === "hard"
      ? body.difficulty_level
      : "moderate";
  const timingMode = body.timing_mode === "sectional" ? "sectional" : "overall";
  const durationMinutes = Math.round(Number(body.duration_minutes ?? 60));
  const totalQuestions = Math.round(Number(body.total_questions ?? 100));
  const marksPerQuestion = Number(body.marks_per_question ?? 2);
  const negativeMarks = Number(body.negative_marks ?? 0.5);

  if (
    !Number.isSafeInteger(examId) ||
    examId <= 0 ||
    !title ||
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0 ||
    !Number.isFinite(totalQuestions) ||
    totalQuestions <= 0 ||
    !Number.isFinite(marksPerQuestion) ||
    marksPerQuestion <= 0 ||
    !Number.isFinite(negativeMarks) ||
    negativeMarks < 0
  ) {
    return NextResponse.json(
      {
        error:
          "Valid exam, title, positive duration, question count, positive marks, and non-negative negative marking are required.",
      },
      { status: 400, headers },
    );
  }

  const { data: examRow, error: examError } = await supabaseAdmin
    .from("exams")
    .select("id, slug, name")
    .eq("id", examId)
    .maybeSingle();

  if (examError || !examRow) {
    return NextResponse.json({ error: "Selected exam not found." }, { status: 404, headers });
  }

  // Ensure (exam_id, content_category) FK exists before insert
  await supabaseAdmin
    .from("exam_test_categories")
    .upsert(
      {
        exam_id: examId,
        code: contentCategory,
        name:
          contentCategory === "pyq"
            ? "PYQs"
            : contentCategory === "most_expected"
              ? "Most Expected"
              : contentCategory === "topic_wise"
                ? "Topic-wise Questions"
                : "General Mock Test",
        display_order:
          contentCategory === "general_mock"
            ? 1
            : contentCategory === "pyq"
              ? 2
              : contentCategory === "most_expected"
                ? 3
                : 4,
      },
      { onConflict: "exam_id,code" },
    );

  const sections = normalizeSections(
    body.sections,
    marksPerQuestion,
    negativeMarks,
    totalQuestions,
  );
  if (
    timingMode === "sectional" &&
    sections.some((s) => s.duration_minutes === null || s.duration_minutes <= 0)
  ) {
    return NextResponse.json(
      {
        error:
          "Sectional timing requires every section to specify a positive duration (minutes).",
      },
      { status: 400, headers },
    );
  }

  const computedTotalQuestions = sections.reduce(
    (sum, s) => sum + s.question_count,
    0,
  );
  const effectiveTotalQuestions =
    Array.isArray(body.sections) && body.sections.length > 0
      ? computedTotalQuestions
      : totalQuestions;
  const computedTotalMarks = Number(
    sections
      .filter((s) => !s.qualifying_only)
      .reduce((sum, s) => sum + s.question_count * s.marks_per_question, 0)
      .toFixed(2),
  );

  const rawSlugSuffix =
    typeof body.slug_suffix === "string" && body.slug_suffix.trim()
      ? toSlugSegment(body.slug_suffix)
      : toSlugSegment(title);
  const baseSlug = rawSlugSuffix.startsWith(`${examRow.slug}-`)
    ? rawSlugSuffix
    : `${examRow.slug}-${rawSlugSuffix || `mock-${Date.now()}`}`;

  const { data: slugTaken } = await supabaseAdmin
    .from("tests")
    .select("id")
    .eq("slug", baseSlug)
    .maybeSingle();
  const finalSlug = slugTaken
    ? `${baseSlug}-${String(Date.now()).slice(-4)}`
    : baseSlug;

  const { data: maxOrderRow } = await supabaseAdmin
    .from("tests")
    .select("display_order")
    .eq("exam_id", examId)
    .order("display_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  const insertPayload = {
    exam_id: examId,
    title,
    slug: finalSlug,
    duration_minutes: durationMinutes,
    total_questions: effectiveTotalQuestions,
    marks_per_question: marksPerQuestion,
    negative_marks: negativeMarks,
    unanswered_marks: 0,
    total_marks:
      computedTotalMarks > 0
        ? computedTotalMarks
        : Number((effectiveTotalQuestions * marksPerQuestion).toFixed(2)),
    is_published: body.is_published === true,
    access_type: accessType,
    stage_name:
      typeof body.stage_name === "string" && body.stage_name.trim()
        ? body.stage_name.trim()
        : null,
    paper:
      typeof body.paper === "string" && body.paper.trim()
        ? body.paper.trim()
        : null,
    session:
      typeof body.session === "string" && body.session.trim()
        ? body.session.trim()
        : null,
    section_count: sections.length,
    section_names: sections.map((s) => s.name),
    sections: sections.map((s, idx) => ({
      slug: toSlugSegment(s.name) || `section-${idx + 1}`,
      name: s.name,
      question_count: s.question_count,
      duration_minutes: s.duration_minutes,
      duration_seconds:
        s.duration_minutes !== null && s.duration_minutes > 0
          ? s.duration_minutes * 60
          : null,
      marks_per_question: s.marks_per_question,
      negative_marks: s.negative_marks,
      total_marks: Number((s.question_count * s.marks_per_question).toFixed(2)),
      qualifying_only: s.qualifying_only,
    })),
    timing_mode: timingMode,
    section_order_sequential: body.section_order_sequential === true,
    allow_section_navigation:
      body.section_order_sequential === true
        ? false
        : body.allow_section_navigation !== false,
    configuration_verified: true,
    content_category: contentCategory,
    difficulty_level: difficultyLevel,
    display_order: Number(maxOrderRow?.display_order ?? 0) + 1,
  };

  const { data: created, error: insertError } = await supabaseAdmin
    .from("tests")
    .insert(insertPayload)
    .select("*")
    .single();

  if (insertError || !created) {
    console.error("Failed to create admin test:", insertError);
    return NextResponse.json(
      { error: "Unable to create test paper." },
      { status: 500, headers },
    );
  }

  await supabaseAdmin.from("admin_audit_logs").insert({
    admin_user_id: auth.userId,
    action: "test.created",
    target_type: "test",
    metadata: { test_id: created.id, exam_id: examId, slug: created.slug },
  });

  await invalidatePublicCatalogAndTestCaches();

  return NextResponse.json({ test: created }, { status: 201, headers });
}

export async function PUT(request: Request) {
  const auth = await requireAdminPermission("tests.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400, headers });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ error: "Invalid update payload." }, { status: 400, headers });
  }

  const testId = Number(body.id);
  if (!Number.isSafeInteger(testId) || testId <= 0) {
    return NextResponse.json({ error: "Valid test ID is required." }, { status: 400, headers });
  }

  const { data: existing, error: loadError } = await supabaseAdmin
    .from("tests")
    .select("*")
    .eq("id", testId)
    .maybeSingle();

  if (loadError) {
    return NextResponse.json({ error: "Unable to find test." }, { status: 500, headers });
  }
  if (!existing) {
    return NextResponse.json({ error: "Test not found." }, { status: 404, headers });
  }

  const title =
    typeof body.title === "string" && body.title.trim()
      ? body.title.trim()
      : String(existing.title);
  const accessType =
    body.access_type === "premium" || body.access_type === "free"
      ? body.access_type
      : existing.access_type;
  const difficultyLevel =
    body.difficulty_level === "easy" ||
    body.difficulty_level === "moderate" ||
    body.difficulty_level === "hard"
      ? body.difficulty_level
      : existing.difficulty_level;
  const timingMode =
    body.timing_mode === "sectional" || body.timing_mode === "overall"
      ? body.timing_mode
      : existing.timing_mode;
  const durationMinutes = Math.round(
    Number(body.duration_minutes ?? existing.duration_minutes),
  );
  const marksPerQuestion = Number(
    body.marks_per_question ?? existing.marks_per_question,
  );
  const negativeMarks = Number(body.negative_marks ?? existing.negative_marks);
  const totalQuestionsInput = Math.round(
    Number(body.total_questions ?? existing.total_questions),
  );

  if (
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0 ||
    !Number.isFinite(marksPerQuestion) ||
    marksPerQuestion <= 0 ||
    !Number.isFinite(negativeMarks) ||
    negativeMarks < 0 ||
    !Number.isFinite(totalQuestionsInput) ||
    totalQuestionsInput <= 0
  ) {
    return NextResponse.json(
      { error: "Invalid duration, marks, negative marks, or question count." },
      { status: 400, headers },
    );
  }

  const sections = normalizeSections(
    body.sections ?? existing.sections,
    marksPerQuestion,
    negativeMarks,
    totalQuestionsInput,
  );
  if (
    timingMode === "sectional" &&
    sections.some((s) => s.duration_minutes === null || s.duration_minutes <= 0)
  ) {
    return NextResponse.json(
      {
        error:
          "Sectional timing requires every section to specify a positive duration (minutes).",
      },
      { status: 400, headers },
    );
  }

  const effectiveTotalQuestions =
    Array.isArray(body.sections) && body.sections.length > 0
      ? sections.reduce((sum, s) => sum + s.question_count, 0)
      : totalQuestionsInput;
  const computedTotalMarks = Number(
    sections
      .filter((s) => !s.qualifying_only)
      .reduce((sum, s) => sum + s.question_count * s.marks_per_question, 0)
      .toFixed(2),
  );

  const updates = {
    title,
    duration_minutes: durationMinutes,
    total_questions: effectiveTotalQuestions,
    marks_per_question: marksPerQuestion,
    negative_marks: negativeMarks,
    total_marks:
      computedTotalMarks > 0
        ? computedTotalMarks
        : Number((effectiveTotalQuestions * marksPerQuestion).toFixed(2)),
    access_type: accessType,
    difficulty_level: difficultyLevel,
    stage_name:
      body.stage_name !== undefined
        ? typeof body.stage_name === "string" && body.stage_name.trim()
          ? body.stage_name.trim()
          : null
        : existing.stage_name,
    paper:
      body.paper !== undefined
        ? typeof body.paper === "string" && body.paper.trim()
          ? body.paper.trim()
          : null
        : existing.paper,
    session:
      body.session !== undefined
        ? typeof body.session === "string" && body.session.trim()
          ? body.session.trim()
          : null
        : existing.session,
    section_count: sections.length,
    section_names: sections.map((s) => s.name),
    sections: sections.map((s, idx) => ({
      slug: toSlugSegment(s.name) || `section-${idx + 1}`,
      name: s.name,
      question_count: s.question_count,
      duration_minutes: s.duration_minutes,
      duration_seconds:
        s.duration_minutes !== null && s.duration_minutes > 0
          ? s.duration_minutes * 60
          : null,
      marks_per_question: s.marks_per_question,
      negative_marks: s.negative_marks,
      total_marks: Number((s.question_count * s.marks_per_question).toFixed(2)),
      qualifying_only: s.qualifying_only,
    })),
    timing_mode: timingMode,
    section_order_sequential:
      typeof body.section_order_sequential === "boolean"
        ? body.section_order_sequential
        : existing.section_order_sequential,
    allow_section_navigation:
      typeof body.section_order_sequential === "boolean" &&
      body.section_order_sequential
        ? false
        : typeof body.allow_section_navigation === "boolean"
          ? body.allow_section_navigation
          : existing.allow_section_navigation,
    configuration_verified: true,
    content_category:
      typeof body.content_category === "string" && body.content_category.trim()
        ? body.content_category.trim()
        : existing.content_category,
    display_order:
      typeof body.display_order === "number" &&
      Number.isSafeInteger(body.display_order) &&
      body.display_order >= 0
        ? body.display_order
        : existing.display_order,
  };

  const { data: updated, error: updateError } = await supabaseAdmin
    .from("tests")
    .update(updates)
    .eq("id", testId)
    .select("*")
    .single();

  if (updateError || !updated) {
    console.error("Failed to update admin test:", updateError);
    return NextResponse.json(
      { error: "Unable to update test configuration." },
      { status: 500, headers },
    );
  }

  await supabaseAdmin.from("admin_audit_logs").insert({
    admin_user_id: auth.userId,
    action: "test.updated",
    target_type: "test",
    metadata: { test_id: testId },
  });

  await invalidatePublicCatalogAndTestCaches();

  return NextResponse.json({ test: updated }, { headers });
}

export async function PATCH(request: Request) {
  const auth = await requireAdminPermission("tests.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400, headers });
  }

  if (
    !body ||
    typeof body !== "object" ||
    !("id" in body) ||
    !("isPublished" in body) ||
    typeof body.id !== "number" ||
    !Number.isSafeInteger(body.id) ||
    typeof body.isPublished !== "boolean"
  ) {
    return NextResponse.json(
      { error: "A valid test ID and publish status are required." },
      { status: 400, headers },
    );
  }

  const { data, error } = await supabaseAdmin.rpc("set_admin_test_publish_status", {
    p_actor_id: auth.userId,
    p_test_id: body.id,
    p_is_published: body.isPublished,
  });

  if (error || !data) {
    console.error("Audited test publish update failed.", error);
    const message = error?.message?.includes("Test not found")
      ? "This test no longer exists."
      : "Unable to update test publishing status.";
    return NextResponse.json({ error: message }, { status: 400, headers });
  }

  if (body.isPublished) {
    try {
      const { data: publishedTest } = await supabaseAdmin
        .from("tests")
        .select("id, title, slug, exam_id")
        .eq("id", body.id)
        .maybeSingle();

      if (publishedTest && typeof publishedTest.exam_id === "number") {
        const { data: exam } = await supabaseAdmin
          .from("exams")
          .select("slug")
          .eq("id", publishedTest.exam_id)
          .maybeSingle();

        await emitTestPublishedNotifications({
          testId: publishedTest.id,
          testTitle: publishedTest.title ?? "New mock test",
          examId: publishedTest.exam_id,
          examSlug: typeof exam?.slug === "string" ? exam.slug : null,
          mockIdentifier:
            typeof publishedTest.slug === "string" && publishedTest.slug
              ? publishedTest.slug
              : String(publishedTest.id),
        });
      }
    } catch (notificationError) {
      console.error(
        "Test published notification emission failed.",
        notificationError,
      );
    }
  }

  await invalidatePublicCatalogAndTestCaches();

  return NextResponse.json({ test: data }, { headers });
}

export async function DELETE(request: Request) {
  const auth = await requireAdminPermission("tests.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  const url = new URL(request.url);
  const testId = Number(url.searchParams.get("id"));
  const archiveOnly = url.searchParams.get("archive") === "1";

  if (!Number.isSafeInteger(testId) || testId <= 0) {
    return NextResponse.json({ error: "Valid test ID is required." }, { status: 400, headers });
  }

  if (archiveOnly) {
    const { data, error } = await supabaseAdmin.rpc(
      "set_admin_test_publish_status",
      {
        p_actor_id: auth.userId,
        p_test_id: testId,
        p_is_published: false,
      },
    );
    if (error || !data) {
      return NextResponse.json(
        { error: "Unable to archive this test." },
        { status: 400, headers },
      );
    }
    await invalidatePublicCatalogAndTestCaches();
    return NextResponse.json({ archived: true, test: data }, { headers });
  }

  const { count: attemptCount, error: attemptCountError } = await supabaseAdmin
    .from("test_attempts")
    .select("id", { count: "exact", head: true })
    .eq("test_id", testId);

  if (attemptCountError) {
    return NextResponse.json(
      { error: "Unable to verify student attempt history." },
      { status: 500, headers },
    );
  }
  if ((attemptCount ?? 0) > 0) {
    return NextResponse.json(
      {
        error:
          "Students have existing attempts on this test. Use Archive / Unpublish instead of deleting to protect historical results.",
      },
      { status: 409, headers },
    );
  }

  const { count: questionCount } = await supabaseAdmin
    .from("questions")
    .select("id", { count: "exact", head: true })
    .eq("test_id", testId);

  if ((questionCount ?? 0) > 0) {
    return NextResponse.json(
      {
        error:
          "This test still contains questions. Archive/Unpublish it or remove its unused questions first.",
      },
      { status: 409, headers },
    );
  }

  const { error: deleteError } = await supabaseAdmin
    .from("tests")
    .delete()
    .eq("id", testId);

  if (deleteError) {
    return NextResponse.json(
      { error: "Unable to delete this test (it may be referenced elsewhere). Archive it instead." },
      { status: 409, headers },
    );
  }

  await supabaseAdmin.from("admin_audit_logs").insert({
    admin_user_id: auth.userId,
    action: "test.deleted",
    target_type: "test",
    metadata: { test_id: testId },
  });

  await invalidatePublicCatalogAndTestCaches();

  return NextResponse.json({ deleted: true }, { headers });
}
