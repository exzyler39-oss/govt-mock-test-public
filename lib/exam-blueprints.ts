import "server-only";

import {
  BANKING_EXAM_SLUGS,
  DEFENCE_EXAM_SLUGS,
  REGULATORY_EXAM_SLUGS,
  RAILWAY_EXAM_SLUGS,
  STATE_LEVEL_EXAM_SLUGS,
  TECHNICAL_EXAM_SLUGS,
  VERIFIED_TEACHING_EXAM_SLUGS,
  type ExamSlug,
} from "@/lib/exams";
import { createClient } from "@/lib/supabase/server";

export type ExamBlueprintSection = {
  id: string | number;
  blueprint_id: string | number;
  section_code: string;
  section_name: string;
  question_count: number | null;
  total_marks: number | null;
  duration_minutes: number | null;
  correct_marks: number | null;
  negative_marks: number | null;
  display_order: number;
  metadata: unknown;
};

export type ExamBlueprint = {
  id: string | number;
  exam_id: string | number;
  variant_code: string | null;
  variant_name: string | null;
  stage_code: string | null;
  stage_name: string | null;
  paper_code: string | null;
  paper_name: string | null;
  session_code: string | null;
  session_name: string | null;
  duration_minutes: number | null;
  total_questions: number | null;
  total_marks: number | null;
  correct_marks: number | null;
  negative_marks: number | null;
  timing_mode: string | null;
  is_skill_test: boolean;
  display_order: number;
  notes: string | null;
  metadata: unknown;
  sections: ExamBlueprintSection[];
};

type BlueprintRow = Omit<ExamBlueprint, "sections">;

type BlueprintResolution = {
  blueprint: ExamBlueprint | null;
  ambiguous: boolean;
  invalidReference: boolean;
};

function recordValue(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : null;
}

function identifier(value: unknown): string | null {
  if (
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    const normalized = String(value).trim();
    return normalized || null;
  }
  return null;
}

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeIdentifier(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
}

function identityValues(
  row: Record<string, unknown>,
  keys: string[],
  metadata: Record<string, unknown>,
  metadataKeys: string[],
): string[] {
  const values = [
    ...keys.map((key) => text(row[key])),
    ...metadataKeys.map((key) => text(metadata[key])),
  ].filter((value): value is string => value !== null);
  return Array.from(new Set(values.map(normalizeIdentifier).filter(Boolean)));
}

function compareIdentity(
  testValues: string[],
  blueprintValues: string[],
): "match" | "mismatch" | "unknown" {
  if (testValues.length === 0 || blueprintValues.length === 0) return "unknown";
  return testValues.some((value) => blueprintValues.includes(value))
    ? "match"
    : "mismatch";
}

export async function loadExamBlueprints(examId: number): Promise<{
  blueprints: ExamBlueprint[] | null;
  error: string | null;
}> {
  const supabase = await createClient();
  const { data: rows, error: blueprintError } = await supabase
    .from("exam_blueprints")
    .select(
      "id, exam_id, variant_code, variant_name, stage_code, stage_name, paper_code, paper_name, session_code, session_name, duration_minutes, total_questions, total_marks, correct_marks, negative_marks, timing_mode, is_skill_test, display_order, notes, metadata",
    )
    .eq("exam_id", examId)
    .order("display_order", { ascending: true })
    .order("id", { ascending: true });

  if (blueprintError) {
    console.error("Failed to load exam blueprints:", blueprintError);
    return { blueprints: null, error: "Unable to load exam configuration." };
  }

  const blueprintRows = (rows ?? []) as BlueprintRow[];
  if (blueprintRows.length === 0) {
    return { blueprints: [], error: null };
  }

  const { data: sectionRows, error: sectionError } = await supabase
    .from("exam_blueprint_sections")
    .select(
      "id, blueprint_id, section_code, section_name, question_count, total_marks, duration_minutes, correct_marks, negative_marks, display_order, metadata",
    )
    .in(
      "blueprint_id",
      blueprintRows.map((blueprint) => blueprint.id),
    )
    .order("display_order", { ascending: true })
    .order("id", { ascending: true });

  if (sectionError) {
    console.error("Failed to load exam blueprint sections:", sectionError);
    return { blueprints: null, error: "Unable to load exam section configuration." };
  }

  const sectionsByBlueprint = new Map<string, ExamBlueprintSection[]>();
  for (const rawSection of sectionRows ?? []) {
    const section = rawSection as ExamBlueprintSection;
    const sections = sectionsByBlueprint.get(String(section.blueprint_id)) ?? [];
    sections.push(section);
    sectionsByBlueprint.set(String(section.blueprint_id), sections);
  }

  return {
    blueprints: blueprintRows.map((blueprint) => ({
      ...blueprint,
      sections: sectionsByBlueprint.get(String(blueprint.id)) ?? [],
    })),
    error: null,
  };
}

export function resolveBlueprintForTest(
  test: Record<string, unknown>,
  blueprints: ExamBlueprint[],
): BlueprintResolution {
  const metadata = recordValue(test.metadata);
  const reference = identifier(test.exam_blueprint_id ?? test.blueprint_id) ??
    identifier(metadata.exam_blueprint_id ?? metadata.blueprint_id);

  if (reference) {
    const referenced = blueprints.find(
      (blueprint) => String(blueprint.id) === reference,
    );
    return {
      blueprint: referenced ?? null,
      ambiguous: false,
      invalidReference: referenced === undefined,
    };
  }

  if (blueprints.length === 1) {
    return { blueprint: blueprints[0], ambiguous: false, invalidReference: false };
  }
  if (blueprints.length === 0) {
    return { blueprint: null, ambiguous: false, invalidReference: false };
  }

  const testMetadata = recordValue(test.metadata);
  const dimensions = [
    {
      test: identityValues(
        test,
        ["variant_code", "variant_name"],
        testMetadata,
        ["variant_code", "variant_name"],
      ),
      values: (blueprint: ExamBlueprint) => [
        blueprint.variant_code,
        blueprint.variant_name,
      ],
    },
    {
      test: identityValues(
        test,
        ["stage_code", "stage_name", "stage"],
        testMetadata,
        ["stage_code", "stage_name"],
      ),
      values: (blueprint: ExamBlueprint) => [
        blueprint.stage_code,
        blueprint.stage_name,
      ],
    },
    {
      test: identityValues(
        test,
        ["paper_code", "paper_name", "paper"],
        testMetadata,
        ["paper_code", "paper_name"],
      ),
      values: (blueprint: ExamBlueprint) => [
        blueprint.paper_code,
        blueprint.paper_name,
      ],
    },
    {
      test: identityValues(
        test,
        ["session_code", "session_name", "session"],
        testMetadata,
        ["session_code", "session_name"],
      ),
      values: (blueprint: ExamBlueprint) => [
        blueprint.session_code,
        blueprint.session_name,
      ],
    },
  ];

  const candidates = blueprints.flatMap((blueprint) => {
    let matchedDimensions = 0;
    for (const dimension of dimensions) {
      const blueprintValues = dimension.values(blueprint)
        .filter((value): value is string => value !== null)
        .map(normalizeIdentifier);
      const comparison = compareIdentity(dimension.test, blueprintValues);
      if (comparison === "mismatch") return [];
      if (comparison === "match") matchedDimensions += 1;
    }
    return [{ blueprint, matchedDimensions }];
  });

  if (candidates.length === 0) {
    return { blueprint: null, ambiguous: false, invalidReference: false };
  }

  const bestScore = Math.max(...candidates.map((candidate) => candidate.matchedDimensions));
  const bestCandidates = candidates.filter(
    (candidate) => candidate.matchedDimensions === bestScore,
  );
  return bestCandidates.length === 1
    ? {
        blueprint: bestCandidates[0].blueprint,
        ambiguous: false,
        invalidReference: false,
      }
    : { blueprint: null, ambiguous: true, invalidReference: false };
}

export function applyBlueprintToTest(
  test: Record<string, unknown>,
  blueprint: ExamBlueprint,
  examSlug?: ExamSlug,
): Record<string, unknown> {
  const metadata = recordValue(blueprint.metadata);
  const isBankingExam =
    examSlug !== undefined &&
    BANKING_EXAM_SLUGS.includes(
      examSlug as (typeof BANKING_EXAM_SLUGS)[number],
    );
  const isRailwayExam =
    examSlug !== undefined &&
    RAILWAY_EXAM_SLUGS.includes(
      examSlug as (typeof RAILWAY_EXAM_SLUGS)[number],
    );
  const isDefenceExam =
    examSlug !== undefined &&
    DEFENCE_EXAM_SLUGS.includes(
      examSlug as (typeof DEFENCE_EXAM_SLUGS)[number],
    );
  const isStateLevelExam =
    examSlug !== undefined &&
    STATE_LEVEL_EXAM_SLUGS.includes(
      examSlug as (typeof STATE_LEVEL_EXAM_SLUGS)[number],
    );
  const isRegulatoryExam =
    examSlug !== undefined &&
    REGULATORY_EXAM_SLUGS.includes(
      examSlug as (typeof REGULATORY_EXAM_SLUGS)[number],
    );
  const isVerifiedTeachingExam =
    examSlug !== undefined &&
    VERIFIED_TEACHING_EXAM_SLUGS.includes(
      examSlug as (typeof VERIFIED_TEACHING_EXAM_SLUGS)[number],
    );
  const isTechnicalExam =
    examSlug !== undefined &&
    TECHNICAL_EXAM_SLUGS.includes(
      examSlug as (typeof TECHNICAL_EXAM_SLUGS)[number],
    );
  const qualificationMetadata = recordValue(
    metadata.qualification ?? metadata.qualifying,
  );
  const configuredQualifyingSections = [
    metadata.qualifying_sections,
    metadata.qualifying_section_names,
    metadata.qualification_sections,
    metadata.qualifyingSections,
    qualificationMetadata.sections,
    qualificationMetadata.section_names,
    qualificationMetadata.sectionNames,
    qualificationMetadata.qualifying_sections,
    qualificationMetadata.qualifying_section_names,
  ].flatMap((value) =>
    Array.isArray(value)
      ? value.flatMap((name): string[] =>
          typeof name === "string" ? [name] : [],
        )
      : value !== null && typeof value === "object"
        ? Object.entries(value as Record<string, unknown>)
            .filter(([, entry]) => entry === true)
            .map(([name]) => name)
        : [],
  );
  const qualifyingSectionKeys = new Set(
    configuredQualifyingSections.map(normalizeIdentifier),
  );
  const sharedQualificationThreshold = numeric(
    metadata.qualification_threshold_percent ??
      metadata.qualifying_threshold_percent ??
      metadata.qualificationThresholdPercent ??
      metadata.qualifying_threshold ??
      metadata.qualification_threshold ??
      qualificationMetadata.threshold_percent ??
      qualificationMetadata.thresholdPercent ??
      qualificationMetadata.qualification_threshold_percent ??
      qualificationMetadata.qualifying_threshold_percent ??
      qualificationMetadata.qualification_threshold ??
      qualificationMetadata.qualifying_threshold,
  );
  const sectionConfigs = blueprint.sections.map((section) => {
    const sectionMetadata = recordValue(section.metadata);
    const sectionQualificationMetadata = recordValue(
      sectionMetadata.qualification ?? sectionMetadata.qualifying,
    );
    const sectionQualificationType = text(
      sectionMetadata.qualification_type ??
        sectionMetadata.qualificationType ??
        sectionMetadata.section_type ??
        sectionMetadata.sectionType ??
        sectionQualificationMetadata.type ??
        sectionQualificationMetadata.mode,
    );
    const qualifyingOnly =
      qualifyingSectionKeys.has(normalizeIdentifier(section.section_code)) ||
      qualifyingSectionKeys.has(normalizeIdentifier(section.section_name)) ||
      sectionMetadata.qualifying_only === true ||
      sectionMetadata.qualifyingOnly === true ||
      sectionMetadata.is_qualifying_only === true ||
      sectionMetadata.isQualifyingOnly === true ||
      sectionMetadata.is_qualifying === true ||
      sectionMetadata.qualifying === true ||
      sectionMetadata.counts_toward_merit === false ||
      sectionMetadata.countsTowardMerit === false ||
      sectionQualificationMetadata.qualifying_only === true ||
      sectionQualificationMetadata.qualifyingOnly === true ||
      sectionQualificationMetadata.is_qualifying_only === true ||
      sectionQualificationMetadata.isQualifyingOnly === true ||
      sectionQualificationMetadata.is_qualifying === true ||
      sectionQualificationMetadata.qualifying === true ||
      (sectionQualificationType !== null &&
        /\bqualifying(?:[\s_-]+only)?\b/i.test(sectionQualificationType));
    const responseType =
      sectionMetadata.is_descriptive === true ||
      sectionMetadata.isDescriptive === true ||
      sectionMetadata.descriptive_only === true ||
      [sectionMetadata.response_type, sectionMetadata.responseType,
        sectionMetadata.assessment_type, sectionMetadata.assessmentType,
        sectionMetadata.question_type, sectionMetadata.questionType,
        sectionMetadata.answer_type, sectionMetadata.answerType,
        sectionMetadata.response_mode, sectionMetadata.responseMode,
        sectionMetadata.format, sectionMetadata.type, sectionMetadata.mode]
        .some(
          (value) =>
            typeof value === "string" &&
            /\b(descriptive|written|text|essay|letter|precis)\b/i.test(value) &&
            !/\b(objective|mcq)\b/i.test(value),
        )
        ? "descriptive"
        : "objective";
    return {
    slug: section.section_code,
    name: section.section_name,
    question_count: numeric(section.question_count),
    duration_seconds:
      numeric(section.duration_minutes) === null
        ? null
        : Number(section.duration_minutes) * 60,
    marks_per_question: numeric(section.correct_marks),
    negative_marks: numeric(section.negative_marks),
    unanswered_marks: 0,
    total_marks: numeric(section.total_marks),
    metadata: section.metadata,
    response_type: responseType,
    ...(qualifyingOnly
      ? {
          qualifying_only: true,
          qualification_threshold_percent:
            numeric(
              sectionMetadata.qualification_threshold_percent ??
                sectionMetadata.qualifying_threshold_percent ??
                sectionMetadata.threshold_percent ??
              sectionQualificationMetadata.threshold_percent ??
              sectionQualificationMetadata.thresholdPercent ??
              sectionQualificationMetadata.qualification_threshold_percent ??
              sectionQualificationMetadata.qualifying_threshold_percent,
            ) ?? sharedQualificationThreshold,
        }
      : {}),
  };
  });
  const blueprintTimingMode =
    blueprint.timing_mode === "sectioned" ||
    blueprint.timing_mode === "sectional"
      ? "sectional"
      : blueprint.timing_mode === "overall" ||
          blueprint.timing_mode === "composite"
        ? "overall"
        : null;
  const timingMode =
    blueprintTimingMode ??
    (isBankingExam || isRailwayExam || isDefenceExam || isStateLevelExam ||
    isRegulatoryExam ||
    isVerifiedTeachingExam || isTechnicalExam
      ? null
      : test.timing_mode);
  const sectionOrderSequential =
    isRailwayExam || isDefenceExam || isStateLevelExam ||
    isVerifiedTeachingExam || isTechnicalExam
      ? false
      : isBankingExam && timingMode === "sectional"
        ? true
      : typeof metadata.section_order_sequential === "boolean"
      ? metadata.section_order_sequential
      : test.section_order_sequential === true ||
        test.sectionOrderSequential === true;
  const allowSectionNavigation =
    isRailwayExam || isDefenceExam || isStateLevelExam ||
    isVerifiedTeachingExam || isTechnicalExam
      ? true
      : isBankingExam && timingMode === "sectional"
        ? false
      : typeof metadata.allow_section_navigation === "boolean"
      ? metadata.allow_section_navigation
      : test.allow_section_navigation !== false &&
        test.allowSectionNavigation !== false;
  const qualificationType = text(
    metadata.qualification_type ??
      metadata.qualificationType ??
      qualificationMetadata.type ??
      qualificationMetadata.mode,
  );
  const qualifyingOnly =
    metadata.qualifying_only === true ||
    metadata.qualifyingOnly === true ||
    metadata.is_qualifying_only === true ||
    metadata.isQualifyingOnly === true ||
    metadata.is_qualifying === true ||
    qualificationMetadata.qualifying_only === true ||
    qualificationMetadata.qualifyingOnly === true ||
    qualificationMetadata.is_qualifying_only === true ||
    qualificationMetadata.isQualifyingOnly === true ||
    qualificationMetadata.is_qualifying === true ||
    metadata.qualifying === true ||
    qualificationMetadata.qualifying === true ||
    (qualificationType !== null &&
      /\bqualifying(?:[\s_-]+only)?\b/i.test(qualificationType));
  const qualificationThresholdPercent =
    numeric(
      metadata.qualification_threshold_percent ??
        metadata.qualifying_threshold_percent ??
        metadata.qualificationThresholdPercent ??
        metadata.qualification_threshold ??
        metadata.qualifying_threshold ??
        qualificationMetadata.threshold_percent ??
        qualificationMetadata.thresholdPercent ??
        qualificationMetadata.qualification_threshold_percent ??
        qualificationMetadata.qualifying_threshold_percent ??
        qualificationMetadata.qualification_threshold ??
        qualificationMetadata.qualifying_threshold ??
        metadata.threshold_percent ??
        metadata.thresholdPercent,
    );
  const sectionalCutoffPercent = numeric(
    metadata.sectional_cutoff_percent ??
      metadata.sectionalCutoffPercent ??
      metadata.sectional_cutoff_percentage ??
      metadata.sectionalCutoffPercentage ??
      metadata.sectional_cutoff ??
      qualificationMetadata.sectional_cutoff_percent ??
      qualificationMetadata.sectionalCutoffPercent,
  );
  const assessmentType = text(
    metadata.assessment_type ??
      metadata.assessmentType ??
      metadata.response_type ??
      metadata.responseType ??
      metadata.module_type ??
      metadata.moduleType,
  );
  const descriptiveName = [
    blueprint.stage_name,
    blueprint.paper_name,
    blueprint.session_name,
    blueprint.notes,
    assessmentType,
  ].some(
    (value) =>
      typeof value === "string" &&
      /\b(descriptive|written|essay|letter|writing|precis)\b/i.test(value),
  );
  const assessmentIsDescriptive =
    assessmentType !== null &&
    /\b(descriptive|written|essay|letter|writing|precis)\b/i.test(assessmentType);
  const assessmentIsMixed =
    assessmentIsDescriptive && /\b(objective|mcq)\b/i.test(assessmentType);
  const descriptiveIdentity = [
    blueprint.stage_name,
    blueprint.paper_name,
    blueprint.session_name,
    blueprint.notes,
    assessmentType,
  ]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  const hasMixedAssessmentIdentity =
    /\b(descriptive|written|essay|letter|writing|precis)\b/i.test(
      descriptiveIdentity,
    ) &&
    /\b(objective|mcq)\b/i.test(descriptiveIdentity);
  const isDescriptiveTest =
    metadata.descriptive_only === true ||
    metadata.descriptiveOnly === true ||
    metadata.is_descriptive_test === true ||
    metadata.isDescriptiveTest === true ||
    (!assessmentIsMixed &&
      !hasMixedAssessmentIdentity &&
      (assessmentIsDescriptive ||
        descriptiveName ||
        (sectionConfigs.length > 0 &&
          sectionConfigs.every(
            (section) => section.response_type === "descriptive",
          ))));
  const hasDescriptiveComponent =
    isDescriptiveTest ||
    assessmentIsDescriptive ||
    descriptiveName ||
    sectionConfigs.some(
      (section) => section.response_type === "descriptive",
    );

  return {
    ...test,
    blueprint_id: String(blueprint.id),
    is_skill_test: blueprint.is_skill_test === true,
    isSkillTest: blueprint.is_skill_test === true,
    is_descriptive_test: isDescriptiveTest,
    isDescriptiveTest,
    has_descriptive_component: hasDescriptiveComponent,
    hasDescriptiveComponent,
    assessment_type:
      assessmentType ?? (isDescriptiveTest ? "descriptive" : null),
    blueprint_notes: blueprint.notes,
    blueprint_metadata: blueprint.metadata,
    variant_code: blueprint.variant_code,
    variant_name: blueprint.variant_name,
    stage_code: blueprint.stage_code,
    stage_name: blueprint.stage_name,
    stage: blueprint.stage_name,
    paper_code: blueprint.paper_code,
    paper: blueprint.paper_name,
    session_code: blueprint.session_code,
    session: blueprint.session_name,
    total_questions: numeric(blueprint.total_questions),
    totalQuestions: null,
    duration_minutes: numeric(blueprint.duration_minutes),
    duration_seconds: null,
    durationSeconds: null,
    total_marks: numeric(blueprint.total_marks),
    totalMarks: null,
    marks_per_question: numeric(blueprint.correct_marks),
    score_per_correct: null,
    scorePerCorrect: null,
    display_marks_per_correct: null,
    displayMarksPerCorrect: null,
    negative_marking: numeric(blueprint.negative_marks),
    negative_marks: numeric(blueprint.negative_marks),
    negativeMarks: null,
    timing_mode: timingMode,
    timingMode,
    section_count: sectionConfigs.length > 0 ? sectionConfigs.length : null,
    sectionCount: null,
    section_names: sectionConfigs.map((section) => section.name),
    sectionNames: [],
    sections: sectionConfigs,
    section_order_sequential:
      sectionOrderSequential,
    sectionOrderSequential,
    allow_section_navigation: allowSectionNavigation,
    allowSectionNavigation,
    configuration_verified: true,
    qualifying_only: qualifyingOnly,
    qualification_threshold_percent: qualificationThresholdPercent,
    sectional_cutoff_percent: sectionalCutoffPercent,
  };
}

export function getBlueprintResolutionIssue(
  resolution: BlueprintResolution,
): { code: string; message: string } | null {
  if (resolution.ambiguous) {
    return {
      code: "ambiguous_blueprint",
      message:
        "More than one exam blueprint matches this test. Set an exact variant, stage, paper, session, or blueprint reference before publishing.",
    };
  }
  if (resolution.invalidReference) {
    return {
      code: "invalid_blueprint_reference",
      message:
        "The test references a blueprint that does not belong to this exam.",
    };
  }
  return null;
}

export function prepareTestWithBlueprint(
  test: Record<string, unknown>,
  blueprints: ExamBlueprint[],
  examSlug?: ExamSlug,
) {
  const metadata = recordValue(test.metadata);
  const explicitReference =
    identifier(test.exam_blueprint_id ?? test.blueprint_id) ??
    identifier(metadata.exam_blueprint_id ?? metadata.blueprint_id);

  // Admin-configured tests with verified sections and no explicit pinned blueprint
  // remain the source of truth so custom patterns/marks/durations are never overwritten.
  if (
    !explicitReference &&
    test.configuration_verified === true &&
    Array.isArray(test.sections) &&
    test.sections.length > 0
  ) {
    return {
      blueprint: null,
      test,
      resolutionIssue: null,
    };
  }

  const resolution = resolveBlueprintForTest(test, blueprints);
  const issue = getBlueprintResolutionIssue(resolution);
  const configuredTest = resolution.blueprint
    ? applyBlueprintToTest(test, resolution.blueprint, examSlug)
    : test;

  return {
    blueprint: resolution.blueprint,
    test: issue
      ? { ...configuredTest, blueprint_resolution_issue: issue }
      : configuredTest,
    resolutionIssue: issue,
  };
}

export function mapQuestionsToBlueprintSections<
  T extends { section: string | null },
>(questions: T[], blueprint: ExamBlueprint | null): T[] {
  if (!blueprint || blueprint.sections.length === 0) return questions;

  const normalize = (value: string) =>
    normalizeIdentifier(value);

  return questions.map((question) => {
    if (!question.section) return question;
    const sectionKey = normalize(question.section);
    const matches = blueprint.sections.filter(
      (section) =>
        normalize(section.section_name) === sectionKey ||
        normalize(section.section_code) === sectionKey,
    );
    if (matches.length !== 1) return question;
    return matches.length === 1
      ? { ...question, section: matches[0].section_name }
      : question;
  });
}
