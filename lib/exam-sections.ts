export type ExamCategoryRecord = {
  code: string;
  name: string;
  description: string | null;
  display_order: number;
};

export type CanonicalExamSectionCode =
  | "general_mock"
  | "pyq"
  | "most_expected"
  | "topic_wise"
  | "chapter_wise_pyq"
  | "custom_paper_builder";

export type ExamSectionDefinition = {
  code: CanonicalExamSectionCode;
  name: string;
  description: string;
  ctaLabel: string;
  displayOrder: number;
  icon: "practice" | "archive" | "focus" | "topic" | "chapters" | "builder";
};

export const CANONICAL_EXAM_SECTIONS: readonly ExamSectionDefinition[] = [
  {
    code: "general_mock",
    name: "General Mock Test",
    description: "Practice complete exam-level mock tests.",
    ctaLabel: "View tests",
    displayOrder: 1,
    icon: "practice",
  },
  {
    code: "pyq",
    name: "PYQs",
    description: "Practice previous-year examination papers.",
    ctaLabel: "View tests",
    displayOrder: 2,
    icon: "archive",
  },
  {
    code: "most_expected",
    name: "Most Expected",
    description: "Practice important expected questions.",
    ctaLabel: "View tests",
    displayOrder: 3,
    icon: "focus",
  },
  {
    code: "topic_wise",
    name: "Topic Wise Questions",
    description: "Practice questions by individual topics.",
    ctaLabel: "Browse subjects",
    displayOrder: 4,
    icon: "topic",
  },
  {
    code: "chapter_wise_pyq",
    name: "Chapter Wise PYQ",
    description: "Practice previous-year questions chapter by chapter.",
    ctaLabel: "Browse chapters",
    displayOrder: 5,
    icon: "chapters",
  },
  {
    code: "custom_paper_builder",
    name: "Custom Paper Builder",
    description: "Create personalized mock papers automatically or manually.",
    ctaLabel: "Open builder",
    displayOrder: 6,
    icon: "builder",
  },
] as const;

const SECTION_BY_CODE = new Map<string, ExamSectionDefinition>(
  CANONICAL_EXAM_SECTIONS.map((section) => [section.code, section]),
);

export function getCanonicalExamSection(
  code: string,
): ExamSectionDefinition | undefined {
  return SECTION_BY_CODE.get(code.trim().toLowerCase());
}

export function normalizeExamCategories(
  rawCategories: readonly ExamCategoryRecord[],
): ExamCategoryRecord[] {
  const byCode = new Map<string, ExamCategoryRecord>();
  for (const row of rawCategories) {
    const normalizedCode = row.code.trim().toLowerCase();
    if (!byCode.has(normalizedCode)) {
      byCode.set(normalizedCode, row);
    }
  }

  const normalized: ExamCategoryRecord[] = CANONICAL_EXAM_SECTIONS.map(
    (section) => {
      const existing = byCode.get(section.code);
      return {
        code: section.code,
        name: section.name,
        description: section.description,
        display_order: section.displayOrder,
        ...(existing?.description && !section.description
          ? { description: existing.description }
          : {}),
      };
    },
  );

  let nextOrder = CANONICAL_EXAM_SECTIONS.length + 1;
  for (const row of rawCategories) {
    const normalizedCode = row.code.trim().toLowerCase();
    if (SECTION_BY_CODE.has(normalizedCode)) continue;
    normalized.push({
      code: row.code,
      name: row.name,
      description: row.description,
      display_order: nextOrder++,
    });
  }

  return normalized;
}

export function getExamSectionTitle(category: {
  code: string;
  name: string;
}): string {
  return getCanonicalExamSection(category.code)?.name ?? category.name;
}

export function getExamSectionDescription(category: {
  code: string;
  description?: string | null;
}): string {
  const canonical = getCanonicalExamSection(category.code);
  if (canonical) return canonical.description;
  return category.description?.trim() || "Explore tests in this category.";
}

export function getExamSectionCtaLabel(code: string): string {
  return getCanonicalExamSection(code)?.ctaLabel ?? "View tests";
}

export function getExamSectionHref(
  examPath: string,
  examSlug: string,
  categoryCode: string,
  decorateStatePath?: (path: string) => string,
): string {
  const normalizedCode = categoryCode.trim().toLowerCase();
  const encodedSlug = encodeURIComponent(examSlug);
  if (normalizedCode === "topic_wise") {
    return `/exams/topic-wise/${encodedSlug}`;
  }
  if (normalizedCode === "chapter_wise_pyq") {
    return `/exams/chapter-wise-pyq/${encodedSlug}`;
  }
  if (normalizedCode === "custom_paper_builder") {
    return `/exams/custom-paper-builder/${encodedSlug}`;
  }
  const baseTarget = `${examPath}/${categoryCode}`;
  return decorateStatePath ? decorateStatePath(baseTarget) : baseTarget;
}
