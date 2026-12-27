export type TopicQuestionDifficulty = "easy" | "medium" | "hard";
export type TopicDifficultyFilter = TopicQuestionDifficulty | "all";

export interface TopicDifficultyCounts {
  easy: number;
  medium: number;
  hard: number;
  all: number;
}

export interface TopicDifficultySummary {
  hasDifficultyOptions: boolean;
  counts: TopicDifficultyCounts;
  availableFilters: TopicDifficultyFilter[];
}

export interface TopicDifficultyQuestionLike {
  section?: string | null;
}

export const TOPIC_DIFFICULTY_ORDER: readonly TopicDifficultyFilter[] = [
  "easy",
  "medium",
  "hard",
  "all",
];

export function normalizeTopicQuestionDifficulty(
  section: unknown,
): TopicQuestionDifficulty | null {
  if (typeof section !== "string") {
    return null;
  }

  const normalized = section.trim().toLowerCase();
  if (normalized === "easy") {
    return "easy";
  }
  if (normalized === "moderate" || normalized === "medium") {
    return "medium";
  }
  if (normalized === "hard") {
    return "hard";
  }
  return null;
}

export function parseTopicDifficultyFilter(
  value: unknown,
): TopicDifficultyFilter | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "easy") return "easy";
  if (normalized === "medium" || normalized === "moderate") return "medium";
  if (normalized === "hard") return "hard";
  if (
    normalized === "all" ||
    normalized === "all_levels" ||
    normalized === "all-levels"
  ) {
    return "all";
  }
  return null;
}

export function getTopicDifficultyLabel(filter: TopicDifficultyFilter): string {
  switch (filter) {
    case "easy":
      return "Easy";
    case "medium":
      return "Medium";
    case "hard":
      return "Hard";
    case "all":
      return "All Levels";
  }
}

export function summarizeTopicDifficultyCounts(
  questions: readonly TopicDifficultyQuestionLike[],
): TopicDifficultySummary {
  let easy = 0;
  let medium = 0;
  let hard = 0;

  for (const question of questions) {
    const level = normalizeTopicQuestionDifficulty(question.section);
    if (level === "easy") easy += 1;
    else if (level === "medium") medium += 1;
    else if (level === "hard") hard += 1;
  }

  const all = questions.length;
  const hasDifficultyOptions = easy + medium + hard > 0;
  const availableFilters: TopicDifficultyFilter[] = [];

  if (hasDifficultyOptions) {
    if (easy > 0) availableFilters.push("easy");
    if (medium > 0) availableFilters.push("medium");
    if (hard > 0) availableFilters.push("hard");
    if (all > 0) availableFilters.push("all");
  }

  return {
    hasDifficultyOptions,
    counts: {
      easy,
      medium,
      hard,
      all,
    },
    availableFilters,
  };
}

export function filterQuestionsByTopicDifficulty<
  T extends TopicDifficultyQuestionLike,
>(questions: readonly T[], filter: TopicDifficultyFilter): T[] {
  if (filter === "all") {
    return [...questions];
  }

  return questions.filter(
    (question) => normalizeTopicQuestionDifficulty(question.section) === filter,
  );
}

export function computeTopicDifficultyDurationSeconds(
  baseDurationMinutes: number,
  totalQuestionsInTest: number,
  selectedQuestionCount: number,
): number {
  if (selectedQuestionCount <= 0 || baseDurationMinutes <= 0) {
    return 0;
  }

  if (
    totalQuestionsInTest <= 0 ||
    selectedQuestionCount >= totalQuestionsInTest
  ) {
    return Math.max(60, Math.round(baseDurationMinutes * 60));
  }

  return Math.max(
    60,
    Math.round(
      (baseDurationMinutes * 60 * selectedQuestionCount) / totalQuestionsInTest,
    ),
  );
}

export function computeTopicDifficultyDurationMinutes(
  baseDurationMinutes: number,
  totalQuestionsInTest: number,
  selectedQuestionCount: number,
): number {
  const seconds = computeTopicDifficultyDurationSeconds(
    baseDurationMinutes,
    totalQuestionsInTest,
    selectedQuestionCount,
  );
  if (seconds <= 0) return 0;
  return Math.max(1, Math.round(seconds / 60));
}
