import ChapterWisePyqExplorer from "@/components/chapter-wise/ChapterWisePyqExplorer";

export default async function ChapterWisePyqPracticePage({
  params,
}: {
  params: Promise<{ examSlug: string; subjectId: string; chapterId: string }>;
}) {
  const { examSlug, subjectId, chapterId } = await params;
  return (
    <ChapterWisePyqExplorer
      key={`${examSlug}:${subjectId}:${chapterId}`}
      examSlug={examSlug}
      subjectId={subjectId}
      chapterId={chapterId}
    />
  );
}
