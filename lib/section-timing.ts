import type { TestRuntimeConfig, TestSectionConfig } from "@/lib/exams";

export type SectionTimingIdentity = {
  sectionKey: string;
  sectionName: string;
};

export type SectionTimingRecord = {
  id: string;
  attempt_id: string;
  section_key: string;
  section_name: string;
  active_time_seconds: number;
  last_active_at: string | null;
};

export function getQuestionSectionTimingSections(
  config: TestRuntimeConfig,
  questions: Array<{ section: string | null }>,
): SectionTimingIdentity[] {
  if (config.sections.length > 0) return [];

  const branchKey = config.selectedBranch
    ? normalizeSectionKey(config.selectedBranch)
    : "";
  const sections = new Map<string, SectionTimingIdentity>();
  for (const question of questions) {
    const sectionName = question.section?.trim() ?? "";
    const baseKey = normalizeSectionKey(sectionName);
    if (!sectionName || !baseKey) continue;

    const sectionKey = branchKey ? `${branchKey}--${baseKey}` : baseKey;
    sections.set(sectionKey, { sectionKey, sectionName });
  }
  return Array.from(sections.values());
}

function normalizeSectionKey(value: string): string {
  return value
    .normalize("NFKD")
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function getSectionBaseKey(section: TestSectionConfig, index: number): string {
  const configuredSlug = section.slug.trim();
  const slug =
    configuredSlug && !/^section-\d+$/i.test(configuredSlug)
      ? configuredSlug
      : section.name;
  return normalizeSectionKey(slug) || `section-${index + 1}`;
}

export function getSectionTimingIdentities(
  config: TestRuntimeConfig,
): SectionTimingIdentity[] {
  if (config.sections.length === 0) {
    return config.sectionTimingSections;
  }

  const branchKey = config.selectedBranch
    ? normalizeSectionKey(config.selectedBranch)
    : "";

  return config.sections.map((section, index) => {
    const baseKey = getSectionBaseKey(section, index);
    return {
      sectionKey: branchKey ? `${branchKey}--${baseKey}` : baseKey,
      sectionName: section.name,
    };
  });
}

export function getSectionTimingIdentity(
  config: TestRuntimeConfig,
  questionSection: string | null,
): SectionTimingIdentity | null {
  if (!questionSection) return null;

  const normalizedQuestionSection = normalizeSectionKey(questionSection);
  if (config.sections.length === 0) {
    const matches = config.sectionTimingSections.filter(
      (section) =>
        normalizeSectionKey(section.sectionName) === normalizedQuestionSection,
    );
    return matches.length === 1 ? matches[0] : null;
  }

  const identities = getSectionTimingIdentities(config);
  const selectedBranchKey = config.selectedBranch
    ? normalizeSectionKey(config.selectedBranch)
    : "";
  const selectedBranchLabel = config.branchSelection?.options.find(
    (option) =>
      normalizeSectionKey(option.value) === selectedBranchKey,
  )?.label;
  const branchAliases = [
    selectedBranchKey,
    selectedBranchLabel ? normalizeSectionKey(selectedBranchLabel) : "",
  ].filter(Boolean);
  const branchHasExplicitSection = config.sections.some(
    (section) =>
      branchAliases.includes(normalizeSectionKey(section.name)) ||
      branchAliases.includes(normalizeSectionKey(section.slug)),
  );
  const matches = config.sections.flatMap((section, index) => {
    const aliases = [
      normalizeSectionKey(section.name),
      normalizeSectionKey(section.slug),
    ].filter(Boolean);
    if (
      config.selectedBranch &&
      !branchHasExplicitSection &&
      normalizeSectionKey(section.name) === "main-stream"
    ) {
      aliases.push(...branchAliases);
    }
    return aliases.includes(normalizedQuestionSection)
      ? [identities[index]]
      : [];
  });
  const uniqueMatches = Array.from(
    new Map(matches.map((identity) => [identity.sectionKey, identity])).values(),
  );
  return uniqueMatches.length === 1 ? uniqueMatches[0] : null;
}
