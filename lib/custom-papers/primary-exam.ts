import "server-only";

import {
  EXAMS,
  getTestRuntimeConfig,
  isExamSlug,
  type TestRuntimeConfig,
} from "@/lib/exams";
import { getQuestionSectionTimingSections } from "@/lib/section-timing";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { PrimaryExamRules } from "@/lib/custom-papers/types";

type BlueprintRow = {
  id: string | number;
  stage_name: string | null;
  duration_minutes: number | null;
  total_questions: number | null;
  correct_marks: number | null;
  negative_marks: number | null;
  is_skill_test: boolean | null;
  display_order: number | null;
};

function toPositiveNumber(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function toNonNegativeNumber(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export async function resolvePrimaryExamRules(
  examSlug: string,
): Promise<PrimaryExamRules | null> {
  const normalizedSlug = examSlug.trim().toLowerCase();
  if (!normalizedSlug) return null;

  const { data: examRow, error: examError } = await supabaseAdmin
    .from("exams")
    .select("id, slug, name, is_active")
    .eq("slug", normalizedSlug)
    .maybeSingle();

  if (examError) {
    throw new Error("Unable to resolve primary exam rules.");
  }
  if (!examRow || examRow.is_active === false) {
    return null;
  }

  const { data: blueprintRows, error: blueprintError } = await supabaseAdmin
    .from("exam_blueprints")
    .select(
      "id, stage_name, duration_minutes, total_questions, correct_marks, negative_marks, is_skill_test, display_order",
    )
    .eq("exam_id", examRow.id)
    .order("display_order", { ascending: true })
    .order("id", { ascending: true });

  if (blueprintError) {
    throw new Error("Unable to resolve primary exam blueprint.");
  }

  const objectiveBlueprints = ((blueprintRows ?? []) as BlueprintRow[]).filter(
    (bp) =>
      bp.is_skill_test !== true &&
      toPositiveNumber(bp.total_questions) !== null &&
      toPositiveNumber(bp.duration_minutes) !== null,
  );

  const selectedBlueprint =
    objectiveBlueprints.find((bp) =>
      /\b(tier\s*[- ]?i|prelims?|pre|cbt\s*[- ]?1|paper\s*[- ]?1)\b/i.test(
        bp.stage_name ?? "",
      ),
    ) ??
    objectiveBlueprints[0] ??
    null;

  const staticExam = isExamSlug(normalizedSlug)
    ? EXAMS[normalizedSlug as keyof typeof EXAMS]
    : null;
  const fallbackQuestions =
    staticExam && staticExam.totalQuestions > 0 ? staticExam.totalQuestions : 100;
  const fallbackDuration =
    staticExam && staticExam.durationSeconds > 0
      ? Math.max(1, Math.round(staticExam.durationSeconds / 60))
      : 60;
  const fallbackMarks =
    staticExam && staticExam.scorePerCorrect > 0 ? staticExam.scorePerCorrect : 2;
  const fallbackNegative =
    staticExam && staticExam.negativeMarks >= 0 ? staticExam.negativeMarks : 0.5;

  const maxAllowedQuestions = Math.max(
    1,
    Math.min(
      300,
      Math.round(
        toPositiveNumber(selectedBlueprint?.total_questions) ?? fallbackQuestions,
      ),
    ),
  );

  const fullExamDurationMinutes = Math.max(
    1,
    Math.round(
      toPositiveNumber(selectedBlueprint?.duration_minutes) ?? fallbackDuration,
    ),
  );

  const marksPerQuestion =
    toPositiveNumber(selectedBlueprint?.correct_marks) ?? fallbackMarks;
  const negativeMarks =
    toNonNegativeNumber(selectedBlueprint?.negative_marks) ?? fallbackNegative;

  return {
    examId: Number(examRow.id),
    examSlug: String(examRow.slug),
    examName: String(examRow.name),
    blueprintId: selectedBlueprint ? String(selectedBlueprint.id) : null,
    stageName: selectedBlueprint?.stage_name ?? null,
    maxAllowedQuestions,
    fullExamDurationMinutes,
    marksPerQuestion,
    negativeMarks,
    timingMode: "overall",
  };
}

export function buildCustomPaperRuntimeConfig(input: {
  paperId: string;
  title: string;
  primaryExamSlug: string;
  questionCount: number;
  durationMinutes: number;
  marksPerQuestion: number;
  negativeMarks: number;
  difficultyMode: string;
  sections: string[];
}): {
  testRecord: Record<string, unknown>;
  runtimeConfig: TestRuntimeConfig;
} {
  const uniqueSections = Array.from(
    new Set(
      input.sections
        .map((section) => section.trim())
        .filter((section) => section.length > 0),
    ),
  );
  const resolvedSections =
    uniqueSections.length > 0 ? uniqueSections : ["Custom Practice"];

  const totalMarks = Number(
    (input.questionCount * input.marksPerQuestion).toFixed(2),
  );
  const sectionObjects = resolvedSections.map((name, index) => ({
    name,
    slug: name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || `section-${index + 1}`,
    marks_per_question: input.marksPerQuestion,
    negative_marks: input.negativeMarks,
    unanswered_marks: 0,
    qualifying_only: false,
    response_type: "objective",
    question_count: null,
    total_marks: null,
    duration_minutes: null,
  }));

  const baseRecord: Record<string, unknown> = {
    id: 1,
    slug: `${input.primaryExamSlug}-custom-${input.paperId.slice(0, 8)}`,
    title: input.title,
    difficulty_level:
      input.difficultyMode === "easy" || input.difficultyMode === "hard"
        ? input.difficultyMode
        : "moderate",
    total_questions: input.questionCount,
    duration_minutes: input.durationMinutes,
    marks_per_question: input.marksPerQuestion,
    negative_marks: input.negativeMarks,
    unanswered_marks: 0,
    total_marks: totalMarks,
    section_count: resolvedSections.length,
    section_names: resolvedSections,
    sections: sectionObjects,
    timing_mode: "overall",
    section_order_sequential: false,
    allow_section_navigation: true,
    configuration_verified: true,
  };

  const runtimeConfig = getTestRuntimeConfig(baseRecord);
  const pseudoQuestions = resolvedSections.map((section) => ({ section }));
  const timingSections = getQuestionSectionTimingSections(
    { ...runtimeConfig, sections: [] },
    pseudoQuestions,
  );
  runtimeConfig.sectionTimingSections =
    runtimeConfig.sections.length > 0
      ? runtimeConfig.sections.map((section) => ({
          sectionKey: section.slug,
          sectionName: section.name,
        }))
      : timingSections;

  return {
    testRecord: {
      ...baseRecord,
      section_timing_sections: runtimeConfig.sectionTimingSections,
    },
    runtimeConfig,
  };
}
