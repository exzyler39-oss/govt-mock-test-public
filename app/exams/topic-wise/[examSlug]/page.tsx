import TopicWiseExplorer from "@/components/topic-wise/TopicWiseExplorer";

export default async function TopicWiseSubjectsPage({
  params,
}: {
  params: Promise<{ examSlug: string }>;
}) {
  const { examSlug } = await params;
  return <TopicWiseExplorer key={examSlug} examSlug={examSlug} />;
}
