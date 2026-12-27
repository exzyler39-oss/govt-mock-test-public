import type { TestRuntimeConfig } from "@/lib/exams";
import {
  resolveTestDifficulty,
  type MockQuestion,
} from "@/lib/mock-tests";

export function buildMockTestBootstrap(
  test: Record<string, unknown>,
  displayNumber: number | null,
  config: TestRuntimeConfig,
  questions: MockQuestion[],
) {
  if (
    typeof test.id !== "number" ||
    typeof test.title !== "string" ||
    typeof test.slug !== "string"
  ) {
    return null;
  }
  const difficulty = resolveTestDifficulty(test.difficulty_level);
  if (!difficulty) return null;

  const questionSections = Array.from(
    new Set(
      questions
        .map((question) => question.section)
        .filter(
          (section): section is string =>
            typeof section === "string" && section.length > 0,
        ),
    ),
  );
  const configuredSectionNames = Array.isArray(test.section_names)
    ? test.section_names.filter(
        (section: unknown): section is string =>
          typeof section === "string",
      )
    : [];
  const hasBlueprint = config.blueprintId !== null;
  const sectionNames = hasBlueprint
    ? configuredSectionNames
    : configuredSectionNames.length > 0
      ? configuredSectionNames
      : questionSections.length > 0
        ? questionSections
        : config.sectionNames;
  const sectionCount = hasBlueprint
    ? config.sections.length > 0
      ? config.sections.length
      : null
    : typeof test.section_count === "number"
      ? test.section_count
      : questionSections.length > 0
        ? questionSections.length
        : config.sectionCount;

  const isDescriptiveOnly =
    config.isDescriptiveTest ||
    (config.isSkillTest && !config.hasDescriptiveComponent);
  const clientQuestions = isDescriptiveOnly
    ? []
    : questions.map((question) =>
          Object.fromEntries(
            Object.entries(question).filter(
              ([key]) => key !== "correct_option" && key !== "explanation",
            ),
          ),
        );
  const clientTest = {
    id: test.id,
    title: test.title,
    slug: test.slug,
    display_number: displayNumber,
    difficulty_level: difficulty,
    ...config,
  };
  if (!isDescriptiveOnly) {
    Object.assign(clientTest, { sectionNames, sectionCount });
  }

  return {
    test: clientTest,
    questions: clientQuestions,
  };
}
