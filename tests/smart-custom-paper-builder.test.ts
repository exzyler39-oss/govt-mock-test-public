import assert from "node:assert/strict";
import test from "node:test";
import { computeCustomPaperAnalytics } from "../lib/custom-papers/analytics";
import {
  selectAutomaticPaperQuestions,
  type CandidateQuestion,
  type StudentHistoryEntry,
} from "../lib/custom-papers/rotation";
import {
  INSUFFICIENT_QUESTIONS_MESSAGE,
  computeQuestionContentHashNode,
  computeRecommendedDurationMinutes,
} from "../lib/custom-papers/types";
import type { TestScore } from "../lib/mock-tests";

function makeQuestion(
  id: number,
  overrides: Partial<CandidateQuestion> = {},
): CandidateQuestion {
  const questionText = overrides.questionText ?? `Sample question #${id}`;
  const optionA = overrides.optionA ?? `Option A ${id}`;
  const optionB = overrides.optionB ?? `Option B ${id}`;
  const optionC = overrides.optionC ?? `Option C ${id}`;
  const optionD = overrides.optionD ?? `Option D ${id}`;
  return {
    id,
    testId: 1,
    examId: 1,
    examSlug: "ssc-cgl",
    examName: "SSC CGL",
    subjectId: 10,
    subjectName: "Quantitative Aptitude",
    topicId: 100 + (id % 3),
    topicName: `Topic ${id % 3}`,
    section: "Quantitative Aptitude",
    questionText,
    passage: null,
    optionA,
    optionB,
    optionC,
    optionD,
    correctOption: "A",
    explanation: null,
    difficulty: id % 3 === 0 ? "easy" : id % 3 === 1 ? "medium" : "hard",
    contentHash:
      overrides.contentHash ??
      computeQuestionContentHashNode({
        questionText,
        optionA,
        optionB,
        optionC,
        optionD,
      }),
    ...overrides,
  };
}

test("Fresh mode strictly prioritizes unviewed questions even when previously generated", () => {
  const candidates = Array.from({ length: 100 }, (_, i) => makeQuestion(i + 1));
  const history = new Map<number, StudentHistoryEntry>();

  // First 4 questions were actually viewed; next 20 were generated previously but NEVER viewed
  for (let id = 1; id <= 24; id++) {
    history.set(id, {
      generatedCount: 1,
      lastGeneratedAt: "2026-12-23T10:00:00.000Z",
      viewCount: id <= 4 ? 1 : 0,
      firstViewedAt: id <= 4 ? "2026-12-23T10:05:00.000Z" : null,
      lastViewedAt: id <= 4 ? "2026-12-23T10:05:00.000Z" : null,
      attemptCount: id <= 4 ? 1 : 0,
      correctCount: id <= 2 ? 1 : 0,
      incorrectCount: id > 2 && id <= 4 ? 1 : 0,
      lastAttemptedAt: id <= 4 ? "2026-12-23T10:06:00.000Z" : null,
      lastAnswerStatus: id <= 2 ? "correct" : id <= 4 ? "incorrect" : null,
    });
  }

  const result = selectAutomaticPaperQuestions({
    candidates,
    requestedCount: 25,
    practiceMode: "fresh",
    difficultyMode: "mixed",
    historyByQuestionId: history,
    bookmarkedQuestionIds: new Set(),
    recentPaperQuestionIds: new Set([5, 6, 7]),
    seed: 42,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.selected.length, 25);

  const selectedIds = new Set(result.selected.map((q) => q.id));
  // None of the 4 viewed questions should appear because 96 unviewed exist!
  for (const viewedId of [1, 2, 3, 4]) {
    assert.equal(selectedIds.has(viewedId), false);
  }
  // Never-generated questions (25..100) should also beat previously generated unviewed (5..24)
  assert.equal(selectedIds.has(5), false);
});

test("Strict rejection without exposing bank counts when eligible unique questions are insufficient", () => {
  const candidates = [
    makeQuestion(1, { difficulty: "easy" }),
    makeQuestion(2, { difficulty: "easy" }),
    // Duplicate contentHash of question 1 across another test
    makeQuestion(3, {
      testId: 2,
      difficulty: "easy",
      questionText: "Sample question #1",
      optionA: "Option A 1",
      optionB: "Option B 1",
      optionC: "Option C 1",
      optionD: "Option D 1",
    }),
  ];

  const result = selectAutomaticPaperQuestions({
    candidates,
    requestedCount: 3,
    practiceMode: "fresh",
    difficultyMode: "easy",
    historyByQuestionId: new Map(),
    bookmarkedQuestionIds: new Set(),
    recentPaperQuestionIds: new Set(),
  });

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, INSUFFICIENT_QUESTIONS_MESSAGE);
  assert.equal(/\d/.test(result.error), false);
});

test("Revision mode prioritizes wrong and bookmarked questions", () => {
  const candidates = Array.from({ length: 12 }, (_, i) => makeQuestion(i + 1));
  const history = new Map<number, StudentHistoryEntry>();
  history.set(2, {
    generatedCount: 1,
    lastGeneratedAt: null,
    viewCount: 1,
    firstViewedAt: "2026-12-23T09:00:00.000Z",
    lastViewedAt: "2026-12-23T09:00:00.000Z",
    attemptCount: 2,
    correctCount: 0,
    incorrectCount: 2,
    lastAttemptedAt: "2026-12-23T09:10:00.000Z",
    lastAnswerStatus: "incorrect",
  });

  const result = selectAutomaticPaperQuestions({
    candidates,
    requestedCount: 2,
    practiceMode: "revision",
    difficultyMode: "mixed",
    historyByQuestionId: history,
    bookmarkedQuestionIds: new Set([8]),
    recentPaperQuestionIds: new Set(),
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  const ids = result.selected.map((q) => q.id).sort((a, b) => a - b);
  assert.deepEqual(ids, [2, 8]);
});

test("Recommended duration scales proportionally with minimum 1 minute", () => {
  assert.equal(computeRecommendedDurationMinutes(25, 100, 60), 15);
  assert.equal(computeRecommendedDurationMinutes(100, 100, 60), 60);
  assert.equal(computeRecommendedDurationMinutes(1, 100, 60), 1);
});

test("Analytics computes Subject, Topic, Cross-Exam Source, and Weak Topics", () => {
  const score: TestScore = {
    total: 3,
    maximumScore: 6,
    correct: 2,
    wrong: 1,
    unanswered: 0,
    marks: 4,
    negativeMarks: 0.5,
    score: 3.5,
    accuracy: 66.67,
    percentage: 58.33,
    sections: [],
  };

  const analytics = computeCustomPaperAnalytics(
    [
      {
        sourceQuestionId: 10,
        sourceExamId: 1,
        sourceExamName: "SSC CGL",
        subjectId: 1,
        subjectName: "Maths",
        topicId: 11,
        topicName: "Percentage",
        optionA: "30",
        optionB: "40",
        optionC: "50",
        optionD: "60",
        correctOption: "A",
        marksPerQuestion: 2,
        negativeMarks: 0.5,
      },
      {
        sourceQuestionId: 11,
        sourceExamId: 2,
        sourceExamName: "RRB NTPC",
        subjectId: 2,
        subjectName: "Reasoning",
        topicId: 12,
        topicName: "Syllogism",
        optionA: "Alpha",
        optionB: "Beta",
        optionC: "Gamma",
        optionD: "Delta",
        correctOption: "B",
        marksPerQuestion: 2,
        negativeMarks: 0.5,
      },
      {
        sourceQuestionId: 12,
        sourceExamId: 1,
        sourceExamName: "SSC CGL",
        subjectId: 1,
        subjectName: "Maths",
        topicId: 11,
        topicName: "Percentage",
        optionA: "100",
        optionB: "110",
        optionC: "120",
        optionD: "130",
        correctOption: "C",
        marksPerQuestion: 2,
        negativeMarks: 0.5,
      },
    ],
    { "10": "30", "11": "Delta", "12": "C" },
    score,
  );

  assert.equal(analytics.overall.score, 3.5);
  assert.equal(analytics.bySubject.length, 2);
  assert.equal(analytics.bySourceExam.length, 2);
  assert.equal(analytics.weakTopics.length, 1);
  assert.equal(analytics.weakTopics[0]?.topicName, "Syllogism");
});

test("Smart Adaptive targets weak topics and Mixed mode balances unseen plus review", () => {
  const candidates = [
    ...Array.from({ length: 10 }, (_, i) =>
      makeQuestion(i + 1, { topicId: 201, topicName: "Strong Topic" }),
    ),
    ...Array.from({ length: 10 }, (_, i) =>
      makeQuestion(i + 11, { topicId: 202, topicName: "Weak Topic" }),
    ),
  ];

  const history = new Map<number, StudentHistoryEntry>();
  history.set(1, {
    generatedCount: 1,
    lastGeneratedAt: null,
    viewCount: 1,
    firstViewedAt: "2026-12-23T08:00:00.000Z",
    lastViewedAt: "2026-12-23T08:00:00.000Z",
    attemptCount: 1,
    correctCount: 1,
    incorrectCount: 0,
    lastAttemptedAt: "2026-12-23T08:01:00.000Z",
    lastAnswerStatus: "correct",
  });
  history.set(11, {
    generatedCount: 1,
    lastGeneratedAt: null,
    viewCount: 1,
    firstViewedAt: "2026-12-23T08:00:00.000Z",
    lastViewedAt: "2026-12-23T08:00:00.000Z",
    attemptCount: 1,
    correctCount: 0,
    incorrectCount: 1,
    lastAttemptedAt: "2026-12-23T08:01:00.000Z",
    lastAnswerStatus: "incorrect",
  });

  const adaptive = selectAutomaticPaperQuestions({
    candidates,
    requestedCount: 6,
    practiceMode: "smart_adaptive",
    difficultyMode: "mixed",
    historyByQuestionId: history,
    bookmarkedQuestionIds: new Set([12]),
    recentPaperQuestionIds: new Set(),
    topicWeaknessByTopicId: new Map([
      [201, { accuracy: 95, attemptCount: 10, incorrectCount: 0 }],
      [202, { accuracy: 25, attemptCount: 8, incorrectCount: 6 }],
    ]),
    seed: 7,
  });

  assert.equal(adaptive.ok, true);
  if (!adaptive.ok) return;
  const weakCount = adaptive.selected.filter((q) => q.topicId === 202).length;
  assert.ok(weakCount >= 4, `Expected adaptive focus on weak topic, got ${weakCount}`);

  const mixed = selectAutomaticPaperQuestions({
    candidates,
    requestedCount: 10,
    practiceMode: "mixed",
    difficultyMode: "mixed",
    historyByQuestionId: history,
    bookmarkedQuestionIds: new Set([12]),
    recentPaperQuestionIds: new Set(),
    seed: 7,
  });
  assert.equal(mixed.ok, true);
  if (!mixed.ok) return;
  assert.ok(mixed.selected.some((q) => q.id === 11));
});

test("Content hash normalization matches across case and extra whitespace", () => {
  const hashA = computeQuestionContentHashNode({
    questionText: "  What is   15% of 200? ",
    optionA: "20",
    optionB: " 30 ",
    optionC: "40",
    optionD: "50",
  });
  const hashB = computeQuestionContentHashNode({
    questionText: "what is 15% OF 200?",
    optionA: "20",
    optionB: "30",
    optionC: "40",
    optionD: "50",
  });
  assert.equal(hashA, hashB);
});
