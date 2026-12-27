import { notFound, redirect } from "next/navigation";
import MockTestResult from "@/components/MockTestResult";
import { isExamSlug } from "@/lib/exams";
import { resolveMockTestReference } from "@/lib/test-access";

export default async function MockTestResultRoute({
  params,
  searchParams,
}: {
  params: Promise<{ examSlug: string; mockId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { examSlug, mockId } = await params;
  const query = await searchParams;

  if (!isExamSlug(examSlug)) {
    notFound();
  }

  const resolvedTest = await resolveMockTestReference(examSlug, mockId);
  if (!resolvedTest) notFound();
  if (mockId !== resolvedTest.canonicalIdentifier) {
    const queryString = new URLSearchParams(
      Object.entries(query).flatMap(([key, value]) =>
        Array.isArray(value)
          ? value.map((item) => [key, item])
          : typeof value === "string"
            ? [[key, value]]
            : [],
      ),
    ).toString();
    redirect(
      `/test/${examSlug}/${resolvedTest.canonicalIdentifier}/result${queryString ? `?${queryString}` : ""}`,
    );
  }

  return <MockTestResult examSlug={examSlug} mockId={mockId} />;
}
