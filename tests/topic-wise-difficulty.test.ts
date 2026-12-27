import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { getTestRuntimeConfig } from "@/lib/exams";
import { scoreTest, type MockQuestion } from "@/lib/mock-tests";
import {
  computeTopicDifficultyDurationMinutes,
  computeTopicDifficultyDurationSeconds,
  filterQuestionsByTopicDifficulty,
  getTopicDifficultyLabel,
  normalizeTopicQuestionDifficulty,
  parseTopicDifficultyFilter,
  summarizeTopicDifficultyCounts,
} from "@/lib/topic-wise-difficulty";

function makeTopicQuestions(
  counts: { easy?: number; moderate?: number; medium?: number; hard?: number; subjectName?: number },
): MockQuestion[] {
  const result: MockQuestion[] = [];
  let qNum = 1;

  const pushBatch = (count: number, section: string) => {
    for (let i = 0; i < count; i += 1) {
      result.push({
        id: qNum,
        question_number: qNum,
        section,
        question_text: `Sample question ${qNum} (${section})`,
        option_a: "Option A",
        option_b: "Option B",
        option_c: "Option C",
        option_d: "Option D",
        correct_option: "A",
      });
      qNum += 1;
    }
  };

  if (counts.easy) pushBatch(counts.easy, "Easy");
  if (counts.moderate) pushBatch(counts.moderate, "Moderate");
  if (counts.medium) pushBatch(counts.medium, "Medium");
  if (counts.hard) pushBatch(counts.hard, "Hard");
  if (counts.subjectName) pushBatch(counts.subjectName, "General Intelligence & Reasoning");

  return result;
}

test("normalizeTopicQuestionDifficulty maps Easy, Moderate/Medium, Hard and excludes subject names", () => {
  assert.equal(normalizeTopicQuestionDifficulty("Easy"), "easy");
  assert.equal(normalizeTopicQuestionDifficulty(" easy "), "easy");
  assert.equal(normalizeTopicQuestionDifficulty("Moderate"), "medium");
  assert.equal(normalizeTopicQuestionDifficulty("Medium"), "medium");
  assert.equal(normalizeTopicQuestionDifficulty(" moderate "), "medium");
  assert.equal(normalizeTopicQuestionDifficulty("Hard"), "hard");
  assert.equal(normalizeTopicQuestionDifficulty("HARD"), "hard");
  assert.equal(
    normalizeTopicQuestionDifficulty("General Intelligence & Reasoning"),
    null,
  );
  assert.equal(normalizeTopicQuestionDifficulty(""), null);
  assert.equal(normalizeTopicQuestionDifficulty(null), null);
  assert.equal(normalizeTopicQuestionDifficulty(undefined), null);
});

test("parseTopicDifficultyFilter handles valid query/route tokens and rejects unknown values", () => {
  assert.equal(parseTopicDifficultyFilter("easy"), "easy");
  assert.equal(parseTopicDifficultyFilter("MEDIUM"), "medium");
  assert.equal(parseTopicDifficultyFilter("moderate"), "medium");
  assert.equal(parseTopicDifficultyFilter("hard"), "hard");
  assert.equal(parseTopicDifficultyFilter("all"), "all");
  assert.equal(parseTopicDifficultyFilter("all_levels"), "all");
  assert.equal(parseTopicDifficultyFilter("all-levels"), "all");
  assert.equal(parseTopicDifficultyFilter("invalid"), null);
  assert.equal(parseTopicDifficultyFilter(""), null);
  assert.equal(parseTopicDifficultyFilter(null), null);
});

test("summarizeTopicDifficultyCounts and filtering produce exact dynamic counts for 35/40/25 split", () => {
  const questions = makeTopicQuestions({ easy: 35, moderate: 40, hard: 25 });
  const summary = summarizeTopicDifficultyCounts(questions);

  assert.equal(summary.hasDifficultyOptions, true);
  assert.deepEqual(summary.counts, {
    easy: 35,
    medium: 40,
    hard: 25,
    all: 100,
  });
  assert.deepEqual(summary.availableFilters, ["easy", "medium", "hard", "all"]);

  const easyQs = filterQuestionsByTopicDifficulty(questions, "easy");
  const mediumQs = filterQuestionsByTopicDifficulty(questions, "medium");
  const hardQs = filterQuestionsByTopicDifficulty(questions, "hard");
  const allQs = filterQuestionsByTopicDifficulty(questions, "all");

  assert.equal(easyQs.length, 35);
  assert.equal(mediumQs.length, 40);
  assert.equal(hardQs.length, 25);
  assert.equal(allQs.length, 100);
  assert.ok(easyQs.every((q) => q.section === "Easy"));
  assert.ok(mediumQs.every((q) => q.section === "Moderate"));
  assert.ok(hardQs.every((q) => q.section === "Hard"));
});

test("untagged legacy topics (e.g. Analogy/Classification) suppress difficulty selector and preserve All Questions", () => {
  const untagged = makeTopicQuestions({ subjectName: 100 });
  const summary = summarizeTopicDifficultyCounts(untagged);

  assert.equal(summary.hasDifficultyOptions, false);
  assert.deepEqual(summary.counts, {
    easy: 0,
    medium: 0,
    hard: 0,
    all: 100,
  });
  assert.deepEqual(summary.availableFilters, []);
  assert.equal(filterQuestionsByTopicDifficulty(untagged, "all").length, 100);
  assert.equal(filterQuestionsByTopicDifficulty(untagged, "easy").length, 0);
});

test("zero-count difficulty levels are excluded from availableFilters", () => {
  const partial = makeTopicQuestions({ easy: 15, hard: 10 });
  const summary = summarizeTopicDifficultyCounts(partial);

  assert.equal(summary.hasDifficultyOptions, true);
  assert.deepEqual(summary.counts, {
    easy: 15,
    medium: 0,
    hard: 10,
    all: 25,
  });
  assert.deepEqual(summary.availableFilters, ["easy", "hard", "all"]);
  assert.equal(filterQuestionsByTopicDifficulty(partial, "medium").length, 0);
});

test("computeTopicDifficultyDuration scales proportionally with safe floor", () => {
  assert.equal(computeTopicDifficultyDurationSeconds(60, 100, 35), 1260);
  assert.equal(computeTopicDifficultyDurationMinutes(60, 100, 35), 21);

  assert.equal(computeTopicDifficultyDurationSeconds(60, 100, 40), 1440);
  assert.equal(computeTopicDifficultyDurationMinutes(60, 100, 40), 24);

  assert.equal(computeTopicDifficultyDurationSeconds(60, 100, 25), 900);
  assert.equal(computeTopicDifficultyDurationMinutes(60, 100, 25), 15);

  assert.equal(computeTopicDifficultyDurationSeconds(60, 100, 100), 3600);
  assert.equal(computeTopicDifficultyDurationMinutes(60, 100, 100), 60);

  assert.equal(computeTopicDifficultyDurationSeconds(60, 100, 1), 60);
  assert.equal(computeTopicDifficultyDurationMinutes(60, 100, 1), 1);
  assert.equal(computeTopicDifficultyDurationSeconds(60, 100, 0), 0);
});

test("filtered topic questions score accurately under MockTestEngine runtime config without padding", () => {
  const allQuestions = makeTopicQuestions({ easy: 35, moderate: 40, hard: 25 });
  const hardQuestions = filterQuestionsByTopicDifficulty(allQuestions, "hard");
  const baseConfig = getTestRuntimeConfig({
    id: 39,
    duration_minutes: 60,
    total_questions: 100,
    marks_per_question: 2,
    negative_marks: 0.5,
    timing_mode: "overall",
    sections: [],
  });
  const filteredConfig = {
    ...baseConfig,
    totalQuestions: hardQuestions.length,
    durationSeconds: computeTopicDifficultyDurationSeconds(60, 100, hardQuestions.length),
    totalMarks: hardQuestions.length * 2,
    sections: [],
  };

  const answers: Record<string, string> = {};
  for (let i = 0; i < 10; i += 1) {
    answers[String(hardQuestions[i].id)] = "A";
  }
  for (let i = 10; i < 12; i += 1) {
    answers[String(hardQuestions[i].id)] = "B";
  }

  const score = scoreTest(hardQuestions, answers, filteredConfig);
  assert.equal(score.total, 25);
  assert.equal(score.correct, 10);
  assert.equal(score.wrong, 2);
  assert.equal(score.unanswered, 13);
  assert.equal(score.score, 19);
  assert.equal(score.maximumScore, 50);
});

test("getTopicDifficultyLabel returns clean display labels", () => {
  assert.equal(getTopicDifficultyLabel("easy"), "Easy");
  assert.equal(getTopicDifficultyLabel("medium"), "Medium");
  assert.equal(getTopicDifficultyLabel("hard"), "Hard");
  assert.equal(getTopicDifficultyLabel("all"), "All Levels");
});

test("TopicWiseExplorer auto-scrolls smoothly into inline quick practice questions when opened", () => {
  const explorerPath = path.join(
    process.cwd(),
    "components",
    "topic-wise",
    "TopicWiseExplorer.tsx",
  );
  const source = fs.readFileSync(explorerPath, "utf8");
  assert.match(source, /inlinePracticeSectionRef/);
  assert.match(source, /shouldScrollInlinePracticeRef/);
  assert.match(source, /data-topic-inline-practice/);
  assert.match(source, /scroll-mt-24/);
  assert.match(source, /scrollIntoView/);
});

