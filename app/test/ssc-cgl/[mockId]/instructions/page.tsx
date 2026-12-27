import { notFound, redirect } from "next/navigation";
import MockTestInstructions from "@/components/MockTestInstructions";
import SharedLayoutSurface from "@/components/motion/SharedLayoutSurface";
import { resolveMockTestReference } from "@/lib/test-access";
import { getMockTestLayoutId } from "@/lib/spatial-motion";

export default async function SscCglInstructionsPage({
  params,
}: {
  params: Promise<{ mockId: string }>;
}) {
  const { mockId } = await params;
  const resolvedTest = await resolveMockTestReference("ssc-cgl", mockId);
  if (!resolvedTest) notFound();
  if (mockId !== resolvedTest.canonicalIdentifier) {
    redirect(
      `/test/ssc-cgl/${resolvedTest.canonicalIdentifier}/instructions`,
    );
  }

  return (
    <SharedLayoutSurface
      layoutId={getMockTestLayoutId(
        "ssc-cgl",
        resolvedTest.test.id,
      )}
    >
      <MockTestInstructions examSlug="ssc-cgl" mockId={mockId} />
    </SharedLayoutSurface>
  );
}
