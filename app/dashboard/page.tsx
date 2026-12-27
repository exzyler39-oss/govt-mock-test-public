"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { UiIcon } from "@/components/icons/UiIcons";
import Link from "@/components/MotionLink";
import { useNavigationProfile } from "@/components/NavigationProfileProvider";
import {
  getCachedDashboardAttemptsSnapshot,
  getCachedDashboardExamsSnapshot,
  setCachedDashboardAttemptsSnapshot,
} from "@/lib/header-route-cache";
import { resilientFetch } from "@/lib/network-resilience";
import {
  MEMBERSHIP_UPDATED_EVENT,
  useOptionalPremiumStatus,
} from "@/components/PremiumStatusProvider";
import {
  extractResultAttemptIdFromUrl,
  OPEN_RESULT_ATTEMPT_EVENT,
} from "@/lib/notifications-client";
import type { ExamSlug } from "@/lib/exams";
import { getDistinctDisplayMetadata } from "@/lib/display-metadata";
import dynamic from "next/dynamic";
import DashboardExamSwitcher, {
  type DashboardExam,
  type DashboardExamStats,
} from "@/components/dashboard/DashboardExamSwitcher";

const DashboardAnalytics = dynamic(
  () => import("@/components/dashboard/DashboardAnalytics"),
  {
    ssr: false,
    loading: () => null,
  },
);
import HomeSupportLauncher from "@/components/home/HomeSupportLauncher";
import PlayTogetherPromoCard from "@/components/play-together/PlayTogetherPromoCard";
import DashboardInstantShell from "@/components/dashboard/DashboardInstantShell";
import UpgradeToPremiumCard from "@/components/subscription/UpgradeToPremiumCard";
import type { UpgradeQuoteSummary } from "@/lib/payments/checkout-helpers";

type Attempt = {
  id: string;
  testId?: number;
  status?: "completed";
  testName: string;
  examSlug: ExamSlug | null;
  examId: number | null;
  mockId: string;
  date: string;
  startedAt?: string | null;
  submittedAt?: string | null;
  score: number | null;
  accuracy: number | null;
  correct: number;
  wrong: number;
  unanswered: number;
  timeTakenSeconds: number | null;
  stage: string | null;
  paper: string | null;
  session: string | null;
  submissionKey: string | null;
};

type InProgressAttempt = {
  id: string;
  testId: number;
  submissionKey: string | null;
  startedAt: string | null;
  status: "in_progress";
  testName: string;
  examSlug: ExamSlug | null;
  examId: number | null;
  mockId: string;
  isPublished?: boolean;
  recoverPath: string | null;
};

type AttemptsSummary = {
  completedTests: number;
  averageScore: number | null;
  averageAccuracy: number | null;
  rawAverageAccuracy: number | null;
  bestScore: number | null;
  studyTimeSeconds: number | null;
};

type AttemptsPagination = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
  hasPrevious?: boolean;
};

type DashboardAttemptsPayload = {
  error?: string;
  user?: {
    email?: string;
    displayName?: string;
  };
  attempts?: Attempt[];
  completedAttempts?: Attempt[];
  inProgressAttempts?: InProgressAttempt[];
  pagination?: AttemptsPagination;
  summary?: AttemptsSummary;
  examStats?: Record<string, AttemptsSummary>;
  highlightedAttempt?: Attempt | null;
  highlightedAttemptFound?: boolean;
};

const DASHBOARD_PAGE_SIZE = 20;

function readAttemptIdFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  return extractResultAttemptIdFromUrl(
    `${window.location.pathname}${window.location.search}`,
  );
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  const totalSeconds = Math.max(0, Math.round(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}h ${minutes}m ${remainingSeconds}s`
    : `${minutes}m ${remainingSeconds}s`;
}

export default function DashboardPage() {
  const router = useRouter();
  const { user } = useNavigationProfile();
  const premiumContext = useOptionalPremiumStatus();
  const initialAttemptsSnapshot =
    getCachedDashboardAttemptsSnapshot<DashboardAttemptsPayload>(user?.id);
  const initialExamsSnapshot = getCachedDashboardExamsSnapshot(user?.id);
  const initialCompletedAttempts = initialAttemptsSnapshot
    ? Array.isArray(initialAttemptsSnapshot.completedAttempts)
      ? initialAttemptsSnapshot.completedAttempts
      : Array.isArray(initialAttemptsSnapshot.attempts)
        ? initialAttemptsSnapshot.attempts
        : []
    : [];
  const initialSelectedExams: DashboardExam[] = initialExamsSnapshot
    ? initialExamsSnapshot.selectedExamIds.map(
        (id) =>
          initialExamsSnapshot.catalogExams.find((exam) => exam.id === id) ?? {
            id,
            name: "Unavailable exam",
            slug: "",
            groupName: "Exam",
          },
      )
    : [];
  const initialExamIdValue =
    initialExamsSnapshot &&
    initialExamsSnapshot.primaryExamId !== null &&
    initialExamsSnapshot.selectedExamIds.includes(
      initialExamsSnapshot.primaryExamId,
    )
      ? String(initialExamsSnapshot.primaryExamId)
      : "all";

  const [userName, setUserName] = useState(
    () => initialAttemptsSnapshot?.user?.displayName || "",
  );
  const [userEmail, setUserEmail] = useState(
    () => initialAttemptsSnapshot?.user?.email || "",
  );
  const [loading, setLoading] = useState(() => !initialAttemptsSnapshot);
  const [attempts, setAttempts] = useState<Attempt[]>(
    () => initialCompletedAttempts,
  );
  const [inProgressAttempts, setInProgressAttempts] = useState<
    InProgressAttempt[]
  >(() => initialAttemptsSnapshot?.inProgressAttempts ?? []);
  const [attemptsSummary, setAttemptsSummary] = useState<AttemptsSummary | null>(
    () => initialAttemptsSnapshot?.summary ?? null,
  );
  const [serverExamStats, setServerExamStats] = useState<Record<
    string,
    AttemptsSummary
  > | null>(() => initialAttemptsSnapshot?.examStats ?? null);
  const [attemptsPagination, setAttemptsPagination] = useState<AttemptsPagination>(
    () =>
      initialAttemptsSnapshot?.pagination ?? {
        page: 1,
        pageSize: DASHBOARD_PAGE_SIZE,
        total: initialCompletedAttempts.length,
        totalPages: initialCompletedAttempts.length > 0 ? 1 : 0,
        hasMore: false,
      },
  );
  const [attemptsLoading, setAttemptsLoading] = useState(
    () => !initialAttemptsSnapshot,
  );
  const hasWarmAttemptsRef = useRef(Boolean(initialAttemptsSnapshot));
  const [loadingMoreAttempts, setLoadingMoreAttempts] = useState(false);
  const [attemptsError, setAttemptsError] = useState("");
  const [loadMoreError, setLoadMoreError] = useState("");
  const [recoveryNotice, setRecoveryNotice] = useState("");
  const [attemptsRetryCount, setAttemptsRetryCount] = useState(0);
  const [selectedExams, setSelectedExams] = useState<DashboardExam[]>(
    () => initialSelectedExams,
  );
  const [selectedExamIds, setSelectedExamIds] = useState<number[]>(
    () => initialExamsSnapshot?.selectedExamIds ?? [],
  );
  const [selectedDashboardExamId, setSelectedDashboardExamId] = useState(
    () => initialExamIdValue,
  );
  const [examSelectionReady, setExamSelectionReady] = useState(() =>
    Boolean(initialExamsSnapshot),
  );
  const [upgradeOption, setUpgradeOption] = useState<UpgradeQuoteSummary | null>(null);
  const [requestedAttemptId, setRequestedAttemptId] = useState<string | null>(null);
  const [attemptRequestNonce, setAttemptRequestNonce] = useState(0);
  const [serverHighlightedAttempt, setServerHighlightedAttempt] = useState<Attempt | null>(null);
  const [notFoundAttemptId, setNotFoundAttemptId] = useState<string | null>(null);
  const expiredRecoveryCheckedRef = useRef(false);
  const activeFilterKeyRef = useRef("");
  const loadMoreControllerRef = useRef<AbortController | null>(null);
  const lookupControllerRef = useRef<AbortController | null>(null);
  const attemptCardRefs = useRef(new Map<string, HTMLDivElement>());
  const historySectionRef = useRef<HTMLElement | null>(null);
  const handledScrollKeyRef = useRef<string | null>(null);

  const onExamContextChange = useCallback(
    (
      exams: DashboardExam[],
      primaryExamId: number | null,
      initializeDashboardSelection: boolean,
    ) => {
      const examIds = exams.map((exam) => exam.id);
      setSelectedExams(exams);
      setSelectedExamIds(examIds);
      setExamSelectionReady(true);
      if (initializeDashboardSelection) {
        setSelectedDashboardExamId(
          primaryExamId !== null && examIds.includes(primaryExamId)
            ? String(primaryExamId)
            : "all",
        );
      } else {
        setSelectedDashboardExamId((current) =>
          current === "all" || examIds.includes(Number(current))
            ? current
            : "all",
        );
      }
    },
    [],
  );

  useEffect(() => {
    const syncFromLocation = () => {
      const urlAttemptId = readAttemptIdFromLocation();
      if (urlAttemptId) {
        setRequestedAttemptId(urlAttemptId);
        setNotFoundAttemptId(null);
        setAttemptRequestNonce((count) => count + 1);
      } else {
        setRequestedAttemptId(null);
        setServerHighlightedAttempt(null);
        setNotFoundAttemptId(null);
      }
    };

    syncFromLocation();

    const handleOpenResultAttemptEvent = (event: Event) => {
      const rawAttemptId = (
        event as CustomEvent<{ attemptId?: string }>
      ).detail?.attemptId;
      const normalized = extractResultAttemptIdFromUrl(
        rawAttemptId
          ? `/dashboard?attemptId=${encodeURIComponent(rawAttemptId)}`
          : null,
      );
      if (!normalized) return;
      setRequestedAttemptId(normalized);
      setNotFoundAttemptId(null);
      setAttemptRequestNonce((count) => count + 1);
    };

    window.addEventListener("popstate", syncFromLocation);
    window.addEventListener(
      OPEN_RESULT_ATTEMPT_EVENT,
      handleOpenResultAttemptEvent,
    );

    return () => {
      window.removeEventListener("popstate", syncFromLocation);
      window.removeEventListener(
        OPEN_RESULT_ATTEMPT_EVENT,
        handleOpenResultAttemptEvent,
      );
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (premiumContext?.status !== "active") {
      return () => {
        active = false;
      };
    }

    const loadUpgradeOption = () => {
      resilientFetch("/api/subscription", {
        cache: "no-store",
        timeoutMs: 12_000,
        retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2000 },
      })
        .then(async (response) => {
          if (!response.ok) return null;
          return (await response.json()) as {
            upgradeOption?: UpgradeQuoteSummary | null;
          };
        })
        .then((payload) => {
          if (!active) return;
          setUpgradeOption(payload?.upgradeOption ?? null);
        })
        .catch(() => {
          if (!active) return;
          setUpgradeOption(null);
        });
    };

    loadUpgradeOption();
    window.addEventListener(MEMBERSHIP_UPDATED_EVENT, loadUpgradeOption);

    return () => {
      active = false;
      window.removeEventListener(MEMBERSHIP_UPDATED_EVENT, loadUpgradeOption);
    };
  }, [premiumContext?.status]);

  const visibleUpgradeOption =
    premiumContext?.status === "active" ? upgradeOption : null;

  const dashboardAttempts = useMemo(() => {
    if (!examSelectionReady) return [];
    if (selectedDashboardExamId === "all") {
      if (selectedExamIds.length === 0) return attempts;
      const selectedIds = new Set(selectedExamIds);
      return attempts.filter(
        (attempt) => attempt.examId !== null && selectedIds.has(attempt.examId),
      );
    }
    const examId = Number(selectedDashboardExamId);
    return attempts.filter((attempt) => attempt.examId === examId);
  }, [attempts, examSelectionReady, selectedDashboardExamId, selectedExamIds]);

  const totalAttempts =
    examSelectionReady && attemptsSummary
      ? attemptsSummary.completedTests
      : dashboardAttempts.length;
  const averageScore = useMemo(() => {
    if (examSelectionReady && attemptsSummary) {
      return attemptsSummary.averageScore;
    }
    const validScores = dashboardAttempts.flatMap((attempt) =>
      attempt.score === null ? [] : [attempt.score],
    );
    return validScores.length > 0
      ? Math.round(validScores.reduce((sum, score) => sum + score, 0) / validScores.length)
      : null;
  }, [attemptsSummary, dashboardAttempts, examSelectionReady]);
  const averageAccuracy = useMemo(() => {
    if (examSelectionReady && attemptsSummary) {
      return attemptsSummary.averageAccuracy;
    }
    const validAccuracies = dashboardAttempts.flatMap((attempt) =>
      attempt.accuracy === null ? [] : [attempt.accuracy],
    );
    return validAccuracies.length > 0
      ? Math.round(
          validAccuracies.reduce((sum, accuracy) => sum + accuracy, 0) /
            validAccuracies.length,
        )
      : null;
  }, [attemptsSummary, dashboardAttempts, examSelectionReady]);
  const bestScore = useMemo(() => {
    if (examSelectionReady && attemptsSummary) {
      return attemptsSummary.bestScore;
    }
    const validScores = dashboardAttempts.flatMap((attempt) =>
      attempt.score === null ? [] : [attempt.score],
    );
    return validScores.length > 0 ? Math.max(...validScores) : null;
  }, [attemptsSummary, dashboardAttempts, examSelectionReady]);
  const studyTimeSeconds = useMemo(() => {
    if (examSelectionReady && attemptsSummary) {
      return attemptsSummary.studyTimeSeconds;
    }
    const validStudyTimes = dashboardAttempts.flatMap((attempt) =>
      attempt.timeTakenSeconds === null ? [] : [attempt.timeTakenSeconds],
    );
    return validStudyTimes.length > 0
      ? validStudyTimes.reduce((sum, seconds) => sum + seconds, 0)
      : null;
  }, [attemptsSummary, dashboardAttempts, examSelectionReady]);
  const latestAttempt = dashboardAttempts[0];

  const statsByExamId = useMemo(() => {
    const result = new Map<number, DashboardExamStats>();
    for (const examId of selectedExamIds) {
      const serverStats = serverExamStats?.[String(examId)];
      if (serverStats) {
        result.set(examId, {
          completedTests: serverStats.completedTests,
          averageAccuracy: serverStats.rawAverageAccuracy,
          studyTimeSeconds: serverStats.studyTimeSeconds,
        });
        continue;
      }
      const examAttempts = attempts.filter((attempt) => attempt.examId === examId);
      const accuracies = examAttempts.flatMap((attempt) =>
        attempt.accuracy === null ? [] : [attempt.accuracy],
      );
      const times = examAttempts.flatMap((attempt) =>
        attempt.timeTakenSeconds === null ? [] : [attempt.timeTakenSeconds],
      );
      result.set(examId, {
        completedTests: examAttempts.length,
        averageAccuracy:
          accuracies.length > 0
            ? accuracies.reduce((sum, value) => sum + value, 0) / accuracies.length
            : null,
        studyTimeSeconds:
          times.length > 0 ? times.reduce((sum, value) => sum + value, 0) : null,
      });
    }
    return result;
  }, [attempts, selectedExamIds, serverExamStats]);

  const analyticsExamIds =
    selectedDashboardExamId === "all"
      ? selectedExamIds.length > 0
        ? selectedExamIds.join(",")
        : null
      : selectedDashboardExamId;
  const analyticsExamName =
    selectedDashboardExamId === "all"
      ? null
      : selectedExams.find(
          (exam) => String(exam.id) === selectedDashboardExamId,
        )?.name ?? null;

  const buildAttemptsQueryUrl = useCallback(
    (page: number) => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(DASHBOARD_PAGE_SIZE),
      });
      if (examSelectionReady) {
        if (selectedDashboardExamId !== "all") {
          params.set("examId", selectedDashboardExamId);
        } else if (selectedExamIds.length > 0) {
          params.set("examIds", selectedExamIds.join(","));
        }
      }
      return `/api/dashboard/attempts?${params.toString()}`;
    },
    [examSelectionReady, selectedDashboardExamId, selectedExamIds],
  );

  useEffect(() => {
    const controller = new AbortController();
    const filterKey = buildAttemptsQueryUrl(1);
    activeFilterKeyRef.current = filterKey;
    loadMoreControllerRef.current?.abort();
    loadMoreControllerRef.current = null;

    const loadDashboardAttempts = async () => {
      if (!hasWarmAttemptsRef.current) {
        setAttemptsLoading(true);
      }
      setLoadingMoreAttempts(false);
      setAttemptsError("");
      setLoadMoreError("");

      try {
        const fetchAttemptsPayload = async (
          page: number,
        ): Promise<DashboardAttemptsPayload | null> => {
          const baseUrl = buildAttemptsQueryUrl(page);
          const urlAttemptId = page === 1 ? readAttemptIdFromLocation() : null;
          const requestUrl = urlAttemptId
            ? `${baseUrl}&attemptId=${encodeURIComponent(urlAttemptId)}`
            : baseUrl;
          const response = await resilientFetch(requestUrl, {
            cache: "no-store",
            signal: controller.signal,
            timeoutMs: 15_000,
            retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
          });
          if (response.status === 401) {
            router.replace("/login");
            return null;
          }
          const payload = (await response.json()) as DashboardAttemptsPayload;
          if (!response.ok) {
            throw new Error(payload.error ?? "Failed to load your attempts.");
          }
          return payload;
        };

        let payload = await fetchAttemptsPayload(1);
        if (controller.signal.aborted || !payload) return;

        setUserName(payload.user?.displayName || "Student");
        setUserEmail(payload.user?.email || "");

        const unfinished = payload.inProgressAttempts ?? [];
        const stillActive: InProgressAttempt[] = [];
        let shouldReloadAfterFinalization = false;

        if (!expiredRecoveryCheckedRef.current) {
          if (unfinished.length > 0) {
            let anyRecoveryFailed = false;
            await Promise.all(
              unfinished.map(async (attempt) => {
                if (attempt.isPublished === false) {
                  stillActive.push(attempt);
                  return;
                }
                if (!attempt.recoverPath || !attempt.submissionKey) {
                  console.error(
                    "Could not resolve route for unfinished test attempt:",
                    attempt.testId,
                  );
                  anyRecoveryFailed = true;
                  return;
                }

                try {
                  const response = await fetch(attempt.recoverPath, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    signal: controller.signal,
                    body: JSON.stringify({
                      action: "finalize-expired",
                      submissionKey: attempt.submissionKey,
                    }),
                  });
                  const result = (await response.json()) as { error?: string };
                  if (response.ok) {
                    shouldReloadAfterFinalization = true;
                    return;
                  }
                  if (
                    response.status === 409 &&
                    result.error ===
                      "This attempt has not reached its server-side deadline."
                  ) {
                    stillActive.push(attempt);
                    return;
                  }
                  console.error(
                    "Unfinished attempt recovery failed:",
                    result.error ?? response.statusText,
                  );
                  anyRecoveryFailed = true;
                } catch (recoveryError) {
                  if (controller.signal.aborted) return;
                  console.error(
                    "Unfinished attempt recovery request failed:",
                    recoveryError,
                  );
                  anyRecoveryFailed = true;
                }
              }),
            );

            if (controller.signal.aborted) return;

            if (anyRecoveryFailed) {
              setRecoveryNotice(
                "Some unfinished attempts could not be checked for automatic finalization.",
              );
            }

            if (shouldReloadAfterFinalization) {
              const refreshed = await fetchAttemptsPayload(1);
              if (controller.signal.aborted) return;
              if (refreshed) payload = refreshed;
            }
          }
          expiredRecoveryCheckedRef.current = true;
          setInProgressAttempts(
            shouldReloadAfterFinalization
              ? payload.inProgressAttempts ?? []
              : stillActive,
          );
        } else {
          setInProgressAttempts(unfinished);
        }

        const completed = Array.isArray(payload.completedAttempts)
          ? payload.completedAttempts
          : Array.isArray(payload.attempts)
            ? payload.attempts
            : [];
        setAttempts(completed);
        setAttemptsPagination(
          payload.pagination ?? {
            page: 1,
            pageSize: DASHBOARD_PAGE_SIZE,
            total: completed.length,
            totalPages: completed.length > 0 ? 1 : 0,
            hasMore: false,
          },
        );
        if (payload.summary) setAttemptsSummary(payload.summary);
        if (payload.examStats) setServerExamStats(payload.examStats);
        if (payload.highlightedAttempt !== undefined) {
          setServerHighlightedAttempt(payload.highlightedAttempt ?? null);
          const urlAttemptId = readAttemptIdFromLocation();
          setNotFoundAttemptId(
            payload.highlightedAttempt === null && urlAttemptId
              ? urlAttemptId
              : null,
          );
        } else if (user?.id) {
          setCachedDashboardAttemptsSnapshot(
            user.id,
            payload as unknown as Record<string, unknown>,
          );
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Failed to load dashboard attempts:", error);
        setAttemptsError(
          error instanceof Error ? error.message : "Failed to load your attempts.",
        );
        setAttempts([]);
      } finally {
        hasWarmAttemptsRef.current = false;
        if (!controller.signal.aborted) {
          setAttemptsLoading(false);
          setLoading(false);
        }
      }
    };

    void loadDashboardAttempts();
    return () => {
      controller.abort();
    };
  }, [attemptsRetryCount, buildAttemptsQueryUrl, router, user?.id]);

  async function loadMoreAttempts() {
    if (loadingMoreAttempts || !attemptsPagination.hasMore) return;
    const expectedFilterKey = activeFilterKeyRef.current;
    const nextPage = attemptsPagination.page + 1;
    loadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    loadMoreControllerRef.current = controller;
    setLoadingMoreAttempts(true);
    setLoadMoreError("");
    try {
      const response = await fetch(buildAttemptsQueryUrl(nextPage), {
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      const payload = (await response.json()) as DashboardAttemptsPayload;
      if (controller.signal.aborted || activeFilterKeyRef.current !== expectedFilterKey) {
        return;
      }
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to load more attempts.");
      }
      const nextRows = Array.isArray(payload.completedAttempts)
        ? payload.completedAttempts
        : Array.isArray(payload.attempts)
          ? payload.attempts
          : [];
      setAttempts((current) => {
        const seen = new Set(current.map((item) => item.id));
        const merged = [...current];
        for (const item of nextRows) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setAttemptsPagination(
        payload.pagination ?? {
          page: nextPage,
          pageSize: DASHBOARD_PAGE_SIZE,
          total: attemptsPagination.total,
          totalPages: attemptsPagination.totalPages,
          hasMore: false,
        },
      );
    } catch (error) {
      if (controller.signal.aborted || activeFilterKeyRef.current !== expectedFilterKey) {
        return;
      }
      setLoadMoreError(
        error instanceof Error ? error.message : "Unable to load more attempts.",
      );
    } finally {
      if (loadMoreControllerRef.current === controller) {
        loadMoreControllerRef.current = null;
        setLoadingMoreAttempts(false);
      }
    }
  }

  const resolvedNotificationAttempt = useMemo(() => {
    if (!requestedAttemptId) return null;
    const targetLower = requestedAttemptId.toLowerCase();
    return (
      attempts.find((attempt) => attempt.id.toLowerCase() === targetLower) ??
      (serverHighlightedAttempt?.id.toLowerCase() === targetLower
        ? serverHighlightedAttempt
        : null)
    );
  }, [attempts, requestedAttemptId, serverHighlightedAttempt]);

  const requestedAttemptNotFound =
    Boolean(requestedAttemptId) &&
    resolvedNotificationAttempt === null &&
    notFoundAttemptId?.toLowerCase() === requestedAttemptId?.toLowerCase();

  useEffect(() => {
    if (!requestedAttemptId || attemptsLoading || resolvedNotificationAttempt) {
      return;
    }

    lookupControllerRef.current?.abort();
    const controller = new AbortController();
    lookupControllerRef.current = controller;

    void fetch(
      `/api/dashboard/attempts?page=1&pageSize=1&attemptId=${encodeURIComponent(requestedAttemptId)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        if (response.status === 401) {
          router.replace("/login");
          return null;
        }
        const payload = (await response.json()) as DashboardAttemptsPayload;
        if (!response.ok) return null;
        return payload;
      })
      .then((payload) => {
        if (controller.signal.aborted || !payload) return;
        setServerHighlightedAttempt(payload.highlightedAttempt ?? null);
        setNotFoundAttemptId(
          payload.highlightedAttempt === null ? requestedAttemptId : null,
        );
      })
      .catch(() => {
        if (controller.signal.aborted) return;
      });

    return () => {
      controller.abort();
    };
  }, [
    attemptsLoading,
    requestedAttemptId,
    resolvedNotificationAttempt,
    router,
  ]);

  const displayedHistoryAttempts = useMemo(() => {
    if (!requestedAttemptId || !resolvedNotificationAttempt) {
      return dashboardAttempts;
    }
    const targetLower = requestedAttemptId.toLowerCase();
    if (
      dashboardAttempts.some(
        (attempt) => attempt.id.toLowerCase() === targetLower,
      )
    ) {
      return dashboardAttempts;
    }
    return [resolvedNotificationAttempt, ...dashboardAttempts];
  }, [dashboardAttempts, requestedAttemptId, resolvedNotificationAttempt]);

  const isPrependedNotificationAttempt = useMemo(() => {
    if (!requestedAttemptId || !resolvedNotificationAttempt) return false;
    const targetLower = requestedAttemptId.toLowerCase();
    return !dashboardAttempts.some(
      (attempt) => attempt.id.toLowerCase() === targetLower,
    );
  }, [dashboardAttempts, requestedAttemptId, resolvedNotificationAttempt]);

  useEffect(() => {
    if (!requestedAttemptId || attemptRequestNonce === 0) return;
    if (attemptsLoading || !examSelectionReady) return;

    const targetLower = requestedAttemptId.toLowerCase();
    const matchedAttempt = displayedHistoryAttempts.find(
      (attempt) => attempt.id.toLowerCase() === targetLower,
    );

    let scrollKey: string | null = null;
    let targetNode: HTMLElement | null = null;
    let scrollBlock: ScrollLogicalPosition = "center";

    if (matchedAttempt) {
      scrollKey = `${attemptRequestNonce}:${matchedAttempt.id}`;
      targetNode = attemptCardRefs.current.get(matchedAttempt.id) ?? null;
    } else if (requestedAttemptNotFound) {
      scrollKey = `${attemptRequestNonce}:not-found`;
      targetNode = historySectionRef.current;
      scrollBlock = "start";
    }

    if (!scrollKey || !targetNode || handledScrollKeyRef.current === scrollKey) {
      return;
    }

    handledScrollKeyRef.current = scrollKey;
    const frameId = window.requestAnimationFrame(() => {
      const prefersReducedMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      targetNode.scrollIntoView({
        behavior: prefersReducedMotion ? "auto" : "smooth",
        block: scrollBlock,
      });
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [
    attemptRequestNonce,
    attemptsLoading,
    displayedHistoryAttempts,
    examSelectionReady,
    requestedAttemptId,
    requestedAttemptNotFound,
  ]);

  const clearAttemptHighlight = useCallback(() => {
    setRequestedAttemptId(null);
    setServerHighlightedAttempt(null);
    setNotFoundAttemptId(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("attemptId")) {
        url.searchParams.delete("attemptId");
        const nextUrl = `${url.pathname}${url.search}${url.hash}`;
        window.history.replaceState(window.history.state, "", nextUrl);
      }
    }
  }, []);

  if (loading) {
    return <DashboardInstantShell />;
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070b14] dark:text-white">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-10">

        {/* ========================================================= */}
        {/* HERO */}
        {/* ========================================================= */}

        <section className="relative overflow-hidden rounded-[30px] border border-slate-200 bg-white shadow-[0_15px_50px_rgba(15,23,42,0.06)] dark:border-white/[0.07] dark:bg-[#0c1220] dark:shadow-[0_20px_70px_rgba(0,0,0,0.25)]">

          {/* Decorative glow */}
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-blue-500/10 blur-3xl dark:bg-blue-500/15" />
          <div className="pointer-events-none absolute -bottom-32 left-1/3 h-64 w-64 rounded-full bg-indigo-500/10 blur-3xl dark:bg-indigo-500/10" />

          <div className="relative p-6 sm:p-8 lg:p-10">
            <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-bold text-blue-700 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                    STUDENT DASHBOARD
                  </div>
                  {premiumContext?.status === "active" && (
                    <Link
                      href="/subscription"
                      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/20"
                    >
                      <span aria-hidden="true">✓</span>
                      Premium Active
                    </Link>
                  )}
                  {premiumContext?.status === "inactive" && (
                    <Link
                      href="/subscription"
                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 transition hover:bg-amber-100 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200 dark:hover:bg-amber-400/20"
                    >
                      <span aria-hidden="true">✦</span>
                      Upgrade to Premium
                    </Link>
                  )}
                </div>

                <h1 className="mt-5 text-3xl font-black tracking-tight text-slate-950 dark:text-white sm:text-4xl lg:text-[46px] lg:leading-[1.08]">
                  Welcome back,{" "}
                  <span className="text-blue-600 dark:text-blue-400">
                    {userName}
                  </span>
                </h1>

                <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-500 dark:text-slate-400 sm:text-base">
                  Keep pushing. Review your performance, identify weak
                  areas, and improve with every mock test.
                </p>

                <p className="mt-3 min-h-4 max-w-full truncate text-xs font-medium text-slate-400 dark:text-slate-500">
                  {userEmail || "\u00A0"}
                </p>
              </div>

              <div className="shrink-0">
                <button
                  onClick={() => router.push("/exams")}
                  className="group flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-6 py-3.5 text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition duration-200 hover:-translate-y-0.5 hover:bg-blue-700 hover:shadow-xl hover:shadow-blue-600/25 active:translate-y-0 sm:w-auto"
                >
                  Explore Tests
                  <span className="transition-transform duration-200 group-hover:translate-x-1">
                    →
                  </span>
                </button>
              </div>

            </div>
          </div>
        </section>

        <UpgradeToPremiumCard
          upgradeOption={visibleUpgradeOption}
          variant="dashboard"
        />

        <PlayTogetherPromoCard variant="dashboard" />

        <DashboardExamSwitcher
          selectedExamId={selectedDashboardExamId}
          statsByExamId={statsByExamId}
          onSelectedExamIdChange={setSelectedDashboardExamId}
          onExamContextChange={onExamContextChange}
        />

        {/* ========================================================= */}
        {/* PERFORMANCE */}
        {/* ========================================================= */}

        <section className="mt-10">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
                {selectedDashboardExamId === "all"
                  ? selectedExamIds.length > 0
                    ? "Overall progress"
                    : "Your progress"
                  : analyticsExamName ?? "Exam progress"}
              </p>

              <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-950 dark:text-white">
                {selectedDashboardExamId === "all"
                  ? "Performance Overview"
                  : `${analyticsExamName ?? "Exam"} Overview`}
              </h2>

              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {selectedDashboardExamId === "all"
                  ? selectedExamIds.length > 0
                    ? "Combined statistics across your selected exams"
                    : "A quick look at your preparation"
                  : `Preparation statistics for ${analyticsExamName ?? "this exam"}`}
              </p>
            </div>
          </div>

          <div className="motion-stagger-grid mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">

            {/* Tests */}
            <div className="group relative min-h-[154px] overflow-hidden rounded-[24px] border border-slate-200 bg-white p-6 shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-blue-500/5 dark:border-white/[0.07] dark:bg-[#0c1220]">
              <div className="absolute right-0 top-0 h-24 w-24 rounded-full bg-blue-500/5 blur-2xl transition group-hover:bg-blue-500/10" />

              <div className="relative flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                    Tests Attempted
                  </p>

                  <p className="mt-3 min-h-10 text-4xl font-black tracking-tight text-slate-950 dark:text-white">
                    {examSelectionReady ? totalAttempts : "—"}
                  </p>
                </div>

                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/40 dark:text-blue-400">
                  <svg
                    className="h-6 w-6"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <path d="M8 6h13M8 12h13M8 18h13" />
                    <path d="M3 6h.01M3 12h.01M3 18h.01" />
                  </svg>
                </div>
              </div>

              <p className="relative mt-5 text-xs font-medium text-slate-400 dark:text-slate-500">
                Completed mock tests
              </p>
            </div>

            {/* Average Score */}
            <div className="group relative min-h-[154px] overflow-hidden rounded-[24px] border border-slate-200 bg-white p-6 shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-emerald-500/5 dark:border-white/[0.07] dark:bg-[#0c1220]">
              <div className="absolute right-0 top-0 h-24 w-24 rounded-full bg-emerald-500/5 blur-2xl transition group-hover:bg-emerald-500/10" />

              <div className="relative flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                    Average Score
                  </p>

                  <p className="mt-3 min-h-10 text-4xl font-black tracking-tight text-slate-950 dark:text-white">
                    {examSelectionReady ? averageScore ?? "—" : "—"}
                  </p>
                </div>

                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400">
                  <svg
                    className="h-6 w-6"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <path d="M3 17l6-6 4 4 8-9" />
                    <path d="M15 6h6v6" />
                  </svg>
                </div>
              </div>

              <p className="relative mt-5 text-xs font-medium text-slate-400 dark:text-slate-500">
                Across all attempts
              </p>
            </div>

            {/* Accuracy */}
            <div className="group relative min-h-[154px] overflow-hidden rounded-[24px] border border-slate-200 bg-white p-6 shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-violet-500/5 dark:border-white/[0.07] dark:bg-[#0c1220]">
              <div className="absolute right-0 top-0 h-24 w-24 rounded-full bg-violet-500/5 blur-2xl transition group-hover:bg-violet-500/10" />

              <div className="relative flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                    Average Accuracy
                  </p>

                  <p className="mt-3 min-h-10 text-4xl font-black tracking-tight text-slate-950 dark:text-white">
                    {!examSelectionReady || averageAccuracy === null
                      ? "—"
                      : `${averageAccuracy}%`}
                  </p>
                </div>

                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-50 text-violet-600 dark:bg-violet-950/40 dark:text-violet-400">
                  <svg
                    className="h-6 w-6"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <circle cx="12" cy="12" r="8" />
                    <path d="M12 8v4l2.5 2" />
                  </svg>
                </div>
              </div>

              <p className="relative mt-5 text-xs font-medium text-slate-400 dark:text-slate-500">
                Overall performance
              </p>
            </div>

            {/* Best */}
            <div className="group relative min-h-[154px] overflow-hidden rounded-[24px] border border-slate-200 bg-white p-6 shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-amber-500/5 dark:border-white/[0.07] dark:bg-[#0c1220]">
              <div className="absolute right-0 top-0 h-24 w-24 rounded-full bg-amber-500/5 blur-2xl transition group-hover:bg-amber-500/10" />

              <div className="relative flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                    Best Score
                  </p>

                  <p className="mt-3 min-h-10 text-4xl font-black tracking-tight text-slate-950 dark:text-white">
                    {examSelectionReady ? bestScore ?? "—" : "—"}
                  </p>
                </div>

                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400">
                  <svg
                    className="h-6 w-6"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <path d="M8 21h8" />
                    <path d="M12 17v4" />
                    <path d="M7 4h10v5a5 5 0 01-10 0V4z" />
                    <path d="M7 7H4a3 3 0 003 3M17 7h3a3 3 0 01-3 3" />
                  </svg>
                </div>
              </div>

              <p className="relative mt-5 text-xs font-medium text-slate-400 dark:text-slate-500">
                Your highest score
              </p>
            </div>

            {/* Study time */}
            <div className="group relative min-h-[154px] overflow-hidden rounded-[24px] border border-slate-200 bg-white p-6 shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-cyan-500/5 dark:border-white/[0.07] dark:bg-[#0c1220]">
              <div className="absolute right-0 top-0 h-24 w-24 rounded-full bg-cyan-500/5 blur-2xl transition group-hover:bg-cyan-500/10" />
              <div className="relative flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                    Study Time
                  </p>
                  <p className="mt-3 min-h-10 text-3xl font-black tracking-tight text-slate-950 dark:text-white">
                    {examSelectionReady ? formatDuration(studyTimeSeconds) : "—"}
                  </p>
                </div>
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-50 text-cyan-600 dark:bg-cyan-950/40 dark:text-cyan-400">
                  <svg
                    className="h-6 w-6"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7v5l3 2" />
                  </svg>
                </div>
              </div>
              <p className="relative mt-5 text-xs font-medium text-slate-400 dark:text-slate-500">
                Recorded time for completed tests
              </p>
            </div>
          </div>
        </section>

        <DashboardAnalytics
          examIds={analyticsExamIds}
          examName={analyticsExamName}
          filterReady={examSelectionReady}
        />

        {/* ========================================================= */}
        {/* RECENT ATTEMPT */}
        {/* ========================================================= */}

        <section className="mt-10">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
              Latest activity
            </p>

            <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-950 dark:text-white">
              Recent Attempt
            </h2>

            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {selectedDashboardExamId === "all"
                ? selectedExamIds.length > 0
                  ? "Recent activity across your selected exams"
                  : "Your latest mock test performance"
                : `Recent ${analyticsExamName ?? "exam"} activity`}
            </p>
          </div>

          {recoveryNotice && (
            <p
              role="status"
              className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200"
            >
              {recoveryNotice}
            </p>
          )}

          {inProgressAttempts.length > 0 && (
            <div className="mt-4 space-y-2.5">
              {inProgressAttempts.map((activeAttempt) => (
                <div
                  key={activeAttempt.id}
                  className="flex flex-col gap-3 rounded-2xl border border-blue-200 bg-blue-50/80 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-blue-900/40 dark:bg-blue-950/20"
                >
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-700 dark:text-blue-300">
                      {activeAttempt.isPublished === false
                        ? "In-progress test (currently unavailable)"
                        : "In-progress test available"}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                      {activeAttempt.testName}
                    </p>
                  </div>
                  {activeAttempt.examSlug && activeAttempt.isPublished !== false && (
                    <button
                      type="button"
                      onClick={() =>
                        router.push(
                          `/test/${activeAttempt.examSlug}/${activeAttempt.mockId}`,
                        )
                      }
                      className="shrink-0 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-blue-700"
                    >
                      Resume test →
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {attemptsLoading || !examSelectionReady ? (
            <div
              role="status"
              className="mt-5 min-h-[156px] rounded-[26px] border border-slate-200 bg-white p-6 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220]"
            >
              <div className="h-5 w-48 rounded bg-slate-100 dark:bg-white/[0.06]" />
              <div className="mt-4 h-4 w-72 max-w-full rounded bg-slate-100/80 dark:bg-white/[0.04]" />
              <span className="sr-only">Loading your latest attempt</span>
            </div>
          ) : attemptsError ? (
            <div className="mt-5 rounded-[26px] border border-red-200 bg-red-50 p-8 text-center dark:border-red-900/40 dark:bg-red-950/20">
              <p className="font-semibold text-red-600 dark:text-red-400">
                {attemptsError}
              </p>
              <button
                type="button"
                onClick={() => setAttemptsRetryCount((count) => count + 1)}
                className="mt-4 rounded-xl border border-red-300 bg-white px-4 py-2 text-xs font-bold text-red-700 transition hover:bg-red-50 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200"
              >
                Retry loading attempts
              </button>
            </div>
          ) : !latestAttempt ? (
            <div className="mt-5 rounded-[26px] border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-[#0c1220]">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/30 dark:text-blue-400">
                <UiIcon name="file-text" className="h-7 w-7" />
              </div>

              <h3 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
                No mock test attempted yet
              </h3>

              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500 dark:text-slate-400">
                {selectedDashboardExamId === "all"
                  ? "Start a mock test and your performance will appear here."
                  : `No completed attempts for ${analyticsExamName ?? "this exam"} yet. Your other exam history is still available in All Exams.`}
              </p>

              <button
                onClick={() => router.push("/exams")}
                className="mt-6 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-blue-700 active:scale-[0.98]"
              >
                Explore Tests →
              </button>
            </div>
          ) : (
            <div className="relative mt-5 overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220]">

              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-blue-600 via-indigo-500 to-violet-500" />

              <div className="p-6 sm:p-7 lg:p-8">
                <div className="flex flex-col gap-7 lg:flex-row lg:items-center lg:justify-between">

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400">
                        COMPLETED
                      </span>

                      <span className="text-xs font-medium text-slate-400 dark:text-slate-500">
                        {latestAttempt.date}
                      </span>
                    </div>

                    <h3 className="mt-3 text-2xl font-black tracking-tight text-slate-950 dark:text-white sm:text-3xl">
                      {latestAttempt.testName}
                    </h3>

                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      {getDistinctDisplayMetadata([
                        latestAttempt.stage,
                        latestAttempt.paper,
                        latestAttempt.session,
                      ]).join(" · ") || "Latest mock test attempt"}
                    </p>
                  </div>

                  {latestAttempt.examSlug && (
                    <button
                      onClick={() =>
                        router.push(
                          `/test/${latestAttempt.examSlug}/${latestAttempt.mockId}/result${latestAttempt.submissionKey ? `?submissionKey=${encodeURIComponent(latestAttempt.submissionKey)}` : ""}`,
                        )
                      }
                      className="group flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-800 dark:hover:bg-blue-950/30 dark:hover:text-blue-400"
                    >
                      View Result
                      <span className="transition-transform group-hover:translate-x-1">
                        →
                      </span>
                    </button>
                  )}
                </div>

                <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">

                  <div className="rounded-2xl bg-slate-50 p-5 dark:bg-slate-900/70">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Score
                    </p>

                    <p className="mt-2 text-3xl font-black text-slate-950 dark:text-white">
                      {latestAttempt.score ?? "—"}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-blue-50 p-5 dark:bg-blue-950/20">
                    <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                      Accuracy
                    </p>

                    <p className="mt-2 text-3xl font-black text-blue-700 dark:text-blue-400">
                      {latestAttempt.accuracy === null
                        ? "—"
                        : `${latestAttempt.accuracy}%`}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-emerald-50 p-5 dark:bg-emerald-950/20">
                    <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      Correct
                    </p>

                    <p className="mt-2 text-3xl font-black text-emerald-700 dark:text-emerald-400">
                      {latestAttempt.correct}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-red-50 p-5 dark:bg-red-950/20">
                    <p className="text-xs font-semibold text-red-600 dark:text-red-400">
                      Wrong
                    </p>

                    <p className="mt-2 text-3xl font-black text-red-700 dark:text-red-400">
                      {latestAttempt.wrong}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-slate-50 p-5 dark:bg-slate-900/70">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Unanswered
                    </p>
                    <p className="mt-2 text-3xl font-black text-slate-950 dark:text-white">
                      {latestAttempt.unanswered}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-indigo-50 p-5 dark:bg-indigo-950/20">
                    <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                      Time Taken
                    </p>
                    <p className="mt-2 text-2xl font-black text-indigo-700 dark:text-indigo-400">
                      {formatDuration(latestAttempt.timeTakenSeconds)}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* ========================================================= */}
        {/* ATTEMPT HISTORY */}
        {/* ========================================================= */}

        <section ref={historySectionRef} id="recent-results" className="mt-10 scroll-mt-24 pb-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
                History
              </p>

              <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-950 dark:text-white">
                Attempt History
              </h2>

              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Review your previous mock test attempts
              </p>
            </div>

            <span className="w-fit rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-500 dark:border-white/[0.07] dark:bg-[#0c1220] dark:text-slate-400">
              {attemptsPagination.total === 0
                ? "No attempts"
                : dashboardAttempts.length < attemptsPagination.total
                  ? `Showing ${dashboardAttempts.length} of ${attemptsPagination.total} attempts`
                  : `${attemptsPagination.total} ${
                      attemptsPagination.total === 1 ? "attempt" : "attempts"
                    }`}
            </span>
          </div>

          <div className="mt-5 space-y-4">
            {requestedAttemptId && !attemptsLoading && requestedAttemptNotFound && (
              <div
                role="status"
                className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-200"
              >
                <p>
                  The test result linked from this notification could not be found in your completed attempts.
                </p>
                <button
                  type="button"
                  onClick={clearAttemptHighlight}
                  className="w-fit shrink-0 rounded-lg border border-amber-300 bg-white/80 px-3 py-1 text-xs font-bold text-amber-900 transition hover:bg-white dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-200 dark:hover:bg-amber-900/50"
                >
                  Dismiss
                </button>
              </div>
            )}
            {attemptsLoading || !examSelectionReady ? (
              <div
                role="status"
                className="min-h-[156px] rounded-[26px] border border-slate-200 bg-white p-6 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220]"
              >
                <div className="h-5 w-52 rounded bg-slate-100 dark:bg-white/[0.06]" />
                <div className="mt-4 h-4 w-80 max-w-full rounded bg-slate-100/80 dark:bg-white/[0.04]" />
                <span className="sr-only">Loading your attempt history</span>
              </div>
            ) : attemptsError ? (
              <div className="rounded-[26px] border border-red-200 bg-red-50 p-10 text-center dark:border-red-900/40 dark:bg-red-950/20">
                <p className="text-sm font-semibold text-red-600 dark:text-red-400">
                  {attemptsError}
                </p>
              </div>
            ) : displayedHistoryAttempts.length === 0 ? (
              <div className="rounded-[26px] border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-[#0c1220]">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/30 dark:text-blue-400">
                  <UiIcon name="bar-chart" className="h-7 w-7" />
                </div>

                <h3 className="mt-4 text-lg font-bold text-slate-800 dark:text-white">
                  {selectedDashboardExamId === "all"
                    ? "Your attempt history is empty"
                    : `No attempts for ${analyticsExamName ?? "this exam"}`}
                </h3>

                <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                  Complete a mock test to start tracking your progress.
                </p>

                <button
                  onClick={() => router.push("/exams")}
                  className="mt-5 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700 active:scale-[0.98]"
                >
                  Take a Mock Test
                </button>
              </div>
            ) : (
              displayedHistoryAttempts.map((attempt, index) => {
                const isHighlighted =
                  requestedAttemptId !== null &&
                  attempt.id.toLowerCase() === requestedAttemptId.toLowerCase();
                const isLatestAttempt = isPrependedNotificationAttempt
                  ? index === 1
                  : index === 0;

                return (
                <div
                  key={attempt.id}
                  id={`attempt-${attempt.id}`}
                  ref={(node) => {
                    if (node) {
                      attemptCardRefs.current.set(attempt.id, node);
                    } else {
                      attemptCardRefs.current.delete(attempt.id);
                    }
                  }}
                  data-highlighted={isHighlighted ? "true" : undefined}
                  className={`group relative scroll-mt-24 overflow-hidden rounded-[26px] border p-5 shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-xl sm:p-6 ${
                    isHighlighted
                      ? "border-blue-500 bg-blue-50/40 ring-2 ring-blue-500/35 shadow-lg shadow-blue-500/10 dark:border-blue-400 dark:bg-[#0f1a2e] dark:ring-blue-400/35 dark:shadow-blue-950/30"
                      : "border-slate-200 bg-white hover:shadow-slate-900/5 dark:border-white/[0.07] dark:bg-[#0c1220] dark:hover:shadow-black/20"
                  }`}
                >
                  {/* Left accent */}
                  <div
                    className={`absolute bottom-0 left-0 top-0 w-1 transition ${
                      isHighlighted
                        ? "bg-blue-600 dark:bg-blue-400"
                        : "bg-slate-200 group-hover:bg-blue-500 dark:bg-slate-800 dark:group-hover:bg-blue-500"
                    }`}
                  />

                  <div className="pl-2">

                    <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">

                      {/* Name */}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-lg font-black text-slate-950 dark:text-white sm:text-xl">
                            {attempt.testName}
                          </h3>

                          {isHighlighted && (
                            <span className="shrink-0 rounded-full border border-blue-200 bg-blue-100/80 px-2.5 py-1 text-[11px] font-bold text-blue-800 dark:border-blue-400/35 dark:bg-blue-950/60 dark:text-blue-300">
                              Opened from Notification
                            </span>
                          )}

                          {isLatestAttempt && (
                            <span className="shrink-0 rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700 dark:bg-blue-950/30 dark:text-blue-400">
                              LATEST
                            </span>
                          )}
                        </div>

                        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                          {getDistinctDisplayMetadata([
                            attempt.stage,
                            attempt.paper,
                            attempt.session,
                          ]).join(" · ")}
                          {getDistinctDisplayMetadata([
                            attempt.stage,
                            attempt.paper,
                            attempt.session,
                          ]).length > 0
                            ? ` · Attempted on ${attempt.date}`
                            : `Attempted on ${attempt.date}`}
                        </p>
                      </div>

                      {/* Score */}
                      <div className="flex items-center gap-3">
                        <div className="min-w-[105px] rounded-2xl bg-slate-50 px-5 py-3 text-center dark:bg-slate-900/70">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            Score
                          </p>

                          <p className="mt-1 text-xl font-black text-slate-950 dark:text-white">
                            {attempt.score ?? "—"}
                          </p>
                        </div>

                        <div className="min-w-[105px] rounded-2xl bg-blue-50 px-5 py-3 text-center dark:bg-blue-950/20">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-500 dark:text-blue-400">
                            Accuracy
                          </p>

                          <p className="mt-1 text-xl font-black text-blue-700 dark:text-blue-400">
                            {attempt.accuracy === null
                              ? "—"
                              : `${attempt.accuracy}%`}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Bottom stats */}
                    <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">

                      <div className="rounded-2xl bg-emerald-50/80 px-4 py-3 dark:bg-emerald-950/15">
                        <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          Correct
                        </p>

                        <p className="mt-1 text-lg font-black text-emerald-700 dark:text-emerald-400">
                          {attempt.correct}
                        </p>
                      </div>

                      <div className="rounded-2xl bg-red-50/80 px-4 py-3 dark:bg-red-950/15">
                        <p className="text-xs font-semibold text-red-600 dark:text-red-400">
                          Wrong
                        </p>

                        <p className="mt-1 text-lg font-black text-red-700 dark:text-red-400">
                          {attempt.wrong}
                        </p>
                      </div>

                      <div className="rounded-2xl bg-slate-50 px-4 py-3 dark:bg-slate-900/60">
                        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          Unanswered
                        </p>

                        <p className="mt-1 text-lg font-black text-slate-800 dark:text-white">
                          {attempt.unanswered}
                        </p>
                      </div>

                      <div className="rounded-2xl bg-indigo-50 px-4 py-3 dark:bg-indigo-950/20">
                        <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                          Time Taken
                        </p>
                        <p className="mt-1 text-lg font-black text-indigo-700 dark:text-indigo-400">
                          {formatDuration(attempt.timeTakenSeconds)}
                        </p>
                      </div>

                      {attempt.examSlug && (
                        <button
                          onClick={() =>
                            router.push(
                              `/test/${attempt.examSlug}/${attempt.mockId}/result${attempt.submissionKey ? `?submissionKey=${encodeURIComponent(attempt.submissionKey)}` : ""}`,
                            )
                          }
                          className="group/button flex items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 active:scale-[0.98] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-800 dark:hover:bg-blue-950/30 dark:hover:text-blue-400"
                        >
                          View Result
                          <span className="transition-transform group-hover/button:translate-x-1">
                            →
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                );
              })
            )}
            {loadMoreError && (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-center dark:border-red-900/40 dark:bg-red-950/20">
                <p className="text-xs font-semibold text-red-600 dark:text-red-400">
                  {loadMoreError}
                </p>
              </div>
            )}
            {!attemptsLoading && !attemptsError && attemptsPagination.hasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => void loadMoreAttempts()}
                  disabled={loadingMoreAttempts}
                  className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-[#0c1220] dark:text-slate-200 dark:hover:border-blue-800 dark:hover:bg-blue-950/30"
                >
                  {loadingMoreAttempts
                    ? "Loading more attempts..."
                    : `Load more attempts (${Math.max(1, attemptsPagination.total - dashboardAttempts.length)} remaining)`}
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
      <HomeSupportLauncher />
    </main>
  );
}