import { notFound } from "next/navigation";
import CustomPaperBuilderExplorer from "@/components/custom-papers/CustomPaperBuilderExplorer";
import { resolveTopicWiseExam } from "@/lib/topic-wise";

const CUSTOM_BUILDER_TABS = new Set(["automatic", "manual", "saved", "history"] as const);

export default async function CustomPaperBuilderExamPage({
  params,
  searchParams,
}: {
  params: Promise<{ examSlug: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { examSlug } = await params;
  const resolvedSearchParams = await searchParams;
  const exam = await resolveTopicWiseExam(examSlug);
  if (!exam) {
    notFound();
  }

  const rawTab = resolvedSearchParams.tab;
  const initialTab =
    rawTab &&
    CUSTOM_BUILDER_TABS.has(
      rawTab as "automatic" | "manual" | "saved" | "history",
    )
      ? (rawTab as "automatic" | "manual" | "saved" | "history")
      : "automatic";

  return (
    <main className="min-h-screen bg-[#020617] px-4 py-10 text-white sm:px-8 sm:py-14">
      <CustomPaperBuilderExplorer
        key={exam.slug}
        examSlug={exam.slug}
        examName={exam.name}
        catalogHref={exam.catalogHref}
        initialTab={initialTab}
      />
    </main>
  );
}
