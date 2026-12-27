import { notFound, redirect } from "next/navigation";
import MockTestResult from "@/components/MockTestResult";
import { resolveMockTestReference } from "@/lib/test-access";

export default async function SscCglResultPage({
  params,
  searchParams,
}: {
  params: Promise<{ mockId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { mockId } = await params;
  const query = await searchParams;
  const resolvedTest = await resolveMockTestReference("ssc-cgl", mockId);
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
      `/test/ssc-cgl/${resolvedTest.canonicalIdentifier}/result${queryString ? `?${queryString}` : ""}`,
    );
  }

  return <MockTestResult examSlug="ssc-cgl" mockId={mockId} />;
}
