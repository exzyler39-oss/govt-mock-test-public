import {
  getCanonicalExamSection,
  getExamSectionTitle,
} from "@/lib/exam-sections";

export type CatalogCardIconVariant =
  | "exam"
  | "practice"
  | "archive"
  | "focus"
  | "topic"
  | "chapters"
  | "builder";

export function displayCategoryName(category: {
  code: string;
  name: string;
}): string {
  return getExamSectionTitle(category);
}

export function getCategoryIcon(
  code: string,
): "practice" | "archive" | "focus" | "topic" | "chapters" | "builder" {
  const canonical = getCanonicalExamSection(code);
  if (canonical) return canonical.icon;
  const normalizedCode = code.toLowerCase();
  if (normalizedCode === "custom_paper_builder") return "builder";
  if (normalizedCode === "chapter_wise_pyq") return "chapters";
  if (normalizedCode === "topic_wise") return "topic";
  if (normalizedCode.includes("pyq")) return "archive";
  if (normalizedCode.includes("expected")) return "focus";
  return "practice";
}

export function CatalogCardIcon({
  variant,
}: {
  variant: CatalogCardIconVariant;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
        variant === "exam"
          ? "border-violet-300/15 bg-violet-300/[0.07] text-violet-200"
          : "border-cyan-300/15 bg-cyan-300/[0.07] text-cyan-200"
      }`}
    >
      <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5">
        {variant === "exam" && (
          <>
            <path
              d="M7.5 4.75h9a2 2 0 0 1 2 2v12.5h-13V6.75a2 2 0 0 1 2-2Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path
              d="M9 9h6M9 12.5h6M9 16h3"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </>
        )}
        {variant === "practice" && (
          <>
            <path
              d="M4.75 6.5A2.25 2.25 0 0 1 7 4.25h10A2.25 2.25 0 0 1 19.25 6.5v13.25H7a2.25 2.25 0 0 1-2.25-2.25V6.5Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path
              d="M8.5 8h7M8.5 11.5h7M8.5 15h4"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </>
        )}
        {variant === "archive" && (
          <>
            <path
              d="M5 5.25h14v14H5zM8 8.25h8M8 11.75h8M8 15.25h5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <path
              d="M8 2.75v2.5M16 2.75v2.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </>
        )}
        {variant === "focus" && (
          <path
            d="m12 3.75 2.55 5.17 5.7.83-4.12 4.02.97 5.68L12 16.77l-5.1 2.68.97-5.68-4.12-4.02 5.7-.83L12 3.75Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        )}
        {variant === "topic" && (
          <>
            <path
              d="M12 4.25v4.5M7 8.75h10M7 8.75v3.5m10-3.5v3.5M7 12.25h10M7 12.25v4.5m10-4.5v4.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="3.75" r="1.5" fill="currentColor" />
            <circle cx="7" cy="18.25" r="1.5" fill="currentColor" />
            <circle cx="17" cy="18.25" r="1.5" fill="currentColor" />
          </>
        )}
        {variant === "chapters" && (
          <>
            <path
              d="M4.75 5.5A1.75 1.75 0 0 1 6.5 3.75h4.25c.7 0 1.25.56 1.25 1.25v14.25c0-.69-.56-1.25-1.25-1.25H6.5a1.75 1.75 0 0 1-1.75-1.75V5.5ZM19.25 5.5a1.75 1.75 0 0 0-1.75-1.75h-4.25c-.69 0-1.25.56-1.25 1.25v14.25c0-.69.56-1.25 1.25-1.25h4.25a1.75 1.75 0 0 0 1.75-1.75V5.5Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </>
        )}
        {variant === "builder" && (
          <>
            <path
              d="M4.75 7.5h14.5M4.75 12h14.5M4.75 16.5h14.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <circle cx="8.5" cy="7.5" r="1.75" fill="currentColor" />
            <circle cx="15.5" cy="12" r="1.75" fill="currentColor" />
            <circle cx="10.5" cy="16.5" r="1.75" fill="currentColor" />
          </>
        )}
      </svg>
    </span>
  );
}
