import { createHash } from "node:crypto";

export type BuilderMode = "automatic" | "manual" | "daily_practice";
export type PracticeMode = "fresh" | "mixed" | "revision" | "smart_adaptive";
export type DifficultyMode = "easy" | "medium" | "hard" | "mixed";
export type QuestionDifficulty = "easy" | "medium" | "hard";
export type DurationMode = "recommended" | "custom";
export type ManualStatusFilter =
  | "all"
  | "unattempted"
  | "attempted"
  | "incorrect"
  | "bookmarked";
export type AnswerVisibilityMode = "exam" | "learning";

export type PrimaryExamRules = {
  examId: number;
  examSlug: string;
  examName: string;
  blueprintId: string | null;
  stageName: string | null;
  maxAllowedQuestions: number;
  fullExamDurationMinutes: number;
  marksPerQuestion: number;
  negativeMarks: number;
  timingMode: "overall";
};

export type BuilderTopicOption = {
  id: number;
  examId: number;
  subjectId: number;
  name: string;
  slug: string;
  isWeakTopic: boolean;
  hasQuestions?: boolean;
};

export type BuilderSubjectOption = {
  id: number;
  examId: number;
  name: string;
  slug: string;
  topics: BuilderTopicOption[];
};

export type BuilderSourceExamOption = {
  id: number;
  slug: string;
  name: string;
  isPrimary: boolean;
  subjects: BuilderSubjectOption[];
};

export type BuilderOptionsPayload = {
  primaryExam: PrimaryExamRules;
  sourceExams: BuilderSourceExamOption[];
  capabilities: {
    hasAnyQuestions: boolean;
    hasBookmarkedQuestions: boolean;
    hasIncorrectQuestions: boolean;
    weakTopicIds: number[];
    dailyPracticeCompletedToday: boolean;
    todayDailyPaperId: string | null;
  };
};

export type BreakdownStat = {
  key: string;
  label: string;
  total: number;
  attempted: number;
  correct: number;
  wrong: number;
  unanswered: number;
  accuracy: number;
  marks: number;
  negativeMarks: number;
  score: number;
};

export type WeakTopicInsight = {
  topicId: number;
  topicName: string;
  subjectName: string | null;
  accuracy: number;
  attempted: number;
  incorrect: number;
};

export type CustomPaperAnalytics = {
  overall: {
    total: number;
    attempted: number;
    correct: number;
    wrong: number;
    unanswered: number;
    accuracy: number;
    marks: number;
    negativeMarks: number;
    score: number;
    maximumScore: number;
  };
  bySubject: BreakdownStat[];
  byTopic: BreakdownStat[];
  bySourceExam: BreakdownStat[];
  weakTopics: WeakTopicInsight[];
};

export type CustomPaperSummary = {
  id: string;
  primaryExamId: number;
  primaryExamSlug: string;
  primaryExamName: string;
  title: string;
  isSaved: boolean;
  builderMode: BuilderMode;
  practiceMode: PracticeMode;
  difficultyMode: DifficultyMode;
  sourceExamIds: number[];
  subjectIds: number[];
  topicIds: number[];
  questionCount: number;
  maxAllowedQuestions: number;
  durationMinutes: number;
  durationMode: DurationMode;
  createdAt: string;
  latestAttempt: {
    id: string;
    status: "in_progress" | "completed" | "abandoned";
    submissionKey: string;
    score: number;
    accuracy: number;
    answeredCount: number;
    submittedAt: string | null;
    startedAt: string;
  } | null;
};

export const INSUFFICIENT_QUESTIONS_MESSAGE =
  "Your selected configuration currently cannot generate a complete paper. Please adjust your topic selection or question count.";

export function isBuilderMode(value: unknown): value is BuilderMode {
  return value === "automatic" || value === "manual" || value === "daily_practice";
}

export function isPracticeMode(value: unknown): value is PracticeMode {
  return (
    value === "fresh" ||
    value === "mixed" ||
    value === "revision" ||
    value === "smart_adaptive"
  );
}

export function isDifficultyMode(value: unknown): value is DifficultyMode {
  return value === "easy" || value === "medium" || value === "hard" || value === "mixed";
}

export function normalizeQuestionDifficulty(value: unknown): QuestionDifficulty {
  if (typeof value !== "string") return "medium";
  const normalized = value.trim().toLowerCase();
  if (normalized === "easy") return "easy";
  if (normalized === "hard") return "hard";
  return "medium";
}

export function isDurationMode(value: unknown): value is DurationMode {
  return value === "recommended" || value === "custom";
}

export function isManualStatusFilter(value: unknown): value is ManualStatusFilter {
  return (
    value === "all" ||
    value === "unattempted" ||
    value === "attempted" ||
    value === "incorrect" ||
    value === "bookmarked"
  );
}

export function normalizePositiveIntArray(value: unknown, maxItems = 200): number[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<number>();
  for (const item of value) {
    const parsed = typeof item === "number" ? item : Number(item);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      unique.add(parsed);
      if (unique.size >= maxItems) break;
    }
  }
  return Array.from(unique);
}

export function computeRecommendedDurationMinutes(
  selectedQuestionCount: number,
  maxAllowedQuestions: number,
  fullExamDurationMinutes: number,
): number {
  const safeCount = Math.max(1, Math.round(selectedQuestionCount));
  const safeMax = Math.max(1, Math.round(maxAllowedQuestions));
  const safeDuration = Math.max(1, Math.round(fullExamDurationMinutes));
  return Math.max(1, Math.round((safeCount / safeMax) * safeDuration));
}

export function computeQuestionContentHashNode(input: {
  questionText: string;
  optionA?: string | null;
  optionB?: string | null;
  optionC?: string | null;
  optionD?: string | null;
}): string {
  const normalize = (value: string | null | undefined) =>
    (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const joined = [
    normalize(input.questionText),
    normalize(input.optionA),
    normalize(input.optionB),
    normalize(input.optionC),
    normalize(input.optionD),
  ].join("\x1f");
  return createHash("sha256").update(joined, "utf8").digest("hex");
}

export function sanitizePaperTitle(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().replace(/\s+/g, " ").slice(0, 120);
  return trimmed.length > 0 ? trimmed : fallback;
}
