"use client";

import Link from "@/components/MotionLink";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigationProfile } from "@/components/NavigationProfileProvider";
import {
  getCachedDashboardExamsSnapshot,
  setCachedDashboardExamsSnapshot,
} from "@/lib/header-route-cache";
import { resilientFetch } from "@/lib/network-resilience";
import { loadPublicExamCatalog } from "@/lib/public-exam-catalog-cache";

export type DashboardExam = {
  id: number;
  name: string;
  slug: string;
  groupName: string;
};

export type DashboardExamStats = {
  completedTests: number;
  averageAccuracy: number | null;
  studyTimeSeconds: number | null;
};

type Props = {
  selectedExamId: string;
  statsByExamId: Map<number, DashboardExamStats>;
  onSelectedExamIdChange: (examId: string) => void;
  onExamContextChange: (
    exams: DashboardExam[],
    primaryExamId: number | null,
    initializeDashboardSelection: boolean,
  ) => void;
};

type ExamSelectionsPayload = {
  exams: Array<{ examId: number }>;
  primaryExamId?: number | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const response = await resilientFetch(path, {
    ...init,
    cache: "no-store",
    timeoutMs: 12_000,
    retry: method === "GET" ? { maxRetries: 1, baseDelayMs: 400 } : false,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response.");
  }
  if (!isRecord(payload)) {
    throw new Error("The server returned an invalid response.");
  }
  if (!response.ok) {
    throw new Error(
      typeof payload.error === "string"
        ? payload.error
        : "The request could not be completed.",
    );
  }
  return payload as T;
}

function getCatalogExams(value: unknown): DashboardExam[] {
  if (!isRecord(value) || !Array.isArray(value.groups)) return [];

  const exams = new Map<number, DashboardExam>();
  for (const group of value.groups) {
    if (!isRecord(group) || !Array.isArray(group.exams)) continue;
    const groupName = typeof group.name === "string" ? group.name : "Exam";
    const visit = (nodes: unknown[]) => {
      for (const node of nodes) {
        if (!isRecord(node)) continue;
        if (
          typeof node.id === "number" &&
          Number.isSafeInteger(node.id) &&
          node.id > 0 &&
          typeof node.name === "string" &&
          typeof node.slug === "string"
        ) {
          exams.set(node.id, {
            id: node.id,
            name: node.name,
            slug: node.slug,
            groupName,
          });
        }
        if (Array.isArray(node.children)) visit(node.children);
      }
    };
    visit(group.exams);
  }
  return [...exams.values()];
}

function formatStudyTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export default function DashboardExamSwitcher({
  selectedExamId,
  statsByExamId,
  onSelectedExamIdChange,
  onExamContextChange,
}: Props) {
  const { user } = useNavigationProfile();
  const initialSnapshot = getCachedDashboardExamsSnapshot(user?.id);
  const [catalogExams, setCatalogExams] = useState<DashboardExam[]>(
    () => initialSnapshot?.catalogExams ?? [],
  );
  const [selectedExamIds, setSelectedExamIds] = useState<number[]>(
    () => initialSnapshot?.selectedExamIds ?? [],
  );
  const [primaryExamId, setPrimaryExamId] = useState<number | null>(
    () => initialSnapshot?.primaryExamId ?? null,
  );
  const [newExamId, setNewExamId] = useState("");
  const [loading, setLoading] = useState(() => !initialSnapshot);
  const hasWarmSnapshotRef = useRef(Boolean(initialSnapshot));
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [retryCount, setRetryCount] = useState(0);

  const catalogById = useMemo(
    () => new Map(catalogExams.map((exam) => [exam.id, exam])),
    [catalogExams],
  );
  const selectedExams = useMemo(
    () =>
      selectedExamIds.map(
        (id) =>
          catalogById.get(id) ?? {
            id,
            name: "Unavailable exam",
            slug: "",
            groupName: "Exam",
          },
      ),
    [catalogById, selectedExamIds],
  );
  const availableExams = useMemo(
    () => catalogExams.filter((exam) => !selectedExamIds.includes(exam.id)),
    [catalogExams, selectedExamIds],
  );

  useEffect(() => {
    const controller = new AbortController();
    async function loadExams() {
      if (!hasWarmSnapshotRef.current) {
        setLoading(true);
      }
      setLoadError("");
      const [selectionResult, catalogResult] = await Promise.allSettled([
        requestJson<ExamSelectionsPayload>("/api/profile/exams", {
          signal: controller.signal,
        }),
        loadPublicExamCatalog(),
      ]);
      if (controller.signal.aborted) return;

      const errors: string[] = [];
      let nextIds: number[] = [];
      let nextPrimaryId: number | null = null;
      if (selectionResult.status === "fulfilled") {
        nextIds = selectionResult.value.exams
          .map((exam) => exam.examId)
          .filter(
            (id) => Number.isSafeInteger(id) && id > 0,
          );
        const primary = selectionResult.value.primaryExamId;
        if (
          typeof primary === "number" &&
          Number.isSafeInteger(primary) &&
          nextIds.includes(primary)
        ) {
          nextPrimaryId = primary;
        }
      } else {
        console.error("Unable to load dashboard exam selections:", selectionResult.reason);
        errors.push("Your exam selections could not be loaded.");
      }

      let nextCatalog: DashboardExam[] = [];
      if (catalogResult.status === "fulfilled") {
        nextCatalog = getCatalogExams(catalogResult.value);
        if (nextCatalog.length === 0) {
          errors.push("The exam catalogue is currently unavailable.");
        }
      } else {
        if (!controller.signal.aborted) {
          console.error("Unable to load dashboard exam catalogue:", catalogResult.reason);
          errors.push("The exam catalogue could not be loaded.");
        }
      }

      setCatalogExams(nextCatalog);
      setSelectedExamIds(nextIds);
      setPrimaryExamId(nextPrimaryId);
      setLoadError(errors.join(" "));
      if (user?.id && errors.length === 0) {
        setCachedDashboardExamsSnapshot({
          ownerUserId: user.id,
          selectedExamIds: nextIds,
          primaryExamId: nextPrimaryId,
          catalogExams: nextCatalog,
        });
      }
      hasWarmSnapshotRef.current = false;
      onExamContextChange(
        nextIds.map(
          (id) =>
            nextCatalog.find((exam) => exam.id === id) ?? {
              id,
              name: "Unavailable exam",
              slug: "",
              groupName: "Exam",
            },
        ),
        nextPrimaryId,
        true,
      );
      setLoading(false);
    }

    void loadExams();
    return () => controller.abort();
  }, [onExamContextChange, retryCount, user?.id]);

  async function addExam(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyAction) return;
    const examId = Number(newExamId);
    if (
      !Number.isSafeInteger(examId) ||
      examId <= 0 ||
      selectedExamIds.includes(examId)
    ) {
      return;
    }
    setBusyAction("add");
    setActionError("");
    try {
      await requestJson("/api/profile/exams", {
        method: "POST",
        body: JSON.stringify({ examId }),
      });
      const nextIds = [...selectedExamIds, examId];
      const nextExams = nextIds.map(
        (id) =>
          catalogById.get(id) ?? {
            id,
            name: "Unavailable exam",
            slug: "",
            groupName: "Exam",
          },
      );
      setSelectedExamIds(nextIds);
      setNewExamId("");
      onExamContextChange(nextExams, primaryExamId, false);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Unable to add this exam.",
      );
    } finally {
      setBusyAction("");
    }
  }

  async function removeExam(examId: number) {
    if (busyAction) return;
    setBusyAction(`remove-${examId}`);
    setActionError("");
    try {
      await requestJson("/api/profile/exams", {
        method: "DELETE",
        body: JSON.stringify({ examId }),
      });
      const nextIds = selectedExamIds.filter((id) => id !== examId);
      const nextPrimaryId = primaryExamId === examId ? null : primaryExamId;
      const nextExams = nextIds.map(
        (id) =>
          catalogById.get(id) ?? {
            id,
            name: "Unavailable exam",
            slug: "",
            groupName: "Exam",
          },
      );
      setSelectedExamIds(nextIds);
      setPrimaryExamId(nextPrimaryId);
      onExamContextChange(nextExams, nextPrimaryId, false);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Unable to remove this exam.",
      );
    } finally {
      setBusyAction("");
    }
  }

  async function setPrimaryExam(examId: number) {
    if (busyAction || primaryExamId === examId) return;
    setBusyAction(`primary-${examId}`);
    setActionError("");
    try {
      await requestJson("/api/profile/exams", {
        method: "PATCH",
        body: JSON.stringify({ examId }),
      });
      setPrimaryExamId(examId);
      onExamContextChange(selectedExams, examId, true);
      onSelectedExamIdChange(String(examId));
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Unable to set this primary exam.",
      );
    } finally {
      setBusyAction("");
    }
  }

  const selectedValue = selectedExamId === "all" ? "all" : selectedExamId;

  return (
    <section
      className="mt-8"
      aria-labelledby="dashboard-my-exams-title"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
            My Exams
          </p>
          <h2
            id="dashboard-my-exams-title"
            className="mt-1 text-2xl font-black tracking-tight text-slate-950 dark:text-white"
          >
            Preparation focus
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Your exam cards and dashboard view use your saved exam selections.
          </p>
        </div>
        <label className="flex shrink-0 flex-col gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
          Dashboard view
          <select
            value={selectedValue}
            onChange={(event) => onSelectedExamIdChange(event.target.value)}
            disabled={loading}
            className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60 dark:border-white/10 dark:bg-[#0c1220] dark:text-white"
          >
            <option value="all">All Exams</option>
            {selectedExams.map((exam) => (
              <option key={exam.id} value={String(exam.id)}>
                {exam.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loadError && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200"
        >
          <span>{loadError}</span>
          <button
            type="button"
            className="font-bold underline"
            onClick={() => setRetryCount((count) => count + 1)}
          >
            Retry
          </button>
        </div>
      )}

      {actionError && (
        <p
          role="alert"
          className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300"
        >
          {actionError}
        </p>
      )}

      {loading ? (
        <div
          role="status"
          className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        >
          <div className="min-h-[124px] rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220]">
            <div className="h-5 w-36 rounded bg-slate-100 dark:bg-white/[0.06]" />
            <div className="mt-4 grid grid-cols-3 gap-2">
              <div className="h-8 rounded bg-slate-100/80 dark:bg-white/[0.04]" />
              <div className="h-8 rounded bg-slate-100/80 dark:bg-white/[0.04]" />
              <div className="h-8 rounded bg-slate-100/80 dark:bg-white/[0.04]" />
            </div>
          </div>
          <div className="min-h-[124px] rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220]">
            <div className="h-5 w-36 rounded bg-slate-100 dark:bg-white/[0.06]" />
            <div className="mt-4 grid grid-cols-3 gap-2">
              <div className="h-8 rounded bg-slate-100/80 dark:bg-white/[0.04]" />
              <div className="h-8 rounded bg-slate-100/80 dark:bg-white/[0.04]" />
              <div className="h-8 rounded bg-slate-100/80 dark:bg-white/[0.04]" />
            </div>
          </div>
          <span className="sr-only">Loading your selected exams</span>
        </div>
      ) : selectedExams.length > 0 ? (
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {selectedExams.map((exam) => {
            const stats = statsByExamId.get(exam.id);
            const isPrimary = primaryExamId === exam.id;
            const isSelected = selectedExamId === String(exam.id);
            return (
              <article
                key={exam.id}
                className={`min-h-[124px] rounded-2xl border p-4 shadow-sm transition ${
                  isSelected
                    ? "border-blue-300 bg-blue-50 dark:border-blue-500/40 dark:bg-blue-950/20"
                    : "border-slate-200 bg-white dark:border-white/[0.07] dark:bg-[#0c1220]"
                }`}
              >
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectedExamIdChange(String(exam.id))}
                  className="w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500"
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="font-bold text-slate-950 dark:text-white">
                      {exam.name}
                    </span>
                    {isPrimary && (
                      <span className="shrink-0 rounded-full bg-blue-100 px-2 py-1 text-[10px] font-bold text-blue-700 dark:bg-blue-400/10 dark:text-blue-300">
                        Primary
                      </span>
                    )}
                  </span>
                  <span className="mt-3 grid grid-cols-3 gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      <span className="block font-semibold text-slate-800 dark:text-slate-200">
                        {stats?.completedTests ?? 0}
                      </span>
                      Completed
                    </span>
                    <span>
                      <span className="block font-semibold text-slate-800 dark:text-slate-200">
                        {stats?.averageAccuracy === null ||
                        stats?.averageAccuracy === undefined
                          ? "—"
                          : `${stats.averageAccuracy.toFixed(1)}%`}
                      </span>
                      Accuracy
                    </span>
                    <span>
                      <span className="block font-semibold text-slate-800 dark:text-slate-200">
                        {formatStudyTime(stats?.studyTimeSeconds ?? null)}
                      </span>
                      Study time
                    </span>
                  </span>
                </button>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-white/[0.06]">
                  <button
                    type="button"
                    disabled={busyAction !== "" || isPrimary || !exam.slug}
                    onClick={() => void setPrimaryExam(exam.id)}
                    className="text-xs font-semibold text-blue-700 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-blue-300"
                  >
                    {busyAction === `primary-${exam.id}`
                      ? "Saving…"
                      : isPrimary
                        ? "Default exam"
                        : "Make primary"}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== ""}
                    onClick={() => void removeExam(exam.id)}
                    className="text-xs font-semibold text-slate-500 underline-offset-2 hover:text-red-600 hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-400 dark:hover:text-red-300"
                  >
                    {busyAction === `remove-${exam.id}` ? "Removing…" : "Remove"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600 dark:border-slate-700 dark:bg-[#0c1220] dark:text-slate-400">
          No exams have been added yet. Your existing attempt history remains
          available in All Exams.
        </div>
      )}

      <form
        onSubmit={addExam}
        className="mt-4 flex flex-col gap-2 sm:flex-row"
      >
        <label htmlFor="dashboard-add-exam" className="sr-only">
          Add an exam to My Exams
        </label>
        <select
          id="dashboard-add-exam"
          value={newExamId}
          onChange={(event) => setNewExamId(event.target.value)}
          disabled={loading || availableExams.length === 0 || busyAction !== ""}
          className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60 dark:border-white/10 dark:bg-[#0c1220] dark:text-white sm:max-w-sm"
        >
          <option value="">Add an exam to your preparation</option>
          {availableExams.map((exam) => (
            <option key={exam.id} value={String(exam.id)}>
              {exam.name} · {exam.groupName}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={!newExamId || loading || busyAction !== ""}
          className="min-h-11 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busyAction === "add" ? "Adding…" : "Add exam"}
        </button>
        <Link
          href="/profile"
          className="inline-flex min-h-11 items-center justify-center px-2 text-sm font-semibold text-blue-700 hover:underline dark:text-blue-300"
        >
          Manage profile
        </Link>
      </form>
    </section>
  );
}
