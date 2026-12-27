import MockTestEngine from "@/components/MockTestEngine";
import { isExamSlug, type ExamSlug } from "@/lib/exams";

export default async function CustomPaperBuilderEnginePage({
  params,
  searchParams,
}: {
  params: Promise<{ examSlug: string; paperId: string }>;
  searchParams: Promise<{ mode?: string }>;
}) {
  const { examSlug, paperId } = await params;
  const resolvedSearchParams = await searchParams;
  const safeExamSlug: ExamSlug = isExamSlug(examSlug) ? examSlug : "ssc-cgl";
  const requestedMode =
    typeof resolvedSearchParams.mode === "string"
      ? resolvedSearchParams.mode
      : null;

  return (
    <MockTestEngine
      examSlug={safeExamSlug}
      mockId={`custom-${paperId}`}
      requestedAnswerVisibilityMode={requestedMode}
      attemptApiBasePath={`/api/custom-papers/${paperId}/attempt`}
      resultHrefBasePath={`/exams/custom-paper-builder/${examSlug}/custom/${paperId}/result`}
      quitHref={`/exams/custom-paper-builder/${examSlug}`}
      storagePrefixOverride={`custom_paper_${paperId}`}
    />
  );
}
