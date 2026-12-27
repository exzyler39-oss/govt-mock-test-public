import { notFound, redirect } from "next/navigation";
import MockTestInstructions from "@/components/MockTestInstructions";
import SharedLayoutSurface from "@/components/motion/SharedLayoutSurface";
import { isExamSlug } from "@/lib/exams";
import { resolveMockTestReference } from "@/lib/test-access";
import { getMockTestLayoutId } from "@/lib/spatial-motion";

export default async function MockTestInstructionsRoute({
  params,
}: {
  params: Promise<{ examSlug: string; mockId: string }>;
}) {
  const { examSlug, mockId } = await params;

  if (!isExamSlug(examSlug)) {
    notFound();
  }

  const resolvedTest = await resolveMockTestReference(examSlug, mockId);
  if (!resolvedTest) notFound();
  if (mockId !== resolvedTest.canonicalIdentifier) {
    redirect(
      `/test/${examSlug}/${resolvedTest.canonicalIdentifier}/instructions`,
    );
  }

  return (
    <SharedLayoutSurface
      layoutId={getMockTestLayoutId(
        examSlug,
        resolvedTest.test.id,
      )}
    >
      <MockTestInstructions examSlug={examSlug} mockId={mockId} />
    </SharedLayoutSurface>
  );
}
