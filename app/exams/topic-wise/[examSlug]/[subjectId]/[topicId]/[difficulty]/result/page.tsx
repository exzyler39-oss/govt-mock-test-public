import { notFound, redirect } from "next/navigation";
import MockTestResult from "@/components/MockTestResult";
import { isExamSlug } from "@/lib/exams";
import { createClient } from "@/lib/supabase/server";
import { parseTopicDifficultyFilter } from "@/lib/topic-wise-difficulty";

export default async function TopicWiseDifficultyResultPage({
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

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/login");
  }

  const encodedExam = encodeURIComponent(examSlug);
  const encodedSubject = encodeURIComponent(subjectId);
  const encodedTopic = encodeURIComponent(topicId);

  return (
    <MockTestResult
      examSlug={examSlug}
      mockId={`topic-${topicId}-${parsedDifficulty}`}
      attemptApiBasePath={`/api/exams/${encodedExam}/topic-wise/${encodedSubject}/${encodedTopic}/${parsedDifficulty}/attempt`}
      retakeHref={`/exams/topic-wise/${encodedExam}/${encodedSubject}/${encodedTopic}/${parsedDifficulty}/instructions`}
      storagePrefixOverride={`topic_wise_${topicId}_${parsedDifficulty}`}
    />
  );
}
