"use client";

import Link from "@/components/MotionLink";
import { UiIcon } from "@/components/icons/UiIcons";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTheme } from "@/components/ThemeProvider";
import {
  computeRecommendedDurationMinutes,
  type BuilderOptionsPayload,
  type CustomPaperSummary,
  type DifficultyMode,
  type DurationMode,
  type ManualStatusFilter,
  type PracticeMode,
} from "@/lib/custom-papers/types";

type ActiveTab = "automatic" | "manual" | "saved" | "history";

function formatPaperTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

type ManualQuestionItem = {
  id: number;
  examId: number;
  examName: string;
  subjectId: number | null;
  subjectName: string;
  topicId: number | null;
  topicName: string;
  difficulty: "easy" | "medium" | "hard";
  questionText: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  isBookmarked: boolean;
  attemptCount: number;
  viewCount: number;
  lastAnswerStatus: "correct" | "incorrect" | null;
};

type SelectedManualItem = {
  id: number;
  questionText: string;
  examName: string;
  topicName: string;
  difficulty: "easy" | "medium" | "hard";
};

function getPresetCounts(maxAllowed: number): number[] {
  const candidates = [10, 20, 25, 50, maxAllowed];
  return Array.from(
    new Set(
      candidates
        .map((n) => Math.min(n, maxAllowed))
        .filter((n) => n >= 1),
    ),
  ).sort((a, b) => a - b);
}

export default function CustomPaperBuilderWorkspace({
  examSlug,
  examName,
  activeTab,
  customRouteBasePath,
}: {
  examSlug: string;
  examName: string;
  activeTab: ActiveTab;
  customRouteBasePath?: string;
}) {
  const buildCustomPaperHref = (
    paperId: string,
    targetExamSlug: string = examSlug,
    suffix: "" | "/instructions" | "/result" = "",
  ) => {
    const base =
      customRouteBasePath && targetExamSlug === examSlug
        ? customRouteBasePath
        : `/exams/custom-paper-builder/${encodeURIComponent(targetExamSlug)}/custom`;
    return `${base}/${paperId}${suffix}`;
  };
  const router = useRouter();
  const { resolvedTheme, isDark } = useTheme();
  const pureBlack = resolvedTheme === "pure-black";

  const surfaceClass = pureBlack
    ? "border-white/15 bg-black text-white"
    : isDark
      ? "border-white/[0.09] bg-[#0b1629]/90 text-white"
      : "border-slate-200 bg-white text-slate-900 shadow-sm";

  const nestedCardClass = pureBlack
    ? "border-white/10 bg-zinc-950 text-white"
    : isDark
      ? "border-white/[0.08] bg-[#07101f] text-slate-100"
      : "border-slate-200 bg-slate-50 text-slate-900";

  const inputClass = pureBlack
    ? "border-white/15 bg-zinc-950 text-white placeholder:text-zinc-500"
    : isDark
      ? "border-white/15 bg-[#07101f] text-white placeholder:text-slate-500"
      : "border-slate-300 bg-white text-slate-900 placeholder:text-slate-400";

  const mutedTextClass = isDark ? "text-slate-400" : "text-slate-600";

  const [options, setOptions] = useState<BuilderOptionsPayload | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState("");
  const [requiresAuth, setRequiresAuth] = useState(false);

  // Automatic Builder state
  const [selectedSourceExamIds, setSelectedSourceExamIds] = useState<number[]>([]);
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<number[]>([]);
  const [selectedTopicIds, setSelectedTopicIds] = useState<number[]>([]);
  const [questionCount, setQuestionCount] = useState<number>(20);
  const [practiceMode, setPracticeMode] = useState<PracticeMode>("fresh");
  const [difficultyMode, setDifficultyMode] = useState<DifficultyMode>("mixed");
  const [durationMode, setDurationMode] = useState<DurationMode>("recommended");
  const [customDurationMinutes, setCustomDurationMinutes] = useState<number>(20);
  const [paperTitle, setPaperTitle] = useState("");
  const [savePaper, setSavePaper] = useState(true);
  const [submittingAuto, setSubmittingAuto] = useState(false);
  const [autoError, setAutoError] = useState("");
  const [dailyLoading, setDailyLoading] = useState(false);

  // Manual Builder state
  const [manualExamId, setManualExamId] = useState<string>("");
  const [manualSubjectId, setManualSubjectId] = useState<string>("");
  const [manualTopicId, setManualTopicId] = useState<string>("");
  const [manualDifficulty, setManualDifficulty] = useState<DifficultyMode>("mixed");
  const [manualStatus, setManualStatus] = useState<ManualStatusFilter>("all");
  const [manualSearch, setManualSearch] = useState("");
  const [manualPage, setManualPage] = useState(1);
  const [manualItems, setManualItems] = useState<ManualQuestionItem[]>([]);
  const [manualHasNext, setManualHasNext] = useState(false);
  const [manualLoading, setManualLoading] = useState(false);
  const [manualFetchedOnce, setManualFetchedOnce] = useState(false);
  const [manualError, setManualError] = useState("");
  const [selectedManual, setSelectedManual] = useState<SelectedManualItem[]>([]);
  const [manualTitle, setManualTitle] = useState("");
  const [manualDurationMode, setManualDurationMode] =
    useState<DurationMode>("recommended");
  const [manualCustomMinutes, setManualCustomMinutes] = useState(20);
  const [manualSavePaper, setManualSavePaper] = useState(true);
  const [submittingManual, setSubmittingManual] = useState(false);

  // History & Saved Papers state
  const [papers, setPapers] = useState<CustomPaperSummary[]>([]);
  const [papersLoading, setPapersLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyActionPaperId, setHistoryActionPaperId] = useState<string | null>(
    null,
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");

  const [refreshTick, setRefreshTick] = useState(0);
  const reloadBuilderOptions = () => {
    setOptionsLoading(true);
    setOptionsError("");
    setRequiresAuth(false);
    setRefreshTick((t) => t + 1);
  };

  useEffect(() => {
    let active = true;
    fetch(
      `/api/custom-papers/builder-options?examSlug=${encodeURIComponent(examSlug)}`,
      { cache: "no-store" },
    )
      .then(async (response) => {
        if (!active) return;
        if (response.status === 401) {
          setRequiresAuth(true);
          setOptions(null);
          return;
        }
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(
            typeof payload.error === "string"
              ? payload.error
              : "Unable to load Custom Paper Builder.",
          );
        }
        const typed = payload as BuilderOptionsPayload;
        if (!active) return;
        setOptions(typed);
        setOptionsError("");
        setSelectedSourceExamIds((prev) =>
          prev.length > 0 ? prev : [typed.primaryExam.examId],
        );
        setQuestionCount((prev) =>
          Math.min(Math.max(1, prev), typed.primaryExam.maxAllowedQuestions),
        );
      })
      .catch((error) => {
        if (!active) return;
        setOptionsError(
          error instanceof Error
            ? error.message
            : "Unable to load Custom Paper Builder.",
        );
      })
      .finally(() => {
        if (active) setOptionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [examSlug, refreshTick]);

  const loadHistoryPapers = useCallback(async () => {
    if (requiresAuth) return;
    setPapersLoading(true);
    setHistoryError("");
    try {
      const response = await fetch(
        `/api/custom-papers?examSlug=${encodeURIComponent(examSlug)}`,
        { cache: "no-store" },
      );
      if (response.status === 401) return;
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to load saved papers.");
      }
      setPapers(Array.isArray(payload.papers) ? payload.papers : []);
    } catch (error) {
      setHistoryError(
        error instanceof Error ? error.message : "Unable to load saved papers.",
      );
    } finally {
      setPapersLoading(false);
    }
  }, [examSlug, requiresAuth]);

  useEffect(() => {
    if ((activeTab !== "saved" && activeTab !== "history") || !options || requiresAuth) return;
    let active = true;
    fetch(`/api/custom-papers?examSlug=${encodeURIComponent(examSlug)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        if (!active || response.status === 401) return;
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error ?? "Unable to load saved papers.");
        }
        if (active) {
          setPapers(Array.isArray(payload.papers) ? payload.papers : []);
          setHistoryError("");
        }
      })
      .catch((error) => {
        if (active) {
          setHistoryError(
            error instanceof Error ? error.message : "Unable to load saved papers.",
          );
        }
      })
      .finally(() => {
        if (active) setPapersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, examSlug, options, requiresAuth]);

  useEffect(() => {
    if (activeTab !== "manual" || !options || requiresAuth) return;
    let active = true;
    const params = new URLSearchParams({
      examSlug,
      difficulty: manualDifficulty,
      status: manualStatus,
      page: String(manualPage),
    });
    if (manualExamId) params.set("sourceExamIds", manualExamId);
    if (manualSubjectId) params.set("subjectIds", manualSubjectId);
    if (manualTopicId) params.set("topicIds", manualTopicId);
    if (manualSearch.trim()) params.set("search", manualSearch.trim());

    fetch(`/api/custom-papers/manual-questions?${params.toString()}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        if (!active) return;
        if (response.status === 401) {
          setRequiresAuth(true);
          return;
        }
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error ?? "Unable to load questions.");
        }
        if (active) {
          setManualItems(
            Array.isArray(payload.questions) ? payload.questions : [],
          );
          setManualHasNext(Boolean(payload.hasNextPage));
          setManualFetchedOnce(true);
          setManualError("");
        }
      })
      .catch((error) => {
        if (active) {
          setManualError(
            error instanceof Error ? error.message : "Unable to load questions.",
          );
        }
      })
      .finally(() => {
        if (active) setManualLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    activeTab,
    examSlug,
    manualDifficulty,
    manualExamId,
    manualPage,
    manualSearch,
    manualStatus,
    manualSubjectId,
    manualTopicId,
    options,
    requiresAuth,
  ]);

  const availableSubjects = useMemo(() => {
    if (!options) return [];
    const examSet = new Set(
      selectedSourceExamIds.length > 0
        ? selectedSourceExamIds
        : [options.primaryExam.examId],
    );
    return options.sourceExams
      .filter((exam) => examSet.has(exam.id))
      .flatMap((exam) =>
        exam.subjects.map((subject) => ({
          ...subject,
          examName: exam.name,
        })),
      );
  }, [options, selectedSourceExamIds]);

  const availableTopics = useMemo(() => {
    const subjectFilter =
      selectedSubjectIds.length > 0 ? new Set(selectedSubjectIds) : null;
    return availableSubjects
      .filter((subject) => !subjectFilter || subjectFilter.has(subject.id))
      .flatMap((subject) =>
        subject.topics.map((topic) => ({
          ...topic,
          subjectName: subject.name,
        })),
      );
  }, [availableSubjects, selectedSubjectIds]);

  const recommendedMinutes = options
    ? computeRecommendedDurationMinutes(
        questionCount,
        options.primaryExam.maxAllowedQuestions,
        options.primaryExam.fullExamDurationMinutes,
      )
    : 20;

  const manualRecommendedMinutes = options
    ? computeRecommendedDurationMinutes(
        Math.max(1, selectedManual.length),
        options.primaryExam.maxAllowedQuestions,
        options.primaryExam.fullExamDurationMinutes,
      )
    : 20;

  const manualFilterSubjects = useMemo(() => {
    if (!options) return [];
    return options.sourceExams
      .filter((e) => !manualExamId || String(e.id) === manualExamId)
      .flatMap((e) => e.subjects.map((s) => ({ ...s, examName: e.name })));
  }, [options, manualExamId]);

  const manualFilterTopics = useMemo(() => {
    return manualFilterSubjects
      .filter((s) => !manualSubjectId || String(s.id) === manualSubjectId)
      .flatMap((s) => s.topics.map((t) => ({ ...t, subjectName: s.name })));
  }, [manualFilterSubjects, manualSubjectId]);

  if (optionsLoading) {
    return (
      <section className={`rounded-3xl border p-6 ${surfaceClass}`}>
        <div className="space-y-3 animate-pulse">
          <div className="h-4 w-44 rounded bg-slate-500/20" />
          <div className="h-7 w-72 rounded bg-slate-500/20" />
          <div className="h-24 w-full rounded-2xl bg-slate-500/15" />
        </div>
      </section>
    );
  }

  if (requiresAuth) {
    return (
      <section className={`rounded-3xl border p-6 ${surfaceClass}`}>
        <h2 className="text-xl font-bold">
          Sign in to unlock Smart Custom Paper Builder
        </h2>
        <p className={`mt-2 max-w-2xl text-sm ${mutedTextClass}`}>
          Build custom {examName} practice papers across exams, track your seen vs
          unseen questions automatically, bookmark hard questions, and launch any
          paper inside our full Mock Test Engine.
        </p>
        <Link
          href="/login"
          className="mt-4 inline-flex rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-110"
        >
          Sign in to continue →
        </Link>
      </section>
    );
  }

  if (optionsError || !options) {
    return (
      <section className="rounded-3xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-300">
        <p>{optionsError || "Unable to load Smart Custom Paper Builder."}</p>
        <button
          type="button"
          onClick={reloadBuilderOptions}
          className="mt-3 rounded-xl border border-rose-400/40 px-4 py-2 font-semibold text-white hover:bg-rose-500/20"
        >
          Try again
        </button>
      </section>
    );
  }

  const maxAllowed = options.primaryExam.maxAllowedQuestions;
  const presets = getPresetCounts(maxAllowed);
  const selectedIdsSet = new Set(selectedManual.map((item) => item.id));

  function toggleSelection(id: number, list: number[], setter: (next: number[]) => void) {
    if (list.includes(id)) {
      setter(list.filter((item) => item !== id));
    } else {
      setter([...list, id]);
    }
  }

  async function handleStartDailyPractice() {
    if (!options) return;
    setDailyLoading(true);
    setAutoError("");
    try {
      const response = await fetch("/api/custom-papers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          primaryExamSlug: examSlug,
          builderMode: "daily_practice",
          practiceMode: "smart_adaptive",
          difficultyMode: "mixed",
          sourceExamIds: [options.primaryExam.examId],
          questionCount: Math.min(10, maxAllowed),
          durationMode: "recommended",
          isSaved: true,
        }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.paperId) {
        throw new Error(
          payload.error ?? "Unable to generate Daily Smart Practice right now.",
        );
      }
      router.push(buildCustomPaperHref(payload.paperId, examSlug, "/instructions"));
    } catch (error) {
      setAutoError(
        error instanceof Error
          ? error.message
          : "Unable to start Daily Practice.",
      );
    } finally {
      setDailyLoading(false);
    }
  }

  async function handleGenerateAutomatic(e: React.FormEvent) {
    e.preventDefault();
    if (!options) return;
    setSubmittingAuto(true);
    setAutoError("");
    try {
      const response = await fetch("/api/custom-papers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          primaryExamSlug: examSlug,
          builderMode: "automatic",
          title: paperTitle.trim() || undefined,
          isSaved: savePaper,
          sourceExamIds:
            selectedSourceExamIds.length > 0
              ? selectedSourceExamIds
              : [options.primaryExam.examId],
          subjectIds: selectedSubjectIds,
          topicIds: selectedTopicIds,
          questionCount,
          practiceMode,
          difficultyMode,
          durationMode,
          customDurationMinutes:
            durationMode === "custom" ? customDurationMinutes : undefined,
        }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.paperId) {
        throw new Error(
          payload.error ?? "Unable to generate custom paper.",
        );
      }
      router.push(buildCustomPaperHref(payload.paperId, examSlug, "/instructions"));
    } catch (error) {
      setAutoError(
        error instanceof Error
          ? error.message
          : "Unable to generate custom paper.",
      );
    } finally {
      setSubmittingAuto(false);
    }
  }

  async function handleGenerateManual() {
    if (!options) return;
    if (selectedManual.length === 0) {
      setManualError("Select at least 1 question before generating your paper.");
      return;
    }
    if (selectedManual.length > maxAllowed) {
      setManualError(
        `${options.primaryExam.examName} allows at most ${maxAllowed} questions per paper.`,
      );
      return;
    }
    setSubmittingManual(true);
    setManualError("");
    try {
      const response = await fetch("/api/custom-papers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          primaryExamSlug: examSlug,
          builderMode: "manual",
          title: manualTitle.trim() || undefined,
          isSaved: manualSavePaper,
          practiceMode: "fresh",
          difficultyMode: "mixed",
          sourceExamIds: [options.primaryExam.examId],
          durationMode: manualDurationMode,
          customDurationMinutes:
            manualDurationMode === "custom" ? manualCustomMinutes : undefined,
          manualQuestionIds: selectedManual.map((q) => q.id),
        }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.paperId) {
        throw new Error(
          payload.error ?? "Unable to assemble manual custom paper.",
        );
      }
      router.push(buildCustomPaperHref(payload.paperId, examSlug, "/instructions"));
    } catch (error) {
      setManualError(
        error instanceof Error
          ? error.message
          : "Unable to assemble manual custom paper.",
      );
    } finally {
      setSubmittingManual(false);
    }
  }

  async function handleFollowUpGeneration(
    paperId: string,
    action: "new_same_settings" | "generate_similar",
  ) {
    setHistoryActionPaperId(paperId);
    setHistoryError("");
    try {
      const response = await fetch("/api/custom-papers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          sourcePaperId: paperId,
        }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.paperId) {
        throw new Error(payload.error ?? "Unable to create paper.");
      }
      router.push(buildCustomPaperHref(payload.paperId, examSlug, "/instructions"));
    } catch (error) {
      setHistoryError(
        error instanceof Error ? error.message : "Unable to create paper.",
      );
    } finally {
      setHistoryActionPaperId(null);
    }
  }

  async function handleToggleSaved(paper: CustomPaperSummary) {
    setHistoryActionPaperId(paper.id);
    try {
      const response = await fetch(`/api/custom-papers/${paper.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isSaved: !paper.isSaved }),
      });
      if (response.ok) {
        setPapers((prev) =>
          prev.map((item) =>
            item.id === paper.id ? { ...item, isSaved: !paper.isSaved } : item,
          ),
        );
      }
    } finally {
      setHistoryActionPaperId(null);
    }
  }

  async function handleRenamePaper(paperId: string) {
    const trimmed = renameText.trim();
    if (!trimmed) return;
    setHistoryActionPaperId(paperId);
    try {
      const response = await fetch(`/api/custom-papers/${paperId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: trimmed }),
      });
      if (response.ok) {
        setPapers((prev) =>
          prev.map((item) =>
            item.id === paperId ? { ...item, title: trimmed } : item,
          ),
        );
        setRenamingId(null);
      }
    } finally {
      setHistoryActionPaperId(null);
    }
  }

  async function handleDeletePaper(paperId: string) {
    setHistoryActionPaperId(paperId);
    try {
      const response = await fetch(`/api/custom-papers/${paperId}`, {
        method: "DELETE",
      });
      if (response.ok) {
        setPapers((prev) => prev.filter((item) => item.id !== paperId));
      }
    } finally {
      setHistoryActionPaperId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* PRIMARY EXAM AUTHORITATIVE RULES + DAILY SMART PRACTICE BAR */}
      <section className={`rounded-3xl border p-5 sm:p-6 ${surfaceClass}`}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cyan-400">
                Primary Exam Rules · {options.primaryExam.examName}
              </span>
              {options.primaryExam.stageName && (
                <span className="rounded-full border border-violet-400/30 bg-violet-500/10 px-3 py-1 text-[11px] font-semibold text-violet-300">
                  {options.primaryExam.stageName}
                </span>
              )}
            </div>
            <div className={`mt-3 flex flex-wrap gap-4 text-xs sm:text-sm ${mutedTextClass}`}>
              <span>
                Max Questions:{" "}
                <strong className="text-cyan-400">
                  {options.primaryExam.maxAllowedQuestions}
                </strong>
              </span>
              <span>
                Marking:{" "}
                <strong className="text-emerald-400">
                  +{options.primaryExam.marksPerQuestion}
                </strong>{" "}
                /{" "}
                <strong className="text-rose-400">
                  -{options.primaryExam.negativeMarks}
                </strong>
              </span>
              <span>
                Full Duration:{" "}
                <strong>{options.primaryExam.fullExamDurationMinutes} min</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={dailyLoading || !options.capabilities.hasAnyQuestions}
              onClick={() => void handleStartDailyPractice()}
              className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-cyan-600 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-50"
            >
              <UiIcon name="zap" className="h-4 w-4 shrink-0" />
              <span>
                {dailyLoading
                  ? "Building Daily Set..."
                  : options.capabilities.dailyPracticeCompletedToday
                    ? "New Daily Adaptive Set"
                    : "Start Daily Smart Practice"}
              </span>
            </button>
            {options.capabilities.todayDailyPaperId && (
              <Link
                href={buildCustomPaperHref(
                  options.capabilities.todayDailyPaperId,
                  examSlug,
                  "/instructions",
                )}
                className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/20"
              >
                Open Today&apos;s Set →
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* TAB 1: AUTOMATIC PAPER BUILDER */}
      {activeTab === "automatic" && (
        <form
          onSubmit={handleGenerateAutomatic}
          className={`space-y-6 rounded-3xl border p-5 sm:p-7 ${surfaceClass}`}
        >
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Source Exams (Cross-Exam support) */}
            <div className={`rounded-2xl border p-4 ${nestedCardClass}`}>
              <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                1. Question Sources (Cross-Exam Allowed)
              </p>
              <p className={`mt-1 text-xs ${mutedTextClass}`}>
                Questions from selected exams are scored using{" "}
                {options.primaryExam.examName} rules.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {options.sourceExams.map((exam) => {
                  const active = selectedSourceExamIds.includes(exam.id);
                  return (
                    <button
                      key={exam.id}
                      type="button"
                      onClick={() => {
                        toggleSelection(
                          exam.id,
                          selectedSourceExamIds,
                          setSelectedSourceExamIds,
                        );
                        setSelectedSubjectIds([]);
                        setSelectedTopicIds([]);
                      }}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                        active
                          ? "border-cyan-400 bg-cyan-500/20 text-cyan-300"
                          : isDark
                            ? "border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {exam.name} {exam.isPrimary ? "(Primary)" : ""}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Practice Mode & Difficulty */}
            <div className={`rounded-2xl border p-4 ${nestedCardClass}`}>
              <p className="text-xs font-bold uppercase tracking-wider text-violet-400">
                2. Smart Rotation & Difficulty
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {[
                  { id: "fresh", label: "Fresh (Unviewed First)" },
                  { id: "mixed", label: "Mixed (60% New + Review)" },
                  { id: "revision", label: "Revision (Wrong & Saved)" },
                  { id: "smart_adaptive", label: "Smart Adaptive" },
                ].map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setPracticeMode(mode.id as PracticeMode)}
                    className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${
                      practiceMode === mode.id
                        ? "border-violet-400 bg-violet-500/20 text-violet-300"
                        : isDark
                          ? "border-white/10 bg-white/[0.03] text-slate-300"
                          : "border-slate-300 bg-white text-slate-700"
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {(["mixed", "easy", "medium", "hard"] as DifficultyMode[]).map(
                  (diff) => (
                    <button
                      key={diff}
                      type="button"
                      onClick={() => setDifficultyMode(diff)}
                      className={`rounded-lg border px-3 py-1 text-xs font-semibold capitalize transition ${
                        difficultyMode === diff
                          ? "border-cyan-400 bg-cyan-500/20 text-cyan-300"
                          : isDark
                            ? "border-white/10 text-slate-400"
                            : "border-slate-300 text-slate-700"
                      }`}
                    >
                      {diff === "mixed" ? "Mixed Difficulty" : diff}
                    </button>
                  ),
                )}
              </div>
            </div>
          </div>

          {/* Subjects & Topics */}
          <div className={`rounded-2xl border p-4 ${nestedCardClass}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                3. Subjects & Topics (Optional filter — leave empty for all)
              </p>
              {(selectedSubjectIds.length > 0 || selectedTopicIds.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubjectIds([]);
                    setSelectedTopicIds([]);
                  }}
                  className="text-xs font-semibold text-cyan-400 hover:underline"
                >
                  Clear subject/topic filters
                </button>
              )}
            </div>

            {availableSubjects.length === 0 ? (
              <p className={`mt-3 text-xs ${mutedTextClass}`}>
                No active subjects are available in the selected source exams yet.
              </p>
            ) : (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  {availableSubjects.map((subject) => {
                    const active = selectedSubjectIds.includes(subject.id);
                    return (
                      <button
                        key={subject.id}
                        type="button"
                        onClick={() =>
                          toggleSelection(
                            subject.id,
                            selectedSubjectIds,
                            setSelectedSubjectIds,
                          )
                        }
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                          active
                            ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
                            : isDark
                              ? "border-white/10 bg-white/[0.03] text-slate-300"
                              : "border-slate-300 bg-white text-slate-700"
                        }`}
                      >
                        {subject.name}
                      </button>
                    );
                  })}
                </div>
                {availableTopics.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-3">
                    {availableTopics.map((topic) => {
                      const active = selectedTopicIds.includes(topic.id);
                      return (
                        <button
                          key={topic.id}
                          type="button"
                          onClick={() =>
                            toggleSelection(
                              topic.id,
                              selectedTopicIds,
                              setSelectedTopicIds,
                            )
                          }
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                            active
                              ? "border-cyan-400 bg-cyan-500/20 text-cyan-300"
                              : isDark
                                ? "border-white/10 bg-white/[0.02] text-slate-400 hover:text-white"
                                : "border-slate-300 bg-white text-slate-700"
                          }`}
                        >
                          {topic.name}
                          {topic.hasQuestions === false ? " · Coming soon" : ""}
                          {topic.isWeakTopic ? " • Weak" : ""}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Count, Duration & Title */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className={`rounded-2xl border p-4 ${nestedCardClass}`}>
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                  4. Question Count (Max {maxAllowed})
                </p>
                <span className="text-sm font-bold text-cyan-400">
                  {questionCount} Questions
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={maxAllowed}
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
                className="mt-3 w-full accent-cyan-400"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {presets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setQuestionCount(preset)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                      questionCount === preset
                        ? "border-cyan-400 bg-cyan-500/20 text-cyan-300"
                        : isDark
                          ? "border-white/10 text-slate-400"
                          : "border-slate-300 text-slate-700"
                    }`}
                  >
                    {preset}Q
                  </button>
                ))}
              </div>
            </div>

            <div className={`rounded-2xl border p-4 ${nestedCardClass}`}>
              <p className="text-xs font-bold uppercase tracking-wider text-violet-400">
                5. Timer & Paper Name
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setDurationMode("recommended")}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                    durationMode === "recommended"
                      ? "border-violet-400 bg-violet-500/20 text-violet-300"
                      : isDark
                        ? "border-white/10 text-slate-400"
                        : "border-slate-300 text-slate-700"
                  }`}
                >
                  Recommended ({recommendedMinutes} min)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDurationMode("custom");
                    setCustomDurationMinutes(recommendedMinutes);
                  }}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                    durationMode === "custom"
                      ? "border-violet-400 bg-violet-500/20 text-violet-300"
                      : isDark
                        ? "border-white/10 text-slate-400"
                        : "border-slate-300 text-slate-700"
                  }`}
                >
                  Custom Duration
                </button>
                {durationMode === "custom" && (
                  <input
                    type="number"
                    min={1}
                    max={360}
                    value={customDurationMinutes}
                    onChange={(e) =>
                      setCustomDurationMinutes(
                        Math.max(1, Math.min(360, Number(e.target.value) || 1)),
                      )
                    }
                    className={`w-24 rounded-xl border px-3 py-1.5 text-xs font-semibold ${inputClass}`}
                  />
                )}
              </div>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={paperTitle}
                  onChange={(e) => setPaperTitle(e.target.value)}
                  placeholder={`${examName} Custom Practice (${questionCount}Q)`}
                  className={`flex-1 rounded-xl border px-3 py-2 text-xs ${inputClass}`}
                />
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={savePaper}
                    onChange={(e) => setSavePaper(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  Save paper
                </label>
              </div>
            </div>
          </div>

          {autoError && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
            >
              {autoError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <p className={`text-xs ${mutedTextClass}`}>
              Opens inside our standard Mock Test Engine with live countdown,
              palette, bookmarking, Exam/Learning mode & analytics.
            </p>
            <button
              type="submit"
              disabled={submittingAuto}
              className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-cyan-950/20 transition hover:brightness-110 disabled:opacity-60"
            >
              {submittingAuto
                ? "Generating Smart Paper..."
                : `Generate & Launch (${questionCount} Questions) →`}
            </button>
          </div>
        </form>
      )}

      {/* TAB 2: MANUAL PAPER BUILDER */}
      {activeTab === "manual" && (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Left 2 Columns: Filter Bar & Question Browser */}
          <div className={`space-y-4 rounded-3xl border p-5 lg:col-span-2 ${surfaceClass}`}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <select
                value={manualExamId}
                onChange={(e) => {
                  setManualExamId(e.target.value);
                  setManualSubjectId("");
                  setManualTopicId("");
                  setManualPage(1);
                }}
                className={`rounded-xl border px-3 py-2 text-xs ${inputClass}`}
              >
                <option value="">All Accessible Exams</option>
                {options.sourceExams.map((exam) => (
                  <option key={exam.id} value={String(exam.id)}>
                    {exam.name}
                  </option>
                ))}
              </select>

              <select
                value={manualSubjectId}
                onChange={(e) => {
                  setManualSubjectId(e.target.value);
                  setManualTopicId("");
                  setManualPage(1);
                }}
                className={`rounded-xl border px-3 py-2 text-xs ${inputClass}`}
              >
                <option value="">All Subjects</option>
                {manualFilterSubjects.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name} ({s.examName})
                  </option>
                ))}
              </select>

              <select
                value={manualTopicId}
                onChange={(e) => {
                  setManualTopicId(e.target.value);
                  setManualPage(1);
                }}
                className={`rounded-xl border px-3 py-2 text-xs ${inputClass}`}
              >
                <option value="">All Topics</option>
                {manualFilterTopics.map((t) => (
                  <option key={t.id} value={String(t.id)}>
                    {t.name}
                    {t.hasQuestions === false ? " (Coming soon)" : ""}
                  </option>
                ))}
              </select>

              <select
                value={manualDifficulty}
                onChange={(e) => {
                  setManualDifficulty(e.target.value as DifficultyMode);
                  setManualPage(1);
                }}
                className={`rounded-xl border px-3 py-2 text-xs ${inputClass}`}
              >
                <option value="mixed">All Difficulties</option>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>

              <select
                value={manualStatus}
                onChange={(e) => {
                  setManualStatus(e.target.value as ManualStatusFilter);
                  setManualPage(1);
                }}
                className={`rounded-xl border px-3 py-2 text-xs ${inputClass}`}
              >
                <option value="all">All Questions</option>
                <option value="unattempted">Unattempted</option>
                <option value="attempted">Previously Attempted</option>
                <option value="incorrect">Incorrect Only</option>
                <option value="bookmarked">Bookmarked Only</option>
              </select>

              <input
                type="search"
                value={manualSearch}
                onChange={(e) => {
                  setManualSearch(e.target.value);
                  setManualPage(1);
                }}
                placeholder="Search keyword..."
                className={`rounded-xl border px-3 py-2 text-xs ${inputClass}`}
              />
            </div>

            {manualError && (
              <p className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                {manualError}
              </p>
            )}

            {manualLoading || !manualFetchedOnce ? (
              <div className="space-y-3 py-6">
                {[1, 2, 3].map((row) => (
                  <div
                    key={row}
                    className="h-20 rounded-2xl bg-slate-500/10 animate-pulse"
                  />
                ))}
              </div>
            ) : manualItems.length === 0 ? (
              <div className={`rounded-2xl border p-6 text-center text-sm ${nestedCardClass}`}>
                No questions match the current filters. Try clearing a topic or
                status filter.
              </div>
            ) : (
              <div className="space-y-3">
                {manualItems.map((item) => {
                  const isSelected = selectedIdsSet.has(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl border p-4 transition ${
                        isSelected
                          ? "border-cyan-400/70 bg-cyan-500/10"
                          : nestedCardClass
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                            <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-cyan-400">
                              {item.examName}
                            </span>
                            <span className="rounded-md bg-violet-500/15 px-2 py-0.5 text-violet-300">
                              {item.topicName}
                            </span>
                            <span className="rounded-md border border-white/10 px-2 py-0.5 capitalize">
                              {item.difficulty}
                            </span>
                            {item.isBookmarked && (
                              <span className="text-amber-400">★ Saved</span>
                            )}
                            {item.lastAnswerStatus === "incorrect" && (
                              <span className="text-rose-400">Previously Wrong</span>
                            )}
                          </div>
                          <p className="mt-2 text-sm font-medium leading-relaxed">
                            {item.questionText}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            if (isSelected) {
                              setSelectedManual((prev) =>
                                prev.filter((q) => q.id !== item.id),
                              );
                            } else {
                              if (selectedManual.length >= maxAllowed) {
                                setManualError(
                                  `Maximum ${maxAllowed} questions allowed for ${examName}.`,
                                );
                                return;
                              }
                              setManualError("");
                              setSelectedManual((prev) => [
                                ...prev,
                                {
                                  id: item.id,
                                  questionText: item.questionText,
                                  examName: item.examName,
                                  topicName: item.topicName,
                                  difficulty: item.difficulty,
                                },
                              ]);
                            }
                          }}
                          className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                            isSelected
                              ? "bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                              : "bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30"
                          }`}
                        >
                          {isSelected ? "Remove" : "+ Add"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={manualPage <= 1 || manualLoading}
                onClick={() => setManualPage((p) => Math.max(1, p - 1))}
                className="rounded-xl border border-white/15 px-3.5 py-2 text-xs font-semibold disabled:opacity-40"
              >
                ← Previous Page
              </button>
              <span className={`text-xs ${mutedTextClass}`}>
                Page {manualPage}
              </span>
              <button
                type="button"
                disabled={!manualHasNext || manualLoading}
                onClick={() => setManualPage((p) => p + 1)}
                className="rounded-xl border border-white/15 px-3.5 py-2 text-xs font-semibold disabled:opacity-40"
              >
                Next Page →
              </button>
            </div>
          </div>

          {/* Right Column: Sticky Selected Questions Cart */}
          <aside className={`h-fit space-y-4 rounded-3xl border p-5 lg:sticky lg:top-24 ${surfaceClass}`}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Selected Questions</h3>
              <span className="rounded-full bg-cyan-500/20 px-3 py-1 text-xs font-bold text-cyan-300">
                {selectedManual.length} / {maxAllowed}
              </span>
            </div>

            {selectedManual.length === 0 ? (
              <p className={`text-xs leading-5 ${mutedTextClass}`}>
                Browse any page and click &ldquo;+ Add&rdquo; to hand-pick
                questions. Selections stay saved when changing filters or pages.
              </p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {selectedManual.map((q, index) => (
                  <div
                    key={q.id}
                    className={`flex items-start justify-between gap-2 rounded-xl border p-2.5 text-xs ${nestedCardClass}`}
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-bold text-cyan-400">
                        #{index + 1} · {q.topicName}
                      </span>
                      <p className="mt-0.5 line-clamp-2 opacity-90">
                        {q.questionText}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedManual((prev) =>
                          prev.filter((item) => item.id !== q.id),
                        )
                      }
                      className="text-rose-400 hover:text-rose-300"
                      aria-label="Remove question"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-3 border-t border-white/10 pt-3">
              <input
                type="text"
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder={`${examName} Manual Paper (${selectedManual.length}Q)`}
                className={`w-full rounded-xl border px-3 py-2 text-xs ${inputClass}`}
              />

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setManualDurationMode("recommended")}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                    manualDurationMode === "recommended"
                      ? "border-violet-400 bg-violet-500/20 text-violet-300"
                      : "border-white/10 text-slate-400"
                  }`}
                >
                  Rec: {manualRecommendedMinutes}m
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManualDurationMode("custom");
                    setManualCustomMinutes(manualRecommendedMinutes);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                    manualDurationMode === "custom"
                      ? "border-violet-400 bg-violet-500/20 text-violet-300"
                      : "border-white/10 text-slate-400"
                  }`}
                >
                  Custom
                </button>
                {manualDurationMode === "custom" && (
                  <input
                    type="number"
                    min={1}
                    max={360}
                    value={manualCustomMinutes}
                    onChange={(e) =>
                      setManualCustomMinutes(
                        Math.max(1, Math.min(360, Number(e.target.value) || 1)),
                      )
                    }
                    className={`w-20 rounded-lg border px-2 py-1 text-xs ${inputClass}`}
                  />
                )}
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualSavePaper}
                  onChange={(e) => setManualSavePaper(e.target.checked)}
                  className="accent-cyan-500"
                />
                Save paper to My Papers
              </label>

              <button
                type="button"
                disabled={submittingManual || selectedManual.length === 0}
                onClick={() => void handleGenerateManual()}
                className="w-full rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-3 text-xs sm:text-sm font-bold text-white transition hover:brightness-110 disabled:opacity-50"
              >
                {submittingManual
                  ? "Creating Manual Paper..."
                  : `Assemble & Start (${selectedManual.length}Q) →`}
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* TAB 3 & 4: SAVED PAPERS / PAPER HISTORY */}
      {(activeTab === "saved" || activeTab === "history") && (() => {
        const isSavedView = activeTab === "saved";
        const displayedPapers = isSavedView
          ? papers.filter((paper) => paper.isSaved)
          : papers;

        return (
          <section className={`space-y-4 rounded-3xl border p-5 sm:p-6 ${surfaceClass}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold">
                  {isSavedView ? "Saved Papers" : "Paper History"}
                </h2>
                <p className={`text-xs ${mutedTextClass}`}>
                  {isSavedView
                    ? "Access your bookmarked and saved custom papers, rename or remove them, or launch them anytime."
                    : "Review all previously generated custom papers, attempt dates, completed scores, and in-progress resumes."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadHistoryPapers()}
                className="rounded-xl border border-white/15 px-3 py-1.5 text-xs font-semibold hover:bg-white/5"
              >
                Refresh
              </button>
            </div>

            {historyError && (
              <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
                {historyError}
              </p>
            )}

            {papersLoading ? (
              <div className="space-y-3">
                {[1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-24 rounded-2xl bg-slate-500/10 animate-pulse"
                  />
                ))}
              </div>
            ) : displayedPapers.length === 0 ? (
              <div className={`rounded-2xl border p-6 text-center text-sm ${nestedCardClass}`}>
                {isSavedView
                  ? `No saved papers for ${examName} yet. Bookmark a paper from Paper History or enable "Save paper" when creating a paper.`
                  : `No custom papers created for ${examName} yet. Use Automatic Paper Builder or Manual Paper Builder to create one!`}
              </div>
            ) : (
              <div className="space-y-3">
                {displayedPapers.map((paper) => {
                  const busy = historyActionPaperId === paper.id;
                  const latest = paper.latestAttempt;
                  const baseRoute = buildCustomPaperHref(
                    paper.id,
                    paper.primaryExamSlug,
                    "",
                  );
                  const dateLabel = formatPaperTimestamp(
                    latest?.submittedAt ?? latest?.startedAt ?? paper.createdAt,
                  );
                  return (
                    <div
                      key={paper.id}
                      className={`rounded-2xl border p-4 ${nestedCardClass}`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          {renamingId === paper.id ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={renameText}
                                onChange={(e) => setRenameText(e.target.value)}
                                className={`rounded-lg border px-2.5 py-1 text-xs ${inputClass}`}
                              />
                              <button
                                type="button"
                                onClick={() => void handleRenamePaper(paper.id)}
                                className="rounded-lg bg-cyan-600 px-2.5 py-1 text-xs font-semibold text-white"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingId(null)}
                                className="text-xs text-slate-400"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm sm:text-base font-bold">
                                {paper.title}
                              </h3>
                              <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold capitalize text-cyan-400">
                                {paper.builderMode.replace("_", " ")}
                              </span>
                              <span className="rounded-md bg-violet-500/15 px-2 py-0.5 text-[11px] font-semibold capitalize text-violet-300">
                                {paper.practiceMode.replace("_", " ")}
                              </span>
                            </div>
                          )}

                          <div className={`mt-1.5 flex flex-wrap gap-3 text-xs ${mutedTextClass}`}>
                            <span>{paper.questionCount} Questions</span>
                            <span>{paper.durationMinutes} min</span>
                            <span>Difficulty: {paper.difficultyMode}</span>
                            {dateLabel && <span>{dateLabel}</span>}
                            {latest?.status === "completed" && (
                              <span className="text-emerald-400 font-semibold">
                                Score {Math.round(latest.score * 100) / 100} ·{" "}
                                {Math.round(latest.accuracy * 100) / 100}% accuracy
                              </span>
                            )}
                            {latest?.status === "in_progress" && (
                              <span className="text-amber-400 font-semibold">
                                In progress ({latest.answeredCount} answered)
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {latest?.status === "in_progress" ? (
                            <Link
                              href={baseRoute}
                              className="rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:brightness-110"
                            >
                              Resume Paper →
                            </Link>
                          ) : latest?.status === "completed" ? (
                            <>
                              <Link
                                href={`${baseRoute}/result?submissionKey=${encodeURIComponent(latest.submissionKey)}`}
                                className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                              >
                                View Result
                              </Link>
                              <Link
                                href={`${baseRoute}/instructions`}
                                className="rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/25"
                              >
                                Practice Exact
                              </Link>
                            </>
                          ) : (
                            <Link
                              href={`${baseRoute}/instructions`}
                              className="rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:brightness-110"
                            >
                              Start Paper →
                            </Link>
                          )}

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleFollowUpGeneration(
                                paper.id,
                                "new_same_settings",
                              )
                            }
                            className="rounded-xl border border-white/15 px-2.5 py-2 text-xs font-semibold hover:bg-white/5 disabled:opacity-50"
                          >
                            New (Same Settings)
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleFollowUpGeneration(
                                paper.id,
                                "generate_similar",
                              )
                            }
                            className="rounded-xl border border-white/15 px-2.5 py-2 text-xs font-semibold hover:bg-white/5 disabled:opacity-50"
                          >
                            Similar Paper
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleSaved(paper)}
                            className="rounded-xl border border-white/15 px-2.5 py-2 text-xs"
                            title={paper.isSaved ? "Unsave" : "Save"}
                          >
                            {paper.isSaved ? "★" : "☆"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(paper.id);
                              setRenameText(paper.title);
                            }}
                            className="rounded-xl border border-white/15 px-2.5 py-2 text-xs"
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeletePaper(paper.id)}
                            className="rounded-xl border border-rose-500/30 px-2.5 py-2 text-xs text-rose-400 hover:bg-rose-500/15"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })()}
    </div>
  );
}
