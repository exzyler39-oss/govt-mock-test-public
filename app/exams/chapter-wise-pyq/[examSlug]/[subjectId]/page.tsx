import ChapterWisePyqExplorer from "@/components/chapter-wise/ChapterWisePyqExplorer";

export default async function ChapterWisePyqChaptersPage({
  params,
}: {
  params: Promise<{ examSlug: string; subjectId: string }>;
}) {
  const { examSlug, subjectId } = await params;
  return (
    <ChapterWisePyqExplorer
      key={`${examSlug}:${subjectId}`}
      examSlug={examSlug}
      subjectId={subjectId}
    />
  );
}
