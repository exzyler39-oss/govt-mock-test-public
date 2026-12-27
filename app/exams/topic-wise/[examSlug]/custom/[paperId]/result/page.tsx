import MockTestResult from "@/components/MockTestResult";
import { isExamSlug, type ExamSlug } from "@/lib/exams";

export default async function CustomPaperResultPage({
  params,
}: {
  params: Promise<{ examSlug: string; paperId: string }>;
}) {
  const { examSlug, paperId } = await params;
  const safeExamSlug: ExamSlug = isExamSlug(examSlug) ? examSlug : "ssc-cgl";

  return (
    <MockTestResult
      examSlug={safeExamSlug}
      mockId={`custom-${paperId}`}
      attemptApiBasePath={`/api/custom-papers/${paperId}/attempt`}
      retakeHref={`/exams/topic-wise/${examSlug}/custom/${paperId}`}
      storagePrefixOverride={`custom_paper_${paperId}`}
      customPaperId={paperId}
      customExamSlug={examSlug}
    />
  );
}
