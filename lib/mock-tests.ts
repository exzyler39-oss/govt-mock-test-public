import {
  BANKING_EXAM_SLUGS,
  DEFENCE_EXAM_SLUGS,
  REGULATORY_EXAM_SLUGS,
  RAILWAY_EXAM_SLUGS,
  STATE_LEVEL_EXAM_SLUGS,
  TECHNICAL_EXAM_SLUGS,
  VERIFIED_TEACHING_EXAM_SLUGS,
  getTestRuntimeConfig,
  type ExamSlug,
  type TestRuntimeConfig,
  type TestSectionConfig,
} from "@/lib/exams";

export type MockQuestion = {
  id: number | string;
  question_number: number;
  section: string | null;
  question_text: string;
  option_a?: string | null;
  option_b?: string | null;
  option_c?: string | null;
  option_d?: string | null;
  options?: unknown;
  correct_option?: string | null;
  passage?: string | null;
  explanation?: string | null;
  response_type?: string | null;
};

export type TestDifficulty = "easy" | "moderate" | "hard";

export type TestRecord = Record<string, unknown> & {
  difficulty_level?: TestDifficulty | null;
};

export function resolveTestDifficulty(value: unknown): TestDifficulty | null {
  if (value === undefined || value === null) return "moderate";
  return value === "easy" || value === "moderate" || value === "hard"
    ? value
    : null;
}

export type ValidationIssue = {
  code: string;
  message: string;
};

export type TestValidation = {
  valid: boolean;
  issues: ValidationIssue[];
  config: TestRuntimeConfig;
};

export type SectionScore = {
  name: string;
  total: number;
  correct: number;
  wrong: number;
  unanswered: number;
  marks: number;
  negativeMarks: number;
  score: number;
  accuracy: number;
  qualifyingOnly: boolean;
  qualificationThresholdPercent: number | null;
  responseType: "objective" | "descriptive";
};

export type TestScore = {
  total: number;
  maximumScore: number;
  correct: number;
  wrong: number;
  unanswered: number;
  marks: number;
  negativeMarks: number;
  score: number;
  accuracy: number;
  percentage: number | null;
  sections: SectionScore[];
};

export type SectionTimerState = {
  activeSection: string;
  remaining: Record<string, number>;
  startedAt: number;
  visited: string[];
};

export function createSectionTimerState(
  config: TestRuntimeConfig,
  startedAt: number,
): SectionTimerState | null {
  if (
    config.timingMode !== "sectional" ||
    config.sections.length === 0 ||
    config.sections.some(
      (section) =>
        section.durationSeconds === null ||
        section.durationSeconds <= 0,
    )
  ) {
    return null;
  }

  const firstSection = config.sections[0];
  return {
    activeSection: firstSection.name,
    remaining: Object.fromEntries(
      config.sections.map((section) => [
        section.name,
        section.durationSeconds ?? 0,
      ]),
    ),
    startedAt,
    visited: [firstSection.name],
  };
}

export function restoreSequentialSectionTimerState(
  config: TestRuntimeConfig,
  attemptStartedAt: number,
  now: number,
): SectionTimerState | null {
  if (
    config.timingMode !== "sectional" ||
    !config.sectionOrderSequential ||
    !Number.isFinite(attemptStartedAt) ||
    attemptStartedAt > now ||
    config.sections.length === 0 ||
    config.sections.some(
      (section) =>
        section.durationSeconds === null ||
        section.durationSeconds <= 0,
    )
  ) {
    return null;
  }

  let elapsed = Math.floor((now - attemptStartedAt) / 1000);
  const remaining = Object.fromEntries(
    config.sections.map((section) => [
      section.name,
      section.durationSeconds ?? 0,
    ]),
  );
  let activeIndex = 0;

  while (
    activeIndex < config.sections.length &&
    elapsed >= (config.sections[activeIndex].durationSeconds ?? 0)
  ) {
    const activeSection = config.sections[activeIndex];
    remaining[activeSection.name] = 0;
    elapsed -= activeSection.durationSeconds ?? 0;
    activeIndex += 1;
  }

  if (activeIndex >= config.sections.length) {
    const finalSection = config.sections[config.sections.length - 1];
    return {
      activeSection: finalSection.name,
      remaining,
      startedAt: now,
      visited: config.sections.map((section) => section.name),
    };
  }

  const activeSection = config.sections[activeIndex];
  return {
    activeSection: activeSection.name,
    remaining,
    startedAt: now - elapsed * 1000,
    visited: config.sections
      .slice(0, activeIndex + 1)
      .map((section) => section.name),
  };
}

export function parseSectionTimerState(
  value: unknown,
  config: TestRuntimeConfig,
): SectionTimerState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const state = value as Record<string, unknown>;
  if (
    typeof state.activeSection !== "string" ||
    !Number.isFinite(state.startedAt) ||
    typeof state.startedAt !== "number" ||
    !state.remaining ||
    typeof state.remaining !== "object" ||
    Array.isArray(state.remaining) ||
    !Array.isArray(state.visited) ||
    !state.visited.every((section) => typeof section === "string")
  ) {
    return null;
  }

  const remaining = state.remaining as Record<string, unknown>;
  if (
    !config.sections.some((section) => section.name === state.activeSection) ||
    !config.sections.every((section) => {
      const seconds = remaining[section.name];
      return (
        typeof seconds === "number" &&
        Number.isFinite(seconds) &&
        seconds >= 0 &&
        section.durationSeconds !== null &&
        seconds <= section.durationSeconds
      );
    }) ||
    !state.visited.every((name) =>
      config.sections.some((section) => section.name === name),
    )
  ) {
    return null;
  }

  return {
    activeSection: state.activeSection,
    remaining: Object.fromEntries(
      config.sections.map((section) => [
        section.name,
        remaining[section.name] as number,
      ]),
    ),
    startedAt: state.startedAt,
    visited: [...new Set(state.visited as string[])],
  };
}

export function formatMarks(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 8,
  }).format(value);
}

export function getQuestionOptions(question: MockQuestion): string[] {
  if (Array.isArray(question.options)) {
    return question.options.filter(
      (option): option is string =>
        typeof option === "string" && option.trim().length > 0,
    );
  }

  return [
    question.option_a,
    question.option_b,
    question.option_c,
    question.option_d,
  ].filter(
    (option): option is string =>
      typeof option === "string" && option.trim().length > 0,
  );
}

function normalizeOptionIdentity(value: string): string {
  const normalized = value.trim().toUpperCase();
  const letter = normalized.match(/^(?:OPTION[_ ]?)?([A-Z])$/);

  if (letter) {
    return String(letter[1].charCodeAt(0) - 65);
  }

  const number = normalized.match(/^(?:OPTION[_ ]?)?(\d+)$/);

  return number ? String(Number(number[1]) - 1) : normalized;
}

export function isCorrectQuestionAnswer(
  question: MockQuestion,
  answer: string | undefined,
): boolean {
  if (!answer || typeof question.correct_option !== "string") {
    return false;
  }

  const options = getQuestionOptions(question);
  const correctIdentity = normalizeOptionIdentity(question.correct_option);
  const answerIdentity = normalizeOptionIdentity(answer);

  if (correctIdentity === answerIdentity) {
    return true;
  }

  const correctIndex = Number(correctIdentity);
  const answerIndex = Number(answerIdentity);
  const correctText = Number.isInteger(correctIndex)
    ? options[correctIndex]
    : undefined;

  return Boolean(
    correctText &&
      (answer.trim().toLowerCase() === correctText.trim().toLowerCase() ||
        answerIndex >= 0 &&
          options[answerIndex]?.trim().toLowerCase() ===
            correctText.trim().toLowerCase()),
  );
}

function isValidCorrectOption(question: MockQuestion): boolean {
  if (typeof question.correct_option !== "string") {
    return false;
  }
  const options = getQuestionOptions(question);
  const index = Number(normalizeOptionIdentity(question.correct_option));

  return (
    options.length >= 2 &&
    options.length <= 10 &&
    Number.isInteger(index) &&
    index >= 0 &&
    index < options.length
  );
}

export function validateSectionTransition(
  config: TestRuntimeConfig,
  state: SectionTimerState,
  targetSection: string,
  now: number,
): { allowed: boolean; currentRemaining: number } {
  const currentIndex = config.sections.findIndex(
    (section) => section.name === state.activeSection,
  );
  const targetIndex = config.sections.findIndex(
    (section) => section.name === targetSection,
  );
  const elapsed = Math.floor((now - state.startedAt) / 1000);
  const currentRemaining = Math.max(
    (state.remaining[state.activeSection] ?? 0) - elapsed,
    0,
  );

  if (
    config.timingMode !== "sectional" ||
    currentIndex < 0 ||
    targetIndex < 0 ||
    targetSection === state.activeSection
  ) {
    return { allowed: false, currentRemaining };
  }

  if (config.sectionOrderSequential) {
    return {
      allowed:
        targetIndex === currentIndex + 1 && currentRemaining === 0,
      currentRemaining,
    };
  }

  return {
    allowed: config.allowSectionNavigation,
    currentRemaining,
  };
}

export function validateTestForPublication(
  test: TestRecord,
  questions: MockQuestion[],
  examSlug: ExamSlug,
  runtimeConfig = getTestRuntimeConfig(test),
): TestValidation {
  const config = runtimeConfig;
  const issues: ValidationIssue[] = [];
  const isBankingExam = BANKING_EXAM_SLUGS.includes(
    examSlug as (typeof BANKING_EXAM_SLUGS)[number],
  );
  const isRailwayExam = RAILWAY_EXAM_SLUGS.includes(
    examSlug as (typeof RAILWAY_EXAM_SLUGS)[number],
  );
  const isDefenceExam = DEFENCE_EXAM_SLUGS.includes(
    examSlug as (typeof DEFENCE_EXAM_SLUGS)[number],
  );
  const isStateLevelExam = STATE_LEVEL_EXAM_SLUGS.includes(
    examSlug as (typeof STATE_LEVEL_EXAM_SLUGS)[number],
  );
  const isRegulatoryExam = REGULATORY_EXAM_SLUGS.includes(
    examSlug as (typeof REGULATORY_EXAM_SLUGS)[number],
  );
  const isVerifiedTeachingExam = VERIFIED_TEACHING_EXAM_SLUGS.includes(
    examSlug as (typeof VERIFIED_TEACHING_EXAM_SLUGS)[number],
  );
  const isTechnicalExam = TECHNICAL_EXAM_SLUGS.includes(
    examSlug as (typeof TECHNICAL_EXAM_SLUGS)[number],
  );
  const isRailwayAlpPartB =
    examSlug === "rrb-alp-technician" &&
    /\bpart[\s_-]*b\b/i.test(
      `${config.stage ?? ""} ${config.paper ?? ""} ${config.paperCode ?? ""}`,
    );
  const defencePaperIdentity = [
    config.stage,
    config.stageCode,
    config.paper,
    config.paperCode,
    config.session,
    config.sessionCode,
    config.variantName,
    config.notes,
  ]
    .filter((value): value is string => value !== null)
    .join(" ")
    .toLocaleLowerCase();
  const requiresVerifiedBlueprint =
    isBankingExam ||
    isRailwayExam ||
    isDefenceExam ||
    isStateLevelExam ||
    isRegulatoryExam ||
    isVerifiedTeachingExam ||
    isTechnicalExam;
  const scoredSectionConfigs = config.sections.filter(
    (section) =>
      !section.qualifyingOnly && section.responseType === "objective",
  );
  const hasConfiguredScoredMaximum =
    scoredSectionConfigs.length > 0 &&
    scoredSectionConfigs.every(
      (section) =>
        section.totalMarks !== null ||
        (section.questionCount !== null &&
          (section.marksPerQuestion ?? config.scorePerCorrect) !== null),
    );
  const hasMixedObjectiveMaximum =
    config.hasDescriptiveComponent &&
    !config.isDescriptiveTest &&
    hasConfiguredScoredMaximum;

  if (requiresVerifiedBlueprint && !config.timingModeConfigured) {
    issues.push({
      code: "missing_timing_mode",
      message:
        "The exam blueprint must explicitly configure its timing mode.",
    });
  }
  if (isRailwayExam && config.timingMode !== "overall") {
    issues.push({
      code: "invalid_railway_timing_mode",
      message: "Railway exam blueprints must use an explicitly configured overall timer.",
    });
  }
  if (isDefenceExam && config.timingMode !== "overall") {
    issues.push({
      code: "invalid_defence_timing_mode",
      message: "Defence paper blueprints must use an explicitly configured overall timer.",
    });
  }
  if (isStateLevelExam && config.timingMode !== "overall") {
    issues.push({
      code: "invalid_state_exam_timing_mode",
      message: "State Level exam blueprints must use an explicitly configured overall timer.",
    });
  }
  if (
    isVerifiedTeachingExam &&
    config.timingMode !== "overall"
  ) {
    issues.push({
      code: "invalid_teaching_timing_mode",
      message: "HTET and NVS blueprints must use an explicitly configured overall timer.",
    });
  }
  if (isTechnicalExam && config.timingMode !== "overall") {
    issues.push({
      code: "invalid_technical_exam_timing_mode",
      message:
        "Technical & Engineering exam blueprints must use an explicitly configured overall timer.",
    });
  }
  if (
    isTechnicalExam &&
    config.branchSelection?.required === true &&
    config.branchSelection.options.length === 0
  ) {
    issues.push({
      code: "missing_branch_selection_options",
      message:
        "A required branch selection must define its allowed options in blueprint metadata.",
    });
  }

  if (!test.exam_id || !Number.isFinite(Number(test.exam_id))) {
    issues.push({
      code: "missing_exam",
      message: "The test must reference a valid exam.",
    });
  }

  const blueprintResolutionIssue = test.blueprint_resolution_issue;
  if (
    blueprintResolutionIssue &&
    typeof blueprintResolutionIssue === "object" &&
    "code" in blueprintResolutionIssue &&
    "message" in blueprintResolutionIssue &&
    typeof blueprintResolutionIssue.code === "string" &&
    typeof blueprintResolutionIssue.message === "string"
  ) {
    issues.push({
      code: blueprintResolutionIssue.code,
      message: blueprintResolutionIssue.message,
    });
  }

  if (requiresVerifiedBlueprint && !config.blueprintId) {
    issues.push({
      code: "missing_blueprint",
      message: "This exam must resolve to an exact exam blueprint before publication.",
    });
  }

  if (
    requiresVerifiedBlueprint &&
    config.totalMarks === null &&
    !config.isDescriptiveTest &&
    !hasMixedObjectiveMaximum
  ) {
    issues.push({
      code: "invalid_total_marks",
      message: "A positive maximum mark value is required by the exam blueprint.",
    });
  }

  if (
    config.isDescriptiveTest ||
    (config.isSkillTest && !config.hasDescriptiveComponent)
  ) {
    if (config.isSkillTest && !config.blueprintId) {
      issues.push({
        code: "missing_skill_blueprint",
        message: "A skill test must resolve to an exact skill-test blueprint.",
      });
    } else if (config.isDescriptiveTest && !config.blueprintId) {
      issues.push({
        code: "missing_descriptive_blueprint",
        message:
          "A descriptive test must resolve to an exact exam blueprint.",
      });
    }
    if (
      config.durationSeconds === null ||
      config.durationSeconds <= 0 ||
      (requiresVerifiedBlueprint && !Number.isSafeInteger(config.durationSeconds))
    ) {
      issues.push({
        code: "invalid_skill_duration",
        message: "A positive duration is required for this assessment blueprint.",
      });
    }
    if (
      config.isSkillTest &&
      (config.totalMarks === null || config.totalMarks <= 0)
    ) {
      issues.push({
        code: "invalid_skill_marks",
        message: "A positive maximum mark value is required for this skill-test blueprint.",
      });
    }
    if (requiresVerifiedBlueprint && !config.stage) {
      issues.push({
        code: "missing_stage",
        message: "The assessment blueprint must identify its exam stage.",
      });
    }
    if (requiresVerifiedBlueprint && !config.configurationVerified) {
      issues.push({
        code: "unverified_configuration",
        message: "The assessment must use a verified exam blueprint.",
      });
    }
    if (
      config.hasDescriptiveComponent &&
      config.timingMode !== "overall"
    ) {
      issues.push({
        code: "unsupported_descriptive_timing",
        message:
          "Descriptive responses require a configured overall timer; sectional descriptive timing is not supported.",
      });
    }
    return { valid: issues.length === 0, issues, config };
  }

  if (requiresVerifiedBlueprint && !config.stage) {
    issues.push({
      code: "missing_stage",
      message: "The exam mock must identify its stage.",
    });
  }

  if (
    requiresVerifiedBlueprint && !config.configurationVerified
  ) {
    issues.push({
      code: "unverified_configuration",
      message: "The mock must use a verified exam blueprint for its timing and scoring.",
    });
  }

  if (
    isBankingExam &&
    (config.sectionCount === null || config.sectionCount <= 0)
  ) {
    issues.push({
      code: "missing_section_configuration",
      message: "A Banking mock must configure its section count.",
    });
  }

  if (
    isBankingExam &&
    config.sectionCount !== config.sections.length
  ) {
    issues.push({
      code: "incomplete_section_definitions",
      message:
        "The Banking blueprint section count must match its complete, ordered section definitions.",
    });
  }

  if (
    isRailwayExam &&
    !config.qualifyingOnly &&
    (config.sectionCount === null || config.sectionCount <= 0)
  ) {
    issues.push({
      code: "missing_section_configuration",
      message: "Railway CBT blueprints must define their configured section distribution.",
    });
  }

  if (
    isDefenceExam &&
    config.sections.length > 0 &&
    config.sectionCount !== config.sections.length
  ) {
    issues.push({
      code: "incomplete_section_definitions",
      message: "The Defence blueprint section count must match its complete section definitions.",
    });
  }
  if (
    isVerifiedTeachingExam &&
    (config.sections.length === 0 ||
      config.sectionCount !== config.sections.length ||
      config.sections.some(
        (section) =>
          section.questionCount === null ||
          !Number.isSafeInteger(section.questionCount) ||
          section.questionCount <= 0,
      ))
  ) {
    issues.push({
      code: "incomplete_teaching_section_definitions",
      message:
        "HTET and NVS blueprints must define every section with a positive whole-number question count.",
    });
  }
  if (
    config.hasDescriptiveComponent &&
    !config.isDescriptiveTest &&
    !config.sections.some(
      (section) => section.responseType === "descriptive",
    ) &&
    config.descriptiveTasks.length === 0
  ) {
    issues.push({
      code: "missing_descriptive_section_metadata",
      message:
        "A mixed objective/descriptive blueprint must identify its descriptive sections explicitly.",
    });
  }
  if (
    config.hasDescriptiveComponent &&
    !config.isDescriptiveTest &&
    !questions.some((question) => isDescriptiveQuestion(question, config)) &&
    config.descriptiveTasks.length === 0
  ) {
    issues.push({
      code: "missing_descriptive_tasks",
      message:
        "A mixed assessment must include configured written tasks or question prompts for its descriptive component.",
    });
  }
  if (
    config.hasDescriptiveComponent &&
    !config.isDescriptiveTest &&
    !hasMixedObjectiveMaximum
  ) {
    issues.push({
      code: "missing_objective_maximum",
      message:
        "A mixed assessment must configure the maximum for its automatically scored objective sections.",
    });
  }
  if (
    isVerifiedTeachingExam &&
    examSlug.startsWith("nvs-") &&
    !config.sections.some((section) => section.qualifyingOnly)
  ) {
    issues.push({
      code: "missing_nvs_qualifying_language_section",
      message:
        "NVS blueprints must identify the qualifying language section through blueprint metadata.",
    });
  }
  if (
    isVerifiedTeachingExam &&
    examSlug.startsWith("nvs-") &&
    config.sections.some(
      (section) =>
        section.qualifyingOnly &&
        (section.qualificationThresholdPercent === null ||
          section.qualificationThresholdPercent < 0 ||
          section.qualificationThresholdPercent > 100),
    )
  ) {
    issues.push({
      code: "missing_nvs_language_qualification_threshold",
      message:
        "Each NVS qualifying language section must include its configured qualification threshold.",
    });
  }
  if (
    isStateLevelExam &&
    config.sections.length > 0 &&
    (config.sectionCount !== config.sections.length ||
      config.sections.some(
        (section) =>
          section.questionCount === null ||
          !Number.isSafeInteger(section.questionCount) ||
          section.questionCount <= 0,
      ))
  ) {
    issues.push({
      code: "incomplete_section_definitions",
      message:
        "State Level blueprints with sections must define each section and its positive whole-number question count.",
    });
  }

  if (
    examSlug === "nda" &&
    /\bgat\b|general ability test/i.test(defencePaperIdentity)
  ) {
    const english = config.sections.filter((section) =>
      /\benglish\b/i.test(section.name),
    );
    const otherSections = config.sections.filter(
      (section) => !/\benglish\b/i.test(section.name),
    );
    if (
      config.sections.length !== 2 ||
      english.length !== 1 ||
      english[0]?.questionCount !== 50 ||
      otherSections.length !== 1 ||
      otherSections[0]?.questionCount !== 100
    ) {
      issues.push({
        code: "invalid_nda_gat_sections",
        message: "NDA GAT must configure its English 50-question section and 100-question remaining section.",
      });
    }
  }

  if (
    examSlug === "indian-coast-guard" &&
    /\bnavik[\s_-]*db\b/i.test(defencePaperIdentity)
  ) {
    const expectedCounts: Record<string, number> = {
      maths: 20,
      science: 10,
      english: 15,
      reasoning: 10,
      generalKnowledge: 5,
    };
    const matchedCategories = new Map<string, number>();
    for (const section of config.sections) {
      const sectionName = section.name
        .toLocaleLowerCase()
        .replace(/[^a-z0-9]/g, "");
      const category =
        sectionName.includes("math")
          ? "maths"
          : sectionName.includes("science")
            ? "science"
            : sectionName.includes("english")
              ? "english"
              : sectionName.includes("reasoning")
                ? "reasoning"
                : sectionName.includes("generalknowledge") ||
                    sectionName.includes("generalawareness") ||
                    sectionName === "gk"
                  ? "generalKnowledge"
                  : null;
      if (category) matchedCategories.set(category, section.questionCount ?? -1);
    }
    if (
      config.sections.length !== 5 ||
      Object.entries(expectedCounts).some(
        ([category, count]) => matchedCategories.get(category) !== count,
      )
    ) {
      issues.push({
        code: "invalid_coast_guard_navik_db_sections",
        message: "Coast Guard Navik DB must configure Maths 20, Science 10, English 15, Reasoning 10, and GK 5 questions.",
      });
    }
  }

  if (
    examSlug === "indian-coast-guard" &&
    /\bnavik[\s_-]*gd\b/i.test(defencePaperIdentity) &&
    (config.sections.length !== 1 ||
      config.sections[0]?.questionCount !== 50 ||
      !/math/i.test(config.sections[0]?.name ?? "") ||
      !/phys/i.test(config.sections[0]?.name ?? ""))
  ) {
    issues.push({
      code: "invalid_coast_guard_navik_gd_sections",
      message: "Coast Guard Navik GD must configure one 50-question Maths & Physics section.",
    });
  }

  if (
    isDefenceExam &&
    config.sections.some(
      (section) =>
        section.questionCount === null ||
        !Number.isSafeInteger(section.questionCount) ||
        section.questionCount <= 0,
    )
  ) {
    issues.push({
      code: "incomplete_section_question_counts",
      message: "Every configured Defence section must define a positive whole-number question count.",
    });
  }

  if (
    isRailwayExam &&
    config.sections.length > 0 &&
    config.sectionCount !== config.sections.length
  ) {
    issues.push({
      code: "incomplete_section_definitions",
      message: "The Railway blueprint section count must match its complete section definitions.",
    });
  }

  if (config.qualifyingOnly && (
    config.qualificationThresholdPercent === null ||
    config.qualificationThresholdPercent < 0 ||
    config.qualificationThresholdPercent > 100
  )) {
    issues.push({
      code: "invalid_qualification_threshold",
      message: "A qualifying-only paper must define a qualification threshold from 0 to 100 percent.",
    });
  }
  if (
    config.sectionalCutoffPercent !== null &&
    (config.sectionalCutoffPercent < 0 ||
      config.sectionalCutoffPercent > 100)
  ) {
    issues.push({
      code: "invalid_sectional_cutoff",
      message: "A sectional cutoff must be configured from 0 to 100 percent.",
    });
  }
  if (
    config.sections.some(
      (section) =>
        section.qualificationThresholdPercent !== null &&
        (section.qualificationThresholdPercent < 0 ||
          section.qualificationThresholdPercent > 100),
    )
  ) {
    issues.push({
      code: "invalid_sectional_cutoff",
      message: "Section qualification cutoffs must be configured from 0 to 100 percent.",
    });
  }
  if (isRailwayAlpPartB && !config.qualifyingOnly) {
    issues.push({
      code: "missing_qualification_metadata",
      message: "RRB ALP CBT 2 Part B must be explicitly configured as qualifying-only.",
    });
  }

  if (
    config.totalQuestions === null ||
    config.totalQuestions <= 0 ||
    config.totalQuestions !== questions.length
  ) {
    issues.push({
      code: "question_count_mismatch",
      message: `Configured question count must match the ${questions.length} inserted questions.`,
    });
  }

  if (
    config.durationSeconds === null ||
    config.durationSeconds <= 0 ||
    (requiresVerifiedBlueprint && !Number.isSafeInteger(config.durationSeconds))
  ) {
    issues.push({
      code: "invalid_duration",
      message: "A positive test duration is required.",
    });
  }

  const hasSectionMarks =
    scoredSectionConfigs.length > 0 &&
    scoredSectionConfigs.every(
      (section) =>
        section.marksPerQuestion !== null && section.marksPerQuestion > 0,
    );
  if (
    (config.scorePerCorrect === null || config.scorePerCorrect <= 0) &&
    !hasSectionMarks
  ) {
    issues.push({
      code: "invalid_marks",
      message:
        "Positive marks per correct answer must be configured overall or for every section.",
    });
  }

  const hasSectionNegativeMarks =
    scoredSectionConfigs.length > 0 &&
    scoredSectionConfigs.every(
      (section) =>
        section.negativeMarks !== null && section.negativeMarks >= 0,
    );
  if (
    (config.negativeMarks === null || config.negativeMarks < 0) &&
    !hasSectionNegativeMarks
  ) {
    issues.push({
      code: "invalid_negative_marks",
      message:
        "Negative marking must be configured overall or for every section; use 0 when there is no penalty.",
    });
  }

  if (config.totalMarks !== null && config.totalMarks <= 0) {
    issues.push({
      code: "invalid_total_marks",
      message: "Total marks must be greater than zero when configured.",
    });
  }

  const questionNumbers = new Set<number>();
  for (const question of questions) {
    if (
      !Number.isInteger(question.question_number) ||
      question.question_number <= 0 ||
      questionNumbers.has(question.question_number)
    ) {
      issues.push({
        code: "invalid_question_number",
        message: `Question number ${question.question_number} is invalid or duplicated.`,
      });
    }
    questionNumbers.add(question.question_number);

    if (typeof question.question_text !== "string" || !question.question_text.trim()) {
      issues.push({
        code: "missing_question_text",
        message: `Question ${question.question_number} has no question text.`,
      });
      continue;
    }

    if (
      !isDescriptiveQuestion(question, config) &&
      !isValidCorrectOption(question)
    ) {
      issues.push({
        code: "invalid_answer_options",
        message: `Question ${question.question_number} must have valid options and a matching correct answer.`,
      });
    }

    if (
      !question.section?.trim() &&
      (config.sections.length > 0 || config.sectionNames.length > 0)
    ) {
      issues.push({
        code: "missing_question_section",
        message: `Question ${question.question_number} must belong to a section.`,
      });
    }
  }

  const normalizeSection = (value: string) =>
    value.trim().toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
  const sectionConfig = new Map(
    config.sections.map((section) => [
      normalizeSection(section.name),
      section,
    ]),
  );
  const configuredSectionKeys = new Set(sectionConfig.keys());
  const actualCounts = new Map<string, number>();
  const actualSectionNames = new Set<string>();

  for (const question of questions) {
    if (question.section) {
      const normalizedName = normalizeSection(question.section);
      actualSectionNames.add(question.section);
      const matchingSections = config.sections.filter(
        (section) =>
          normalizeSection(section.name) === normalizedName ||
          normalizeSection(section.slug) === normalizedName,
      );
      if (config.sections.length > 0 && matchingSections.length !== 1) {
        issues.push({
          code: matchingSections.length === 0
            ? "unconfigured_question_section"
            : "ambiguous_question_section",
          message:
            matchingSections.length === 0
              ? `Question ${question.question_number} uses section "${question.section}" which is not present in the selected blueprint.`
              : `Question ${question.question_number} uses section "${question.section}" which matches more than one blueprint section.`,
        });
        continue;
      }
      const canonicalName =
        matchingSections[0]?.name ?? question.section;
      actualCounts.set(
        canonicalName,
        (actualCounts.get(canonicalName) ?? 0) + 1,
      );
    }
  }

  if (config.sections.length === 0 && config.sectionNames.length > 0) {
    const configuredNames = new Set(config.sectionNames.map(normalizeSection));
    const actualNames = new Set(
      Array.from(actualSectionNames).map(normalizeSection),
    );
    if (
      configuredNames.size !== config.sectionNames.length ||
      configuredNames.size !== actualNames.size ||
      Array.from(configuredNames).some((name) => !actualNames.has(name))
    ) {
      issues.push({
        code: "section_names_mismatch",
        message:
          "Configured section names must match the question sections exactly.",
      });
    }
  }

  if (
    config.sections.length === 0 &&
    config.sectionCount !== null &&
    actualSectionNames.size !== config.sectionCount
  ) {
    issues.push({
      code: "section_count_mismatch",
      message: `Configured section count (${config.sectionCount}) does not match the ${actualSectionNames.size} sections in the questions.`,
    });
  }

  if (config.sections.length > 0) {
    if (isBankingExam || isRailwayExam) {
      const sectionNames = config.sections.map((section) =>
        normalizeSection(section.name),
      );
      const sectionSlugs = config.sections.map((section) =>
        normalizeSection(section.slug),
      );
      if (
        new Set(sectionNames).size !== sectionNames.length ||
        new Set(sectionSlugs).size !== sectionSlugs.length
      ) {
        issues.push({
          code: "duplicate_section_definition",
          message:
            "Blueprint sections must have unique names and identifiers.",
        });
      }

      if (
        (isBankingExam && config.timingMode === "sectional" ||
          isRailwayExam && !config.qualifyingOnly) &&
        config.sections.some(
          (section) =>
            section.questionCount === null ||
            !Number.isSafeInteger(section.questionCount) ||
            section.questionCount <= 0,
        )
      ) {
        issues.push({
          code: "incomplete_section_question_counts",
          message:
            "Every configured exam section must define a positive whole-number question count.",
        });
      }
    }

    const sectionCountsAreComplete = config.sections.every(
      (section) => section.questionCount !== null,
    );
    const configuredTotal = config.sections.reduce(
      (sum, section) => sum + (section.questionCount ?? 0),
      0,
    );
    if (sectionCountsAreComplete && configuredTotal !== questions.length) {
      issues.push({
        code: "section_question_count_mismatch",
        message: "Configured section question counts must add up to the test question count.",
      });
    }

    for (const section of config.sections) {
      if (section.questionCount !== null && section.questionCount <= 0) {
        issues.push({
          code: "invalid_section_question_count",
          message: `${section.name} must configure a positive question count.`,
        });
      }

      if (
        section.questionCount !== null &&
        (actualCounts.get(section.name) ?? 0) !== section.questionCount
      ) {
        issues.push({
          code: "section_question_count_mismatch",
          message: `${section.name} has ${actualCounts.get(section.name) ?? 0} questions but is configured for ${section.questionCount ?? 0}.`,
        });
      }

      if (
        section.marksPerQuestion !== null &&
        section.marksPerQuestion <= 0
      ) {
        issues.push({
          code: "invalid_section_marks",
          message: `${section.name} must have positive marks per correct answer.`,
        });
      }

      if (
        isBankingExam &&
        section.totalMarks !== null &&
        section.questionCount !== null &&
        section.marksPerQuestion === null &&
        config.scorePerCorrect !== null &&
        Math.abs(
          section.totalMarks -
            section.questionCount * config.scorePerCorrect,
        ) > 0.0001
      ) {
        issues.push({
          code: "ambiguous_section_marks",
          message:
            `${section.name} has a configured section maximum that conflicts with the overall marks-per-question value; its scoring cannot be safely inferred.`,
        });
      }

      if (section.negativeMarks !== null && section.negativeMarks < 0) {
        issues.push({
          code: "invalid_section_negative_marks",
          message: `${section.name} negative marks must be zero or greater.`,
        });
      }

      if (section.totalMarks !== null && section.totalMarks <= 0) {
        issues.push({
          code: "invalid_section_total_marks",
          message: `${section.name} total marks must be greater than zero.`,
        });
      }
    }

    const scoredSections = config.sections.filter(
      (section) =>
        !section.qualifyingOnly && section.responseType === "objective",
    );
    const sectionMaximumsAreComplete = scoredSections.every(
      (section) =>
        section.totalMarks !== null ||
        (section.questionCount !== null &&
          (section.marksPerQuestion ?? config.scorePerCorrect) !== null),
    );
    if (
      config.totalMarks !== null &&
      sectionMaximumsAreComplete &&
      !isBankingExam &&
      !config.hasDescriptiveComponent
    ) {
      const maximumMarks = scoredSections.reduce(
        (sum, section) =>
          sum +
          (section.totalMarks ??
            (section.questionCount ?? 0) *
              (section.marksPerQuestion ?? config.scorePerCorrect ?? 0)),
        0,
      );
      if (Math.abs(maximumMarks - config.totalMarks) > 0.0001) {
        issues.push({
          code: "total_marks_mismatch",
          message: "Configured total marks do not match section question counts and marks per question.",
        });
      }
    }

    for (const sectionName of actualCounts.keys()) {
      if (!configuredSectionKeys.has(normalizeSection(sectionName))) {
        issues.push({
          code: "unconfigured_question_section",
          message: `${sectionName} has questions but no section configuration.`,
        });
      }
    }
  }

  if (
    config.timingMode === "sectional" &&
    (config.sections.length === 0 ||
      config.sections.some(
        (section) =>
          section.durationSeconds === null ||
          section.durationSeconds <= 0 ||
          !Number.isSafeInteger(section.durationSeconds),
      ))
  ) {
    issues.push({
      code: "invalid_section_timing",
      message: "Every section must have a positive duration when sectional timing is enabled.",
    });
  }

  if (
    config.timingMode === "sectional" &&
    config.durationSeconds !== null &&
    config.sections.every(
    (section) => section.durationSeconds !== null,
    )
  ) {
    const sectionalDuration = config.sections.reduce(
    (sum, section) => sum + (section.durationSeconds ?? 0),
    0,
    );
    if (Math.abs(sectionalDuration - config.durationSeconds) > 0.001) {
    issues.push({
      code: "section_duration_mismatch",
      message:
        "The sum of section timers does not match the configured overall duration.",
    });
    }
  }

  return { valid: issues.length === 0, issues, config };
}

function sectionSettings(
  name: string | null,
  config: TestRuntimeConfig,
): TestSectionConfig | undefined {
  if (!name) return undefined;
  const normalize = (value: string) =>
    value.trim().toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
  const normalizedName = normalize(name);
  const matches = config.sections.filter(
    (section) =>
      normalize(section.name) === normalizedName ||
      normalize(section.slug) === normalizedName,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function isDescriptiveQuestion(
  question: MockQuestion,
  config: TestRuntimeConfig,
): boolean {
  return (
    (typeof question.response_type === "string" &&
      /\b(descriptive|written|text|essay|letter|precis)\b/i.test(
        question.response_type,
      ) &&
      !/\b(objective|mcq)\b/i.test(question.response_type)) ||
    sectionSettings(question.section, config)?.responseType === "descriptive"
  );
}

function decimalPrecision(value: number): number {
  const [coefficient, exponentValue] = value.toString().toLowerCase().split("e");
  const fractionLength = coefficient.split(".")[1]?.length ?? 0;
  const exponent = exponentValue ? Number(exponentValue) : 0;
  return Math.max(0, fractionLength - exponent);
}

function toDecimalUnits(value: number, precision: number): bigint {
  const source = value.toString().toLowerCase();
  const sign = source.startsWith("-") ? BigInt(-1) : BigInt(1);
  const unsigned = source.replace(/^[+-]/, "");
  const [coefficient, exponentValue] = unsigned.split("e");
  const exponent = exponentValue ? Number(exponentValue) : 0;
  const [whole, fraction = ""] = coefficient.split(".");
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, "");
  const shift = precision - fraction.length + exponent;
  const magnitude = BigInt(digits || "0") *
    (BigInt(10) ** BigInt(Math.max(0, shift)));
  if (shift < 0) {
    return sign * (magnitude / (BigInt(10) ** BigInt(-shift)));
  }
  return sign * magnitude;
}

function fromDecimalUnits(value: bigint, precision: number): number {
  return Number(value) / (10 ** precision);
}

export function scoreTest(
  questions: MockQuestion[],
  answers: Record<string, string>,
  config: TestRuntimeConfig,
): TestScore {
  const configuredMarks = [
    config.scorePerCorrect ?? 0,
    config.negativeMarks ?? 0,
    config.unansweredMarks,
    ...config.sections.flatMap((section) => [
      section.marksPerQuestion ?? 0,
      section.negativeMarks ?? 0,
      section.unansweredMarks ?? 0,
      section.totalMarks ?? 0,
    ]),
  ];
  const precision = Math.max(0, ...configuredMarks.map(decimalPrecision));
  const toUnits = (value: number) => toDecimalUnits(value, precision);
  const toNumber = (value: bigint) => fromDecimalUnits(value, precision);
  const sections = new Map<string, SectionScore>();
  const sectionMarks = new Map<string, bigint>();
  const sectionNegativeMarks = new Map<string, bigint>();
  const sectionScores = new Map<string, bigint>();

  for (const section of config.sections) {
    sections.set(section.name, {
      name: section.name,
      total: 0,
      correct: 0,
      wrong: 0,
      unanswered: 0,
      marks: 0,
      negativeMarks: 0,
      score: 0,
      accuracy: 0,
      qualifyingOnly: section.qualifyingOnly,
      qualificationThresholdPercent: section.qualificationThresholdPercent,
      responseType: section.responseType,
    });
    sectionMarks.set(section.name, BigInt(0));
    sectionNegativeMarks.set(section.name, BigInt(0));
    sectionScores.set(section.name, BigInt(0));
  }

  let correct = 0;
  let wrong = 0;
  let unanswered = 0;
  let marksUnits = BigInt(0);
  let negativeMarksUnits = BigInt(0);
  let unansweredScoreUnits = BigInt(0);

  for (const question of questions) {
    const name = question.section ?? "Unsectioned";
    const sectionConfig = sectionSettings(name, config);
    const section = sections.get(name) ?? {
      name,
      total: 0,
      correct: 0,
      wrong: 0,
      unanswered: 0,
      marks: 0,
      negativeMarks: 0,
      score: 0,
      accuracy: 0,
      qualifyingOnly: sectionConfig?.qualifyingOnly === true,
      qualificationThresholdPercent:
        sectionConfig?.qualificationThresholdPercent ?? null,
      responseType: sectionConfig?.responseType ?? "objective",
    };
    sections.set(name, section);
    const answer =
      answers[String(question.id)] ??
      answers[String(question.question_number)];

    section.total += 1;
    if (isDescriptiveQuestion(question, config)) {
      sections.set(name, section);
      continue;
    }
    const countsTowardMainScore = sectionConfig?.qualifyingOnly !== true;

    if (!answer) {
      if (countsTowardMainScore) unanswered += 1;
      section.unanswered += 1;
      const blankMarks = sectionConfig?.unansweredMarks ?? config.unansweredMarks;
      const blankUnits = toUnits(blankMarks);
      if (countsTowardMainScore) unansweredScoreUnits += blankUnits;
      sectionScores.set(
        name,
        (sectionScores.get(name) ?? BigInt(0)) + blankUnits,
      );
      continue;
    }

    if (isCorrectQuestionAnswer(question, answer)) {
      const questionMarks =
        sectionConfig?.marksPerQuestion ?? config.scorePerCorrect ?? 0;
      const questionMarkUnits = toUnits(questionMarks);
      if (countsTowardMainScore) {
        correct += 1;
        marksUnits += questionMarkUnits;
      }
      section.correct += 1;
      sectionMarks.set(
        name,
        (sectionMarks.get(name) ?? BigInt(0)) + questionMarkUnits,
      );
      sectionScores.set(
        name,
        (sectionScores.get(name) ?? BigInt(0)) + questionMarkUnits,
      );
    } else {
      const questionNegative =
        sectionConfig?.negativeMarks ?? config.negativeMarks ?? 0;
      const questionNegativeUnits = toUnits(questionNegative);
      if (countsTowardMainScore) {
        wrong += 1;
        negativeMarksUnits += questionNegativeUnits;
      }
      section.wrong += 1;
      sectionNegativeMarks.set(
        name,
        (sectionNegativeMarks.get(name) ?? BigInt(0)) +
          questionNegativeUnits,
      );
      sectionScores.set(
        name,
        (sectionScores.get(name) ?? BigInt(0)) -
          questionNegativeUnits,
      );
    }

    sections.set(name, section);
  }

  for (const section of sections.values()) {
    const attempted = section.correct + section.wrong;
    section.accuracy = attempted > 0 ? (section.correct / attempted) * 100 : 0;
    section.marks = toNumber(sectionMarks.get(section.name) ?? BigInt(0));
    section.negativeMarks = toNumber(
      sectionNegativeMarks.get(section.name) ?? BigInt(0),
    );
    section.score = toNumber(sectionScores.get(section.name) ?? BigInt(0));
  }

  const attempted = correct + wrong;
  const scoreUnits =
    marksUnits - negativeMarksUnits + unansweredScoreUnits;
  const scoredSections = config.sections.filter(
    (section) =>
      !section.qualifyingOnly && section.responseType === "objective",
  );
  const configuredSectionTotals = scoredSections.map((section) =>
    section.totalMarks ??
    (section.questionCount !== null &&
    (section.marksPerQuestion ?? config.scorePerCorrect) !== null
      ? section.questionCount *
        (section.marksPerQuestion ?? config.scorePerCorrect ?? 0)
      : null),
  );
  const qualifyingSectionsExist = config.sections.some(
    (section) => section.qualifyingOnly,
  );
  const hasCompleteScoredSectionTotals =
    configuredSectionTotals.length > 0 &&
    configuredSectionTotals.every(
      (sectionTotal): sectionTotal is number => sectionTotal !== null,
    );
  const hasDescriptiveSections = config.sections.some(
    (section) => section.responseType === "descriptive",
  );
  const totalMarksUnits =
    (qualifyingSectionsExist || hasDescriptiveSections) &&
    hasCompleteScoredSectionTotals
      ? configuredSectionTotals.reduce(
            (sum, sectionTotal) => sum + toUnits(sectionTotal),
            BigInt(0),
          )
      : config.hasDescriptiveComponent
        ? BigInt(0)
      : config.totalMarks !== null
        ? toUnits(config.totalMarks)
        : hasCompleteScoredSectionTotals
          ? configuredSectionTotals.reduce(
              (sum, sectionTotal) => sum + toUnits(sectionTotal),
              BigInt(0),
            )
          : questions.reduce((sum, question) => {
            const section = sectionSettings(question.section, config);
            if (
              section?.qualifyingOnly ||
              isDescriptiveQuestion(question, config)
            ) return sum;
            const questionMarks =
              section?.marksPerQuestion ??
              config.displayMarksPerCorrect ??
              config.scorePerCorrect ??
              0;
            return sum + toUnits(questionMarks);
          }, BigInt(0));
  const totalMarks = toNumber(totalMarksUnits);
  const score = toNumber(scoreUnits);
  const marks = toNumber(marksUnits);
  const negativeMarks = toNumber(negativeMarksUnits);

  return {
    total: questions.length,
    maximumScore: totalMarks,
    correct,
    wrong,
    unanswered,
    marks,
    negativeMarks,
    score,
    accuracy: attempted > 0 ? (correct / attempted) * 100 : 0,
    percentage: totalMarks > 0 ? (score / totalMarks) * 100 : null,
    sections: Array.from(sections.values()),
  };
}
