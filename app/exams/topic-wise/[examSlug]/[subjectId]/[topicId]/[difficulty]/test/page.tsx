import { notFound, redirect } from "next/navigation";
import MockTestEngine from "@/components/MockTestEngine";
import { isExamSlug } from "@/lib/exams";
import { createClient } from "@/lib/supabase/server";
import { parseTopicDifficultyFilter } from "@/lib/topic-wise-difficulty";

export default async function TopicWiseDifficultyTestPage({
  params,
  searchParams,
}: {
  params: Promise<{
    examSlug: string;
    subjectId: string;
    topicId: string;
    difficulty: string;
  }>;
  searchParams: Promise<{
    answerVisibilityMode?: string | string[];
    mode?: string | string[];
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

  const query = await searchParams;
  const rawMode = query.answerVisibilityMode ?? query.mode;
  const requestedAnswerVisibilityMode = Array.isArray(rawMode)
    ? (rawMode[0] ?? null)
    : (rawMode ?? null);

  const encodedExam = encodeURIComponent(examSlug);
  const encodedSubject = encodeURIComponent(subjectId);
  const encodedTopic = encodeURIComponent(topicId);

  return (
    <MockTestEngine
      key={`topic-${topicId}-${parsedDifficulty}-${requestedAnswerVisibilityMode ?? "exam"}`}
      examSlug={examSlug}
      mockId={`topic-${topicId}-${parsedDifficulty}`}
      requestedAnswerVisibilityMode={requestedAnswerVisibilityMode}
      attemptApiBasePath={`/api/exams/${encodedExam}/topic-wise/${encodedSubject}/${encodedTopic}/${parsedDifficulty}/attempt`}
      resultHrefBasePath={`/exams/topic-wise/${encodedExam}/${encodedSubject}/${encodedTopic}/${parsedDifficulty}/result`}
      quitHref={`/exams/topic-wise/${encodedExam}/${encodedSubject}/${encodedTopic}`}
      storagePrefixOverride={`topic_wise_${topicId}_${parsedDifficulty}`}
    />
  );
}
