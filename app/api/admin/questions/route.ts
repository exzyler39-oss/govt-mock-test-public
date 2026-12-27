import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { invalidatePublicExamTestsCache } from "@/lib/public-tests-cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  computeQuestionContentHashNode,
  normalizePositiveIntArray,
  normalizeQuestionDifficulty,
} from "@/lib/custom-papers/types";

const headers = { "Cache-Control": "private, no-store" };
const DEFAULT_PAGE_SIZE = 30;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseCorrectOption(value: unknown): "A" | "B" | "C" | "D" | null {
  if (typeof value !== "string") return null;
  const upper = value.trim().toUpperCase();
  if (upper === "A" || upper === "B" || upper === "C" || upper === "D") {
    return upper;
  }
  return null;
}

export async function GET(request: Request) {
  const auth = await requireAdminPermission("questions.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  const url = new URL(request.url);
  const testId = url.searchParams.get("testId");
  const examIdParam = url.searchParams.get("examId");
  const subjectIdParam = url.searchParams.get("subjectId");
  const topicIdParam = url.searchParams.get("topicId");
  const difficultyParam = url.searchParams.get("difficulty");
  const publishedParam = url.searchParams.get("published");
  const duplicatesOnly = url.searchParams.get("duplicatesOnly") === "1";
  const search = normalizeText(url.searchParams.get("search")).toLowerCase();
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(
    100,
    Math.max(10, Number.parseInt(url.searchParams.get("pageSize") ?? String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE),
  );

  if (testId && !/^\d+$/.test(testId)) {
    return NextResponse.json({ error: "Invalid test filter." }, { status: 400, headers });
  }

  let query = supabaseAdmin
    .from("questions")
    .select(
      "id, test_id, question_number, section, question_text, option_a, option_b, option_c, option_d, correct_option, explanation, passage, difficulty, is_published, content_hash, created_at, updated_at",
    )
    .order("id", { ascending: false })
    .limit(2000);

  if (testId) {
    query = query.eq("test_id", Number(testId));
  }
  if (difficultyParam && ["easy", "medium", "hard"].includes(difficultyParam)) {
    query = query.eq("difficulty", difficultyParam);
  }
  if (publishedParam === "true") {
    query = query.eq("is_published", true);
  } else if (publishedParam === "false") {
    query = query.eq("is_published", false);
  }

  const [initialQuestionsRes, testsRes, examsRes, subjectsRes, topicsRes, mappingsRes] =
    await Promise.all([
      query,
      supabaseAdmin
        .from("tests")
        .select("id, exam_id, title, is_published")
        .order("created_at", { ascending: false })
        .limit(500),
      supabaseAdmin
        .from("exams")
        .select("id, slug, name, is_active")
        .order("display_order", { ascending: true }),
      supabaseAdmin
        .from("exam_subjects")
        .select("id, exam_id, name, slug, display_order, is_active")
        .order("display_order", { ascending: true }),
      supabaseAdmin
        .from("exam_topics")
        .select("id, exam_id, subject_id, name, slug, display_order, is_active")
        .order("display_order", { ascending: true }),
      supabaseAdmin
        .from("question_topic_mappings")
        .select("question_id, topic_id"),
    ]);
  let questionsRes = initialQuestionsRes;

  // Graceful fallback when running against an environment whose questions table hasn't run the 20261223 migration yet
  if (questionsRes.error?.code === "42703") {
    let legacyQuery = supabaseAdmin
      .from("questions")
      .select(
        "id, test_id, question_number, section, question_text, option_a, option_b, option_c, option_d, correct_option, explanation, passage, created_at",
      )
      .order("id", { ascending: false })
      .limit(2000);
    if (testId) {
      legacyQuery = legacyQuery.eq("test_id", Number(testId));
    }
    const legacyRes = await legacyQuery;
    questionsRes = {
      ...legacyRes,
      data: (legacyRes.data ?? []).map((row) => ({
        ...row,
        difficulty: "medium",
        is_published: true,
        content_hash: null,
        updated_at: row.created_at,
      })),
    } as typeof questionsRes;
  }

  if (
    questionsRes.error ||
    testsRes.error ||
    examsRes.error ||
    subjectsRes.error ||
    topicsRes.error ||
    mappingsRes.error
  ) {
    console.error("Admin question bank query failed.", {
      q: questionsRes.error,
      t: testsRes.error,
      m: mappingsRes.error,
    });
    return NextResponse.json(
      { error: "Unable to load question bank." },
      { status: 500, headers },
    );
  }

  const tests = testsRes.data ?? [];
  const testExamMap = new Map<number, number>(
    tests.map((t) => [Number(t.id), Number(t.exam_id)]),
  );
  const topics = topicsRes.data ?? [];
  const topicMap = new Map<
    number,
    { id: number; exam_id: number; subject_id: number; name: string }
  >(topics.map((t) => [Number(t.id), t]));

  const topicIdsByQuestion = new Map<number, number[]>();
  for (const mapping of mappingsRes.data ?? []) {
    const qId = Number(mapping.question_id);
    const tId = Number(mapping.topic_id);
    const arr = topicIdsByQuestion.get(qId) ?? [];
    arr.push(tId);
    topicIdsByQuestion.set(qId, arr);
  }

  const allRows = questionsRes.data ?? [];
  const hashCounts = new Map<string, number>();
  for (const row of allRows) {
    const h =
      row.content_hash ??
      computeQuestionContentHashNode({
        questionText: row.question_text ?? "",
        optionA: row.option_a,
        optionB: row.option_b,
        optionC: row.option_c,
        optionD: row.option_d,
      });
    hashCounts.set(h, (hashCounts.get(h) ?? 0) + 1);
  }

  const filterExamId = examIdParam && /^\d+$/.test(examIdParam) ? Number(examIdParam) : null;
  const filterSubjectId = subjectIdParam && /^\d+$/.test(subjectIdParam) ? Number(subjectIdParam) : null;
  const filterTopicId = topicIdParam && /^\d+$/.test(topicIdParam) ? Number(topicIdParam) : null;

  const filtered = allRows.filter((row) => {
    const qId = Number(row.id);
    const qExamId = testExamMap.get(Number(row.test_id)) ?? null;
    const mappedTopics = topicIdsByQuestion.get(qId) ?? [];
    const hash =
      row.content_hash ??
      computeQuestionContentHashNode({
        questionText: row.question_text ?? "",
        optionA: row.option_a,
        optionB: row.option_b,
        optionC: row.option_c,
        optionD: row.option_d,
      });

    if (duplicatesOnly && (hashCounts.get(hash) ?? 0) <= 1) {
      return false;
    }
    if (filterExamId !== null) {
      const hasTopicInExam = mappedTopics.some(
        (tId) => topicMap.get(tId)?.exam_id === filterExamId,
      );
      if (qExamId !== filterExamId && !hasTopicInExam) return false;
    }
    if (filterSubjectId !== null) {
      const hasTopicInSubject = mappedTopics.some(
        (tId) => topicMap.get(tId)?.subject_id === filterSubjectId,
      );
      if (!hasTopicInSubject) return false;
    }
    if (filterTopicId !== null && !mappedTopics.includes(filterTopicId)) {
      return false;
    }
    if (search) {
      const haystack = `${row.question_text ?? ""} ${row.section ?? ""} ${row.id}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  const duplicateClusterCount = Array.from(hashCounts.values()).filter(
    (cnt) => cnt > 1,
  ).length;

  const totalCount = filtered.length;
  const offset = (page - 1) * pageSize;
  const pagedQuestions = filtered.slice(offset, offset + pageSize).map((row) => {
    const qId = Number(row.id);
    const hash =
      row.content_hash ??
      computeQuestionContentHashNode({
        questionText: row.question_text ?? "",
        optionA: row.option_a,
        optionB: row.option_b,
        optionC: row.option_c,
        optionD: row.option_d,
      });
    return {
      ...row,
      topic_ids: topicIdsByQuestion.get(qId) ?? [],
      duplicate_count: hashCounts.get(hash) ?? 1,
    };
  });

  return NextResponse.json(
    {
      questions: pagedQuestions,
      totalCount,
      page,
      pageSize,
      duplicateClusterCount,
      tests,
      exams: examsRes.data ?? [],
      subjects: subjectsRes.data ?? [],
      topics,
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
    return NextResponse.json({ error: "Invalid question payload." }, { status: 400, headers });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ error: "Invalid question payload." }, { status: 400, headers });
  }

  const testId = Number(body.test_id ?? body.testId);
  const questionText = normalizeText(body.question_text ?? body.questionText);
  const optionA = normalizeText(body.option_a ?? body.optionA);
  const optionB = normalizeText(body.option_b ?? body.optionB);
  const optionC = normalizeText(body.option_c ?? body.optionC);
  const optionD = normalizeText(body.option_d ?? body.optionD);
  const correctOption = parseCorrectOption(body.correct_option ?? body.correctOption);
  const explanation = normalizeText(body.explanation) || null;
  const passage = normalizeText(body.passage) || null;
  const section = normalizeText(body.section) || "General Awareness";
  const difficulty = normalizeQuestionDifficulty(body.difficulty);
  const isPublished = body.is_published !== false;
  const allowDuplicate = body.allowDuplicate === true;
  const topicIds = normalizePositiveIntArray(body.topic_ids ?? body.topicIds, 20);

  if (
    !Number.isSafeInteger(testId) ||
    testId <= 0 ||
    !questionText ||
    !optionA ||
    !optionB ||
    !optionC ||
    !optionD ||
    !correctOption
  ) {
    return NextResponse.json(
      { error: "Test, question text, all four options, and valid answer (A-D) are required." },
      { status: 400, headers },
    );
  }

  const contentHash = computeQuestionContentHashNode({
    questionText,
    optionA,
    optionB,
    optionC,
    optionD,
  });

  if (!allowDuplicate) {
    const { data: duplicates, error: dupError } = await supabaseAdmin
      .from("questions")
      .select("id, test_id, question_text")
      .eq("content_hash", contentHash)
      .limit(5);

    if (!dupError && duplicates && duplicates.length > 0) {
      return NextResponse.json(
        {
          error: "A matching question already exists in the question bank.",
          code: "DUPLICATE_QUESTION",
          duplicates,
        },
        { status: 409, headers },
      );
    }
  }

  const { data: maxNumRow } = await supabaseAdmin
    .from("questions")
    .select("question_number")
    .eq("test_id", testId)
    .order("question_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  const requestedNumber = Number(body.question_number ?? body.questionNumber);
  const questionNumber =
    Number.isSafeInteger(requestedNumber) && requestedNumber > 0
      ? requestedNumber
      : Number(maxNumRow?.question_number ?? 0) + 1;

  const { data: inserted, error: insertError } = await supabaseAdmin
    .from("questions")
    .insert({
      test_id: testId,
      question_number: questionNumber,
      section,
      question_text: questionText,
      option_a: optionA,
      option_b: optionB,
      option_c: optionC,
      option_d: optionD,
      correct_option: correctOption,
      explanation,
      passage,
      difficulty,
      is_published: isPublished,
      content_hash: contentHash,
    })
    .select("*")
    .single();

  if (insertError || !inserted) {
    console.error("Failed to insert admin question:", insertError);
    return NextResponse.json(
      { error: "Unable to save question." },
      { status: 500, headers },
    );
  }

  if (topicIds.length > 0) {
    const mappingRows = topicIds.map((topicId) => ({
      question_id: inserted.id,
      topic_id: topicId,
    }));
    const { error: mapError } = await supabaseAdmin
      .from("question_topic_mappings")
      .upsert(mappingRows, { onConflict: "question_id,topic_id" });
    if (mapError) {
      console.error("Failed to map created question to topics:", mapError);
    }
  }

  invalidatePublicExamTestsCache();

  return NextResponse.json(
    { question: { ...inserted, topic_ids: topicIds } },
    { status: 201, headers },
  );
}

export async function PATCH(request: Request) {
  const auth = await requireAdminPermission("questions.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid update payload." }, { status: 400, headers });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ error: "Invalid update payload." }, { status: 400, headers });
  }

  const questionId = Number(body.id);
  if (!Number.isSafeInteger(questionId) || questionId <= 0) {
    return NextResponse.json({ error: "Valid question ID is required." }, { status: 400, headers });
  }

  const { data: existing, error: loadError } = await supabaseAdmin
    .from("questions")
    .select("*")
    .eq("id", questionId)
    .maybeSingle();

  if (loadError) {
    return NextResponse.json({ error: "Unable to find question." }, { status: 500, headers });
  }
  if (!existing) {
    return NextResponse.json({ error: "Question not found." }, { status: 404, headers });
  }

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (typeof body.question_text === "string" && body.question_text.trim()) {
    updates.question_text = body.question_text.trim();
  }
  if (typeof body.option_a === "string" && body.option_a.trim()) {
    updates.option_a = body.option_a.trim();
  }
  if (typeof body.option_b === "string" && body.option_b.trim()) {
    updates.option_b = body.option_b.trim();
  }
  if (typeof body.option_c === "string" && body.option_c.trim()) {
    updates.option_c = body.option_c.trim();
  }
  if (typeof body.option_d === "string" && body.option_d.trim()) {
    updates.option_d = body.option_d.trim();
  }
  if (body.correct_option !== undefined) {
    const parsed = parseCorrectOption(body.correct_option);
    if (!parsed) {
      return NextResponse.json({ error: "Correct option must be A, B, C, or D." }, { status: 400, headers });
    }
    updates.correct_option = parsed;
  }
  if (body.explanation !== undefined) {
    updates.explanation = normalizeText(body.explanation) || null;
  }
  if (body.passage !== undefined) {
    updates.passage = normalizeText(body.passage) || null;
  }
  if (typeof body.section === "string" && body.section.trim()) {
    updates.section = body.section.trim();
  }
  let swapOccupant: { id: number; targetNumber: number } | null = null;
  if (
    body.question_number !== undefined &&
    Number.isSafeInteger(Number(body.question_number)) &&
    Number(body.question_number) > 0
  ) {
    const targetNumber = Number(body.question_number);
    if (targetNumber !== existing.question_number) {
      const { data: occupant } = await supabaseAdmin
        .from("questions")
        .select("id")
        .eq("test_id", existing.test_id)
        .eq("question_number", targetNumber)
        .neq("id", questionId)
        .maybeSingle();

      if (occupant?.id) {
        const { data: maxRow } = await supabaseAdmin
          .from("questions")
          .select("question_number")
          .eq("test_id", existing.test_id)
          .order("question_number", { ascending: false })
          .limit(1)
          .maybeSingle();
        const tempNumber = Math.max(100000, Number(maxRow?.question_number ?? 0) + 1000);
        const { error: tempMoveError } = await supabaseAdmin
          .from("questions")
          .update({ question_number: tempNumber })
          .eq("id", occupant.id);
        if (tempMoveError) {
          return NextResponse.json(
            { error: "Unable to swap question order cleanly." },
            { status: 500, headers },
          );
        }
        swapOccupant = {
          id: Number(occupant.id),
          targetNumber: Number(existing.question_number),
        };
      }
      updates.question_number = targetNumber;
    }
  }
  if (body.difficulty !== undefined) {
    updates.difficulty = normalizeQuestionDifficulty(body.difficulty);
  }
  if (typeof body.is_published === "boolean") {
    updates.is_published = body.is_published;
  }

  updates.content_hash = computeQuestionContentHashNode({
    questionText: String(updates.question_text ?? existing.question_text ?? ""),
    optionA: String(updates.option_a ?? existing.option_a ?? ""),
    optionB: String(updates.option_b ?? existing.option_b ?? ""),
    optionC: String(updates.option_c ?? existing.option_c ?? ""),
    optionD: String(updates.option_d ?? existing.option_d ?? ""),
  });

  const { data: updated, error: updateError } = await supabaseAdmin
    .from("questions")
    .update(updates)
    .eq("id", questionId)
    .select("*")
    .single();

  if (swapOccupant) {
    await supabaseAdmin
      .from("questions")
      .update({ question_number: swapOccupant.targetNumber })
      .eq("id", swapOccupant.id);
  }

  if (updateError || !updated) {
    if (swapOccupant) {
      await supabaseAdmin
        .from("questions")
        .update({ question_number: Number(updates.question_number) })
        .eq("id", swapOccupant.id);
    }
    console.error("Failed to update question:", updateError);
    return NextResponse.json({ error: "Unable to update question." }, { status: 500, headers });
  }

  let updatedTopicIds: number[] | null = null;
  if (Array.isArray(body.topic_ids)) {
    updatedTopicIds = normalizePositiveIntArray(body.topic_ids, 20);
    await supabaseAdmin
      .from("question_topic_mappings")
      .delete()
      .eq("question_id", questionId);
    if (updatedTopicIds.length > 0) {
      await supabaseAdmin.from("question_topic_mappings").upsert(
        updatedTopicIds.map((topicId) => ({
          question_id: questionId,
          topic_id: topicId,
        })),
        { onConflict: "question_id,topic_id" },
      );
    }
  }

  invalidatePublicExamTestsCache();

  return NextResponse.json(
    {
      question: {
        ...updated,
        ...(updatedTopicIds !== null ? { topic_ids: updatedTopicIds } : {}),
      },
    },
    { headers },
  );
}

export async function DELETE(request: Request) {
  const auth = await requireAdminPermission("questions.manage");
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  }

  const questionId = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isSafeInteger(questionId) || questionId <= 0) {
    return NextResponse.json({ error: "Valid question ID is required." }, { status: 400, headers });
  }

  const { count: snapshotRefCount, error: refError } = await supabaseAdmin
    .from("custom_paper_questions")
    .select("id", { count: "exact", head: true })
    .eq("source_question_id", questionId);

  if (refError) {
    return NextResponse.json({ error: "Unable to verify question references." }, { status: 500, headers });
  }
  if ((snapshotRefCount ?? 0) > 0) {
    return NextResponse.json(
      {
        error:
          "This question is referenced in existing student custom papers. Unpublish it instead of deleting to preserve historical results.",
      },
      { status: 409, headers },
    );
  }

  const { error: deleteError } = await supabaseAdmin
    .from("questions")
    .delete()
    .eq("id", questionId);

  if (deleteError) {
    return NextResponse.json(
      {
        error:
          "Unable to delete question (it may be referenced by existing saved questions or attempts). Unpublish it instead.",
      },
      { status: 409, headers },
    );
  }

  invalidatePublicExamTestsCache();

  return NextResponse.json({ deleted: true }, { headers });
}
