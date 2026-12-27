import { getDistinctDisplayMetadata } from "@/lib/display-metadata";

export type PracticeRouteMode = "topic_wise" | "chapter_wise_pyq";

/**
 * Returns true only for tests that genuinely represent Previous Year Questions
 * (either `content_category = 'pyq'` or an explicit historical `exam_year`).
 * Non-PYQ topic-wise or general mock tests return false so unrelated questions
 * never leak into Chapter Wise PYQ.
 */
export function isPyqTestRecord(
  test: Record<string, unknown> | null | undefined,
): boolean {
  if (!test) return false;
  const contentCategory =
    typeof test.content_category === "string"
      ? test.content_category.trim().toLowerCase()
      : "";
  if (contentCategory === "pyq") {
    return true;
  }
  const examYear = Number(test.exam_year);
  return Number.isSafeInteger(examYear) && examYear >= 1950 && examYear <= 2100;
}

export function formatPyqQuestionLabel(
  test: Record<string, unknown> | null | undefined,
): string | null {
  if (!test || !isPyqTestRecord(test)) return null;
  const examYear = Number(test.exam_year);
  const parts = getDistinctDisplayMetadata([
    Number.isSafeInteger(examYear) && examYear >= 1950 ? examYear : null,
    typeof test.exam_shift === "string" ? test.exam_shift : null,
    typeof test.paper_label === "string" ? test.paper_label : null,
  ]);
  return parts.length > 0 ? `PYQ · ${parts.join(" · ")}` : "PYQ";
}
