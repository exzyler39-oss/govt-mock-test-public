import TopicWiseExplorer from "@/components/topic-wise/TopicWiseExplorer";

export default async function TopicWisePracticePage({
  params,
}: {
  params: Promise<{ examSlug: string; subjectId: string; topicId: string }>;
}) {
  const { examSlug, subjectId, topicId } = await params;
  return (
    <TopicWiseExplorer
      key={`${examSlug}:${subjectId}:${topicId}`}
      examSlug={examSlug}
      subjectId={subjectId}
      topicId={topicId}
    />
  );
}
