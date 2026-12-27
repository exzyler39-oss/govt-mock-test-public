import MockTestInstructions from "@/components/MockTestInstructions";
import { isExamSlug, type ExamSlug } from "@/lib/exams";

export default async function CustomPaperInstructionsPage({
  params,
}: {
  params: Promise<{ examSlug: string; paperId: string }>;
}) {
  const { examSlug, paperId } = await params;
  const safeExamSlug: ExamSlug = isExamSlug(examSlug) ? examSlug : "ssc-cgl";

  return (
    <MockTestInstructions
      examSlug={safeExamSlug}
      mockId={`custom-${paperId}`}
      bootstrapApiPath={`/api/custom-papers/${paperId}`}
      attemptApiBasePath={`/api/custom-papers/${paperId}/attempt`}
      startHref={`/exams/topic-wise/${examSlug}/custom/${paperId}`}
      storagePrefixOverride={`custom_paper_${paperId}`}
    />
  );
}
