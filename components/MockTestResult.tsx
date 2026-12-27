"use client";

import Link from "@/components/MotionLink";
import { UiIcon } from "@/components/icons/UiIcons";
import { useTheme } from "@/components/ThemeProvider";
import ThemeToggle from "@/components/ThemeToggle";
import PremiumLoadingExperience from "@/components/PremiumLoadingExperience";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { CustomPaperAnalytics } from "@/lib/custom-papers/types";
import {
  formatMarks,
  scoreTest,
  type MockQuestion,
  type TestScore,
} from "@/lib/mock-tests";
import {
  getExamConfiguration,
  getAttemptStoragePrefix,
  getMockTestNumber,
  getTestRuntimeConfig,
  type ExamSlug,
  type TestRuntimeConfig,
} from "@/lib/exams";
import { getDistinctDisplayMetadata } from "@/lib/display-metadata";
import { getSectionTimingIdentity } from "@/lib/section-timing";

type ResultSectionTiming = {
  section_key: string;
  section_name: string;
  active_time_seconds: number;
};

type ResultQuestionTiming = {
  question_id: number;
  section_key: string;
  section_name: string;
  active_time_seconds: number;
  visit_count: number;
  first_viewed_at: string | null;
  last_viewed_at: string;
};

type Question = {
  id: number;
  question_number: number;
  section: string;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_option: string;
  options?: string[];
  passage?: string | null;
  explanation?: string | null;
  response_type?: string | null;
};

type SectionStats = {
  sectionKey: string | null;
  name: string;
  total: number;
  correct: number;
  wrong: number;
  unanswered: number;
  attempted: number;
  score: number;
  accuracy: number;
  qualifyingOnly: boolean;
  qualificationThresholdPercent: number | null;
  responseType: "objective" | "descriptive";
  activeTimeSeconds: number | null;
};

type AnswerMap = Record<string | number, string>;

function isResultSectionTiming(value: unknown): value is ResultSectionTiming {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const timing = value as Record<string, unknown>;
  return (
    typeof timing.section_key === "string" &&
    typeof timing.section_name === "string" &&
    typeof timing.active_time_seconds === "number" &&
    Number.isSafeInteger(timing.active_time_seconds) &&
    timing.active_time_seconds >= 0
  );
}

function isResultQuestionTiming(value: unknown): value is ResultQuestionTiming {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const timing = value as Record<string, unknown>;
  return (
    typeof timing.question_id === "number" &&
    Number.isSafeInteger(timing.question_id) &&
    timing.question_id > 0 &&
    typeof timing.section_key === "string" &&
    typeof timing.section_name === "string" &&
    typeof timing.active_time_seconds === "number" &&
    Number.isSafeInteger(timing.active_time_seconds) &&
    timing.active_time_seconds >= 0 &&
    typeof timing.visit_count === "number" &&
    Number.isSafeInteger(timing.visit_count) &&
    timing.visit_count >= 0 &&
    (timing.first_viewed_at === null ||
      (typeof timing.first_viewed_at === "string" &&
        Number.isFinite(Date.parse(timing.first_viewed_at)))) &&
    typeof timing.last_viewed_at === "string" &&
    Number.isFinite(Date.parse(timing.last_viewed_at))
  );
}

function formatDuration(seconds: number): string {
  const roundedSeconds = Math.max(0, Math.round(seconds));
  const hours = Math.floor(roundedSeconds / 3600);
  const minutes = Math.floor((roundedSeconds % 3600) / 60);
  const remainingSeconds = roundedSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} hr`);
  if (minutes > 0) parts.push(`${minutes} min`);
  if (remainingSeconds > 0 || parts.length === 0) {
    parts.push(`${remainingSeconds} sec`);
  }
  return parts.join(" ");
}

export default function ResultPage({
  examSlug,
  mockId,
  attemptApiBasePath = null,
  retakeHref = null,
  storagePrefixOverride = null,
  customPaperId = null,
  customExamSlug = null,
}: {
  examSlug: ExamSlug;
  mockId: string;
  attemptApiBasePath?: string | null;
  retakeHref?: string | null;
  storagePrefixOverride?: string | null;
  customPaperId?: string | null;
  customExamSlug?: string | null;
}) {
  const router = useRouter();
  const { resolvedTheme, isDark } = useTheme();
  const darkMode = isDark;
  const pureBlack = resolvedTheme === "pure-black";
  const exam = getExamConfiguration(examSlug);
  const storagePrefix =
    storagePrefixOverride ?? getAttemptStoragePrefix(examSlug, mockId);
  const attemptApiUrl =
    attemptApiBasePath ?? `/api/tests/${examSlug}/${mockId}/attempt`;
  const targetRetakeHref = retakeHref ?? `/test/${examSlug}/${mockId}`;

  const [questions, setQuestions] = useState<Question[]>([]);
  const [testConfig, setTestConfig] = useState<TestRuntimeConfig>(() =>
    getTestRuntimeConfig({}),
  );
  const displayMetadata = getDistinctDisplayMetadata([
    testConfig.stage,
    testConfig.variantName,
    testConfig.paper,
    testConfig.session,
  ]);
  const [answers, setAnswers] = useState<AnswerMap>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [savedScoring, setSavedScoring] = useState<TestScore | null>(null);
  const [timeTakenSeconds, setTimeTakenSeconds] = useState(0);
  const [sectionTimings, setSectionTimings] = useState<
    ResultSectionTiming[] | null
  >(null);
  const [sectionTimingLoadError, setSectionTimingLoadError] = useState(false);
  const [questionTimings, setQuestionTimings] = useState<
    ResultQuestionTiming[] | null
  >(null);
  const [questionTimingLoadError, setQuestionTimingLoadError] = useState(false);
  const [testTitle, setTestTitle] = useState("");
  const [mockNumber, setMockNumber] = useState<number | null>(null);
  const [customAnalytics, setCustomAnalytics] =
    useState<CustomPaperAnalytics | null>(null);
  const [generatingFollowUp, setGeneratingFollowUp] = useState<
    "same" | "similar" | null
  >(null);
  const [followUpError, setFollowUpError] = useState("");

  /* -------------------------------------------------------
     LOAD ANSWERS + QUESTIONS
  ------------------------------------------------------- */

  useEffect(() => {
    let mounted = true;

    async function loadResult() {
      try {
        const requestedKey = new URLSearchParams(
          window.location.search,
        ).get("submissionKey");
        if (requestedKey) {
          sessionStorage.setItem(
            `${storagePrefix}_submission_key`,
            requestedKey,
          );
        }
        const submissionKey =
          requestedKey ??
          sessionStorage.getItem(`${storagePrefix}_submission_key`);
        if (!submissionKey) {
          throw new Error("No submitted attempt was found for this result.");
        }

        const response = await fetch(
          `${attemptApiUrl}?submissionKey=${encodeURIComponent(submissionKey)}`,
        );
        if (!response.ok) {
          const resultError = await response.json();
          if (response.status === 409) {
            throw new Error(
              "Your submission is still being processed. Please refresh this page in a moment.",
            );
          }
          throw new Error(resultError.error ?? "Unable to load this result.");
        }

        const data = await response.json();

        if (mounted) {
          if (data.test) {
            let displayNumber = getMockTestNumber(
              data.test.slug,
              data.test.title,
            );
            if (
              displayNumber === null &&
              Number.isSafeInteger(data.test.display_number) &&
              data.test.display_number > 0
            ) {
              displayNumber = data.test.display_number;
            }
            setTestConfig(
              getTestRuntimeConfig(
                data.testConfig
                  ? { ...data.test, ...data.testConfig }
                  : data.test,
              ),
            );
            const title = String(data.test.title ?? "");
            setTestTitle(/\bid-\d+\b/i.test(title) ? "" : title);
            setMockNumber(displayNumber);
          }
          setQuestions(data.questions || []);
          if (data.attempt?.answers) {
            setAnswers(data.attempt.answers);
          }
          if (data.scoring) {
            setSavedScoring(data.scoring);
          }
          setSectionTimings(
            Array.isArray(data.sectionTimings)
              ? data.sectionTimings.filter(isResultSectionTiming)
              : null,
          );
          setSectionTimingLoadError(data.sectionTimingError === true);
          setQuestionTimings(
            Array.isArray(data.questionTimings)
              ? data.questionTimings.filter(
                  (timing: unknown): timing is ResultQuestionTiming =>
                    isResultQuestionTiming(timing),
                )
              : null,
          );
          setQuestionTimingLoadError(data.questionTimingError === true);
          setTimeTakenSeconds(Number(data.attempt?.time_taken_seconds ?? 0));
          if (data.customAnalytics) {
            setCustomAnalytics(data.customAnalytics as CustomPaperAnalytics);
          }
        }
      } catch (error) {
        console.error(error);

        if (mounted) {
          setError(
            error instanceof Error
              ? error.message
              : "Unable to load this result.",
          );
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    }

    loadResult();

    return () => {
      mounted = false;
    };
  }, [attemptApiUrl, examSlug, mockId, storagePrefix]);

  /* -------------------------------------------------------
     ANSWER HELPERS
  ------------------------------------------------------- */

  function getUserAnswer(question: Question) {
    return (
      answers[question.id] ??
      answers[String(question.id)] ??
      answers[question.question_number] ??
      answers[String(question.question_number)] ??
      ""
    );
  }

  function getCorrectOption(question: Question) {
    return String(question.correct_option ?? "")
      .trim()
      .toUpperCase();
  }

  function getOptionIndex(value: string) {
    const normalized = value.trim().toUpperCase();
    const letter = normalized.match(/^(?:OPTION[_ ]?)?([A-Z])$/);

    if (letter) {
      return letter[1].charCodeAt(0) - 65;
    }

    const number = normalized.match(/^(?:OPTION[_ ]?)?(\d+)$/);

    if (number) {
      return Number(number[1]) - 1;
    }

    return -1;
  }

  function getOptions(question: Question) {
    return question.options?.length
      ? question.options
      : [
          question.option_a,
          question.option_b,
          question.option_c,
          question.option_d,
        ].filter(Boolean);
  }

  function getCorrectAnswer(question: Question) {
    const correctOption = getCorrectOption(question);
    const correctOptionIndex = getOptionIndex(correctOption);
    const correctOptionText = getOptions(question)[correctOptionIndex];

    return correctOptionText ?? String(question.correct_option ?? "");
  }

  function isCorrect(
    question: Question,
    userAnswer: string,
  ) {
    if (!userAnswer) {
      return false;
    }

    const cleanUserAnswer = String(userAnswer).trim();

    const correctOption = getCorrectOption(question);

    if (
      getOptionIndex(cleanUserAnswer) >= 0 &&
      getOptionIndex(cleanUserAnswer) === getOptionIndex(correctOption)
    ) {
      return true;
    }

    const correctOptionText = getCorrectAnswer(question);

    if (
      correctOptionText &&
      cleanUserAnswer.toLowerCase() ===
        correctOptionText.trim().toLowerCase()
    ) {
      return true;
    }

    return false;
  }

  /* -------------------------------------------------------
     OVERALL STATISTICS
  ------------------------------------------------------- */

  const overallStats = useMemo(() => {
    const scored = scoreTest(
      questions.map((question) => ({
        ...question,
        question_text: question.question_text ?? "",
      })) as MockQuestion[],
      Object.fromEntries(
        Object.entries(answers).map(([key, value]) => [key, String(value)]),
      ),
      testConfig,
    );
    const authoritative = savedScoring ?? scored;
    return {
      ...authoritative,
      attempted: authoritative.correct + authoritative.wrong,
      maximumScore: authoritative.maximumScore,
    };
  }, [questions, answers, testConfig, savedScoring]);

  const {
    correct,
    wrong,
    unanswered,
    score,
    accuracy,
    attempted,
    maximumScore,
  } = overallStats;
  const qualificationPassed =
    testConfig.qualifyingOnly &&
    testConfig.qualificationThresholdPercent !== null &&
    overallStats.percentage !== null &&
    overallStats.percentage >= testConfig.qualificationThresholdPercent;

  /* -------------------------------------------------------
     SECTION STATISTICS
  ------------------------------------------------------- */

  const sectionStats: SectionStats[] = useMemo(
    () => {
      const timingBySectionKey = new Map(
        (sectionTimings ?? []).map((timing) => [
          timing.section_key,
          timing.active_time_seconds,
        ]),
      );

      return overallStats.sections.map((section) => {
        const timingIdentity = getSectionTimingIdentity(
          testConfig,
          section.name,
        );
        return {
          sectionKey: timingIdentity?.sectionKey ?? null,
          name: section.name,
          total: section.total,
          correct: section.correct,
          wrong: section.wrong,
          unanswered: section.unanswered,
          attempted: section.correct + section.wrong,
          score: section.score,
          accuracy: section.accuracy,
          qualifyingOnly: section.qualifyingOnly,
          qualificationThresholdPercent:
            section.qualificationThresholdPercent,
          responseType: section.responseType,
          activeTimeSeconds: timingIdentity
            ? timingBySectionKey.get(timingIdentity.sectionKey) ?? null
            : null,
        };
      });
    },
    [overallStats, sectionTimings, testConfig],
  );

  const recordedSectionTimingTotal = sectionTimings?.length
    ? sectionTimings.reduce(
        (total, timing) => total + timing.active_time_seconds,
        0,
      )
    : null;
  const questionTimingById = useMemo(
    () =>
      new Map(
        (questionTimings ?? []).map((timing) => [timing.question_id, timing]),
      ),
    [questionTimings],
  );
  const timedSections = sectionStats.filter(
    (
      section,
    ): section is SectionStats & { activeTimeSeconds: number } =>
      section.activeTimeSeconds !== null,
  );
  const sectionsWithAccuracy = sectionStats.filter(
    (section) => section.attempted > 0 && !section.qualifyingOnly,
  );
  const highestAccuracySection =
    sectionsWithAccuracy.length >= 2
      ? sectionsWithAccuracy.reduce((highest, current) =>
          current.accuracy > highest.accuracy ? current : highest,
        )
      : null;
  const lowestAccuracySection =
    sectionsWithAccuracy.length >= 2
      ? sectionsWithAccuracy.reduce((lowest, current) =>
          current.accuracy < lowest.accuracy ? current : lowest,
        )
      : null;
  const longestTimeSection =
    timedSections.length >= 2
      ? timedSections.reduce((longest, current) =>
          current.activeTimeSeconds > longest.activeTimeSeconds
            ? current
            : longest,
        )
      : null;
  const shortestTimeSection =
    timedSections.length >= 2
      ? timedSections.reduce((shortest, current) =>
          current.activeTimeSeconds < shortest.activeTimeSeconds
            ? current
            : shortest,
        )
      : null;
  const averageRecordedTimePerQuestion = timedSections.reduce(
    (totals, section) => ({
      seconds: totals.seconds + (section.activeTimeSeconds ?? 0),
      questions: totals.questions + section.total,
    }),
    { seconds: 0, questions: 0 },
  );

  const attemptedSections =
    sectionStats.filter(
      (section) =>
        !section.qualifyingOnly &&
        section.correct + section.wrong > 0,
    );

  const sectionNeedingPractice =
    attemptedSections.length > 0
      ? attemptedSections.reduce(
          (lowest, current) =>
            current.accuracy <
            lowest.accuracy
              ? current
              : lowest,
        )
      : null;

  /* -------------------------------------------------------
     SECTION VISUALS
  ------------------------------------------------------- */

  function getSectionIcon(
    sectionName: string,
  ) {
    if (
      sectionName ===
      "General Intelligence & Reasoning"
    ) {
      return <UiIcon name="brain" className="h-5 w-5" />;
    }

    if (
      sectionName ===
      "General Awareness"
    ) {
      return <UiIcon name="globe" className="h-5 w-5" />;
    }

    if (
      sectionName ===
      "Quantitative Aptitude"
    ) {
      return <UiIcon name="calculator" className="h-5 w-5" />;
    }

    return <UiIcon name="book-open" className="h-5 w-5" />;
  }

  function getSectionTheme(
    sectionName: string,
  ) {
    if (
      sectionName ===
      "General Intelligence & Reasoning"
    ) {
      return {
        accent: "blue",
        border: darkMode
          ? "border-blue-900/70"
          : "border-blue-200",
        icon: darkMode
          ? "bg-blue-500/10 text-blue-400"
          : "bg-blue-50 text-blue-600",
        bar: "bg-blue-500",
      };
    }

    if (
      sectionName ===
      "General Awareness"
    ) {
      return {
        accent: "emerald",
        border: darkMode
          ? "border-emerald-900/70"
          : "border-emerald-200",
        icon: darkMode
          ? "bg-emerald-500/10 text-emerald-400"
          : "bg-emerald-50 text-emerald-600",
        bar: "bg-emerald-500",
      };
    }

    if (
      sectionName ===
      "Quantitative Aptitude"
    ) {
      return {
        accent: "orange",
        border: darkMode
          ? "border-orange-900/70"
          : "border-orange-200",
        icon: darkMode
          ? "bg-orange-500/10 text-orange-400"
          : "bg-orange-50 text-orange-600",
        bar: "bg-orange-500",
      };
    }

    return {
      accent: "purple",
      border: darkMode
        ? "border-purple-900/70"
        : "border-purple-200",
      icon: darkMode
        ? "bg-purple-500/10 text-purple-400"
        : "bg-purple-50 text-purple-600",
      bar: "bg-purple-500",
    };
  }

  /* -------------------------------------------------------
     LOADING
  ------------------------------------------------------- */

  if (loading) {
    return <PremiumLoadingExperience state="result" />;
  }

  /* -------------------------------------------------------
     ERROR
  ------------------------------------------------------- */

  if (error) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-5">
        <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-8 text-center shadow-2xl">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-red-500/10 text-2xl text-red-400">
            !
          </div>

          <h1 className="mt-6 text-2xl font-bold text-white">
            Unable to Load Result
          </h1>

          <p className="mt-3 text-sm leading-6 text-slate-400">
            {error}
          </p>

          <Link
            href="/dashboard"
            className="mt-6 inline-flex rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-500"
          >
            Back to Dashboard
          </Link>
        </div>
      </main>
    );
  }

  if (testConfig.isDescriptiveTest) {
    const detailItems = [
      ...displayMetadata,
      testConfig.timingMode === "sectional"
        ? "Sectional Timing"
        : "Overall Timing",
      testConfig.durationSeconds === null
        ? null
        : `${testConfig.durationSeconds / 60} Minutes`,
      testConfig.totalMarks === null
        ? null
        : `${formatMarks(testConfig.totalMarks)} Maximum Marks`,
    ].filter((value): value is string => Boolean(value));

    return (
      <main
        className={`min-h-screen transition-colors ${
          pureBlack
            ? "bg-black text-white"
            : darkMode
              ? "bg-slate-950 text-white"
              : "bg-slate-50 text-slate-900"
        }`}
      >
        <header className="border-b border-slate-800/80 px-5 py-4">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
            <div>
              <p className="text-sm font-bold">Descriptive Test Result</p>
              <p className="mt-1 text-xs text-slate-400">
                {testTitle || `${exam.overviewTitle} · Mock Test ${mockNumber ?? ""}`}
              </p>
            </div>
            <span className="rounded-full border border-amber-400/20 bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-200">
              Awaiting Manual Evaluation
            </span>
          </div>
        </header>
        <section className="mx-auto max-w-4xl px-5 py-8">
          <div className="rounded-3xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8">
            <h1 className="text-2xl font-black">Submitted for evaluation</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">
              Written responses are stored with your attempt. This descriptive
              test is not automatically scored.
            </p>
            {testConfig.qualifyingOnly && (
              <p className="mt-4 rounded-xl border border-sky-300/20 bg-sky-400/[0.06] p-4 text-sm text-sky-100">
                This is a qualifying-only assessment
                {testConfig.qualificationThresholdPercent === null
                  ? "; its outcome is awaiting manual evaluation."
                  : ` with a configured ${testConfig.qualificationThresholdPercent}% threshold; its outcome is awaiting manual evaluation.`}
              </p>
            )}
            <div className="mt-6 flex flex-wrap gap-2">
              {detailItems.map((item) => (
                <span
                  key={item}
                  className="rounded-xl border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200"
                >
                  {item}
                </span>
              ))}
              <span className="rounded-xl border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200">
                Time Taken: {Math.floor(timeTakenSeconds / 60)}m{" "}
                {timeTakenSeconds % 60}s
              </span>
            </div>
          </div>

          <div className="mt-6 grid gap-5">
            {testConfig.descriptiveTasks.map((task) => (
              <article
                key={task.key}
                className="rounded-3xl border border-slate-800 bg-slate-900/70 p-6"
              >
                <h2 className="text-lg font-bold">{task.label}</h2>
                {task.prompt && (
                  <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-400">
                    {task.prompt}
                  </p>
                )}
                <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-slate-300">
                  {typeof answers[task.key] === "string" && answers[task.key]
                    ? answers[task.key]
                    : "No response provided."}
                </p>
              </article>
            ))}
          </div>
          <Link
            href="/dashboard"
            className="mt-7 inline-flex rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-500"
          >
            Back to Dashboard
          </Link>
        </section>
      </main>
    );
  }

  /* -------------------------------------------------------
     RESULT PAGE
  ------------------------------------------------------- */

  return (
    <main
      className={`min-h-screen transition-colors duration-300 ${
        pureBlack
          ? "bg-black text-white"
          : darkMode
            ? "bg-slate-950 text-white"
            : "bg-slate-50 text-slate-900"
      }`}
    >
      {/* HEADER */}

      <header
        className={`sticky top-0 z-50 border-b backdrop-blur-xl ${
          pureBlack
            ? "border-[#242424] bg-black/95"
            : darkMode
              ? "border-slate-800/80 bg-slate-950/90"
              : "border-slate-200 bg-white/90"
        }`}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
          <Link
            href="/dashboard"
            className="flex min-w-0 items-center gap-3"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-sm font-black text-white shadow-lg shadow-blue-900/20">
              G
            </div>

            <div className="min-w-0">
              <p
                className={`truncate text-sm font-bold sm:text-base ${
                  darkMode
                    ? "text-white"
                    : "text-slate-900"
                }`}
              >
                Govt Mock Test
              </p>

              <p
                className={`truncate text-[11px] sm:text-xs ${
                  darkMode
                    ? "text-slate-500"
                    : "text-slate-500"
                }`}
              >
                {exam.overviewTitle}
              </p>
            </div>
          </Link>

          <div className="flex items-center gap-2">
            <Link
              href="/dashboard"
              className={`hidden rounded-xl border px-4 py-2 text-sm font-semibold transition sm:inline-flex ${
                darkMode
                  ? "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              Dashboard
            </Link>

            <ThemeToggle align="right" />
          </div>
        </div>
      </header>

      {/* MAIN CONTENT */}

      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-10">
        {/* RESULT HERO */}

        <div
          id="test-result-hero"
          className="relative overflow-hidden rounded-3xl border border-blue-500/20 bg-gradient-to-br from-blue-700 via-indigo-700 to-violet-800 shadow-2xl shadow-blue-950/30"
        >
          <div className="absolute -right-24 -top-24 h-64 w-64 rounded-full bg-white/10 blur-3xl" />
          <div className="absolute -bottom-32 -left-20 h-72 w-72 rounded-full bg-indigo-300/10 blur-3xl" />

          <div className="relative p-6 sm:p-8 lg:p-10">
            <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-2xl">
                <div
                  data-result-pill
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-blue-100"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
                  Test Completed
                </div>

                <h1 className="mt-4 text-3xl font-black tracking-tight text-white sm:text-4xl lg:text-5xl">
                  Your Test Result
                </h1>

                <p className="mt-3 text-sm leading-6 text-blue-100 sm:text-base">
                  {testTitle ||
                    `${exam.overviewTitle} · Mock Test ${mockNumber ?? ""}`}
                </p>

                <div className="mt-6 flex flex-wrap gap-2.5">
                  <div
                    data-result-pill
                    className="rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium text-blue-50 backdrop-blur-sm"
                  >
                    {testConfig.totalQuestions ?? questions.length} Questions
                  </div>

                  {displayMetadata.map((value) => (
                    <div
                      key={value}
                      data-result-pill
                      className="rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium text-blue-50 backdrop-blur-sm"
                    >
                      {value}
                    </div>
                  ))}
                  <div
                    data-result-pill
                    className="rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium text-blue-50 backdrop-blur-sm"
                  >
                    {testConfig.timingMode === "sectional"
                      ? "Sectional Timing"
                      : "Overall Timing"}
                  </div>
                  <div
                    data-result-pill
                    className="rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium text-blue-50 backdrop-blur-sm"
                  >
                    {testConfig.durationSeconds !== null
                      ? `${testConfig.durationSeconds / 60} Minutes`
                      : "Duration unavailable"}
                  </div>

                  <div
                    data-result-pill
                    className="rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium text-blue-50 backdrop-blur-sm"
                  >
                    +{testConfig.displayMarksPerCorrect ?? "—"} / −
                    {testConfig.negativeMarks ?? "—"}
                  </div>
                  {testConfig.totalMarks !== null && (
                    <div
                      data-result-pill
                      className="rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium text-blue-50 backdrop-blur-sm"
                    >
                      {testConfig.totalMarks} total marks
                    </div>
                  )}
                  <div
                    data-result-pill
                    className="rounded-xl border border-white/10 bg-white/10 px-3 py-2 text-xs font-medium text-blue-50 backdrop-blur-sm"
                  >
                    Time taken: {Math.floor(timeTakenSeconds / 60)}m{" "}
                    {timeTakenSeconds % 60}s
                  </div>
                </div>
              </div>

              <div className="w-full max-w-sm shrink-0">
                <div
                  id="test-result-score-card"
                  className="rounded-3xl border border-white/15 bg-black/10 p-5 backdrop-blur-md sm:p-6"
                >
                  <div className="flex items-center justify-between">
                    <span
                      data-result-score-label
                      className="text-sm font-medium text-blue-100"
                    >
                      {testConfig.qualifyingOnly
                        ? "Qualification Score"
                        : "Final Score"}
                    </span>

                    <span
                      data-result-score-percentage
                      className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-blue-100"
                    >
                      {accuracy.toFixed(1)}%
                    </span>
                  </div>

                  <div className="mt-3 flex items-end gap-2">
                    <span
                      data-result-score-value
                      className="text-5xl font-black tracking-tight text-white sm:text-6xl"
                    >
                      {formatMarks(score)}
                    </span>

                    <span
                      data-result-score-total
                      className="mb-2 text-sm font-medium text-blue-200"
                    >
                      / {formatMarks(maximumScore)}
                    </span>
                  </div>

                  <div
                    data-result-score-track
                    className="mt-5 h-2 overflow-hidden rounded-full bg-white/15"
                  >
                    <div
                      data-result-score-fill
                      className="h-full rounded-full bg-white transition-all duration-700"
                      style={{
                        width: `${Math.min(
                          Math.max(
                            (score /
                              Math.max(
                                maximumScore,
                                1,
                              )) *
                              100,
                            0,
                          ),
                          100,
                        )}%`,
                      }}
                    />
                  </div>

                  <p
                    data-result-score-details
                    className="mt-3 text-xs text-blue-100"
                  >
                    {attempted} attempted ·{" "}
                    {unanswered} unanswered
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {testConfig.qualifyingOnly && (
          <div
            role="status"
            className={`mt-5 rounded-2xl border p-5 ${
              qualificationPassed
                ? "border-emerald-300/20 bg-emerald-400/[0.07] text-emerald-100"
                : "border-amber-300/20 bg-amber-400/[0.07] text-amber-100"
            }`}
          >
            <p className="font-bold">
              {qualificationPassed
                ? "Qualification threshold achieved"
                : "Qualification threshold not achieved"}
            </p>
            <p className="mt-1 text-sm opacity-85">
              This is a qualifying-only paper
              {testConfig.qualificationThresholdPercent === null
                ? "."
                : `; the configured threshold is ${testConfig.qualificationThresholdPercent}%.`}
            </p>
          </div>
        )}
        {testConfig.sections.some((section) => section.qualifyingOnly) && (
          <div
            role="note"
            className="mt-5 rounded-2xl border border-sky-300/20 bg-sky-400/[0.06] p-5 text-sky-100"
          >
            Qualifying-only sections are shown separately and do not contribute to the main-paper score.
          </div>
        )}
        {testConfig.sectionalCutoffPercent !== null &&
          !testConfig.qualifyingOnly && (
            <div
              role="note"
              className="mt-5 rounded-2xl border border-violet-300/20 bg-violet-400/[0.06] p-5 text-violet-100"
            >
              Configured sectional cutoff:{" "}
              {testConfig.sectionalCutoffPercent}% per section. This result summary does not determine section-wise qualification.
            </div>
          )}
          {testConfig.hasDescriptiveComponent && (
            <div
              role="status"
              className="mt-5 rounded-2xl border border-amber-300/20 bg-amber-400/[0.06] p-5 text-amber-100"
            >
              The written response portion is awaiting manual evaluation and is
              excluded from the automatically calculated objective score.
            </div>
          )}

        {/* OVERALL STATS */}

        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 sm:gap-4">
          <StatCard
            label="Total questions"
            value={questions.length}
            description="Questions in this test"
            tone="slate"
            darkMode={darkMode}
          />

          <StatCard
            label="Correct"
            value={correct}
            description="Answers correct"
            tone="green"
            darkMode={darkMode}
          />

          <StatCard
            label="Negative marks"
            value={formatMarks(overallStats.negativeMarks)}
            description="Marks deducted"
            tone="red"
            darkMode={darkMode}
          />

          {overallStats.percentage !== null && (
            <StatCard
              label="Percentage"
              value={`${overallStats.percentage.toFixed(1)}%`}
              description="Of configured marks"
              tone="blue"
              darkMode={darkMode}
            />
          )}

          <StatCard
            label="Total test time"
            value={formatDuration(timeTakenSeconds)}
            description="Elapsed wall-clock duration"
            tone="slate"
            darkMode={darkMode}
          />

          <StatCard
            label="Section active time"
            value={
              recordedSectionTimingTotal === null
                ? "Timing data unavailable"
                : formatDuration(recordedSectionTimingTotal)
            }
            description="Sum of recorded foreground section time"
            tone="blue"
            darkMode={darkMode}
          />

          <StatCard
            label="Wrong"
            value={wrong}
            description="Answers incorrect"
            tone="red"
            darkMode={darkMode}
          />

          <StatCard
            label="Unanswered"
            value={unanswered}
            description="Not attempted"
            tone="slate"
            darkMode={darkMode}
          />

          <StatCard
            label="Accuracy"
            value={`${accuracy.toFixed(1)}%`}
            description="Of attempted questions"
            tone="blue"
            darkMode={darkMode}
          />
        </div>

        <section
          className={`mt-8 rounded-3xl border p-5 sm:p-6 ${
            darkMode
              ? "border-slate-800 bg-slate-950/40"
              : "border-slate-200 bg-white"
          }`}
          aria-labelledby="section-timing-heading"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p
                className={`text-xs font-bold uppercase tracking-wider ${
                  darkMode ? "text-blue-400" : "text-blue-600"
                }`}
              >
                Recorded timing
              </p>
              <h2
                id="section-timing-heading"
                className={`mt-1 text-xl font-black ${
                  darkMode ? "text-white" : "text-slate-900"
                }`}
              >
                Section time distribution
              </h2>
            </div>
            <p
              className={`max-w-xl text-xs leading-5 ${
                darkMode ? "text-slate-400" : "text-slate-600"
              }`}
            >
              Section active time counts while this test page is visible with a
              valid question active. It is separate from total wall-clock test
              time and does not measure thinking time.
            </p>
          </div>

          {recordedSectionTimingTotal === null ? (
            <p
              role="status"
              className={`mt-5 rounded-xl px-4 py-3 text-sm ${
                darkMode
                  ? "bg-slate-900 text-slate-400"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {sectionTimingLoadError
                ? "Section timing data could not be loaded. The rest of your result is available."
                : "Timing data unavailable for this attempt."}
            </p>
          ) : (
            <>
              {timedSections.length < sectionStats.length && (
                <p
                  className={`mt-4 text-xs leading-5 ${
                    darkMode ? "text-amber-200" : "text-amber-800"
                  }`}
                >
                  Partial timing data: {timedSections.length} of{" "}
                  {sectionStats.length} sections have timing records. The
                  recorded total excludes sections with missing timing.
                </p>
              )}
              {recordedSectionTimingTotal === 0 && (
                <p
                  className={`mt-4 text-xs ${
                    darkMode ? "text-slate-400" : "text-slate-600"
                  }`}
                >
                  Timing records exist, but their recorded total is zero.
                  Percentages are unavailable.
                </p>
              )}
              <div className="mt-5 space-y-4">
                {sectionStats.map((section) => {
                  const percentage =
                    recordedSectionTimingTotal > 0 &&
                    section.activeTimeSeconds !== null
                      ? (section.activeTimeSeconds /
                          recordedSectionTimingTotal) *
                        100
                      : null;
                  return (
                    <div key={section.sectionKey ?? section.name}>
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                        <span
                          className={`font-semibold ${
                            darkMode ? "text-slate-200" : "text-slate-800"
                          }`}
                        >
                          {section.name}
                        </span>
                        <span
                          className={
                            darkMode ? "text-slate-400" : "text-slate-600"
                          }
                        >
                          {section.activeTimeSeconds === null
                            ? "Timing data unavailable"
                            : `${formatDuration(section.activeTimeSeconds)} · ${
                                percentage === null
                                  ? "percentage unavailable"
                                  : `${percentage.toFixed(1)}% of recorded time`
                              }`}
                        </span>
                      </div>
                      <p
                        className={`mb-2 text-[11px] ${
                          darkMode ? "text-slate-400" : "text-slate-600"
                        }`}
                      >
                        {section.attempted} of {section.total} questions
                        attempted
                        {" · "}
                        Average active time per question:{" "}
                        {section.activeTimeSeconds === null
                          ? "Timing data unavailable"
                          : section.total > 0
                            ? formatDuration(
                              section.activeTimeSeconds / section.total,
                              )
                            : "Not available"}
                        {" · "}
                        Per attempted question:{" "}
                        {section.activeTimeSeconds === null
                          ? "Timing data unavailable"
                          : section.attempted > 0
                            ? formatDuration(
                                section.activeTimeSeconds / section.attempted,
                              )
                            : "Not available"}
                      </p>
                      <div
                        className={`h-2 overflow-hidden rounded-full ${
                          darkMode ? "bg-slate-800" : "bg-slate-100"
                        }`}
                        role={percentage === null ? undefined : "progressbar"}
                        aria-label={
                          percentage === null
                            ? undefined
                            : `${section.name} share of recorded section active time`
                        }
                        aria-valuemin={percentage === null ? undefined : 0}
                        aria-valuemax={percentage === null ? undefined : 100}
                        aria-valuenow={percentage ?? undefined}
                      >
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-blue-500 to-cyan-400"
                          style={{ width: `${percentage ?? 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div
            className={`mt-7 border-t pt-5 ${
              darkMode ? "border-slate-800" : "border-slate-200"
            }`}
          >
            <h3
              className={`text-sm font-bold ${
                darkMode ? "text-white" : "text-slate-900"
              }`}
            >
              Section insights
            </h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <InsightTile
                label="Highest accuracy"
                value={
                  highestAccuracySection
                    ? `${highestAccuracySection.name} · ${highestAccuracySection.accuracy.toFixed(1)}%`
                    : "Not enough section data"
                }
                darkMode={darkMode}
              />
              <InsightTile
                label="Lowest accuracy"
                value={
                  lowestAccuracySection
                    ? `${lowestAccuracySection.name} · ${lowestAccuracySection.accuracy.toFixed(1)}%`
                    : "Not enough section data"
                }
                darkMode={darkMode}
              />
              <InsightTile
                label="Longest recorded time"
                value={
                  longestTimeSection
                    ? `${longestTimeSection.name} · ${formatDuration(longestTimeSection.activeTimeSeconds)}`
                    : "Not enough timing data"
                }
                darkMode={darkMode}
              />
              <InsightTile
                label="Shortest recorded time"
                value={
                  shortestTimeSection
                    ? `${shortestTimeSection.name} · ${formatDuration(shortestTimeSection.activeTimeSeconds)}`
                    : "Not enough timing data"
                }
                darkMode={darkMode}
              />
              <InsightTile
                label="Average active time per question"
                value={
                  averageRecordedTimePerQuestion.questions > 0
                    ? `${formatDuration(
                        Math.round(
                          averageRecordedTimePerQuestion.seconds /
                            averageRecordedTimePerQuestion.questions,
                        ),
                      )} per question`
                    : "Timing data unavailable"
                }
                description="Calculated from sections with timing records."
                darkMode={darkMode}
              />
            </div>
          </div>
        </section>

        {/* SECTION ANALYSIS */}

        {!(testConfig.qualifyingOnly && testConfig.sections.length === 0) && (
        <section className="mt-10 sm:mt-12">
          <SectionHeading
            eyebrow="Performance Breakdown"
            title="Section-wise Analysis"
            description={`A quick view of how you performed across all ${sectionStats.length} configured ${exam.name} sections.`}
            darkMode={darkMode}
          />

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            {sectionStats.map(
              (section) => {
                const theme =
                  getSectionTheme(
                    section.name,
                  );

                return (
                  <div
                    key={section.name}
                    className={`rounded-2xl border p-5 transition-all duration-200 hover:-translate-y-0.5 ${
                      darkMode
                        ? "bg-slate-900 shadow-lg shadow-black/10 hover:border-slate-700"
                        : "bg-white shadow-sm hover:shadow-md"
                    } ${theme.border}`}
                  >
                    <div className="flex items-start gap-4">
                      <div
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg ${theme.icon}`}
                      >
                        {getSectionIcon(
                          section.name,
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <h3
                              className={`text-sm font-bold leading-5 sm:text-base ${
                                darkMode
                                  ? "text-white"
                                  : "text-slate-900"
                              }`}
                            >
                              {section.name}
                            </h3>
                            {section.qualifyingOnly && (
                              <p className="mt-1 text-xs font-semibold text-sky-300">
                                Qualifying only · excluded from main-paper score
                                {section.qualificationThresholdPercent === null
                                  ? ""
                                  : ` · ${section.qualificationThresholdPercent}% threshold`}
                              </p>
                            )}

                            <p
                              className={`mt-1 text-xs ${
                                darkMode
                                  ? "text-slate-500"
                                  : "text-slate-500"
                              }`}
                            >
                              {section.total}{" "}
                              {section.responseType === "descriptive"
                                ? "written responses"
                                : "questions"}
                            </p>
                          </div>

                          <div className="sm:text-right">
                            {section.responseType === "descriptive" ? (
                              <p className="mt-1 text-xs font-medium text-amber-200">
                                Awaiting manual evaluation
                              </p>
                            ) : (
                              <>
                                <p
                                  className={`text-[11px] font-medium uppercase tracking-wider ${
                                    darkMode
                                      ? "text-slate-500"
                                      : "text-slate-400"
                                  }`}
                                >
                                  {section.qualifyingOnly
                                    ? "Qualifying score"
                                    : "Score"}
                                </p>
                                <p
                                  className={`mt-0.5 text-xl font-black ${
                                    theme.accent === "blue"
                                      ? "text-blue-400"
                                      : theme.accent === "emerald"
                                        ? "text-emerald-400"
                                        : theme.accent === "orange"
                                          ? "text-orange-400"
                                          : "text-purple-400"
                                  }`}
                                >
                                  {formatMarks(section.score)}
                                </p>
                              </>
                            )}
                          </div>
                        </div>

                        {section.responseType !== "descriptive" && (
                          <>
                        <div className="mt-5">
                          <div className="flex items-center justify-between">
                            <span
                              className={`text-xs font-medium ${
                                darkMode
                                  ? "text-slate-400"
                                  : "text-slate-500"
                              }`}
                            >
                              Accuracy
                            </span>

                            <span
                              className={`text-sm font-bold ${
                                darkMode
                                  ? "text-white"
                                  : "text-slate-900"
                              }`}
                            >
                              {section.accuracy.toFixed(
                                1,
                              )}
                              %
                            </span>
                          </div>

                          <div
                            className={`mt-2 h-2 overflow-hidden rounded-full ${
                              darkMode
                                ? "bg-slate-800"
                                : "bg-slate-100"
                            }`}
                          >
                            <div
                              className={`h-full rounded-full ${theme.bar}`}
                              style={{
                                width: `${Math.min(
                                  section.accuracy,
                                  100,
                                )}%`,
                              }}
                            />
                          </div>
                        </div>

                          </>
                        )}

                        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <MiniStat
                            label="Total questions"
                            value={section.total}
                            tone="slate"
                            darkMode={darkMode}
                          />
                          <MiniStat
                            label="Attempted"
                            value={section.attempted}
                            tone="slate"
                            darkMode={darkMode}
                          />
                          <MiniStat
                            label="Correct"
                            value={section.correct}
                            tone="green"
                            darkMode={darkMode}
                          />
                          <MiniStat
                            label="Wrong"
                            value={section.wrong}
                            tone="red"
                            darkMode={darkMode}
                          />
                          <MiniStat
                            label="Unanswered"
                            value={section.unanswered}
                            tone="slate"
                            darkMode={darkMode}
                          />
                          <MiniStat
                            label="Accuracy"
                            value={`${section.accuracy.toFixed(1)}%`}
                            tone="slate"
                            darkMode={darkMode}
                          />
                          <MiniStat
                            label="Active time"
                            value={
                              section.activeTimeSeconds === null
                                ? "Timing data unavailable"
                                : formatDuration(section.activeTimeSeconds)
                            }
                            tone="slate"
                            darkMode={darkMode}
                          />
                          <MiniStat
                            label="Average / question"
                            value={
                              section.activeTimeSeconds === null ||
                              section.total === 0
                                ? "Timing data unavailable"
                                : `${formatDuration(
                                    Math.round(
                                      section.activeTimeSeconds /
                                        section.total,
                                    ),
                                  )} / q`
                            }
                            tone="slate"
                            darkMode={darkMode}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              },
            )}
          </div>
        </section>
        )}

        {/* PRACTICE RECOMMENDATION */}

        {sectionNeedingPractice && (
          <section className="mt-8">
            <div
              className={`overflow-hidden rounded-2xl border ${
                darkMode
                  ? "border-amber-900/60 bg-amber-950/20"
                  : "border-amber-200 bg-amber-50"
              }`}
            >
              <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:p-6">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-400">
                  <UiIcon name="target" className="h-5 w-5" />
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-500">
                    Focus Area
                  </p>

                  <h3
                    className={`mt-1 text-lg font-bold ${
                      darkMode
                        ? "text-white"
                        : "text-slate-900"
                    }`}
                  >
                    {sectionNeedingPractice.name}
                  </h3>

                  <p
                    className={`mt-1 text-sm leading-6 ${
                      darkMode
                        ? "text-slate-400"
                        : "text-slate-600"
                    }`}
                  >
                    This was your lowest-performing
                    attempted section with{" "}
                    <strong
                      className={
                        darkMode
                          ? "text-amber-300"
                          : "text-amber-700"
                      }
                    >
                      {sectionNeedingPractice.accuracy.toFixed(
                        1,
                      )}
                      %
                    </strong>{" "}
                    accuracy.
                  </p>
                </div>

                <div
                  className={`shrink-0 rounded-xl px-4 py-3 text-center ${
                    darkMode
                      ? "bg-slate-900/60"
                      : "bg-white"
                  }`}
                >
                  <p
                    className={`text-[11px] font-semibold uppercase tracking-wider ${
                      darkMode
                        ? "text-slate-500"
                        : "text-slate-400"
                    }`}
                  >
                    Accuracy
                  </p>

                  <p className="mt-1 text-xl font-black text-amber-500">
                    {sectionNeedingPractice.accuracy.toFixed(
                      1,
                    )}
                    %
                  </p>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* QUESTION ANALYSIS */}

        <section className="mt-10 sm:mt-12">
          <SectionHeading
            eyebrow="Detailed Review"
            title="Question Analysis"
            description="Review every question, your response, and the correct answer."
            darkMode={darkMode}
          />

          <div className="mt-6 space-y-3">
            {questions.map(
              (question) => {
                const userAnswer =
                  getUserAnswer(
                    question,
                  );

                const correctAnswer =
                  getCorrectAnswer(
                    question,
                  );
                const userAnswerText =
                  getOptions(question)[getOptionIndex(userAnswer)] ??
                  userAnswer;

                const status = !userAnswer
                  ? "Unanswered"
                  : isCorrect(
                        question,
                        userAnswer,
                      )
                    ? "Correct"
                    : "Wrong";
                const questionTiming =
                  questionTimingById.get(question.id) ?? null;

                return (
                  <QuestionResultCard
                    key={question.id}
                    question={
                      question
                    }
                    userAnswer={
                      userAnswerText
                    }
                    correctAnswer={
                      correctAnswer
                    }
                    status={status}
                    timing={questionTiming}
                    timingUnavailable={questionTimingLoadError}
                    darkMode={
                      darkMode
                    }
                  />
                );
              },
            )}
          </div>
        </section>

        {/* CUSTOM PAPER BREAKDOWN ANALYTICS & SMART ACTIONS */}
        {customPaperId && customExamSlug && customAnalytics && (
          <section
            className={`mt-8 space-y-6 rounded-3xl border p-5 sm:p-6 ${
              pureBlack
                ? "border-white/15 bg-black"
                : darkMode
                  ? "border-cyan-500/25 bg-cyan-500/5"
                  : "border-cyan-200 bg-cyan-50/60"
            }`}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                  Custom Paper Deep Analytics
                </p>
                <h2 className="mt-1 text-lg font-bold">
                  Subject, Topic & Source-Exam Breakdown
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={generatingFollowUp !== null}
                  onClick={async () => {
                    setGeneratingFollowUp("same");
                    setFollowUpError("");
                    try {
                      const res = await fetch("/api/custom-papers", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "new_same_settings",
                          sourcePaperId: customPaperId,
                        }),
                      });
                      const payload = await res.json();
                      if (!res.ok || !payload.paperId) {
                        throw new Error(
                          payload.error ?? "Unable to generate new paper.",
                        );
                      }
                      router.push(
                        `/exams/custom-paper-builder/${customExamSlug}/custom/${payload.paperId}/instructions`,
                      );
                    } catch (err) {
                      setFollowUpError(
                        err instanceof Error
                          ? err.message
                          : "Unable to generate new paper.",
                      );
                    } finally {
                      setGeneratingFollowUp(null);
                    }
                  }}
                  className="rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-400 transition hover:bg-cyan-500/25 disabled:opacity-60"
                >
                  {generatingFollowUp === "same"
                    ? "Generating..."
                    : "New Paper (Same Settings)"}
                </button>
                <button
                  type="button"
                  disabled={generatingFollowUp !== null}
                  onClick={async () => {
                    setGeneratingFollowUp("similar");
                    setFollowUpError("");
                    try {
                      const weakTopicIds = customAnalytics.weakTopics.map(
                        (item) => item.topicId,
                      );
                      const res = await fetch("/api/custom-papers", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "generate_similar",
                          sourcePaperId: customPaperId,
                          focusTopicIds: weakTopicIds,
                        }),
                      });
                      const payload = await res.json();
                      if (!res.ok || !payload.paperId) {
                        throw new Error(
                          payload.error ?? "Unable to generate similar paper.",
                        );
                      }
                      router.push(
                        `/exams/custom-paper-builder/${customExamSlug}/custom/${payload.paperId}/instructions`,
                      );
                    } catch (err) {
                      setFollowUpError(
                        err instanceof Error
                          ? err.message
                          : "Unable to generate similar paper.",
                      );
                    } finally {
                      setGeneratingFollowUp(null);
                    }
                  }}
                  className="rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
                >
                  {generatingFollowUp === "similar"
                    ? "Building..."
                    : "Generate Similar Paper"}
                </button>
              </div>
            </div>

            {followUpError && (
              <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400">
                {followUpError}
              </p>
            )}

            <div className="grid gap-4 lg:grid-cols-3">
              {[
                { title: "Subject-Wise", items: customAnalytics.bySubject },
                { title: "Topic-Wise", items: customAnalytics.byTopic },
                { title: "Cross-Exam Source-Wise", items: customAnalytics.bySourceExam },
              ].map((group) => (
                <div
                  key={group.title}
                  className={`rounded-2xl border p-4 ${
                    pureBlack
                      ? "border-white/15 bg-black"
                      : darkMode
                        ? "border-slate-800 bg-slate-900/70"
                        : "border-slate-200 bg-white"
                  }`}
                >
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    {group.title}
                  </h3>
                  <div className="mt-3 space-y-2.5">
                    {group.items.map((item) => (
                      <div
                        key={item.key}
                        className={`rounded-xl border px-3 py-2.5 text-xs ${
                          pureBlack
                            ? "border-white/10 bg-zinc-950"
                            : darkMode
                              ? "border-slate-800/90 bg-slate-950/60"
                              : "border-slate-100 bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span className="truncate">{item.label}</span>
                          <span className="text-cyan-400">
                            {item.accuracy}% acc
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-400">
                          <span>Score: {item.score}</span>
                          <span className="text-emerald-400">✓ {item.correct}</span>
                          <span className="text-rose-400">✕ {item.wrong}</span>
                          <span>— {item.unanswered}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* BOTTOM ACTIONS */}

        <section className="mt-10 border-t border-slate-800/70 pt-8 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
            <Link
              href={
                customExamSlug
                  ? `/exams/topic-wise/${customExamSlug}`
                  : "/dashboard"
              }
              className={`inline-flex items-center justify-center rounded-xl border px-5 py-3 text-sm font-semibold transition ${
                darkMode
                  ? "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              {customExamSlug
                ? "← Back to Topic-Wise Builder"
                : "← Back to Dashboard"}
            </Link>

            <Link
              href={targetRetakeHref}
              className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-900/20 transition hover:bg-blue-500"
            >
              {customPaperId ? "Practice Again (Exact Paper)" : "Retake Mock Test"}
            </Link>
          </div>
        </section>
      </section>
    </main>
  );
}

/* =======================================================
   STAT CARD
======================================================= */

function StatCard({
  label,
  value,
  description,
  tone,
  darkMode,
}: {
  label: string;
  value: string | number;
  description: string;
  tone:
    | "green"
    | "red"
    | "slate"
    | "blue";
  darkMode: boolean;
}) {
  const styles = {
    green: {
      border: darkMode
        ? "border-emerald-900/60"
        : "border-emerald-200",
      bg: darkMode
        ? "bg-emerald-950/20"
        : "bg-emerald-50",
      value: "text-emerald-400",
    },
    red: {
      border: darkMode
        ? "border-red-900/60"
        : "border-red-200",
      bg: darkMode
        ? "bg-red-950/20"
        : "bg-red-50",
      value: "text-red-400",
    },
    slate: {
      border: darkMode
        ? "border-slate-800"
        : "border-slate-200",
      bg: darkMode
        ? "bg-slate-900"
        : "bg-white",
      value: darkMode
        ? "text-slate-100"
        : "text-slate-800",
    },
    blue: {
      border: darkMode
        ? "border-blue-900/60"
        : "border-blue-200",
      bg: darkMode
        ? "bg-blue-950/20"
        : "bg-blue-50",
      value: "text-blue-400",
    },
  };

  const style = styles[tone];

  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 ${style.border} ${style.bg}`}
    >
      <p
        className={`text-xs font-semibold uppercase tracking-wider ${
          darkMode
            ? "text-slate-500"
            : "text-slate-500"
        }`}
      >
        {label}
      </p>

      <p
        className={`mt-2 text-2xl font-black sm:text-3xl ${style.value}`}
      >
        {value}
      </p>

      <p
        className={`mt-1 text-[11px] leading-4 sm:text-xs ${
          darkMode
            ? "text-slate-500"
            : "text-slate-500"
        }`}
      >
        {description}
      </p>
    </div>
  );
}

/* =======================================================
   MINI STAT
======================================================= */

function InsightTile({
  label,
  value,
  description,
  darkMode,
}: {
  label: string;
  value: string;
  description?: string;
  darkMode: boolean;
}) {
  return (
    <div
      className={`min-w-0 rounded-xl p-3 ${
        darkMode ? "bg-slate-900" : "bg-slate-50"
      }`}
    >
      <p className="text-[11px] font-medium text-slate-500">{label}</p>
      <p
        className={`mt-1 break-words text-sm font-bold ${
          darkMode ? "text-slate-100" : "text-slate-800"
        }`}
      >
        {value}
      </p>
      {description && (
        <p
          className={`mt-1 text-[11px] leading-4 ${
            darkMode ? "text-slate-500" : "text-slate-600"
          }`}
        >
          {description}
        </p>
      )}
    </div>
  );
}

function MiniStat({
  label,
  value,
  tone,
  darkMode,
}: {
  label: string;
  value: string | number;
  tone: "green" | "red" | "slate";
  darkMode: boolean;
}) {
  const styles = {
    green: {
      bg: darkMode
        ? "bg-emerald-500/5"
        : "bg-emerald-50",
      value: "text-emerald-400",
    },
    red: {
      bg: darkMode
        ? "bg-red-500/5"
        : "bg-red-50",
      value: "text-red-400",
    },
    slate: {
      bg: darkMode
        ? "bg-slate-800/70"
        : "bg-slate-50",
      value: darkMode
        ? "text-slate-200"
        : "text-slate-700",
    },
  };

  const style = styles[tone];

  return (
    <div
      className={`rounded-xl px-2 py-2.5 text-center ${style.bg}`}
    >
      <p
        className={`text-[10px] font-medium ${
          darkMode
            ? "text-slate-500"
            : "text-slate-500"
        }`}
      >
        {label}
      </p>

      <p
        className={`mt-0.5 text-sm font-bold ${style.value}`}
      >
        {value}
      </p>
    </div>
  );
}

/* =======================================================
   SECTION HEADING
======================================================= */

function SectionHeading({
  eyebrow,
  title,
  description,
  darkMode,
}: {
  eyebrow: string;
  title: string;
  description: string;
  darkMode: boolean;
}) {
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wider text-blue-500">
        {eyebrow}
      </p>

      <h2
        className={`mt-1.5 text-2xl font-black tracking-tight sm:text-3xl ${
          darkMode
            ? "text-white"
            : "text-slate-900"
        }`}
      >
        {title}
      </h2>

      <p
        className={`mt-2 max-w-2xl text-sm leading-6 ${
          darkMode
            ? "text-slate-400"
            : "text-slate-500"
        }`}
      >
        {description}
      </p>
    </div>
  );
}

/* =======================================================
   QUESTION RESULT CARD
======================================================= */

function QuestionResultCard({
  question,
  userAnswer,
  correctAnswer,
  status,
  timing,
  timingUnavailable,
  darkMode,
}: {
  question: Question;
  userAnswer: string;
  correctAnswer: string;
  status:
    | "Correct"
    | "Wrong"
    | "Unanswered";
  timing: ResultQuestionTiming | null;
  timingUnavailable: boolean;
  darkMode: boolean;
}) {
  const statusStyles = {
    Correct: {
      badge: darkMode
        ? "border-emerald-800 bg-emerald-950/40 text-emerald-400"
        : "border-emerald-200 bg-emerald-50 text-emerald-700",
      accent: "bg-emerald-500",
    },
    Wrong: {
      badge: darkMode
        ? "border-red-800 bg-red-950/40 text-red-400"
        : "border-red-200 bg-red-50 text-red-700",
      accent: "bg-red-500",
    },
    Unanswered: {
      badge: darkMode
        ? "border-slate-700 bg-slate-800 text-slate-300"
        : "border-slate-200 bg-slate-100 text-slate-600",
      accent: darkMode
        ? "bg-slate-600"
        : "bg-slate-300",
    },
  };

  const style = statusStyles[status];

  return (
    <article
      className={`relative overflow-hidden rounded-2xl border transition-colors ${
        darkMode
          ? "border-slate-800 bg-slate-900"
          : "border-slate-200 bg-white"
      }`}
    >
      <div
        className={`absolute left-0 top-0 h-full w-1 ${style.accent}`}
      />

      <div className="p-5 pl-6 sm:p-6 sm:pl-7">
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p
                className={`text-xs font-bold uppercase tracking-wider ${
                  darkMode
                    ? "text-slate-500"
                    : "text-slate-400"
                }`}
              >
                Question{" "}
                {question.question_number}
              </p>

              <p
                className={`mt-2 text-sm font-semibold leading-6 ${
                  darkMode
                    ? "text-slate-200"
                    : "text-slate-800"
                }`}
              >
                {question.question_text}
              </p>

              <div
                className={`mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs ${
                  darkMode ? "text-slate-400" : "text-slate-600"
                }`}
              >
                <span>
                  Time spent:{" "}
                  {timing
                    ? formatDuration(timing.active_time_seconds)
                    : timingUnavailable
                      ? "Question timing unavailable"
                      : "No timing recorded"}
                </span>
                <span>
                  Visits:{" "}
                  {timing
                    ? timing.visit_count > 0
                      ? timing.visit_count
                      : "Not recorded"
                    : timingUnavailable
                      ? "Unavailable"
                      : "No recorded visits"}
                </span>
              </div>

              {question.passage && (
                <p
                  className={`mt-3 whitespace-pre-wrap rounded-xl border p-4 text-sm leading-6 ${
                    darkMode
                      ? "border-slate-800 bg-slate-950/50 text-slate-300"
                      : "border-slate-200 bg-slate-50 text-slate-700"
                  }`}
                >
                  {question.passage}
                </p>
              )}
            </div>

            <span
              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold ${style.badge}`}
            >
              {status}
            </span>
          </div>

          <div
            className={`grid gap-3 rounded-xl border p-4 sm:grid-cols-2 ${
              darkMode
                ? "border-slate-800 bg-slate-950/50"
                : "border-slate-100 bg-slate-50"
            }`}
          >
            <div>
              <p
                className={`text-[10px] font-bold uppercase tracking-wider ${
                  darkMode
                    ? "text-slate-500"
                    : "text-slate-400"
                }`}
              >
                Your Answer
              </p>

              <p
                className={`mt-1 text-sm font-semibold ${
                  status === "Correct"
                    ? "text-emerald-400"
                    : status === "Wrong"
                      ? "text-red-400"
                      : darkMode
                        ? "text-slate-300"
                        : "text-slate-600"
                }`}
              >
                {userAnswer ||
                  "Not attempted"}
              </p>
            </div>

            <div>
              <p
                className={`text-[10px] font-bold uppercase tracking-wider ${
                  darkMode
                    ? "text-slate-500"
                    : "text-slate-400"
                }`}
              >
                Correct Answer
              </p>

              <p className="mt-1 text-sm font-semibold text-emerald-500">
                {correctAnswer}
              </p>
            </div>

            {question.explanation && (
              <div
                className={`rounded-xl border p-4 ${
                  darkMode
                    ? "border-blue-900/50 bg-blue-950/20"
                    : "border-blue-100 bg-blue-50"
                }`}
              >
                <p
                  className={`text-[10px] font-bold uppercase tracking-wider ${
                    darkMode ? "text-blue-300" : "text-blue-700"
                  }`}
                >
                  Explanation
                </p>
                <p
                  className={`mt-1 text-sm leading-6 ${
                    darkMode ? "text-slate-300" : "text-slate-700"
                  }`}
                >
                  {question.explanation}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}