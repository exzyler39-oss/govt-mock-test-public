import {
  INSUFFICIENT_QUESTIONS_MESSAGE,
  normalizeQuestionDifficulty,
  type DifficultyMode,
  type PracticeMode,
  type QuestionDifficulty,
} from "@/lib/custom-papers/types";

export type CandidateQuestion = {
  id: number;
  testId: number;
  examId: number;
  examSlug: string;
  examName: string;
  subjectId: number | null;
  subjectName: string | null;
  topicId: number | null;
  topicName: string | null;
  section: string;
  questionText: string;
  passage: string | null;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctOption: string;
  explanation: string | null;
  difficulty: QuestionDifficulty;
  contentHash: string;
};

export type StudentHistoryEntry = {
  generatedCount: number;
  lastGeneratedAt: string | null;
  viewCount: number;
  firstViewedAt: string | null;
  lastViewedAt: string | null;
  attemptCount: number;
  correctCount: number;
  incorrectCount: number;
  lastAttemptedAt: string | null;
  lastAnswerStatus: "correct" | "incorrect" | null;
};

export type TopicWeaknessScore = {
  accuracy: number;
  attemptCount: number;
  incorrectCount: number;
};

export type RotationInput = {
  candidates: CandidateQuestion[];
  requestedCount: number;
  practiceMode: PracticeMode;
  difficultyMode: DifficultyMode;
  historyByQuestionId: Map<number, StudentHistoryEntry>;
  bookmarkedQuestionIds: Set<number>;
  recentPaperQuestionIds: Set<number>;
  topicWeaknessByTopicId?: Map<number, TopicWeaknessScore>;
  seed?: number;
};

export type RotationResult =
  | {
      ok: true;
      selected: CandidateQuestion[];
    }
  | {
      ok: false;
      error: string;
    };

function toTimestamp(value: string | null): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function deterministicTieBreaker(questionId: number, seed: number): number {
  let x = (questionId ^ (seed + 0x9e3779b9)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

function deduplicateCandidates(
  candidates: CandidateQuestion[],
  historyByQuestionId: Map<number, StudentHistoryEntry>,
): CandidateQuestion[] {
  const byId = new Map<number, CandidateQuestion>();
  for (const candidate of candidates) {
    if (!byId.has(candidate.id)) {
      byId.set(candidate.id, candidate);
    }
  }

  const byHash = new Map<string, CandidateQuestion>();
  for (const candidate of byId.values()) {
    const hashKey = candidate.contentHash || `id:${candidate.id}`;
    const existing = byHash.get(hashKey);
    if (!existing) {
      byHash.set(hashKey, candidate);
      continue;
    }
    const existingViewed = (historyByQuestionId.get(existing.id)?.viewCount ?? 0) > 0;
    const currentViewed = (historyByQuestionId.get(candidate.id)?.viewCount ?? 0) > 0;
    if (existingViewed && !currentViewed) {
      byHash.set(hashKey, candidate);
    }
  }
  return Array.from(byHash.values());
}

function scoreCandidate(
  candidate: CandidateQuestion,
  context: RotationInput,
): { tier: number; priority: number; tieBreaker: number } {
  const history = context.historyByQuestionId.get(candidate.id);
  const viewCount = history?.viewCount ?? 0;
  const attemptCount = history?.attemptCount ?? 0;
  const generatedCount = history?.generatedCount ?? 0;
  const lastViewedMs = toTimestamp(history?.lastViewedAt ?? null);
  const lastGeneratedMs = toTimestamp(history?.lastGeneratedAt ?? null);
  const isBookmarked = context.bookmarkedQuestionIds.has(candidate.id);
  const isIncorrect = history?.lastAnswerStatus === "incorrect";
  const inRecentPaper = context.recentPaperQuestionIds.has(candidate.id);
  const recentPenalty = inRecentPaper ? 10_000_000 : 0;
  const generatedPenalty = viewCount === 0 ? generatedCount * 1_000 : 0;
  const tieBreaker = deterministicTieBreaker(candidate.id, context.seed ?? 1);

  if (context.practiceMode === "fresh") {
    // Generated does NOT mark Viewed. Unviewed (viewCount === 0) is strictly Tier 0.
    const tier = viewCount === 0 ? 0 : 1;
    const priority =
      tier === 0
        ? recentPenalty + generatedPenalty + lastGeneratedMs
        : recentPenalty + viewCount * 1_000_000 + lastViewedMs;
    return { tier, priority, tieBreaker };
  }

  if (context.practiceMode === "revision") {
    const tier =
      isIncorrect || isBookmarked
        ? 0
        : attemptCount > 0 || viewCount > 0
          ? 1
          : 2;
    const wrongWeight =
      (isIncorrect ? -1_000_000 : 0) -
      (history?.incorrectCount ?? 0) * 10_000 -
      (isBookmarked ? 500_000 : 0);
    return {
      tier,
      priority: recentPenalty + wrongWeight + viewCount * 500,
      tieBreaker,
    };
  }

  if (context.practiceMode === "smart_adaptive") {
    const topicWeakness =
      candidate.topicId !== null
        ? context.topicWeaknessByTopicId?.get(candidate.topicId)
        : undefined;
    const weaknessFactor = topicWeakness
      ? Math.round((100 - topicWeakness.accuracy) * 1_000)
      : viewCount === 0
        ? 45_000
        : 20_000;
    const unseenBoost = viewCount === 0 ? 35_000 : 0;
    const wrongBoost = isIncorrect ? 60_000 : 0;
    const bookmarkBoost = isBookmarked ? 20_000 : 0;
    const repeatDampening = viewCount * 15_000 + generatedPenalty;
    const desirability =
      weaknessFactor +
      unseenBoost +
      wrongBoost +
      bookmarkBoost -
      repeatDampening -
      recentPenalty;
    return {
      tier: viewCount === 0 || isIncorrect || isBookmarked ? 0 : 1,
      priority: -desirability,
      tieBreaker,
    };
  }

  // mixed mode: priority handled in selectMixedModeCandidates, fallback score here
  const tier = viewCount === 0 ? 0 : isIncorrect || isBookmarked ? 1 : 2;
  return {
    tier,
    priority: recentPenalty + generatedPenalty + lastViewedMs,
    tieBreaker,
  };
}

function balanceByTopicAndSort(
  candidates: CandidateQuestion[],
  context: RotationInput,
): CandidateQuestion[] {
  const scored = candidates.map((candidate) => ({
    candidate,
    score: scoreCandidate(candidate, context),
  }));

  scored.sort(
    (left, right) =>
      left.score.tier - right.score.tier ||
      left.score.priority - right.score.priority ||
      left.score.tieBreaker - right.score.tieBreaker,
  );

  // Within the same tier, interleave across topics so a paper stays balanced
  const tierGroups = new Map<number, CandidateQuestion[]>();
  for (const item of scored) {
    const list = tierGroups.get(item.score.tier) ?? [];
    list.push(item.candidate);
    tierGroups.set(item.score.tier, list);
  }

  const interleaved: CandidateQuestion[] = [];
  for (const tierKey of Array.from(tierGroups.keys()).sort((a, b) => a - b)) {
    const group = tierGroups.get(tierKey) ?? [];
    const byTopic = new Map<number, CandidateQuestion[]>();
    for (const q of group) {
      const key = q.topicId ?? 0;
      const bucket = byTopic.get(key) ?? [];
      bucket.push(q);
      byTopic.set(key, bucket);
    }
    const topicQueues = Array.from(byTopic.values());
    let added = true;
    while (added) {
      added = false;
      for (const queue of topicQueues) {
        const next = queue.shift();
        if (next) {
          interleaved.push(next);
          added = true;
        }
      }
    }
  }

  return interleaved;
}

function pickWithMixedDifficulty(
  orderedPool: CandidateQuestion[],
  requestedCount: number,
  difficultyMode: DifficultyMode,
): CandidateQuestion[] {
  if (difficultyMode !== "mixed") {
    return orderedPool.slice(0, requestedCount);
  }

  const targetCounts: Record<QuestionDifficulty, number> = {
    easy: Math.floor(requestedCount * 0.35),
    medium: Math.floor(requestedCount * 0.4),
    hard: Math.max(0, requestedCount - Math.floor(requestedCount * 0.35) - Math.floor(requestedCount * 0.4)),
  };

  const selected: CandidateQuestion[] = [];
  const selectedIds = new Set<number>();
  const pickedByDiff: Record<QuestionDifficulty, number> = {
    easy: 0,
    medium: 0,
    hard: 0,
  };

  for (const candidate of orderedPool) {
    if (selected.length >= requestedCount) break;
    const diff = normalizeQuestionDifficulty(candidate.difficulty);
    if (pickedByDiff[diff] < targetCounts[diff]) {
      selected.push(candidate);
      selectedIds.add(candidate.id);
      pickedByDiff[diff] += 1;
    }
  }

  for (const candidate of orderedPool) {
    if (selected.length >= requestedCount) break;
    if (selectedIds.has(candidate.id)) continue;
    selected.push(candidate);
    selectedIds.add(candidate.id);
  }

  return selected;
}

export function selectAutomaticPaperQuestions(
  context: RotationInput,
): RotationResult {
  if (context.requestedCount <= 0) {
    return { ok: false, error: INSUFFICIENT_QUESTIONS_MESSAGE };
  }

  const deduped = deduplicateCandidates(
    context.candidates,
    context.historyByQuestionId,
  );
  const difficultyFiltered =
    context.difficultyMode === "mixed"
      ? deduped
      : deduped.filter(
          (candidate) =>
            normalizeQuestionDifficulty(candidate.difficulty) ===
            context.difficultyMode,
        );

  if (difficultyFiltered.length < context.requestedCount) {
    return { ok: false, error: INSUFFICIENT_QUESTIONS_MESSAGE };
  }

  if (context.practiceMode === "mixed") {
    const unseen: CandidateQuestion[] = [];
    const revision: CandidateQuestion[] = [];
    const attemptedReinforcement: CandidateQuestion[] = [];
    const viewedOther: CandidateQuestion[] = [];

    for (const candidate of difficultyFiltered) {
      const history = context.historyByQuestionId.get(candidate.id);
      const viewCount = history?.viewCount ?? 0;
      const attemptCount = history?.attemptCount ?? 0;
      const isBookmarked = context.bookmarkedQuestionIds.has(candidate.id);
      const isIncorrect = history?.lastAnswerStatus === "incorrect";

      if (viewCount === 0) {
        unseen.push(candidate);
      } else if (isIncorrect || isBookmarked) {
        revision.push(candidate);
      } else if (attemptCount > 0) {
        attemptedReinforcement.push(candidate);
      } else {
        viewedOther.push(candidate);
      }
    }

    const orderedUnseen = balanceByTopicAndSort(unseen, {
      ...context,
      practiceMode: "fresh",
    });
    const orderedRevision = balanceByTopicAndSort(revision, {
      ...context,
      practiceMode: "revision",
    });
    const orderedAttempted = balanceByTopicAndSort(attemptedReinforcement, {
      ...context,
      practiceMode: "fresh",
    });
    const orderedViewed = balanceByTopicAndSort(viewedOther, {
      ...context,
      practiceMode: "fresh",
    });

    const targetUnseen = Math.ceil(context.requestedCount * 0.6);
    const targetRevision = Math.floor(context.requestedCount * 0.25);
    const targetReinforce = Math.max(
      0,
      context.requestedCount - targetUnseen - targetRevision,
    );

    const bucketOrdered: CandidateQuestion[] = [];
    const seenIds = new Set<number>();
    const takeFrom = (source: CandidateQuestion[], limit: number) => {
      let taken = 0;
      for (const item of source) {
        if (taken >= limit) break;
        if (seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        bucketOrdered.push(item);
        taken += 1;
      }
    };

    takeFrom(orderedUnseen, targetUnseen);
    takeFrom(orderedRevision, targetRevision);
    takeFrom(orderedAttempted, targetReinforce);
    takeFrom(orderedUnseen, context.requestedCount);
    takeFrom(orderedRevision, context.requestedCount);
    takeFrom(orderedAttempted, context.requestedCount);
    takeFrom(orderedViewed, context.requestedCount);

    const selected = pickWithMixedDifficulty(
      bucketOrdered,
      context.requestedCount,
      context.difficultyMode,
    );

    return selected.length === context.requestedCount
      ? { ok: true, selected }
      : { ok: false, error: INSUFFICIENT_QUESTIONS_MESSAGE };
  }

  const orderedPool = balanceByTopicAndSort(difficultyFiltered, context);
  const selected = pickWithMixedDifficulty(
    orderedPool,
    context.requestedCount,
    context.difficultyMode,
  );

  return selected.length === context.requestedCount
    ? { ok: true, selected }
    : { ok: false, error: INSUFFICIENT_QUESTIONS_MESSAGE };
}
