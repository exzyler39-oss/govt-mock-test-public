import MockTestEngine from "@/components/MockTestEngine";
import { isExamSlug, type ExamSlug } from "@/lib/exams";

export default async function CustomPaperEnginePage({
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
      resultHrefBasePath={`/exams/topic-wise/${examSlug}/custom/${paperId}/result`}
      quitHref={`/exams/topic-wise/${examSlug}`}
      storagePrefixOverride={`custom_paper_${paperId}`}
    />
  );
}
