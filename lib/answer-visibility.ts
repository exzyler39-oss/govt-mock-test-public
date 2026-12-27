export type AnswerVisibilityMode = "exam" | "learning";

export function isAnswerVisibilityMode(
  value: unknown,
): value is AnswerVisibilityMode {
  return value === "exam" || value === "learning";
}

export function getAnswerVisibilityMode(value: unknown): AnswerVisibilityMode {
  return value === "learning" ? "learning" : "exam";
}
