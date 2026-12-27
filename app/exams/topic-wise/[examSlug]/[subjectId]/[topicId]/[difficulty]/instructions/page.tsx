import { notFound } from "next/navigation";
import MockTestInstructions from "@/components/MockTestInstructions";
import { isExamSlug } from "@/lib/exams";
import { parseTopicDifficultyFilter } from "@/lib/topic-wise-difficulty";

export default async function TopicWiseDifficultyInstructionsPage({
  params,
}: {
  params: Promise<{
    examSlug: string;
    subjectId: string;
    topicId: string;
    difficulty: string;
  }>;
}) {
  const { examSlug, subjectId, topicId, difficulty } = await params;
  const parsedDifficulty = parseTopicDifficultyFilter(difficulty);

  if (
    !isExamSlug(examSlug) ||
    !/^\d+$/.test(subjectId) ||
    !/^\d+$/.test(topicId) ||
    !parsedDifficulty
  ) {
    notFound();
  }

  const encodedExam = encodeURIComponent(examSlug);
  const encodedSubject = encodeURIComponent(subjectId);
  const encodedTopic = encodeURIComponent(topicId);

  return (
    <MockTestInstructions
      examSlug={examSlug}
      mockId={`topic-${topicId}-${parsedDifficulty}`}
      bootstrapApiPath={`/api/exams/${encodedExam}/topic-wise/${encodedSubject}/${encodedTopic}/${parsedDifficulty}/bootstrap`}
      attemptApiBasePath={`/api/exams/${encodedExam}/topic-wise/${encodedSubject}/${encodedTopic}/${parsedDifficulty}/attempt`}
      startHref={`/exams/topic-wise/${encodedExam}/${encodedSubject}/${encodedTopic}/${parsedDifficulty}/test`}
      storagePrefixOverride={`topic_wise_${topicId}_${parsedDifficulty}`}
    />
  );
}
