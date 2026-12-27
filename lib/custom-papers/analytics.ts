import { isCorrectQuestionAnswer, type TestScore } from "@/lib/mock-tests";
import type {
  BreakdownStat,
  CustomPaperAnalytics,
  WeakTopicInsight,
} from "@/lib/custom-papers/types";

export type AnalyticsQuestionMeta = {
  sourceQuestionId: number;
  sourceExamId: number;
  sourceExamName: string;
  subjectId: number | null;
  subjectName: string;
  topicId: number | null;
  topicName: string;
  optionA?: string | null;
  optionB?: string | null;
  optionC?: string | null;
  optionD?: string | null;
  correctOption: string;
  marksPerQuestion: number;
  negativeMarks: number;
};

type MutableBucket = {
  key: string;
  label: string;
  total: number;
  attempted: number;
  correct: number;
  wrong: number;
  unanswered: number;
  marks: number;
  negativeMarks: number;
  subjectName?: string | null;
  topicId?: number | null;
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function finalizeBuckets(buckets: Map<string, MutableBucket>): BreakdownStat[] {
  return Array.from(buckets.values()).map((bucket) => {
    const score = round2(bucket.marks - bucket.negativeMarks);
    const accuracy =
      bucket.attempted > 0
        ? round2((bucket.correct / bucket.attempted) * 100)
        : 0;
    return {
      key: bucket.key,
      label: bucket.label,
      total: bucket.total,
      attempted: bucket.attempted,
      correct: bucket.correct,
      wrong: bucket.wrong,
      unanswered: bucket.unanswered,
      accuracy,
      marks: round2(bucket.marks),
      negativeMarks: round2(bucket.negativeMarks),
      score,
    };
  });
}

function accumulate(
  buckets: Map<string, MutableBucket>,
  key: string,
  label: string,
  outcome: "correct" | "wrong" | "unanswered",
  marks: number,
  negativeMarks: number,
  extra?: { subjectName?: string | null; topicId?: number | null },
) {
  const bucket = buckets.get(key) ?? {
    key,
    label,
    total: 0,
    attempted: 0,
    correct: 0,
    wrong: 0,
    unanswered: 0,
    marks: 0,
    negativeMarks: 0,
    subjectName: extra?.subjectName ?? null,
    topicId: extra?.topicId ?? null,
  };
  bucket.total += 1;
  if (outcome === "correct") {
    bucket.attempted += 1;
    bucket.correct += 1;
    bucket.marks += marks;
  } else if (outcome === "wrong") {
    bucket.attempted += 1;
    bucket.wrong += 1;
    bucket.negativeMarks += negativeMarks;
  } else {
    bucket.unanswered += 1;
  }
  buckets.set(key, bucket);
}

export function computeCustomPaperAnalytics(
  questions: AnalyticsQuestionMeta[],
  answers: Record<string, string>,
  scoreResult: TestScore,
): CustomPaperAnalytics {
  const subjectBuckets = new Map<string, MutableBucket>();
  const topicBuckets = new Map<string, MutableBucket>();
  const sourceExamBuckets = new Map<string, MutableBucket>();

  for (const question of questions) {
    const rawAnswer = answers[String(question.sourceQuestionId)];
    const hasAnswer = typeof rawAnswer === "string" && rawAnswer.trim().length > 0;
    const isCorrect =
      hasAnswer &&
      isCorrectQuestionAnswer(
        {
          id: question.sourceQuestionId,
          question_number: 1,
          section: question.subjectName,
          question_text: "",
          option_a: question.optionA ?? null,
          option_b: question.optionB ?? null,
          option_c: question.optionC ?? null,
          option_d: question.optionD ?? null,
          correct_option: question.correctOption,
        },
        rawAnswer,
      );
    const outcome: "correct" | "wrong" | "unanswered" = !hasAnswer
      ? "unanswered"
      : isCorrect
        ? "correct"
        : "wrong";

    accumulate(
      subjectBuckets,
      question.subjectId !== null
        ? `subject-${question.subjectId}`
        : `section-${question.subjectName.toLowerCase()}`,
      question.subjectName,
      outcome,
      question.marksPerQuestion,
      question.negativeMarks,
    );

    accumulate(
      topicBuckets,
      question.topicId !== null
        ? `topic-${question.topicId}`
        : `topic-unassigned`,
      question.topicName,
      outcome,
      question.marksPerQuestion,
      question.negativeMarks,
      {
        subjectName: question.subjectName,
        topicId: question.topicId,
      },
    );

    accumulate(
      sourceExamBuckets,
      `exam-${question.sourceExamId}`,
      question.sourceExamName,
      outcome,
      question.marksPerQuestion,
      question.negativeMarks,
    );
  }

  const weakTopics: WeakTopicInsight[] = [];
  for (const bucket of topicBuckets.values()) {
    if (bucket.topicId === null || bucket.topicId === undefined) continue;
    const accuracy =
      bucket.attempted > 0
        ? round2((bucket.correct / bucket.attempted) * 100)
        : 0;
    if (bucket.wrong > 0 || (bucket.attempted > 0 && accuracy < 65)) {
      weakTopics.push({
        topicId: bucket.topicId,
        topicName: bucket.label,
        subjectName: bucket.subjectName ?? null,
        accuracy,
        attempted: bucket.attempted,
        incorrect: bucket.wrong,
      });
    }
  }

  weakTopics.sort(
    (left, right) =>
      left.accuracy - right.accuracy || right.incorrect - left.incorrect,
  );

  return {
    overall: {
      total: scoreResult.total,
      attempted: scoreResult.correct + scoreResult.wrong,
      correct: scoreResult.correct,
      wrong: scoreResult.wrong,
      unanswered: scoreResult.unanswered,
      accuracy: scoreResult.accuracy,
      marks: scoreResult.marks,
      negativeMarks: scoreResult.negativeMarks,
      score: scoreResult.score,
      maximumScore: scoreResult.maximumScore,
    },
    bySubject: finalizeBuckets(subjectBuckets),
    byTopic: finalizeBuckets(topicBuckets),
    bySourceExam: finalizeBuckets(sourceExamBuckets),
    weakTopics,
  };
}
