import TopicWiseExplorer from "@/components/topic-wise/TopicWiseExplorer";

export default async function TopicWiseTopicsPage({
  params,
}: {
  params: Promise<{ examSlug: string; subjectId: string }>;
}) {
  const { examSlug, subjectId } = await params;
  return (
    <TopicWiseExplorer
      key={`${examSlug}:${subjectId}`}
      examSlug={examSlug}
      subjectId={subjectId}
    />
  );
}
