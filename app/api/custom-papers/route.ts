import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { generateCustomPaper } from "@/lib/custom-papers/generator";
import { loadOwnedCustomPaper } from "@/lib/custom-papers/attempt-service";
import {
  isBuilderMode,
  isDifficultyMode,
  isDurationMode,
  isPracticeMode,
  normalizePositiveIntArray,
  type CustomPaperSummary,
  type DifficultyMode,
  type DurationMode,
  type PracticeMode,
} from "@/lib/custom-papers/types";

const responseHeaders = { "Cache-Control": "private, no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to view your custom papers." },
      { status: 401, headers: responseHeaders },
    );
  }

  const examSlug = new URL(request.url).searchParams.get("examSlug")?.trim() ?? "";

  try {
    let filterExamId: number | null = null;
    if (examSlug) {
      const { data: examRow } = await supabaseAdmin
        .from("exams")
        .select("id")
        .eq("slug", examSlug)
        .maybeSingle();
      if (examRow) {
        filterExamId = Number(examRow.id);
      }
    }

    let papersQuery = supabaseAdmin
      .from("custom_papers")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(50);

    if (filterExamId !== null) {
      papersQuery = papersQuery.eq("primary_exam_id", filterExamId);
    }

    const { data: paperRows, error: papersError } = await papersQuery;
    if (papersError) {
      throw new Error("Unable to load saved papers.");
    }

    const papers = paperRows ?? [];
    if (papers.length === 0) {
      return NextResponse.json({ papers: [] }, { headers: responseHeaders });
    }

    const paperIds = papers.map((p) => String(p.id));
    const examIds = Array.from(
      new Set(papers.map((p) => Number(p.primary_exam_id))),
    );

    const [attemptsRes, examsRes] = await Promise.all([
      supabaseAdmin
        .from("custom_paper_attempts")
        .select(
          "id, paper_id, status, submission_key, score, accuracy, answers, submitted_at, started_at, created_at",
        )
        .eq("user_id", user.id)
        .in("paper_id", paperIds)
        .order("created_at", { ascending: false }),
      supabaseAdmin.from("exams").select("id, slug, name").in("id", examIds),
    ]);

    const latestAttemptByPaper = new Map<
      string,
      CustomPaperSummary["latestAttempt"]
    >();
    for (const row of attemptsRes.data ?? []) {
      const pId = String(row.paper_id);
      if (latestAttemptByPaper.has(pId)) continue;
      const answersObj =
        row.answers && typeof row.answers === "object" && !Array.isArray(row.answers)
          ? (row.answers as Record<string, unknown>)
          : {};
      const answeredCount = Object.values(answersObj).filter(
        (v) => typeof v === "string" && v.trim().length > 0,
      ).length;
      latestAttemptByPaper.set(pId, {
        id: String(row.id),
        status: row.status as "in_progress" | "completed" | "abandoned",
        submissionKey: String(row.submission_key),
        score: Number(row.score ?? 0),
        accuracy: Number(row.accuracy ?? 0),
        answeredCount,
        submittedAt: row.submitted_at ? String(row.submitted_at) : null,
        startedAt: String(row.started_at),
      });
    }

    const examMap = new Map<number, { slug: string; name: string }>(
      (examsRes.data ?? []).map((row) => [
        Number(row.id),
        { slug: String(row.slug), name: String(row.name) },
      ]),
    );

    const summaries: CustomPaperSummary[] = papers.map((p) => {
      const primaryExam = examMap.get(Number(p.primary_exam_id));
      return {
        id: String(p.id),
        primaryExamId: Number(p.primary_exam_id),
        primaryExamSlug:
          primaryExam?.slug ??
          (typeof p.settings_snapshot?.primary_exam_slug === "string"
            ? p.settings_snapshot.primary_exam_slug
            : "ssc-cgl"),
        primaryExamName:
          primaryExam?.name ??
          (typeof p.settings_snapshot?.primary_exam_name === "string"
            ? p.settings_snapshot.primary_exam_name
            : "Exam"),
        title: String(p.title),
        isSaved: Boolean(p.is_saved),
        builderMode: p.builder_mode,
        practiceMode: p.practice_mode,
        difficultyMode: p.difficulty_mode,
        sourceExamIds: (p.source_exam_ids ?? []).map(Number),
        subjectIds: (p.subject_ids ?? []).map(Number),
        topicIds: (p.topic_ids ?? []).map(Number),
        questionCount: Number(p.question_count),
        maxAllowedQuestions: Number(p.max_allowed_questions),
        durationMinutes: Number(p.duration_minutes),
        durationMode: p.duration_mode,
        createdAt: String(p.created_at),
        latestAttempt: latestAttemptByPaper.get(String(p.id)) ?? null,
      };
    });

    return NextResponse.json({ papers: summaries }, { headers: responseHeaders });
  } catch (error) {
    console.error("Failed to list custom papers:", error);
    return NextResponse.json(
      { error: "Unable to load custom papers." },
      { status: 500, headers: responseHeaders },
    );
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to generate a custom paper." },
      { status: 401, headers: responseHeaders },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400, headers: responseHeaders },
    );
  }
  if (!isRecord(body)) {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  try {
    const action = typeof body.action === "string" ? body.action : "create";

    // Handle "Practice Again (New Paper, Same Settings)" or "Generate Similar Paper"
    if (
      action === "new_same_settings" ||
      action === "generate_similar"
    ) {
      const sourcePaperId =
        typeof body.sourcePaperId === "string" ? body.sourcePaperId : "";
      const loaded = await loadOwnedCustomPaper(sourcePaperId, user.id);
      if (!loaded) {
        return NextResponse.json(
          { error: "Source custom paper not found." },
          { status: 404, headers: responseHeaders },
        );
      }

      const nextDifficulty: DifficultyMode =
        action === "generate_similar" && isDifficultyMode(body.difficultyMode)
          ? body.difficultyMode
          : isDifficultyMode(loaded.paper.difficulty_mode)
            ? loaded.paper.difficulty_mode
            : "mixed";
      const nextPracticeMode: PracticeMode =
        action === "generate_similar"
          ? isPracticeMode(body.practiceMode)
            ? body.practiceMode
            : "fresh"
          : isPracticeMode(loaded.paper.practice_mode)
            ? loaded.paper.practice_mode
            : "fresh";
      const nextQuestionCount =
        typeof body.questionCount === "number" && body.questionCount > 0
          ? body.questionCount
          : loaded.paper.question_count;
      const weakTopicOverride = normalizePositiveIntArray(body.focusTopicIds);

      const generated = await generateCustomPaper({
        userId: user.id,
        primaryExamSlug: loaded.paper.primary_exam_slug,
        builderMode: "automatic",
        title:
          typeof body.title === "string" && body.title.trim()
            ? body.title
            : action === "generate_similar"
              ? `Similar: ${loaded.paper.title}`
              : loaded.paper.title,
        isSaved: Boolean(body.savePaper),
        sourceExamIds: loaded.paper.source_exam_ids,
        subjectIds: loaded.paper.subject_ids,
        topicIds:
          weakTopicOverride.length > 0
            ? weakTopicOverride
            : loaded.paper.topic_ids,
        questionCount: nextQuestionCount,
        practiceMode: nextPracticeMode,
        difficultyMode: nextDifficulty,
        durationMode: isDurationMode(loaded.paper.duration_mode)
          ? loaded.paper.duration_mode
          : "recommended",
        customDurationMinutes: loaded.paper.duration_minutes,
        basedOnPaperId: loaded.paper.id,
      });

      if (!generated.ok) {
        return NextResponse.json(
          { error: generated.error },
          { status: generated.status, headers: responseHeaders },
        );
      }

      return NextResponse.json(generated, {
        status: 201,
        headers: responseHeaders,
      });
    }

    const primaryExamSlug =
      typeof body.primaryExamSlug === "string"
        ? body.primaryExamSlug.trim()
        : "";
    if (!primaryExamSlug) {
      return NextResponse.json(
        { error: "Primary exam is required." },
        { status: 400, headers: responseHeaders },
      );
    }

    const builderMode = isBuilderMode(body.builderMode)
      ? body.builderMode
      : "automatic";
    const practiceMode: PracticeMode =
      builderMode === "daily_practice"
        ? "smart_adaptive"
        : isPracticeMode(body.practiceMode)
          ? body.practiceMode
          : "fresh";
    const difficultyMode: DifficultyMode = isDifficultyMode(body.difficultyMode)
      ? body.difficultyMode
      : "mixed";
    const durationMode: DurationMode = isDurationMode(body.durationMode)
      ? body.durationMode
      : "recommended";

    const sourceExamIds = normalizePositiveIntArray(body.sourceExamIds);
    const subjectIds = normalizePositiveIntArray(body.subjectIds);
    const topicIds = normalizePositiveIntArray(body.topicIds);
    const manualQuestionIds = normalizePositiveIntArray(
      body.manualQuestionIds,
      300,
    );

    const questionCount =
      builderMode === "manual"
        ? manualQuestionIds.length
        : Number(body.questionCount ?? 20);

    const customDurationMinutes =
      typeof body.customDurationMinutes === "number"
        ? body.customDurationMinutes
        : null;

    const result = await generateCustomPaper({
      userId: user.id,
      primaryExamSlug,
      builderMode,
      title: body.title,
      isSaved: Boolean(body.isSaved),
      sourceExamIds,
      subjectIds,
      topicIds,
      questionCount,
      practiceMode,
      difficultyMode,
      durationMode,
      customDurationMinutes,
      manualQuestionIds,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: responseHeaders },
      );
    }

    return NextResponse.json(result, { status: 201, headers: responseHeaders });
  } catch (error) {
    console.error("Failed to create custom paper:", error);
    return NextResponse.json(
      { error: "Unable to generate custom paper right now." },
      { status: 500, headers: responseHeaders },
    );
  }
}
