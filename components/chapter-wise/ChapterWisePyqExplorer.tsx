"use client";

import TopicWiseExplorer from "@/components/topic-wise/TopicWiseExplorer";

export default function ChapterWisePyqExplorer({
  examSlug,
  subjectId,
  chapterId,
}: {
  examSlug: string;
  subjectId?: string;
  chapterId?: string;
}) {
  return (
    <TopicWiseExplorer
      examSlug={examSlug}
      subjectId={subjectId}
      topicId={chapterId}
      mode="chapter-wise-pyq"
    />
  );
}
