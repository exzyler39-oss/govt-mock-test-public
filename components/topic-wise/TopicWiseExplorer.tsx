"use client";

import Link from "@/components/MotionLink";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTheme } from "@/components/ThemeProvider";
import { groupTopicsByCategory } from "@/lib/topic-wise-categories";
import {
  TOPIC_DIFFICULTY_ORDER,
  getTopicDifficultyLabel,
  type TopicDifficultyFilter,
  type TopicDifficultySummary,
} from "@/lib/topic-wise-difficulty";

type TopicWiseExam = {
  slug: string;
  name: string;
  catalogHref: string;
};

type Subject = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  display_order?: number;
  topicCount?: number;
};

type Topic = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  display_order?: number;
  questionCount?: number;
};

type Option = {
  key: "A" | "B" | "C" | "D";
  text: string;
};

type PracticeQuestion = {
  id: number;
  questionText: string;
  passage: string | null;
  pyqLabel?: string | null;
  options: [Option, Option, Option, Option];
};

export type ExplorerPracticeMode = "topic-wise" | "chapter-wise-pyq";

const EXPLORER_MODE_COPY: Record<
  ExplorerPracticeMode,
  {
    routeBase: string;
    apiSegment: string;
    eyebrow: string;
    rootTitle: string;
    breadcrumbLabel: string;
    rootSubtitle: string;
    subjectSubtitle: string;
    questionSubtitle: string;
    subjectCountSingular: string;
    subjectCountPlural: string;
    subjectAction: string;
    emptySubjectsTitle: string;
    emptySubjectsMessage: string;
    emptyItemsTitle: string;
    emptyItemsMessage: string;
    emptyQuestionsTitle: string;
    itemCountSingular: string;
    itemCountPlural: string;
    itemCountEmpty: string;
    itemActionActive: string;
    itemActionEmpty: string;
    backToSubjectsLabel: string;
  }
> = {
  "topic-wise": {
    routeBase: "/exams/topic-wise",
    apiSegment: "topic-wise",
    eyebrow: "TOPIC-WISE PRACTICE",
    rootTitle: "Topic-wise Questions",
    breadcrumbLabel: "Topic-wise Practice",
    rootSubtitle: "Browse subjects and practice questions topic by topic.",
    subjectSubtitle: "Choose a topic below to open focused practice.",
    questionSubtitle:
      "Practice questions mapped to this topic and review each answer as you go.",
    subjectCountSingular: "Topic",
    subjectCountPlural: "Topics",
    subjectAction: "Explore topics",
    emptySubjectsTitle: "Topic-wise practice coming soon",
    emptySubjectsMessage:
      "Subject-wise question practice is not available for this exam yet. Please check back soon.",
    emptyItemsTitle: "Topics coming soon",
    emptyItemsMessage: "There are no active topics available for this subject yet.",
    emptyQuestionsTitle: "Questions will be added soon",
    itemCountSingular: "Question",
    itemCountPlural: "Questions",
    itemCountEmpty: "Questions coming soon",
    itemActionActive: "Practice topic",
    itemActionEmpty: "Open topic",
    backToSubjectsLabel: "← Back to Subjects",
  },
  "chapter-wise-pyq": {
    routeBase: "/exams/chapter-wise-pyq",
    apiSegment: "chapter-wise-pyq",
    eyebrow: "CHAPTER WISE PYQ",
    rootTitle: "Chapter Wise PYQ",
    breadcrumbLabel: "Chapter Wise PYQ",
    rootSubtitle:
      "Browse subjects and practice previous-year questions chapter by chapter.",
    subjectSubtitle:
      "Choose a chapter below to practice its previous-year questions.",
    questionSubtitle:
      "Practice previous-year questions mapped to this chapter and review each answer as you go.",
    subjectCountSingular: "Chapter",
    subjectCountPlural: "Chapters",
    subjectAction: "Explore chapters",
    emptySubjectsTitle: "Chapter-wise PYQs coming soon",
    emptySubjectsMessage:
      "Subject and chapter directories are not available for this exam yet. Please check back soon.",
    emptyItemsTitle: "Chapters coming soon",
    emptyItemsMessage:
      "There are no active chapters available for this subject yet.",
    emptyQuestionsTitle: "PYQs will be added soon",
    itemCountSingular: "PYQ",
    itemCountPlural: "PYQs",
    itemCountEmpty: "PYQs coming soon",
    itemActionActive: "Practice PYQs",
    itemActionEmpty: "Open chapter",
    backToSubjectsLabel: "← Back to Subjects",
  },
};

type TopicTestConfigMeta = {
  marksPerQuestion: number | null;
  negativeMarks: number | null;
  baseDurationMinutes: number;
  durationsByDifficulty: Record<TopicDifficultyFilter, number>;
};

type TopicPayload = {
  exam: TopicWiseExam;
  subjects?: Subject[];
  subject?: Subject;
  topics?: Topic[];
  topic?: Topic;
  questions?: PracticeQuestion[];
  totalQuestions?: number;
  hasMoreQuestions?: boolean;
  difficultySummary?: TopicDifficultySummary;
  topicTestConfig?: TopicTestConfigMeta;
};

type AnswerFeedback = {
  isCorrect: boolean;
  correctOption: Option["key"];
  correctAnswerText: string;
  explanation: string | null;
};

type Props = {
  examSlug: string;
  subjectId?: string;
  topicId?: string;
  mode?: ExplorerPracticeMode;
};

type RequestFailure = {
  message: string;
  status: number;
};

function isAnswerFeedback(value: unknown): value is AnswerFeedback {
  return (
    isRecord(value) &&
    typeof value.isCorrect === "boolean" &&
    (value.correctOption === "A" ||
      value.correctOption === "B" ||
      value.correctOption === "C" ||
      value.correctOption === "D") &&
    typeof value.correctAnswerText === "string" &&
    (typeof value.explanation === "string" || value.explanation === null)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSubject(value: unknown): value is Subject {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.name === "string" &&
    typeof value.slug === "string" &&
    (typeof value.description === "string" || value.description === null) &&
    (value.topicCount === undefined ||
      (typeof value.topicCount === "number" &&
        Number.isSafeInteger(value.topicCount) &&
        value.topicCount >= 0))
  );
}

function isTopic(value: unknown): value is Topic {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.name === "string" &&
    typeof value.slug === "string" &&
    (typeof value.description === "string" || value.description === null) &&
    (value.questionCount === undefined ||
      (typeof value.questionCount === "number" &&
        Number.isSafeInteger(value.questionCount) &&
        value.questionCount >= 0))
  );
}

function isOption(value: unknown, key: Option["key"]): value is Option {
  return (
    isRecord(value) &&
    value.key === key &&
    typeof value.text === "string"
  );
}

function isPracticeQuestion(value: unknown): value is PracticeQuestion {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    typeof value.questionText === "string" &&
    (typeof value.passage === "string" || value.passage === null) &&
    (value.pyqLabel === undefined ||
      value.pyqLabel === null ||
      typeof value.pyqLabel === "string") &&
    Array.isArray(value.options) &&
    value.options.length === 4 &&
    isOption(value.options[0], "A") &&
    isOption(value.options[1], "B") &&
    isOption(value.options[2], "C") &&
    isOption(value.options[3], "D")
  );
}

function parseTopicPayload(value: unknown): TopicPayload | null {
  if (
    !isRecord(value) ||
    !isRecord(value.exam) ||
    typeof value.exam.slug !== "string" ||
    typeof value.exam.name !== "string" ||
    typeof value.exam.catalogHref !== "string"
  ) {
    return null;
  }

  if (
    value.subject !== undefined &&
    !isSubject(value.subject)
  ) {
    return null;
  }
  if (
    value.topic !== undefined &&
    !isTopic(value.topic)
  ) {
    return null;
  }
  if (
    value.subjects !== undefined &&
    (!Array.isArray(value.subjects) || !value.subjects.every(isSubject))
  ) {
    return null;
  }
  if (
    value.topics !== undefined &&
    (!Array.isArray(value.topics) || !value.topics.every(isTopic))
  ) {
    return null;
  }
  if (
    value.questions !== undefined &&
    (!Array.isArray(value.questions) ||
      !value.questions.every(isPracticeQuestion))
  ) {
    return null;
  }
  if (
    value.totalQuestions !== undefined &&
    (typeof value.totalQuestions !== "number" ||
      !Number.isSafeInteger(value.totalQuestions) ||
      value.totalQuestions < 0)
  ) {
    return null;
  }
  if (
    value.hasMoreQuestions !== undefined &&
    typeof value.hasMoreQuestions !== "boolean"
  ) {
    return null;
  }
  if (value.difficultySummary !== undefined) {
    if (
      !isRecord(value.difficultySummary) ||
      typeof value.difficultySummary.hasDifficultyOptions !== "boolean" ||
      !isRecord(value.difficultySummary.counts) ||
      typeof value.difficultySummary.counts.easy !== "number" ||
      typeof value.difficultySummary.counts.medium !== "number" ||
      typeof value.difficultySummary.counts.hard !== "number" ||
      typeof value.difficultySummary.counts.all !== "number"
    ) {
      return null;
    }
  }
  if (value.topicTestConfig !== undefined && !isRecord(value.topicTestConfig)) {
    return null;
  }

  return value as TopicPayload;
}

function TopicIcon() {
  return (
    <span
      aria-hidden="true"
      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-cyan-300/15 bg-cyan-300/[0.07] text-cyan-200"
    >
      <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6">
        <path
          d="M12 4.25v4.5M7 8.75h10M7 8.75v3.5m10-3.5v3.5M7 12.25h10M7 12.25v4.5m10-4.5v4.5"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="3.75" r="1.5" fill="currentColor" />
        <circle cx="7" cy="18.25" r="1.5" fill="currentColor" />
        <circle cx="17" cy="18.25" r="1.5" fill="currentColor" />
      </svg>
    </span>
  );
}

function LoadingState() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-3xl border border-white/[0.08] bg-[#0b1629]/90 p-8 text-center"
    >
      <span className="mx-auto block h-8 w-8 animate-spin rounded-full border-2 border-cyan-200/20 border-t-cyan-200" />
      <p className="mt-4 text-sm text-slate-300">Loading topic content…</p>
    </div>
  );
}

function EmptyState({
  title,
  message,
  action,
  surfaceClass,
  headingClass,
  mutedTextClass,
}: {
  title: string;
  message: string;
  action?: ReactNode;
  surfaceClass: string;
  headingClass: string;
  mutedTextClass: string;
}) {
  return (
    <section
      className={`rounded-3xl border px-5 py-12 text-center sm:px-8 ${surfaceClass}`}
    >
      <span
        aria-hidden="true"
        className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-violet-400/20 bg-violet-500/10 text-2xl text-violet-400"
      >
        ◇
      </span>
      <h2 className={`mt-5 text-xl font-bold ${headingClass}`}>{title}</h2>
      <p className={`mx-auto mt-2 max-w-lg text-sm leading-6 ${mutedTextClass}`}>
        {message}
      </p>
      {action && <div className="mt-6 flex flex-wrap justify-center gap-3">{action}</div>}
    </section>
  );
}

export default function TopicWiseExplorer({
  examSlug,
  subjectId,
  topicId,
  mode = "topic-wise",
}: Props) {
  const copy = EXPLORER_MODE_COPY[mode];
  const [payload, setPayload] = useState<TopicPayload | null>(null);
  const { resolvedTheme, isDark } = useTheme();
  const pureBlack = resolvedTheme === "pure-black";
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<RequestFailure | null>(null);
  const [retry, setRetry] = useState(0);
  const [selectedOptions, setSelectedOptions] = useState<
    Record<number, Option["key"]>
  >({});
  const [feedbackByQuestion, setFeedbackByQuestion] = useState<
    Record<number, AnswerFeedback>
  >({});
  const [submittingQuestion, setSubmittingQuestion] = useState<number | null>(
    null,
  );
  const [answerError, setAnswerError] = useState("");
  const [questionPageLoading, setQuestionPageLoading] = useState(false);
  const [questionPageError, setQuestionPageError] = useState("");
  const questionPageRequest = useRef(false);
  const [selectedDifficulty, setSelectedDifficulty] =
    useState<TopicDifficultyFilter>("easy");
  const [inlinePracticeActive, setInlinePracticeActive] = useState(false);
  const [inlinePracticeQuestions, setInlinePracticeQuestions] = useState<
    PracticeQuestion[] | null
  >(null);
  const [inlinePracticeTotal, setInlinePracticeTotal] = useState<number | null>(
    null,
  );
  const [inlinePracticeHasMore, setInlinePracticeHasMore] = useState<
    boolean | null
  >(null);
  const [inlinePracticeLoading, setInlinePracticeLoading] = useState(false);
  const inlinePracticeSectionRef = useRef<HTMLElement | null>(null);
  const shouldScrollInlinePracticeRef = useRef(false);

  const questionPath = topicId !== undefined;
  const subjectPath = subjectId !== undefined;
  const apiUrl = useMemo(() => {
    const query = new URLSearchParams();
    if (subjectId !== undefined) query.set("subjectId", subjectId);
    if (topicId !== undefined) query.set("topicId", topicId);
    const suffix = query.size > 0 ? `?${query.toString()}` : "";
    return `/api/exams/${encodeURIComponent(examSlug)}/${copy.apiSegment}${suffix}`;
  }, [copy.apiSegment, examSlug, subjectId, topicId]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadContent() {
      try {
        const response = await fetch(apiUrl, { signal: controller.signal });
        const body: unknown = await response.json();
        if (!response.ok) {
          const message =
            isRecord(body) && typeof body.error === "string"
              ? body.error
              : "Topic content could not be loaded.";
          setFailure({ message, status: response.status });
          return;
        }
        const parsed = parseTopicPayload(body);
        if (!parsed) {
          throw new Error("The topic response had an unexpected format.");
        }
        setPayload(parsed);
        if (parsed.difficultySummary?.hasDifficultyOptions) {
          setSelectedDifficulty((current) => {
            const summary = parsed.difficultySummary!;
            if (summary.counts[current] > 0) return current;
            return summary.availableFilters[0] ?? "all";
          });
        }
        setInlinePracticeActive(false);
        setInlinePracticeQuestions(null);
        setInlinePracticeTotal(null);
        setInlinePracticeHasMore(null);
        setFailure(null);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Failed to load topic-wise content:", error);
        setFailure({
          message:
            error instanceof Error
              ? error.message
              : "Topic content could not be loaded. Please try again.",
          status: 0,
        });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadContent();
    return () => controller.abort();
  }, [apiUrl, retry]);

  const [questionIndex, setQuestionIndex] = useState(0);
  const hasDifficultySelector =
    mode === "topic-wise" &&
    questionPath &&
    Boolean(payload?.difficultySummary?.hasDifficultyOptions);
  const questions =
    hasDifficultySelector && inlinePracticeQuestions !== null
      ? inlinePracticeQuestions
      : (payload?.questions ?? []);
  const totalQuestions =
    hasDifficultySelector && inlinePracticeTotal !== null
      ? inlinePracticeTotal
      : (payload?.totalQuestions ?? questions.length);
  const hasMoreQuestions =
    hasDifficultySelector && inlinePracticeHasMore !== null
      ? inlinePracticeHasMore
      : Boolean(payload?.hasMoreQuestions);
  const currentQuestion = questions[questionIndex];
  const selectedOption = currentQuestion
    ? selectedOptions[currentQuestion.id]
    : undefined;
  const feedback = currentQuestion
    ? feedbackByQuestion[currentQuestion.id]
    : undefined;

  useEffect(() => {
    if (!inlinePracticeActive || !shouldScrollInlinePracticeRef.current) {
      return;
    }
    const target = inlinePracticeSectionRef.current;
    if (!target) {
      return;
    }
    shouldScrollInlinePracticeRef.current = false;
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frameId = requestAnimationFrame(() => {
      target.scrollIntoView({
        behavior: prefersReducedMotion ? "auto" : "smooth",
        block: "start",
      });
    });
    return () => cancelAnimationFrame(frameId);
  }, [inlinePracticeActive, inlinePracticeQuestions]);

  async function loadInlinePracticeForDifficulty(
    difficulty: TopicDifficultyFilter,
    scrollIntoViewOnLoad = false,
  ) {
    if (scrollIntoViewOnLoad) {
      shouldScrollInlinePracticeRef.current = true;
    }
    setInlinePracticeLoading(true);
    setQuestionPageError("");
    try {
      const separator = apiUrl.includes("?") ? "&" : "?";
      const response = await fetch(
        `${apiUrl}${separator}difficulty=${encodeURIComponent(difficulty)}`,
      );
      const body: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(body) && typeof body.error === "string"
            ? body.error
            : "Questions could not be loaded for this difficulty.",
        );
      }
      const parsed = parseTopicPayload(body);
      if (!parsed || !Array.isArray(parsed.questions)) {
        throw new Error("The topic response had an unexpected format.");
      }
      setInlinePracticeQuestions(parsed.questions);
      setInlinePracticeTotal(parsed.totalQuestions ?? parsed.questions.length);
      setInlinePracticeHasMore(Boolean(parsed.hasMoreQuestions));
      setQuestionIndex(0);
      setInlinePracticeActive(true);
    } catch (error) {
      setQuestionPageError(
        error instanceof Error
          ? error.message
          : "Questions could not be loaded for this difficulty.",
      );
    } finally {
      setInlinePracticeLoading(false);
    }
  }

  async function submitAnswer() {
    if (!currentQuestion || !selectedOption || submittingQuestion !== null) {
      return;
    }
    setSubmittingQuestion(currentQuestion.id);
    setAnswerError("");

    try {
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subjectId: Number(subjectId),
          topicId: Number(topicId),
          questionId: currentQuestion.id,
          selectedOption,
        }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setAnswerError(
          isRecord(body) && typeof body.error === "string"
            ? body.error
            : "Your answer could not be submitted. Please try again.",
        );
        return;
      }
      if (!isAnswerFeedback(body)) {
        throw new Error("The answer response had an unexpected format.");
      }
      setFeedbackByQuestion((previous) => ({
        ...previous,
        [currentQuestion.id]: body,
      }));
    } catch (error) {
      console.error("Failed to submit topic-wise answer:", error);
      setAnswerError(
        error instanceof Error
          ? error.message
          : "Your answer could not be submitted. Please try again.",
      );
    } finally {
      setSubmittingQuestion(null);
    }
  }

  async function goToNextQuestion() {
    const nextIndex = questionIndex + 1;
    if (nextIndex < questions.length) {
      setQuestionIndex(nextIndex);
      return;
    }
    if (
      !hasMoreQuestions ||
      questionPageRequest.current
    ) {
      return;
    }

    questionPageRequest.current = true;
    setQuestionPageLoading(true);
    setQuestionPageError("");
    try {
      const separator = apiUrl.includes("?") ? "&" : "?";
      const difficultySuffix = hasDifficultySelector
        ? `&difficulty=${encodeURIComponent(selectedDifficulty)}`
        : "";
      const response = await fetch(
        `${apiUrl}${separator}offset=${questions.length}${difficultySuffix}`,
      );
      const body: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(body) && typeof body.error === "string"
            ? body.error
            : "More questions could not be loaded. Please try again.",
        );
      }

      const nextPage = parseTopicPayload(body);
      const nextQuestions = nextPage?.questions;
      if (
        !nextPage ||
        !Array.isArray(nextQuestions) ||
        nextQuestions.length === 0 ||
        typeof nextPage.hasMoreQuestions !== "boolean"
      ) {
        throw new Error("The next question page had an unexpected format.");
      }

      if (hasDifficultySelector && inlinePracticeQuestions !== null) {
        setInlinePracticeQuestions((previous) => [
          ...(previous ?? []),
          ...nextQuestions,
        ]);
        setInlinePracticeTotal(
          nextPage.totalQuestions ?? inlinePracticeTotal,
        );
        setInlinePracticeHasMore(nextPage.hasMoreQuestions);
      } else {
        setPayload((previous) =>
          previous
            ? {
                ...previous,
                questions: [...(previous.questions ?? []), ...nextQuestions],
                totalQuestions: nextPage.totalQuestions,
                hasMoreQuestions: nextPage.hasMoreQuestions,
              }
            : previous,
        );
      }
      setQuestionIndex(nextIndex);
    } catch (error) {
      console.error("Failed to load the next topic question page:", error);
      setQuestionPageError(
        error instanceof Error
          ? error.message
          : "More questions could not be loaded. Please try again.",
      );
    } finally {
      questionPageRequest.current = false;
      setQuestionPageLoading(false);
    }
  }

  function retryLoading() {
    setPayload(null);
    setFailure(null);
    setLoading(true);
    setRetry((attempt) => attempt + 1);
  }

  const surfaceClass = pureBlack
    ? "border-white/15 bg-[#090909] text-white shadow-[0_18px_48px_rgba(0,0,0,0.45)]"
    : isDark
      ? "border-white/[0.09] bg-[#0b1629]/90 text-white shadow-[0_18px_48px_rgba(0,0,0,0.16)]"
      : "border-slate-200/90 bg-white text-slate-900 shadow-sm";

  const cardClass = pureBlack
    ? "border-white/12 bg-[#090909] text-white hover:border-cyan-300/40 hover:bg-[#101010]"
    : isDark
      ? "border-white/[0.09] bg-[#0b1629]/90 text-white hover:border-cyan-300/35 hover:bg-[#101d33]"
      : "border-slate-200/90 bg-white text-slate-900 shadow-sm hover:border-blue-400/45 hover:bg-slate-50/90";

  const headingClass = isDark ? "text-white" : "text-slate-900";
  const mutedTextClass = isDark ? "text-slate-400" : "text-slate-600";
  const accentTextClass = isDark ? "text-cyan-200" : "text-blue-700";

  const pageTitle = questionPath
    ? payload?.topic?.name
    : subjectPath
      ? payload?.subject?.name
      : copy.rootTitle;

  const groupedTopics = useMemo(
    () => groupTopicsByCategory(payload?.topics ?? []),
    [payload?.topics],
  );

  return (
    <div className="mx-auto w-full max-w-7xl">
      <div className={`mb-6 rounded-3xl border p-5 sm:p-7 lg:p-8 ${surfaceClass}`}>
        <nav
          aria-label="Breadcrumb"
          className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-sm ${mutedTextClass}`}
        >
          <Link
            href="/exams"
            shared
            className={`font-semibold transition ${
              isDark ? "text-cyan-200 hover:text-cyan-100" : "text-blue-700 hover:text-blue-800"
            }`}
          >
            Exams
          </Link>
          <span aria-hidden="true">/</span>
          {payload?.exam ? (
            <Link
              href={payload.exam.catalogHref}
              shared
              className={`font-semibold transition ${
                isDark ? "text-cyan-200 hover:text-cyan-100" : "text-blue-700 hover:text-blue-800"
              }`}
            >
              {payload.exam.name}
            </Link>
          ) : (
            <span>{examSlug}</span>
          )}
          {payload?.subject ? (
            <>
              <span aria-hidden="true">/</span>
              <Link
                href={`${copy.routeBase}/${encodeURIComponent(examSlug)}`}
                shared
                className={`font-semibold transition ${
                  isDark ? "text-cyan-200 hover:text-cyan-100" : "text-blue-700 hover:text-blue-800"
                }`}
              >
                {copy.breadcrumbLabel}
              </Link>
              <span aria-hidden="true">/</span>
              {questionPath && subjectId ? (
                <Link
                  href={`${copy.routeBase}/${encodeURIComponent(examSlug)}/${encodeURIComponent(subjectId)}`}
                  shared
                  className={`font-semibold transition ${
                    isDark ? "text-cyan-200 hover:text-cyan-100" : "text-blue-700 hover:text-blue-800"
                  }`}
                >
                  {payload.subject.name}
                </Link>
              ) : (
                <span className={headingClass}>{payload.subject.name}</span>
              )}
            </>
          ) : (
            <>
              <span aria-hidden="true">/</span>
              <span className={headingClass}>{copy.breadcrumbLabel}</span>
            </>
          )}
          {payload?.topic && (
            <>
              <span aria-hidden="true">/</span>
              <span className={headingClass}>{payload.topic.name}</span>
            </>
          )}
        </nav>
        <p
          className={`mt-5 text-[10px] font-bold tracking-[0.24em] ${
            isDark ? "text-cyan-300" : "text-blue-600"
          }`}
        >
          {copy.eyebrow}
        </p>
        <h1 className={`mt-2 text-3xl font-black tracking-tight sm:text-4xl ${headingClass}`}>
          {pageTitle ?? (loading ? "Loading…" : copy.rootTitle)}
        </h1>
        <p className={`mt-3 max-w-2xl text-sm leading-6 ${mutedTextClass}`}>
          {questionPath
            ? copy.questionSubtitle
            : subjectPath
              ? copy.subjectSubtitle
              : copy.rootSubtitle}
        </p>
      </div>

      {loading ? (
        <LoadingState />
      ) : failure ? (
        <section
          role="alert"
          className="rounded-3xl border border-rose-300/15 bg-rose-400/[0.06] p-6 text-sm text-rose-100"
        >
          <p>{failure.message}</p>
          {failure.status === 401 && (
            <Link
              href="/login"
              className="mt-4 inline-flex rounded-xl border border-cyan-200/20 bg-cyan-200/[0.08] px-4 py-2 font-semibold text-cyan-100 transition hover:bg-cyan-200/[0.13]"
            >
              Sign in to continue
            </Link>
          )}
          {failure.status === 403 && (
            <Link
              href="/subscription"
              className="mt-4 inline-flex rounded-xl border border-amber-200/20 bg-amber-200/[0.08] px-4 py-2 font-semibold text-amber-100 transition hover:bg-amber-200/[0.13]"
            >
              View access options
            </Link>
          )}
          {failure.status !== 401 && failure.status !== 403 && (
            <button
              type="button"
              onClick={retryLoading}
              className="mt-4 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 font-semibold text-white transition hover:bg-white/10"
            >
              Try again
            </button>
          )}
        </section>
      ) : !payload ? null : questionPath ? (
        <div className="space-y-6">
          {hasDifficultySelector && payload.difficultySummary && subjectId && topicId && (
            <section
              data-topic-difficulty-selector
              className={`rounded-3xl border p-4 sm:p-6 lg:p-8 ${surfaceClass}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className={`text-xs font-bold tracking-[0.16em] ${accentTextClass}`}>
                    DIFFICULTY SELECTION
                  </p>
                  <h2 className={`mt-1.5 text-xl font-bold sm:text-2xl ${headingClass}`}>
                    Choose your practice difficulty
                  </h2>
                  <p className={`mt-1 text-sm ${mutedTextClass}`}>
                    Questions are filtered before the timed mock test starts. Switch anytime before beginning.
                  </p>
                </div>
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                    isDark
                      ? "border-white/10 bg-white/[0.04] text-slate-300"
                      : "border-slate-200 bg-slate-100 text-slate-700"
                  }`}
                >
                  {payload.difficultySummary.counts.all} Total Questions
                </span>
              </div>

              <div
                role="radiogroup"
                aria-label="Select topic test difficulty"
                className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
              >
                {TOPIC_DIFFICULTY_ORDER.map((level) => {
                  const count = payload.difficultySummary!.counts[level];
                  const isSelected = selectedDifficulty === level;
                  const isDisabled = count === 0;
                  const description =
                    level === "easy"
                      ? "Foundational & speed-building questions"
                      : level === "medium"
                        ? "Standard exam-pattern questions"
                        : level === "hard"
                          ? "High-difficulty & tricky variations"
                          : "Complete topic set across all levels";
                  const accentPill =
                    level === "easy"
                      ? isDark
                        ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
                        : "border-emerald-300 bg-emerald-50 text-emerald-700"
                      : level === "medium"
                        ? isDark
                          ? "border-cyan-400/30 bg-cyan-400/10 text-cyan-200"
                          : "border-blue-300 bg-blue-50 text-blue-700"
                        : level === "hard"
                          ? isDark
                            ? "border-amber-400/30 bg-amber-400/10 text-amber-200"
                            : "border-amber-300 bg-amber-50 text-amber-800"
                          : isDark
                            ? "border-violet-400/30 bg-violet-400/10 text-violet-200"
                            : "border-violet-300 bg-violet-50 text-violet-700";

                  return (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      disabled={isDisabled}
                      data-difficulty-option={level}
                      onClick={() => {
                        setSelectedDifficulty(level);
                        if (inlinePracticeActive) {
                          void loadInlinePracticeForDifficulty(level);
                        }
                      }}
                      className={`group flex flex-col justify-between rounded-2xl border p-4 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-45 ${
                        isSelected
                          ? pureBlack
                            ? "border-cyan-400/60 bg-cyan-500/[0.08] ring-1 ring-cyan-400/40"
                            : isDark
                              ? "border-cyan-300/60 bg-cyan-400/[0.1] ring-1 ring-cyan-300/40"
                              : "border-blue-600 bg-blue-50/90 ring-1 ring-blue-500/35"
                          : pureBlack
                            ? "border-white/12 bg-white/[0.02] hover:border-white/25 hover:bg-white/[0.05]"
                            : isDark
                              ? "border-white/[0.09] bg-white/[0.025] hover:border-cyan-200/30 hover:bg-white/[0.05]"
                              : "border-slate-200 bg-slate-50/70 hover:border-blue-300 hover:bg-slate-100/80"
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-base font-bold ${headingClass}`}>
                            {getTopicDifficultyLabel(level)}
                          </span>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${accentPill}`}
                          >
                            {count} {count === 1 ? "Question" : "Questions"}
                          </span>
                        </div>
                        <p className={`mt-2 text-xs leading-5 ${mutedTextClass}`}>
                          {isDisabled
                            ? "No questions uploaded in this difficulty yet."
                            : description}
                          </p>
                      </div>
                      <div className="mt-4 flex items-center justify-between text-xs font-semibold">
                        <span
                          className={
                            isDisabled
                              ? mutedTextClass
                              : isSelected
                                ? accentTextClass
                                : mutedTextClass
                          }
                        >
                          {isDisabled
                            ? "Unavailable"
                            : isSelected
                              ? "Selected"
                              : "Select"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div
                className={`mt-6 flex flex-col gap-4 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
                  pureBlack
                    ? "border-white/12 bg-white/[0.02]"
                    : isDark
                      ? "border-white/[0.08] bg-white/[0.03]"
                      : "border-slate-200 bg-slate-50"
                }`}
              >
                <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:flex sm:flex-wrap sm:items-center">
                  <div>
                    <span className={`block text-[11px] font-semibold uppercase tracking-wider ${mutedTextClass}`}>
                      Selected
                    </span>
                    <span className={`font-bold ${headingClass}`}>
                      {getTopicDifficultyLabel(selectedDifficulty)}
                    </span>
                  </div>
                  <div>
                    <span className={`block text-[11px] font-semibold uppercase tracking-wider ${mutedTextClass}`}>
                      Questions
                    </span>
                    <span className={`font-bold ${headingClass}`}>
                      {payload.difficultySummary.counts[selectedDifficulty]}
                    </span>
                  </div>
                  <div>
                    <span className={`block text-[11px] font-semibold uppercase tracking-wider ${mutedTextClass}`}>
                      Duration
                    </span>
                    <span className={`font-bold ${headingClass}`}>
                      {payload.topicTestConfig?.durationsByDifficulty[
                        selectedDifficulty
                      ] ?? 60}{" "}
                      mins
                    </span>
                  </div>
                  <div>
                    <span className={`block text-[11px] font-semibold uppercase tracking-wider ${mutedTextClass}`}>
                      Marking
                    </span>
                    <span className={`font-bold ${headingClass}`}>
                      +{payload.topicTestConfig?.marksPerQuestion ?? 2} / -
                      {payload.topicTestConfig?.negativeMarks ?? 0.5}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    href={`${copy.routeBase}/${encodeURIComponent(examSlug)}/${encodeURIComponent(subjectId)}`}
                    shared
                    className={`inline-flex min-h-11 items-center rounded-xl border px-4 py-2.5 text-xs font-semibold transition ${
                      isDark
                        ? "border-white/12 bg-white/[0.04] text-slate-200 hover:bg-white/[0.08]"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    ← Back to Topics
                  </Link>
                  <button
                    type="button"
                    disabled={
                      inlinePracticeLoading ||
                      payload.difficultySummary.counts[selectedDifficulty] === 0
                    }
                    onClick={() => {
                      if (inlinePracticeActive) {
                        shouldScrollInlinePracticeRef.current = false;
                        setInlinePracticeActive(false);
                      } else {
                        void loadInlinePracticeForDifficulty(
                          selectedDifficulty,
                          true,
                        );
                      }
                    }}
                    className={`inline-flex min-h-11 items-center rounded-xl border px-4 py-2.5 text-xs font-semibold transition ${
                      isDark
                        ? "border-cyan-200/20 bg-cyan-200/[0.06] text-cyan-100 hover:bg-cyan-200/[0.12]"
                        : "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                    }`}
                  >
                    {inlinePracticeLoading
                      ? "Loading..."
                      : inlinePracticeActive
                        ? "Hide Q-by-Q Practice"
                        : "Quick Q-by-Q Practice"}
                  </button>
                  <Link
                    href={`${copy.routeBase}/${encodeURIComponent(examSlug)}/${encodeURIComponent(subjectId)}/${encodeURIComponent(topicId)}/${selectedDifficulty}/instructions`}
                    prefetch={true}
                    data-start-topic-mock-test
                    className="inline-flex min-h-11 items-center rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:brightness-110"
                  >
                    Start Mock Test →
                  </Link>
                </div>
              </div>
            </section>
          )}

          {(!hasDifficultySelector || inlinePracticeActive) &&
            (questions.length === 0 ? (
              <EmptyState
                title={copy.emptyQuestionsTitle}
                message={
                  mode === "chapter-wise-pyq"
                    ? `No published previous-year questions are mapped to "${payload.topic?.name ?? "this chapter"}" yet. You can return to ${payload.subject?.name ?? "the subject"} to explore other chapters or switch to another subject.`
                    : `No practice questions are mapped to "${payload.topic?.name ?? "this topic"}" yet. You can return to ${payload.subject?.name ?? "the subject"} to explore other topics or switch to another subject.`
                }
                surfaceClass={surfaceClass}
                headingClass={headingClass}
                mutedTextClass={mutedTextClass}
                action={
                  <>
                    {subjectId && (
                      <Link
                        href={`${copy.routeBase}/${encodeURIComponent(examSlug)}/${encodeURIComponent(subjectId)}`}
                        shared
                        className="inline-flex min-h-10 items-center rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:brightness-110"
                      >
                        ← Back to {payload.subject?.name ?? copy.subjectCountPlural}
                      </Link>
                    )}
                    <Link
                      href={`${copy.routeBase}/${encodeURIComponent(examSlug)}`}
                      shared
                      className={`inline-flex min-h-10 items-center rounded-xl border px-4 py-2 text-xs font-semibold transition ${
                        isDark
                          ? "border-white/15 bg-white/[0.04] text-slate-200 hover:bg-white/[0.08]"
                          : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      All Subjects
                    </Link>
                  </>
                }
              />
            ) : currentQuestion ? (
              <section
                ref={inlinePracticeSectionRef}
                data-topic-inline-practice
                className={`scroll-mt-24 rounded-3xl border p-4 sm:scroll-mt-28 sm:p-6 lg:p-8 ${surfaceClass}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={`text-xs font-bold tracking-[0.16em] ${accentTextClass}`}>
                        {hasMoreQuestions
                          ? `QUESTION ${questionIndex + 1} OF ${totalQuestions}`
                          : `QUESTION ${questionIndex + 1} OF ${questions.length}`}
                      </p>
                      {hasDifficultySelector && (
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            isDark
                              ? "border-cyan-300/25 bg-cyan-400/10 text-cyan-200"
                              : "border-blue-300 bg-blue-50 text-blue-700"
                          }`}
                        >
                          {getTopicDifficultyLabel(selectedDifficulty)}
                        </span>
                      )}
                      {currentQuestion.pyqLabel && (
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            isDark
                              ? "border-amber-300/25 bg-amber-400/10 text-amber-200"
                              : "border-amber-300 bg-amber-50 text-amber-800"
                          }`}
                        >
                          {currentQuestion.pyqLabel}
                        </span>
                      )}
                    </div>
                    <p className={`mt-1 text-sm ${mutedTextClass}`}>
                  {payload.subject?.name} <span aria-hidden="true">·</span>{" "}
                  {payload.topic?.name}
                </p>
              </div>
              <span
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
                  isDark
                    ? "border-white/10 bg-white/[0.04] text-slate-300"
                    : "border-slate-200 bg-slate-100 text-slate-700"
                }`}
              >
                {Math.round(((questionIndex + 1) / totalQuestions) * 100)}%
                complete
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Topic question progress"
              aria-valuemin={0}
              aria-valuemax={totalQuestions}
              aria-valuenow={questionIndex + 1}
              className={`mt-4 h-2 overflow-hidden rounded-full ${
                isDark ? "bg-white/[0.07]" : "bg-slate-200"
              }`}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-violet-400 transition-[width]"
                style={{
                  width: `${((questionIndex + 1) / totalQuestions) * 100}%`,
                }}
              />
            </div>

            {currentQuestion.passage && (
              <aside
                className={`mt-6 rounded-2xl border p-4 text-sm leading-6 ${
                  isDark
                    ? "border-violet-200/10 bg-violet-200/[0.04] text-slate-300"
                    : "border-violet-200 bg-violet-50/70 text-slate-700"
                }`}
              >
                {currentQuestion.passage}
              </aside>
            )}
            <h2
              className={`mt-7 whitespace-pre-wrap text-lg font-semibold leading-8 sm:text-xl ${headingClass}`}
            >
              {currentQuestion.questionText}
            </h2>

            <div
              role="radiogroup"
              aria-label="Answer choices"
              className="mt-6 grid gap-3"
            >
              {currentQuestion.options.map((option) => {
                const isSelected = selectedOption === option.key;
                const isCorrectAnswer = feedback?.correctOption === option.key;
                const isWrongSelection =
                  feedback && isSelected && !feedback.isCorrect;
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={Boolean(feedback) || questionPageLoading}
                    onClick={() =>
                      setSelectedOptions((previous) => ({
                        ...previous,
                        [currentQuestion.id]: option.key,
                      }))
                    }
                    className={`flex w-full items-start gap-3 rounded-2xl border p-4 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-default ${
                      isCorrectAnswer
                        ? "border-emerald-400/50 bg-emerald-500/10"
                        : isWrongSelection
                          ? "border-rose-400/50 bg-rose-500/10"
                          : isSelected
                            ? isDark
                              ? "border-cyan-200/35 bg-cyan-200/[0.08]"
                              : "border-blue-500 bg-blue-50"
                            : isDark
                              ? "border-white/[0.08] bg-white/[0.025] hover:border-cyan-200/20 hover:bg-white/[0.045]"
                              : "border-slate-200 bg-slate-50/60 hover:border-blue-300 hover:bg-slate-100/80"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border text-xs font-bold ${
                        isCorrectAnswer
                          ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-500"
                          : isWrongSelection
                            ? "border-rose-400/40 bg-rose-500/15 text-rose-500"
                            : isSelected
                              ? isDark
                                ? "border-cyan-200/25 bg-cyan-200/10 text-cyan-100"
                                : "border-blue-400 bg-blue-100 text-blue-800"
                              : isDark
                                ? "border-white/10 bg-white/[0.04] text-slate-300"
                                : "border-slate-300 bg-white text-slate-700"
                      }`}
                    >
                      {option.key}
                    </span>
                    <span className={`pt-1 text-sm leading-6 ${isDark ? "text-slate-200" : "text-slate-800"}`}>
                      {option.text}
                    </span>
                  </button>
                );
              })}
            </div>

            {feedback && (
              <div
                role="status"
                className={`mt-6 rounded-2xl border p-4 ${
                  feedback.isCorrect
                    ? "border-emerald-400/30 bg-emerald-500/10"
                    : "border-rose-400/30 bg-rose-500/10"
                }`}
              >
                <p
                  className={`font-bold ${
                    feedback.isCorrect
                      ? isDark
                        ? "text-emerald-200"
                        : "text-emerald-800"
                      : isDark
                        ? "text-rose-200"
                        : "text-rose-800"
                  }`}
                >
                  {feedback.isCorrect ? "Correct!" : "Not quite."}
                </p>
                <p className={`mt-2 text-sm leading-6 ${isDark ? "text-slate-200" : "text-slate-800"}`}>
                  Correct answer: {feedback.correctOption}.{" "}
                  {feedback.correctAnswerText}
                </p>
                {feedback.explanation && (
                  <p className={`mt-2 whitespace-pre-wrap text-sm leading-6 ${mutedTextClass}`}>
                    {feedback.explanation}
                  </p>
                )}
              </div>
            )}

            {(answerError || questionPageError) && (
              <p role="alert" className="mt-4 text-sm text-rose-400">
                {answerError || questionPageError}
              </p>
            )}

            <div
              className={`mt-7 flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between ${
                isDark ? "border-white/[0.07]" : "border-slate-200"
              }`}
            >
              <button
                type="button"
                disabled={
                  questionIndex === 0 ||
                  submittingQuestion !== null ||
                  questionPageLoading
                }
                onClick={() => setQuestionIndex((index) => index - 1)}
                className={`rounded-xl border px-5 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  isDark
                    ? "border-white/10 bg-white/[0.035] text-slate-200 hover:bg-white/[0.07]"
                    : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                ← Previous Question
              </button>
              <div className="flex flex-col gap-3 sm:flex-row">
                {!feedback && (
                  <button
                    type="button"
                    disabled={
                      !selectedOption ||
                      submittingQuestion !== null ||
                      questionPageLoading
                    }
                    onClick={() => void submitAnswer()}
                    className="rounded-xl bg-cyan-200 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {submittingQuestion === currentQuestion.id
                      ? "Submitting…"
                      : "Submit Answer"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={
                    (questionIndex >= questions.length - 1 &&
                      !hasMoreQuestions) ||
                    submittingQuestion !== null ||
                    questionPageLoading
                  }
                  onClick={() => void goToNextQuestion()}
                  className={`rounded-xl border px-5 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    isDark
                      ? "border-cyan-200/20 bg-cyan-200/[0.07] text-cyan-100 hover:bg-cyan-200/[0.12]"
                      : "border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100"
                  }`}
                >
                  {questionPageLoading
                    ? "Loading questions…"
                    : questionPageError
                      ? "Retry loading questions →"
                      : "Next Question →"}
                </button>
              </div>
            </div>
          </section>
            ) : null)}
        </div>
      ) : subjectPath ? (
        (payload.topics?.length ?? 0) === 0 ? (
          <EmptyState
            title={copy.emptyItemsTitle}
            message={copy.emptyItemsMessage}
            surfaceClass={surfaceClass}
            headingClass={headingClass}
            mutedTextClass={mutedTextClass}
            action={
              <Link
                href={`${copy.routeBase}/${encodeURIComponent(examSlug)}`}
                shared
                className="inline-flex min-h-10 items-center rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:brightness-110"
              >
                {copy.backToSubjectsLabel}
              </Link>
            }
          />
        ) : groupedTopics.categorized ? (
          <div className="space-y-8" data-topic-category-list>
            {groupedTopics.groups.map((categoryGroup) => (
              <section
                key={categoryGroup.key}
                data-topic-category={categoryGroup.key}
                className={`rounded-3xl border p-4 sm:p-6 ${surfaceClass}`}
              >
                <div
                  className={`mb-5 flex flex-wrap items-center justify-between gap-3 border-b pb-4 ${
                    isDark ? "border-white/[0.08]" : "border-slate-200"
                  }`}
                >
                  <div>
                    <p
                      className={`text-[11px] font-extrabold uppercase tracking-[0.18em] ${accentTextClass}`}
                    >
                      {categoryGroup.letter}. {categoryGroup.title}
                    </p>
                    <h2 className={`mt-1 text-xl font-bold sm:text-2xl ${headingClass}`}>
                      {categoryGroup.title}
                    </h2>
                  </div>
                  <span
                    className={`rounded-full border px-3 py-1 text-xs font-bold tracking-wide ${
                      isDark
                        ? "border-cyan-300/25 bg-cyan-400/10 text-cyan-200"
                        : "border-blue-300 bg-blue-50 text-blue-700"
                    }`}
                  >
                    {categoryGroup.topics.length}{" "}
                    {categoryGroup.topics.length === 1
                      ? copy.subjectCountSingular
                      : copy.subjectCountPlural}
                  </span>
                </div>

                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {categoryGroup.topics.map(({ topic, orderNumber, cleanDescription }) => {
                    const hasQuestions = (topic.questionCount ?? 0) > 0;
                    return (
                      <Link
                        key={topic.id}
                        href={`${copy.routeBase}/${encodeURIComponent(examSlug)}/${subjectId}/${topic.id}`}
                        shared
                        data-topic-card={topic.slug}
                        className={`group flex min-h-40 flex-col rounded-2xl border p-4 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300 sm:p-5 ${cardClass}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <span
                            className={`inline-flex h-8 min-w-8 items-center justify-center rounded-xl border px-2 text-xs font-extrabold ${
                              isDark
                                ? "border-violet-300/20 bg-violet-400/10 text-violet-200"
                                : "border-blue-200 bg-blue-50 text-blue-700"
                            }`}
                          >
                            {orderNumber}
                          </span>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              hasQuestions
                                ? isDark
                                  ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200"
                                  : "border-emerald-300 bg-emerald-50 text-emerald-700"
                                : isDark
                                  ? "border-white/10 bg-white/[0.04] text-slate-300"
                                  : "border-slate-200 bg-slate-100 text-slate-600"
                            }`}
                          >
                            {hasQuestions
                              ? `${topic.questionCount} ${
                                  topic.questionCount === 1
                                    ? copy.itemCountSingular
                                    : copy.itemCountPlural
                                }`
                              : copy.itemCountEmpty}
                          </span>
                        </div>
                        <h3 className={`mt-4 text-base font-bold sm:text-lg ${headingClass}`}>
                          {topic.name}
                        </h3>
                        {cleanDescription && (
                          <p className={`mt-1.5 text-xs leading-5 ${mutedTextClass}`}>
                            {cleanDescription}
                          </p>
                        )}
                        <span
                          className={`mt-auto flex items-center justify-between pt-4 text-xs font-semibold ${
                            isDark ? "text-violet-200" : "text-blue-700"
                          }`}
                        >
                          <span>
                            {hasQuestions ? copy.itemActionActive : copy.itemActionEmpty}
                          </span>
                          <span
                            aria-hidden="true"
                            className="transition group-hover:translate-x-1"
                          >
                            →
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {payload.topics?.map((topic) => {
              const hasQuestions = (topic.questionCount ?? 0) > 0;
              return (
                <Link
                  key={topic.id}
                  href={`${copy.routeBase}/${encodeURIComponent(examSlug)}/${subjectId}/${topic.id}`}
                  shared
                  data-topic-card={topic.slug}
                  className={`group flex min-h-48 flex-col rounded-2xl border p-5 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-200 sm:p-6 ${cardClass}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <TopicIcon />
                    <span
                      className={`transition group-hover:translate-x-1 ${
                        isDark
                          ? "text-slate-400 group-hover:text-violet-200"
                          : "text-slate-500 group-hover:text-blue-700"
                      }`}
                    >
                      →
                    </span>
                  </div>
                  <h2 className={`mt-5 text-lg font-bold ${headingClass}`}>
                    {topic.name}
                  </h2>
                  {topic.description && (
                    <p className={`mt-2 text-sm leading-6 ${mutedTextClass}`}>
                      {topic.description}
                    </p>
                  )}
                  <div className="mt-auto flex items-center justify-between gap-2 pt-5">
                    <span
                      className={`text-sm font-semibold ${
                        isDark ? "text-violet-200" : "text-blue-700"
                      }`}
                    >
                      {hasQuestions ? copy.itemActionActive : copy.itemActionEmpty}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        hasQuestions
                          ? isDark
                            ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200"
                            : "border-emerald-300 bg-emerald-50 text-emerald-700"
                          : isDark
                            ? "border-white/10 bg-white/[0.04] text-slate-300"
                            : "border-slate-200 bg-slate-100 text-slate-600"
                      }`}
                    >
                      {hasQuestions
                        ? `${topic.questionCount} ${
                            topic.questionCount === 1
                              ? copy.itemCountSingular
                              : copy.itemCountPlural
                          }`
                        : "Coming soon"}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        )
      ) : (payload.subjects?.length ?? 0) === 0 ? (
        <EmptyState
          title={copy.emptySubjectsTitle}
          message={copy.emptySubjectsMessage}
          surfaceClass={surfaceClass}
          headingClass={headingClass}
          mutedTextClass={mutedTextClass}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {payload.subjects?.map((subject) => (
            <Link
              key={subject.id}
              href={`${copy.routeBase}/${encodeURIComponent(examSlug)}/${subject.id}`}
              shared
              data-subject-card={subject.slug}
              className={`group flex min-h-48 flex-col rounded-2xl border p-5 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 sm:p-6 ${cardClass}`}
            >
              <div className="flex items-start justify-between gap-3">
                <TopicIcon />
                <div className="flex items-center gap-2">
                  {typeof subject.topicCount === "number" && (
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        subject.topicCount > 0
                          ? isDark
                            ? "border-cyan-300/25 bg-cyan-400/10 text-cyan-200"
                            : "border-blue-300 bg-blue-50 text-blue-700"
                          : isDark
                            ? "border-white/10 bg-white/[0.04] text-slate-400"
                            : "border-slate-200 bg-slate-100 text-slate-600"
                      }`}
                    >
                      {subject.topicCount}{" "}
                      {subject.topicCount === 1
                        ? copy.subjectCountSingular
                        : copy.subjectCountPlural}
                    </span>
                  )}
                  <span
                    className={`transition group-hover:translate-x-1 ${
                      isDark
                        ? "text-slate-400 group-hover:text-cyan-200"
                        : "text-slate-500 group-hover:text-blue-700"
                    }`}
                  >
                    →
                  </span>
                </div>
              </div>
              <h2 className={`mt-5 text-lg font-bold ${headingClass}`}>
                {subject.name}
              </h2>
              {subject.description && (
                <p className={`mt-2 text-sm leading-6 ${mutedTextClass}`}>
                  {subject.description}
                </p>
              )}
              <span className={`mt-auto pt-5 text-sm font-semibold ${accentTextClass}`}>
                {copy.subjectAction}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
