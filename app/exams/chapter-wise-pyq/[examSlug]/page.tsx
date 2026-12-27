import ChapterWisePyqExplorer from "@/components/chapter-wise/ChapterWisePyqExplorer";

export default async function ChapterWisePyqSubjectsPage({
  params,
}: {
  params: Promise<{ examSlug: string }>;
}) {
  const { examSlug } = await params;
  return <ChapterWisePyqExplorer key={examSlug} examSlug={examSlug} />;
}
