"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  memo,
  useRef,
  useState,
  useMemo,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { motion } from "framer-motion";
import { spatialSpring } from "@/lib/spatial-motion";
import { useRouter } from "next/navigation";
import { UiIcon } from "@/components/icons/UiIcons";
import { useTheme } from "@/components/ThemeProvider";
import ThemeToggle from "@/components/ThemeToggle";
import DescriptiveResponse from "@/components/DescriptiveResponse";
import PremiumLoadingExperience from "@/components/PremiumLoadingExperience";
import MotionPresence from "@/components/MotionPresence";
import { getDistinctDisplayMetadata } from "@/lib/display-metadata";
import {
  getExamConfiguration,
  getAttemptStoragePrefix,
  getMockTestNumber,
  getTestRuntimeConfig,
  type ExamSlug,
  type TestRuntimeConfig,
} from "@/lib/exams";
import {
  getAnswerVisibilityMode,
  type AnswerVisibilityMode,
} from "@/lib/answer-visibility";
import {
  getSectionTimingIdentity,
} from "@/lib/section-timing";
import {
  isPhonePortraitViewport,
  requestExamPresentation,
  unlockExamOrientation,
} from "@/lib/exam-presentation";
import {
  computeBackoffDelayMs,
  formatNetworkErrorMessage,
  isAbortError,
  NETWORK_RECONNECTED_EVENT,
  resilientFetch,
} from "@/lib/network-resilience";
import useSectionActiveTime from "@/hooks/useSectionActiveTime";

type Question = {
  id: number;
  section: string | null;
  question: string;
  options: string[];
  passage: string | null;
  responseType: "objective" | "descriptive";
};

type ReviewMap = Record<number, boolean>;
type SectionTimerState = {
  activeSection: string;
  remaining: Record<string, number>;
  startedAt: number;
  visited: string[];
};
type StartedAttemptResponse = {
  test?: Record<string, unknown>;
  questions?: Record<string, unknown>[];
  attempt?: {
    id: string;
    submission_key: string;
    started_at: string;
    status?: string;
    submitted_at?: string | null;
    config_snapshot?: unknown;
    answers?: unknown;
    answer_visibility_mode?: unknown;
  };
  finalized?: boolean;
  sectionTimerState?: SectionTimerState;
  serverNow?: string;
  playTogetherRoom?: {
    id: string;
    roomCode: string;
    startedAt: string | null;
    endsAt: string | null;
    status: string;
  };
  error?: string;
};
type RevealedAnswer = {
  correctOption: string;
  explanation: string | null;
};

type CountdownStore = {
  getSnapshot: () => number;
  subscribe: (listener: () => void) => () => void;
  setSnapshot: (value: number) => void;
};

const presentationLifecycles = new Map<string, number>();

function createCountdownStore(): CountdownStore {
  let snapshot = 0;
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setSnapshot(value) {
      if (snapshot === value) return;
      snapshot = value;
      listeners.forEach((listener) => listener());
    },
  };
}

const CountdownText = memo(function CountdownText({
  store,
}: {
  store: CountdownStore;
}) {
  const seconds = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  return (
    <>
      {String(Math.floor(seconds / 60)).padStart(2, "0")}:
      {String(seconds % 60).padStart(2, "0")}
    </>
  );
});

function ExamPresentationControls({
  focusMode,
  zoomLevel,
  colors,
  onToggleFocusMode,
  onZoomOut,
  onZoomIn,
  onResetZoom,
}: {
  focusMode: boolean;
  zoomLevel: number;
  colors: {
    soft: string;
    border: string;
    text: string;
    blueStrong: string;
    muted: string;
  };
  onToggleFocusMode: () => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onResetZoom: () => void;
}) {
  return (
    <div className="exam-presentation-controls" data-exam-presentation-controls>
      <button
        type="button"
        data-exam-focus-toggle
        aria-pressed={focusMode}
        onClick={onToggleFocusMode}
        className="exam-focus-toggle"
        style={{
          minHeight: 40,
          padding: "8px 12px",
          border: `1px solid ${colors.border}`,
          borderRadius: 10,
          background: focusMode ? colors.soft : colors.blueStrong,
          color: focusMode ? colors.text : "#ffffff",
          fontSize: 12,
          fontWeight: 800,
          whiteSpace: "nowrap",
          cursor: "pointer",
        }}
      >
        {focusMode ? "Exit Focus Mode" : "Focus Mode"}
      </button>
      {focusMode && (
        <div
          className="exam-zoom-controls"
          data-exam-zoom-controls
          role="group"
          aria-label="Question zoom"
        >
          <button
            type="button"
            aria-label="Zoom out"
            onClick={onZoomOut}
            disabled={zoomLevel <= 0.8}
          >
            −
          </button>
          <output aria-live="polite">{Math.round(zoomLevel * 100)}%</output>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={onZoomIn}
            disabled={zoomLevel >= 1.5}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Reset zoom"
            onClick={onResetZoom}
          >
            Reset
          </button>
        </div>
      )}
      <span className="sr-only" style={{ color: colors.muted }}>
        Zoom controls change question and answer text size.
      </span>
    </div>
  );
}

type PaletteColors = {
  orangeSoft: string;
  orange: string;
  reviewSoft: string;
  review: string;
  soft: string;
  muted: string;
  border: string;
};

type QuestionPaletteButtonProps = {
  index: number;
  isCurrent: boolean;
  isAnswered: boolean;
  isReview: boolean;
  disabled: boolean;
  colors: PaletteColors;
  onNavigate: (index: number) => void;
};

const QuestionPaletteButton = memo(
  function QuestionPaletteButton({
    index,
    isCurrent,
    isAnswered,
    isReview,
    disabled,
    colors,
    onNavigate,
  }: QuestionPaletteButtonProps) {
    let paletteStyle: CSSProperties;

    if (isCurrent) {
      paletteStyle = styles.paletteCurrent;
    } else if (isAnswered && isReview) {
      paletteStyle = {
        background: colors.orangeSoft,
        color: colors.orange,
        border: "1px solid rgba(249,115,22,0.35)",
      };
    } else if (isReview) {
      paletteStyle = {
        background: colors.reviewSoft,
        color: colors.review,
        border: "1px solid rgba(168,85,247,0.30)",
      };
    } else if (isAnswered) {
      paletteStyle = styles.paletteAnswered;
    } else {
      paletteStyle = {
        background: colors.soft,
        color: colors.muted,
        border: `1px solid ${colors.border}`,
      };
    }

    return (
      <motion.button
        data-exam-palette-button
        onClick={() => onNavigate(index)}
        disabled={disabled}
        whileTap={disabled ? undefined : { scale: 0.97 }}
        transition={spatialSpring}
        style={{
          ...styles.paletteButton,
          ...paletteStyle,
        }}
        title={
          isAnswered && isReview
            ? "Answered + Marked for Review"
            : isReview
              ? "Marked for Review"
              : isAnswered
                ? "Answered"
                : "Unanswered"
        }
      >
        {index + 1}
        {isReview && !isCurrent && <span style={styles.reviewDot} />}
      </motion.button>
    );
  },
  (previous, next) =>
    previous.index === next.index &&
    previous.isCurrent === next.isCurrent &&
    previous.isAnswered === next.isAnswered &&
    previous.isReview === next.isReview &&
    previous.disabled === next.disabled &&
    previous.colors === next.colors &&
    previous.onNavigate === next.onNavigate,
);

function isBackGuardState(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    "__mockTestBackGuard" in value &&
    value.__mockTestBackGuard === true
  );
}

function getOptionIndex(value: string, options: string[]) {
  const exactMatch = options.findIndex(
    (option) => option.trim().toLowerCase() === value.trim().toLowerCase(),
  );
  if (exactMatch !== -1) return exactMatch;

  const normalized = value.trim().toUpperCase().replace(/^OPTION[\s_-]*/, "");
  if (/^[A-Z]$/.test(normalized)) {
    return normalized.charCodeAt(0) - 65;
  }
  if (/^\d+$/.test(normalized)) {
    return Number(normalized) - 1;
  }
  return -1;
}

export default function MockTestPage({
  examSlug,
  mockId,
  selectedBranch = null,
  requestedAnswerVisibilityMode = null,
  playTogetherRoomCode = null,
  attemptApiBasePath = null,
  resultHrefBasePath = null,
  quitHref = null,
  storagePrefixOverride = null,
}: {
  examSlug: ExamSlug;
  mockId: string;
  selectedBranch?: string | null;
  requestedAnswerVisibilityMode?: string | null;
  playTogetherRoomCode?: string | null;
  attemptApiBasePath?: string | null;
  resultHrefBasePath?: string | null;
  quitHref?: string | null;
  storagePrefixOverride?: string | null;
}) {
  const router = useRouter();
  const { resolvedTheme, isDark } = useTheme();
  const darkMode = isDark;
  const pureBlack = resolvedTheme === "pure-black";

  const normalizedPlayTogetherRoomCode =
    typeof playTogetherRoomCode === "string" && playTogetherRoomCode.trim()
      ? playTogetherRoomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "")
      : null;

  const exam = getExamConfiguration(examSlug);
  const baseStoragePrefix =
    storagePrefixOverride ?? getAttemptStoragePrefix(examSlug, mockId);
  const storagePrefix = normalizedPlayTogetherRoomCode
    ? `${baseStoragePrefix}_pt_${normalizedPlayTogetherRoomCode}`
    : baseStoragePrefix;
  const attemptApiUrl =
    attemptApiBasePath ?? `/api/tests/${examSlug}/${mockId}/attempt`;
  const resultBaseUrl =
    resultHrefBasePath ?? `/test/${examSlug}/${mockId}/result`;
  const quitListingPath = quitHref
    ? quitHref
    : normalizedPlayTogetherRoomCode
      ? `/play-together/room/${encodeURIComponent(normalizedPlayTogetherRoomCode)}`
      : examSlug === "ssc-cgl" || examSlug === "ssc-cgl-pre"
        ? "/exams/catalog/ssc/ssc-cgl/general_mock"
        : examSlug === "ssc-cgl-mains"
          ? "/exams/catalog/ssc/ssc-cgl-mains/general_mock"
          : exam.listingPath;
  const serverClockOffsetRef = useRef(0);

  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentQuestion, setCurrentQuestion] = useState(0);
  const [testConfig, setTestConfig] = useState<TestRuntimeConfig>(() =>
    getTestRuntimeConfig({}),
  );
  const displayMetadata = getDistinctDisplayMetadata([
    testConfig.stage,
    testConfig.variantName,
    testConfig.paper,
    testConfig.session,
  ]);
  const [activeSection, setActiveSection] = useState("");
  const sectionTimer = useRef<SectionTimerState | null>(null);
  const sectionSwitchLock = useRef(false);
  const questionNavigationLock = useRef(false);
  const serverSectionTimerState = useRef<SectionTimerState | null>(null);
  const [sectionSwitching, setSectionSwitching] = useState(false);
  const submitTestRef = useRef<(automatic?: boolean) => Promise<void>>(
    async () => {},
  );

  const [selectedAnswers, setSelectedAnswers] = useState<
    Record<number, string>
  >({});
  const [answerVisibilityMode, setAnswerVisibilityMode] =
    useState<AnswerVisibilityMode>("exam");
  const [revealedAnswers, setRevealedAnswers] = useState<
    Record<number, RevealedAnswer>
  >({});
  const revealedAnswersRef = useRef<Record<number, RevealedAnswer>>({});
  const [revealingAnswers, setRevealingAnswers] = useState<
    Record<number, boolean>
  >({});
  const [answerRevealErrors, setAnswerRevealErrors] = useState<
    Record<number, string>
  >({});
  const answerRevealRequests = useRef(new Set<number>());
  const [descriptiveAnswers, setDescriptiveAnswers] = useState<
    Record<string, string>
  >({});
  const [descriptiveSaveState, setDescriptiveSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");

  const [markedForReview, setMarkedForReview] = useState<ReviewMap>({});

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attemptStartedAt, setAttemptStartedAt] = useState<string | null>(null);
  const [activeAttemptId, setActiveAttemptId] = useState<string | null>(null);
  const [activeSubmissionKey, setActiveSubmissionKey] = useState<string | null>(
    null,
  );
  const [mockNumber, setMockNumber] = useState<number | null>(null);

  const [durationSeconds, setDurationSeconds] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [countdownStore] = useState(createCountdownStore);
  const [focusMode, setFocusMode] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [showLandscapeHint, setShowLandscapeHint] = useState(false);
  const orientationLockedRef = useRef(false);
  const fullscreenOwnedRef = useRef(false);

  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [showQuitConfirmation, setShowQuitConfirmation] = useState(false);
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false);
  const [submissionError, setSubmissionError] = useState("");
  const [submissionInProgress, setSubmissionInProgress] = useState(false);
  const [abandonmentError, setAbandonmentError] = useState("");
  const [abandonmentInProgress, setAbandonmentInProgress] = useState(false);
  const [localAnswersLoaded, setLocalAnswersLoaded] = useState(false);
  const submissionInProgressRef = useRef(submissionInProgress);
  const abandonmentInProgressRef = useRef(false);
  const attemptQuitConfirmedRef = useRef(false);
  const timeLeftRef = useRef(timeLeft);
  const publishTimeLeft = useCallback(
    (remainingSeconds: number, renderParent = true) => {
      timeLeftRef.current = remainingSeconds;
      countdownStore.setSnapshot(remainingSeconds);
      if (renderParent) setTimeLeft(remainingSeconds);
    },
    [countdownStore],
  );
  const backGuardInstalled = useRef(false);
  const activeTestUrl = useRef<string | null>(null);
  const pendingHistoryAction = useRef<{ type: "result"; href: string } | null>(
    null,
  );
  const [savedQuestionIds, setSavedQuestionIds] = useState<Set<number>>(
    () => new Set(),
  );
  const savedQuestionStateRequest = useRef<Promise<void> | null>(null);
  const [savedQuestionStateLoading, setSavedQuestionStateLoading] =
    useState(false);
  const [savingQuestion, setSavingQuestion] = useState(false);
  const [savedQuestionError, setSavedQuestionError] = useState("");
  const [sectionNavigationError, setSectionNavigationError] = useState("");

  const submitLock = useRef(false);
  const autoSubmitTriggered = useRef(false);
  const draftSaveRequest = useRef<Promise<void> | null>(null);
  const hasUnsyncedDraftRef = useRef(false);
  const draftRetryAttemptRef = useRef(0);
  const flushDraftSaveRef = useRef<() => void>(() => {});
  const startAttemptRequest = useRef<Promise<{
    ok: boolean;
    data: StartedAttemptResponse;
  }> | null>(null);

  useEffect(() => {
    const orientationKey = `${storagePrefix}_orientation_locked`;
    const fullscreenKey = `${storagePrefix}_fullscreen_owned`;
    orientationLockedRef.current =
      sessionStorage.getItem(orientationKey) === "1";
    fullscreenOwnedRef.current = sessionStorage.getItem(fullscreenKey) === "1";

    const lifecycle = (presentationLifecycles.get(storagePrefix) ?? 0) + 1;
    presentationLifecycles.set(storagePrefix, lifecycle);
    const syncLandscapeHint = () => {
      setShowLandscapeHint(isPhonePortraitViewport());
    };
    const syncFullscreen = () => {
      const active = Boolean(document.fullscreenElement);
      setFocusMode(active);
      if (!active && orientationLockedRef.current) {
        unlockExamOrientation();
        orientationLockedRef.current = false;
        sessionStorage.removeItem(orientationKey);
      }
    };

    syncLandscapeHint();
    syncFullscreen();
    window.addEventListener("resize", syncLandscapeHint);
    window.addEventListener("orientationchange", syncLandscapeHint);
    document.addEventListener("fullscreenchange", syncFullscreen);
    screen.orientation?.addEventListener("change", syncLandscapeHint);

    return () => {
      window.removeEventListener("resize", syncLandscapeHint);
      window.removeEventListener("orientationchange", syncLandscapeHint);
      document.removeEventListener("fullscreenchange", syncFullscreen);
      screen.orientation?.removeEventListener("change", syncLandscapeHint);

      void Promise.resolve().then(() => {
        if (presentationLifecycles.get(storagePrefix) !== lifecycle) return;
        presentationLifecycles.delete(storagePrefix);
        document.body.classList.remove("mocktest-focus-mode");
        if (orientationLockedRef.current) {
          unlockExamOrientation();
          orientationLockedRef.current = false;
        }
        if (fullscreenOwnedRef.current && document.fullscreenElement) {
          void document.exitFullscreen().catch(() => undefined);
        }
        sessionStorage.removeItem(orientationKey);
        sessionStorage.removeItem(fullscreenKey);
      });
    };
  }, [storagePrefix]);

  useEffect(() => {
    document.body.classList.toggle("mocktest-focus-mode", focusMode);
  }, [focusMode]);

  const toggleFocusMode = useCallback(async () => {
    const nextFocusMode = !focusMode;
    setFocusMode(nextFocusMode);

    if (!nextFocusMode) {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          setFocusMode(Boolean(document.fullscreenElement));
        }
      } else if (orientationLockedRef.current) {
        unlockExamOrientation();
        orientationLockedRef.current = false;
        sessionStorage.removeItem(`${storagePrefix}_orientation_locked`);
      }
      return;
    }

    const presentation = await requestExamPresentation(
      document.documentElement,
    );
    if (presentation.fullscreen) {
      fullscreenOwnedRef.current = true;
      sessionStorage.setItem(`${storagePrefix}_fullscreen_owned`, "1");
    }
    if (presentation.orientationLocked) {
      orientationLockedRef.current = true;
      sessionStorage.setItem(`${storagePrefix}_orientation_locked`, "1");
    }
  }, [focusMode, storagePrefix]);

  const currentQuestionData = questions[currentQuestion] ?? null;
  const sectionActiveTime = useSectionActiveTime({
    enabled:
      Boolean(attemptStartedAt && activeAttemptId && activeSubmissionKey) &&
      !loading &&
      timeLeft > 0 &&
      !submissionInProgress &&
      !abandonmentInProgress &&
      !attemptQuitConfirmedRef.current,
    attemptId: activeAttemptId,
    submissionKey: activeSubmissionKey,
    apiUrl: `${attemptApiUrl}/section-timings`,
    storageKey: activeAttemptId
      ? `${storagePrefix}_section_timing_${activeAttemptId}`
      : "",
    section: getSectionTimingIdentity(
      testConfig,
      currentQuestionData?.section ?? null,
    ),
    questionId: currentQuestionData?.id ?? null,
  });
  const pauseAndFlushSectionTiming = sectionActiveTime.pauseAndFlush;

  useEffect(() => {
    submissionInProgressRef.current = submissionInProgress;
  }, [submissionInProgress]);

  useEffect(() => {
    timeLeftRef.current = timeLeft;
  }, [timeLeft]);

  const replaceWithResult = useCallback(
    (resultHref: string) => {
      if (isBackGuardState(window.history.state)) {
        backGuardInstalled.current = true;
        pendingHistoryAction.current = { type: "result", href: resultHref };
        window.history.back();
        return;
      }

      router.replace(resultHref);
    },
    [router],
  );

  useLayoutEffect(() => {
    function hasStoredActiveAttempt() {
      return (
        Boolean(sessionStorage.getItem(`${storagePrefix}_submission_key`)) &&
        !sessionStorage.getItem(`${storagePrefix}_submitted_at`)
      );
    }

    function installBackGuard() {
      if (
        (!attemptStartedAt && !hasStoredActiveAttempt()) ||
        (loading && !hasStoredActiveAttempt())
      ) {
        return;
      }
      if (backGuardInstalled.current) return;

      activeTestUrl.current ??= window.location.href;
      const currentState: unknown = window.history.state;
      if (isBackGuardState(currentState)) {
        backGuardInstalled.current = true;
        return;
      }
      const state =
        currentState !== null &&
        typeof currentState === "object" &&
        !Array.isArray(currentState)
          ? (currentState as Record<string, unknown>)
          : {};

      window.history.pushState(
        { ...state, __mockTestBackGuard: true },
        "",
        activeTestUrl.current,
      );
      backGuardInstalled.current = true;
    }

    function handlePopState(event: PopStateEvent) {
      const pendingAction = pendingHistoryAction.current;
      if (pendingAction) {
        event.stopImmediatePropagation();
        pendingHistoryAction.current = null;
        backGuardInstalled.current = false;
        setShowQuitConfirmation(false);

        router.replace(pendingAction.href);
        return;
      }

      if (!attemptStartedAt && !hasStoredActiveAttempt()) return;

      event.stopImmediatePropagation();
      const poppedState: unknown = event.state;
      if (isBackGuardState(poppedState)) {
        backGuardInstalled.current = true;
        return;
      }

      backGuardInstalled.current = false;
      installBackGuard();
      if (
        !submissionInProgressRef.current &&
        !abandonmentInProgressRef.current
      ) {
        setShowSubmitModal(false);
        setShowQuitConfirmation(true);
      }
    }

    installBackGuard();
    window.addEventListener("popstate", handlePopState, true);
    return () => window.removeEventListener("popstate", handlePopState, true);
  }, [attemptStartedAt, loading, router, storagePrefix]);

  useEffect(() => {
    if (!showQuitConfirmation) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setShowQuitConfirmation(false);
    }

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [showQuitConfirmation]);

  async function saveAndExitCustomPaper() {
    if (
      submissionInProgressRef.current ||
      abandonmentInProgressRef.current
    ) {
      return;
    }

    abandonmentInProgressRef.current = true;
    setAbandonmentInProgress(true);
    setAbandonmentError("");

    try {
      await pauseAndFlushSectionTiming();
      const submissionKey = sessionStorage.getItem(
        `${storagePrefix}_submission_key`,
      );
      if (submissionKey) {
        const answersToSave = testConfig.isDescriptiveTest
          ? descriptiveAnswers
          : Object.fromEntries(
              Object.entries(selectedAnswers).map(([k, v]) => [k, v]),
            );
        await resilientFetch(attemptApiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          timeoutMs: 12_000,
          retry: false,
          body: JSON.stringify({
            action: "save-draft",
            submissionKey,
            answers: answersToSave,
            markedForReview,
          }),
        });
      }

      setShowQuitConfirmation(false);
      attemptQuitConfirmedRef.current = true;
      unlockExamOrientation();
      const currentHistoryState: unknown = window.history.state;
      if (isBackGuardState(currentHistoryState)) {
        const state = { ...currentHistoryState };
        delete state.__mockTestBackGuard;
        window.history.replaceState(state, "", window.location.href);
      }
      setAbandonmentInProgress(false);
      router.push(quitListingPath);
    } catch (error) {
      abandonmentInProgressRef.current = false;
      setAbandonmentInProgress(false);
      setAbandonmentError(
        formatNetworkErrorMessage(
          error,
          "Unable to save and exit right now. Please try again.",
        ),
      );
    }
  }

  async function leaveActiveTest() {
    if (
      submissionInProgressRef.current ||
      abandonmentInProgressRef.current
    ) {
      return;
    }

    abandonmentInProgressRef.current = true;
    setAbandonmentInProgress(true);
    setAbandonmentError("");
    await pauseAndFlushSectionTiming();

    try {
      const submissionKey = sessionStorage.getItem(
        `${storagePrefix}_submission_key`,
      );
      const attemptId = sessionStorage.getItem(
        `${storagePrefix}_attempt_id`,
      );
      if (!submissionKey || !attemptId) {
        throw new Error("The active attempt could not be verified.");
      }

      const response = await resilientFetch(attemptApiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 15_000,
        retry: false,
        body: JSON.stringify({
          action: "abandon",
          submissionKey,
          attemptId,
        }),
      });
      const result = (await response.json()) as {
        error?: string;
        abandoned?: boolean;
        alreadySubmitted?: boolean;
        attempt?: {
          id?: string;
          status?: string;
          submitted_at?: string | null;
          abandoned_at?: string | null;
        };
      };

      if (!response.ok) {
        throw new Error(result.error ?? "Unable to quit this test.");
      }

      if (result.alreadySubmitted) {
        if (
          result.attempt?.status !== "completed" ||
          !result.attempt.submitted_at
        ) {
          throw new Error("The finalized attempt could not be verified.");
        }
        sessionStorage.setItem(
          `${storagePrefix}_submitted_at`,
          result.attempt.submitted_at,
        );
        if (result.attempt.id !== undefined) {
          sessionStorage.setItem(
            `${storagePrefix}_attempt_id`,
            String(result.attempt.id),
          );
        }
        sessionStorage.removeItem(`${storagePrefix}_started_at`);
        setShowQuitConfirmation(false);
        const resultHref = normalizedPlayTogetherRoomCode
          ? `/play-together/room/${encodeURIComponent(normalizedPlayTogetherRoomCode)}?attempt=${encodeURIComponent(submissionKey)}`
          : `${resultBaseUrl}?submissionKey=${encodeURIComponent(submissionKey)}`;
        replaceWithResult(resultHref);
        return;
      }
      if (
        !result.abandoned ||
        result.attempt?.status !== "abandoned" ||
        String(result.attempt.id) !== attemptId
      ) {
        throw new Error("The server did not confirm abandonment of the active attempt.");
      }

      setShowQuitConfirmation(false);
      attemptQuitConfirmedRef.current = true;
      sessionStorage.setItem(`${storagePrefix}_quit_attempt_id`, attemptId);
      [
        "answers",
        "time_taken",
        "submitted_at",
        "started_at",
        "submission_key",
        "attempt_id",
        "attempt_saved",
        "section_state",
        "reviewed",
        "revealed_answers",
      ].forEach((key) =>
        sessionStorage.removeItem(`${storagePrefix}_${key}`),
      );
      setQuestions([]);
      setSelectedAnswers({});
      setDescriptiveAnswers({});
      setMarkedForReview({});
      publishTimeLeft(0);
      setLoading(true);
      setAttemptStartedAt(null);
      setActiveAttemptId(null);
      setActiveSubmissionKey(null);

      const currentHistoryState: unknown = window.history.state;
      if (isBackGuardState(currentHistoryState)) {
        const state = { ...currentHistoryState };
        delete state.__mockTestBackGuard;
        window.history.replaceState(state, "", window.location.href);
      }

      router.push(quitListingPath);
    } catch (error) {
      console.error("Unable to quit test attempt:", error);
      abandonmentInProgressRef.current = false;
      setAbandonmentInProgress(false);
      setAbandonmentError(
        error instanceof Error ? error.message : "Unable to quit this test.",
      );
    }
  }

  function getOptionKey(index: number) {
    const optionKeys = ["option_a", "option_b", "option_c", "option_d"];

    return optionKeys[index] ?? `option_${index + 1}`;
  }

  async function toggleSavedQuestion(questionId: number) {
    const isSaved = savedQuestionIds.has(questionId);
    setSavingQuestion(true);
    setSavedQuestionError("");

    try {
      const response = await resilientFetch("/api/profile/saved-questions", {
        method: isSaved ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 12_000,
        retry: false,
        body: JSON.stringify(
          isSaved ? { savedId: String(questionId) } : { questionId },
        ),
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      const message =
        typeof payload === "object" &&
        payload !== null &&
        "error" in payload &&
        typeof payload.error === "string"
          ? payload.error
          : isSaved
            ? "Unable to remove this saved question."
            : "Unable to save this question.";

      if (!response.ok) throw new Error(message);

      setSavedQuestionIds((current) => {
        const next = new Set(current);
        if (isSaved) next.delete(questionId);
        else next.add(questionId);
        return next;
      });
    } catch (error) {
      console.error("Unable to update question bookmark:", error);
      setSavedQuestionError(
        error instanceof Error
          ? error.message
          : isSaved
            ? "Unable to remove this saved question."
            : "Unable to save this question.",
      );
    } finally {
      setSavingQuestion(false);
    }
  }

  /* =========================
     FETCH QUESTIONS
  ========================= */

  useEffect(() => {
    if (!mockId) return;

    async function fetchQuestions() {
      try {
        if (sessionStorage.getItem(`${storagePrefix}_quit_attempt_id`)) {
          router.replace(quitListingPath);
          return;
        }

        setLoading(true);
        setError("");

        const existingSubmissionKey = sessionStorage.getItem(
          `${storagePrefix}_submission_key`,
        );
        if (!startAttemptRequest.current) {
          startAttemptRequest.current = resilientFetch(
            attemptApiUrl,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              timeoutMs: 20_000,
              retry: {
                maxRetries: 2,
                baseDelayMs: 600,
                maxDelayMs: 3000,
                idempotent: true,
              },
              body: JSON.stringify({
                action: "start",
                submissionKey: existingSubmissionKey,
                selectedBranch,
                answerVisibilityMode:
                  normalizedPlayTogetherRoomCode
                    ? "exam"
                    : requestedAnswerVisibilityMode ?? "exam",
                ...(normalizedPlayTogetherRoomCode
                  ? { playTogetherRoomCode: normalizedPlayTogetherRoomCode }
                  : {}),
              }),
            },
          )
            .then(async (startResponse) => ({
              ok: startResponse.ok,
              data: (await startResponse.json()) as StartedAttemptResponse,
            }))
            .catch((err) => {
              startAttemptRequest.current = null;
              throw err;
            });
        }

        const { ok: startOk, data: startResult } =
          await startAttemptRequest.current;
        if (!startOk) {
          const payload = startResult as StartedAttemptResponse & {
            issues?: unknown[];
          };
          const issueMessages = Array.isArray(payload.issues)
            ? payload.issues.flatMap((issue) => {
                if (
                  issue === null ||
                  typeof issue !== "object" ||
                  Array.isArray(issue)
                ) {
                  return [];
                }
                const message = (issue as Record<string, unknown>).message;
                return typeof message === "string" ? [message] : [];
              })
            : [];
          throw new Error(
            [
              typeof payload.error === "string"
                ? payload.error
                : "Questions fetch nahi ho paaye.",
              ...issueMessages,
            ].join(" "),
          );
        }

        if (
          !startResult.attempt ||
          typeof startResult.attempt.id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            startResult.attempt.id,
          ) ||
          !startResult.attempt.submission_key ||
          !startResult.attempt.started_at
        ) {
          throw new Error(
            startResult.error ?? "Unable to start this test.",
          );
        }
        if (typeof startResult.serverNow === "string") {
          const parsedServerNow = Date.parse(startResult.serverNow);
          if (Number.isFinite(parsedServerNow)) {
            serverClockOffsetRef.current = parsedServerNow - Date.now();
          }
        }
        if (
          startResult.finalized ||
          startResult.attempt.status === "completed"
        ) {
          const submittedAt = startResult.attempt.submitted_at;
          if (!submittedAt) {
            throw new Error("The finalized attempt could not be verified.");
          }
          sessionStorage.setItem(`${storagePrefix}_submitted_at`, submittedAt);
          sessionStorage.setItem(
            `${storagePrefix}_submission_key`,
            startResult.attempt.submission_key,
          );
          sessionStorage.removeItem(`${storagePrefix}_started_at`);
          replaceWithResult(
            normalizedPlayTogetherRoomCode
              ? `/play-together/room/${encodeURIComponent(normalizedPlayTogetherRoomCode)}?attempt=${encodeURIComponent(
                  startResult.attempt.submission_key,
                )}`
              : `${resultBaseUrl}?submissionKey=${encodeURIComponent(
                  startResult.attempt.submission_key,
                )}`,
          );
          return;
        }
        const testData = startResult.test;
        const testQuestions = startResult.questions;
        if (!testData || !Array.isArray(testQuestions)) {
          throw new Error("Questions ka format invalid hai.");
        }

        let displayNumber = getMockTestNumber(
          testData.slug,
          testData.title,
        );
        const responseDisplayNumber = testData.display_number;
        if (
          displayNumber === null &&
          typeof responseDisplayNumber === "number" &&
          Number.isSafeInteger(responseDisplayNumber) &&
          responseDisplayNumber > 0
        ) {
          displayNumber = responseDisplayNumber;
        }

        const testDuration = Number(testData.durationSeconds);
        const scorePerCorrect = Number(testData.scorePerCorrect);
        const negativeMarks = Number(testData.negativeMarks);
        const resolvedConfig = getTestRuntimeConfig(testData);
        const invalidMcqConfiguration =
          !resolvedConfig.isDescriptiveTest &&
          (!Number.isFinite(scorePerCorrect) ||
            !Number.isFinite(negativeMarks) ||
            (resolvedConfig.timingMode === "sectional" &&
              (resolvedConfig.sections.length === 0 ||
                resolvedConfig.sections.some(
                  (section) =>
                    section.durationSeconds === null ||
                    section.durationSeconds <= 0,
                ))));

        if (
          !Number.isFinite(testDuration) ||
          testDuration <= 0 ||
          invalidMcqConfiguration
        ) {
          throw new Error("Test settings are not configured.");
        }

        setDurationSeconds(testDuration);
        publishTimeLeft(testDuration);
        setMockNumber(displayNumber);
        setTestConfig(resolvedConfig);
        const loadedQuestions: Question[] = testQuestions.map(
          (q: Record<string, unknown>) => ({
            id: Number(q.id),
            section: typeof q.section === "string" ? q.section : null,
            responseType:
              resolvedConfig.sections.find(
                (section) => section.name === q.section,
              )?.responseType ?? "objective",
            question: String(q.question_text ?? ""),
            options: Array.isArray(q.options)
              ? q.options.filter(
                  (option): option is string =>
                    typeof option === "string" && option.length > 0,
                )
              : [q.option_a, q.option_b, q.option_c, q.option_d].filter(
                  (option): option is string =>
                    typeof option === "string" && option.length > 0,
                ),
            passage: typeof q.passage === "string" ? q.passage : null,
          }),
        );
        setQuestions(loadedQuestions);
        setSavedQuestionIds(new Set());
        if (
          loadedQuestions.length > 0 &&
          !savedQuestionStateRequest.current
        ) {
          setSavedQuestionStateLoading(true);
          const questionIds = loadedQuestions.map(({ id }) => id).join(",");
          savedQuestionStateRequest.current = resilientFetch(
            `/api/profile/saved-questions?questionIds=${encodeURIComponent(questionIds)}`,
            {
              cache: "no-store",
              timeoutMs: 12_000,
              retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2000 },
            },
          )
            .then(async (savedResponse) => {
              let payload: unknown;
              try {
                payload = await savedResponse.json();
              } catch {
                payload = null;
              }
              if (!savedResponse.ok) {
                const message =
                  typeof payload === "object" &&
                  payload !== null &&
                  "error" in payload &&
                  typeof payload.error === "string"
                    ? payload.error
                    : "Unable to load saved question state.";
                throw new Error(message);
              }
              if (
                typeof payload !== "object" ||
                payload === null ||
                !("questionIds" in payload) ||
                !Array.isArray(payload.questionIds)
              ) {
                throw new Error("Unable to load saved question state.");
              }
              setSavedQuestionIds(
                new Set(
                  payload.questionIds.filter(
                    (id): id is number => Number.isSafeInteger(id) && id > 0,
                  ),
                ),
              );
            })
            .catch((savedError: unknown) => {
              console.error("Unable to load saved question state:", savedError);
              setSavedQuestionError(
                savedError instanceof Error
                  ? savedError.message
                  : "Unable to load saved question state.",
              );
            })
            .finally(() => setSavedQuestionStateLoading(false));
        }

        if (
          !startOk ||
          startResult.attempt?.id === undefined ||
          !startResult.attempt?.submission_key ||
          !startResult.attempt?.started_at
        ) {
          throw new Error(startResult.error ?? "Unable to start this test.");
        }

        sessionStorage.setItem(
          `${storagePrefix}_submission_key`,
          String(startResult.attempt.submission_key),
        );
        sessionStorage.setItem(
          `${storagePrefix}_started_at`,
          String(startResult.attempt.started_at),
        );
        sessionStorage.setItem(
          `${storagePrefix}_attempt_id`,
          String(startResult.attempt.id),
        );
        setActiveAttemptId(String(startResult.attempt.id));
        setActiveSubmissionKey(String(startResult.attempt.submission_key));
        const startedAnswerVisibilityMode = getAnswerVisibilityMode(
          startResult.attempt.answer_visibility_mode,
        );
        setAnswerVisibilityMode(startedAnswerVisibilityMode);
        const storedReveals = sessionStorage.getItem(
          `${storagePrefix}_revealed_answers`,
        );
        if (storedReveals) {
          try {
            const parsed: unknown = JSON.parse(storedReveals);
            if (
              parsed !== null &&
              typeof parsed === "object" &&
              !Array.isArray(parsed) &&
              "attemptId" in parsed &&
              String(parsed.attemptId) === String(startResult.attempt.id) &&
              "answers" in parsed &&
              parsed.answers !== null &&
              typeof parsed.answers === "object" &&
              !Array.isArray(parsed.answers)
            ) {
              const restoredAnswers = Object.fromEntries(
                Object.entries(parsed.answers).flatMap(([questionId, value]) => {
                  if (
                    !/^\d+$/.test(questionId) ||
                    value === null ||
                    typeof value !== "object" ||
                    Array.isArray(value) ||
                    !("correctOption" in value) ||
                    typeof value.correctOption !== "string"
                  ) {
                    return [];
                  }
                  const explanation =
                    "explanation" in value &&
                    typeof value.explanation === "string"
                      ? value.explanation
                      : null;
                  return [
                    [
                      Number(questionId),
                      { correctOption: value.correctOption, explanation },
                    ],
                  ];
                }),
              ) as Record<number, RevealedAnswer>;
              setRevealedAnswers(restoredAnswers);
              revealedAnswersRef.current = restoredAnswers;
            }
          } catch (restoreError) {
            console.error("Unable to restore revealed answers:", restoreError);
            sessionStorage.removeItem(`${storagePrefix}_revealed_answers`);
          }
        }
        const savedSnapshot =
          startResult.attempt.config_snapshot &&
          typeof startResult.attempt.config_snapshot === "object" &&
          !Array.isArray(startResult.attempt.config_snapshot)
            ? (startResult.attempt.config_snapshot as Record<string, unknown>)
            : null;
        const savedReviewState = savedSnapshot?.marked_for_review;
        if (
          savedReviewState !== null &&
          typeof savedReviewState === "object" &&
          !Array.isArray(savedReviewState)
        ) {
          setMarkedForReview((current) => ({
            ...Object.fromEntries(
              Object.entries(savedReviewState as Record<string, unknown>)
                .filter(([, val]) => val === true)
                .map(([k]) => [Number(k), true]),
            ),
            ...current,
          }));
        }
        const attemptConfig = savedSnapshot
          ? getTestRuntimeConfig(savedSnapshot)
          : resolvedConfig;
        if (attemptConfig.timingMode === "sectional") {
          const rawTimerState = savedSnapshot?.sectionTimerState;
          if (
            !rawTimerState ||
            typeof rawTimerState !== "object" ||
            Array.isArray(rawTimerState)
          ) {
            throw new Error("The server section timer could not be restored.");
          }
          const timerState = rawTimerState as SectionTimerState;
          const validTimerState =
            typeof timerState.activeSection === "string" &&
            typeof timerState.startedAt === "number" &&
            Number.isFinite(timerState.startedAt) &&
            timerState.remaining !== null &&
            typeof timerState.remaining === "object" &&
            attemptConfig.sections.some(
              (section) => section.name === timerState.activeSection,
            ) &&
            attemptConfig.sections.every(
              (section) =>
                typeof timerState.remaining[section.name] === "number" &&
                Number.isFinite(timerState.remaining[section.name]) &&
                timerState.remaining[section.name] >= 0 &&
                section.durationSeconds !== null &&
                timerState.remaining[section.name] <= section.durationSeconds,
            ) &&
            Array.isArray(timerState.visited);
          if (!validTimerState) {
            throw new Error("The server section timer state is invalid.");
          }
          serverSectionTimerState.current = timerState;
        }
        setTestConfig(attemptConfig);
        setDurationSeconds(attemptConfig.durationSeconds ?? testDuration);
        publishTimeLeft(attemptConfig.durationSeconds ?? testDuration);
        setAttemptStartedAt(String(startResult.attempt.started_at));
        const savedAnswers = startResult.attempt.answers;
        if (
          savedAnswers !== null &&
          typeof savedAnswers === "object" &&
          !Array.isArray(savedAnswers)
        ) {
          const answers = savedAnswers as Record<string, unknown>;
          const textAnswers = Object.fromEntries(
            Object.entries(answers).filter(
              (entry): entry is [string, string] =>
                typeof entry[1] === "string",
            ),
          );
          setDescriptiveAnswers((current) => ({
            ...textAnswers,
            ...current,
          }));
          setSelectedAnswers((current) => ({
            ...Object.fromEntries(
              Object.entries(textAnswers)
                .filter(([key]) => /^\d+$/.test(key))
                .map(([key, answer]) => [Number(key), answer]),
            ),
            ...current,
          }));
        }
      } catch (err) {
        console.error("Question fetch error:", err);

        setError(
          err instanceof Error
            ? err.message
            : "Questions load karne mein problem aa gayi.",
        );
      } finally {
        setLoading(false);
      }
    }

    fetchQuestions();
  }, [
    examSlug,
    mockId,
    quitListingPath,
    replaceWithResult,
    router,
    attemptApiUrl,
    resultBaseUrl,
    requestedAnswerVisibilityMode,
    normalizedPlayTogetherRoomCode,
    selectedBranch,
    storagePrefix,
    publishTimeLeft,
  ]);

  useEffect(() => {
    if (!localAnswersLoaded || attemptQuitConfirmedRef.current) return;

    const answersToSave = testConfig.isDescriptiveTest
      ? descriptiveAnswers
      : {
          ...Object.fromEntries(
            Object.entries(selectedAnswers).map(([key, value]) => [key, value]),
          ),
          ...descriptiveAnswers,
        };
    sessionStorage.setItem(
      `${storagePrefix}_answers`,
      JSON.stringify(answersToSave),
    );

    if (
      !attemptStartedAt ||
      loading ||
      timeLeftRef.current === 0 ||
      submissionInProgressRef.current
    ) {
      return;
    }

    let retryTimer: number | null = null;
    let active = true;

    const executeDraftSave = () => {
      if (!active || timeLeftRef.current === 0 || submissionInProgressRef.current) {
        return;
      }
      const previousRequest = draftSaveRequest.current;
      const request = (async () => {
        if (previousRequest) {
          await previousRequest.catch(() => undefined);
        }
        if (!active || timeLeftRef.current === 0 || submissionInProgressRef.current) {
          return;
        }
        setDescriptiveSaveState("saving");
        try {
          const submissionKey = sessionStorage.getItem(
            `${storagePrefix}_submission_key`,
          );
          if (!submissionKey) {
            throw new Error(
              "The server-started attempt could not be verified.",
            );
          }
          const response = await resilientFetch(
            attemptApiUrl,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              timeoutMs: 15_000,
              retry: {
                maxRetries: 1,
                baseDelayMs: 600,
                maxDelayMs: 2500,
                idempotent: true,
              },
              body: JSON.stringify({
                action: "save-draft",
                submissionKey,
                answers: answersToSave,
                ...(attemptApiBasePath ? { markedForReview } : {}),
              }),
            },
          );
          const result = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          if (!response.ok) {
            throw new Error(result.error ?? "Unable to save your response.");
          }
          hasUnsyncedDraftRef.current = false;
          draftRetryAttemptRef.current = 0;
          setDescriptiveSaveState("saved");
        } catch (saveError) {
          if (!active || isAbortError(saveError)) return;
          if (timeLeftRef.current > 0) {
            console.error("Test answer autosave failed:", saveError);
            hasUnsyncedDraftRef.current = true;
            setDescriptiveSaveState("error");
            const retryDelay = computeBackoffDelayMs(
              draftRetryAttemptRef.current,
              2500,
              25_000,
            );
            draftRetryAttemptRef.current += 1;
            if (typeof navigator === "undefined" || navigator.onLine) {
              if (retryTimer !== null) window.clearTimeout(retryTimer);
              retryTimer = window.setTimeout(executeDraftSave, retryDelay);
            }
          }
        }
      })();
      draftSaveRequest.current = request;
      void request.finally(() => {
        if (draftSaveRequest.current === request) {
          draftSaveRequest.current = null;
        }
      });
    };

    hasUnsyncedDraftRef.current = true;
    flushDraftSaveRef.current = executeDraftSave;
    const timer = window.setTimeout(executeDraftSave, 450);

    return () => {
      active = false;
      window.clearTimeout(timer);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [
    attemptStartedAt,
    attemptApiUrl,
    attemptApiBasePath,
    descriptiveAnswers,
    examSlug,
    loading,
    markedForReview,
    mockId,
    storagePrefix,
    testConfig.isDescriptiveTest,
    selectedAnswers,
    localAnswersLoaded,
  ]);

  useEffect(() => {
    const handleOnlineDraftFlush = () => {
      if (
        hasUnsyncedDraftRef.current &&
        attemptStartedAt &&
        !loading &&
        timeLeftRef.current > 0 &&
        !submissionInProgressRef.current
      ) {
        draftRetryAttemptRef.current = 0;
        flushDraftSaveRef.current();
      }
    };
    window.addEventListener("online", handleOnlineDraftFlush);
    window.addEventListener(NETWORK_RECONNECTED_EVENT, handleOnlineDraftFlush);
    return () => {
      window.removeEventListener("online", handleOnlineDraftFlush);
      window.removeEventListener(
        NETWORK_RECONNECTED_EVENT,
        handleOnlineDraftFlush,
      );
    };
  }, [attemptStartedAt, loading]);

  /* =========================
     LOAD SAVED ANSWERS
  ========================= */

  useEffect(() => {
    async function loadSavedAnswers() {
      const savedAnswers = sessionStorage.getItem(`${storagePrefix}_answers`);
      await Promise.resolve();

      if (savedAnswers) {
        try {
          const parsedAnswers = JSON.parse(savedAnswers);
          if (
            parsedAnswers &&
            typeof parsedAnswers === "object" &&
            !Array.isArray(parsedAnswers)
          ) {
            const answers = parsedAnswers as Record<string, unknown>;
            const stringAnswers = Object.fromEntries(
              Object.entries(answers).filter(
                (entry): entry is [string, string] =>
                  typeof entry[1] === "string",
              ),
            );
            setSelectedAnswers(
              Object.fromEntries(
                Object.entries(stringAnswers)
                  .filter(([key]) => /^\d+$/.test(key))
                  .map(([key, answer]) => [Number(key), answer]),
              ),
            );
            setDescriptiveAnswers((current) => ({
              ...stringAnswers,
              ...current,
            }));
          }
        } catch (error) {
          console.error("Saved answers load error:", error);
        }
      }
      setLocalAnswersLoaded(true);
    }

    void loadSavedAnswers();
  }, [mockId, storagePrefix]);

  /* =========================
     LOAD REVIEW STATUS
  ========================= */

  useEffect(() => {
    async function loadSavedReview() {
      const savedReview = sessionStorage.getItem(`${storagePrefix}_reviewed`);
      await Promise.resolve();
      if (!savedReview) return;

      try {
        const parsedReview = JSON.parse(savedReview);
        if (parsedReview && typeof parsedReview === "object") {
          setMarkedForReview(parsedReview);
        }
      } catch (error) {
        console.error("Saved review state load error:", error);
      }
    }

    void loadSavedReview();
  }, [mockId, storagePrefix]);

  /* =========================
     SAVE REVIEW STATUS
  ========================= */

  useEffect(() => {
    sessionStorage.setItem(
      `${storagePrefix}_reviewed`,
      JSON.stringify(markedForReview),
    );
  }, [markedForReview, mockId, storagePrefix]);

  const selectSection = useCallback(
    async (sectionName: string, automatic = false) => {
      if (testConfig.timingMode !== "sectional") return;
      if (
        submissionInProgressRef.current ||
        (timeLeftRef.current === 0 && !automatic)
      ) {
        return;
      }
      const currentState = sectionTimer.current;
      if (
        !currentState ||
        sectionName === currentState.activeSection ||
        sectionSwitchLock.current
      ) {
        return;
      }

      const canNavigate =
        testConfig.allowSectionNavigation && !testConfig.sectionOrderSequential;
      if (!automatic && !canNavigate) return;
      sectionSwitchLock.current = true;
      setSectionSwitching(true);
      setSectionNavigationError("");

      try {
        await pauseAndFlushSectionTiming();
        const submissionKey = sessionStorage.getItem(
          `${storagePrefix}_submission_key`,
        );
        if (!submissionKey) {
          throw new Error("The server-started attempt could not be verified.");
        }

        const response = await resilientFetch(
          attemptApiUrl,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            timeoutMs: 15_000,
            retry: false,
            body: JSON.stringify({
              action: "section",
              submissionKey,
              sectionName,
            }),
          },
        );
        const result = (await response.json()) as {
          error?: string;
          finalized?: boolean;
          attempt?: {
            id: string;
            submission_key: string;
            submitted_at: string | null;
            status?: string;
          };
          sectionTimerState?: SectionTimerState;
        };
        if (
          response.ok &&
          result.attempt?.status === "completed" &&
          result.attempt.submitted_at
        ) {
          sessionStorage.setItem(
            `${storagePrefix}_submitted_at`,
            result.attempt.submitted_at,
          );
          sessionStorage.removeItem(`${storagePrefix}_started_at`);
          replaceWithResult(
            normalizedPlayTogetherRoomCode
              ? `/play-together/room/${encodeURIComponent(normalizedPlayTogetherRoomCode)}?attempt=${encodeURIComponent(
                  result.attempt.submission_key,
                )}`
              : `${resultBaseUrl}?submissionKey=${encodeURIComponent(
                  result.attempt.submission_key,
                )}`,
          );
          return;
        }
        if (!response.ok || !result.sectionTimerState) {
          throw new Error(result.error ?? "Unable to change test section.");
        }

        const nextState = result.sectionTimerState;
        sectionTimer.current = nextState;
        serverSectionTimerState.current = nextState;
        setActiveSection(nextState.activeSection);
        publishTimeLeft(nextState.remaining[nextState.activeSection]);
        const firstQuestion = questions.findIndex(
          (question) => question.section === nextState.activeSection,
        );
        if (firstQuestion >= 0) setCurrentQuestion(firstQuestion);
      } catch (error) {
        console.error("Section change error:", error);
        setSectionNavigationError(
          error instanceof Error
            ? error.message
            : "Unable to change test section.",
        );
      } finally {
        sectionSwitchLock.current = false;
        setSectionSwitching(false);
      }
    },
    [
      attemptApiUrl,
      resultBaseUrl,
      questions,
      replaceWithResult,
      normalizedPlayTogetherRoomCode,
      storagePrefix,
      testConfig,
      pauseAndFlushSectionTiming,
      publishTimeLeft,
    ],
  );

  /* =========================
     START TIMER
  ========================= */

  useEffect(() => {
    if (loading || questions.length === 0 || !attemptStartedAt) {
      return;
    }

    if (testConfig.timingMode === "sectional") {
      const sections = testConfig.sections;
      if (sections.length === 0) {
        return;
      }

      const restoredState = serverSectionTimerState.current;
      if (!restoredState) {
        setError("The server section timer could not be restored.");
        return;
      }

      sectionTimer.current = restoredState;
      window.setTimeout(() => {
        setActiveSection(restoredState.activeSection);
        publishTimeLeft(restoredState.remaining[restoredState.activeSection]);

        const firstQuestion = questions.findIndex(
          (question) => question.section === restoredState?.activeSection,
        );
        if (firstQuestion >= 0) {
          setCurrentQuestion(firstQuestion);
        }
      }, 0);
      return;
    }
  }, [
    mockId,
    loading,
    questions.length,
    testConfig,
    questions,
    attemptStartedAt,
    publishTimeLeft,
  ]);

  /* =========================
     TIMER
  ========================= */

  useEffect(() => {
    if (
      loading ||
      (questions.length === 0 && !testConfig.isDescriptiveTest) ||
      !mockId ||
      !attemptStartedAt
    ) {
      return;
    }

    let firstTick = true;

    if (testConfig.timingMode === "sectional") {
      const updateSectionTimer = () => {
        const currentState = sectionTimer.current;
        if (!currentState) return;

        const now = Date.now();
        const elapsed = Math.floor((now - currentState.startedAt) / 1000);
        const remaining = Math.max(
          currentState.remaining[currentState.activeSection] - elapsed,
          0,
        );
        const updatedState: SectionTimerState = {
          ...currentState,
          remaining: {
            ...currentState.remaining,
            [currentState.activeSection]: remaining,
          },
          startedAt: now,
        };

        sectionTimer.current = updatedState;
        publishTimeLeft(
          remaining,
          firstTick || remaining === 300 || remaining === 0,
        );
        firstTick = false;

        if (remaining === 0) {
          const currentIndex = testConfig.sections.findIndex(
            (section) => section.name === currentState.activeSection,
          );
          const sectionOrder = testConfig.sectionOrderSequential
            ? testConfig.sections.slice(currentIndex + 1)
            : [
                ...testConfig.sections.slice(currentIndex + 1),
                ...testConfig.sections.slice(0, currentIndex),
              ];
          const nextSection = sectionOrder.find(
            (section) => (updatedState.remaining[section.name] ?? 0) > 0,
          );

          if (!nextSection) {
            if (!autoSubmitTriggered.current) {
              autoSubmitTriggered.current = true;
              void submitTestRef.current(true);
            }
            return;
          }

          void selectSection(nextSection.name, true);
        }
      };

      updateSectionTimer();
      const timer = setInterval(updateSectionTimer, 1000);
      return () => clearInterval(timer);
    }

    const startedAt = new Date(attemptStartedAt).getTime();

    const totalTime = durationSeconds;

    const updateTimer = () => {
      const elapsedSeconds = Math.floor(
        (Date.now() + serverClockOffsetRef.current - startedAt) / 1000,
      );

      const remainingSeconds = Math.max(totalTime - elapsedSeconds, 0);

      publishTimeLeft(
        remainingSeconds,
        firstTick || remainingSeconds === 300 || remainingSeconds === 0,
      );
      firstTick = false;
    };

    updateTimer();

    const timer = setInterval(updateTimer, 1000);

    return () => clearInterval(timer);
  }, [
    loading,
    questions.length,
    durationSeconds,
    mockId,
    testConfig,
    questions,
    attemptStartedAt,
    publishTimeLeft,
    selectSection,
  ]);

  /* =========================
     AUTO SUBMIT
  ========================= */

  useEffect(() => {
    if (
      loading ||
      (questions.length === 0 && !testConfig.isDescriptiveTest) ||
      timeLeft !== 0 ||
      testConfig.timingMode === "sectional"
    ) {
      return;
    }

    if (autoSubmitTriggered.current) return;
    autoSubmitTriggered.current = true;
    void submitTestRef.current(true);
  }, [
    timeLeft,
    loading,
    questions.length,
    testConfig.isDescriptiveTest,
    testConfig.timingMode,
  ]);

  /* =========================
     SELECT ANSWER
  ========================= */

  function selectAnswer(answer: string) {
    if (timeLeft === 0 || submissionInProgress) return;
    const current = questions[currentQuestion];

    if (!current) return;

    const questionId = current.id;

    const optionIndex = current.options.findIndex((opt) => opt === answer);

    const selectedOptionKey =
      optionIndex !== -1 ? getOptionKey(optionIndex) : answer;

    setSelectedAnswers((previous) => {
      return {
        ...previous,
        [questionId]: selectedOptionKey,
      };
    });
  }

  async function revealAnswer(question: Question) {
    if (
      answerVisibilityMode !== "learning" ||
      answerRevealRequests.current.has(question.id) ||
      revealedAnswersRef.current[question.id]
    ) {
      return;
    }

    const attemptId = sessionStorage.getItem(`${storagePrefix}_attempt_id`);
    if (!attemptId) {
      setAnswerRevealErrors((previous) => ({
        ...previous,
        [question.id]: "This test attempt could not be verified.",
      }));
      return;
    }

    answerRevealRequests.current.add(question.id);
    setRevealingAnswers((previous) => ({ ...previous, [question.id]: true }));
    setAnswerRevealErrors((previous) => {
      const updated = { ...previous };
      delete updated[question.id];
      return updated;
    });

    try {
      const response = await resilientFetch(
        `${attemptApiUrl}/answer`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          timeoutMs: 12_000,
          retry: false,
          body: JSON.stringify({ attemptId, questionId: question.id }),
        },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const message =
          payload !== null &&
          typeof payload === "object" &&
          !Array.isArray(payload) &&
          "error" in payload &&
          typeof payload.error === "string"
            ? payload.error
            : "Unable to reveal this answer. Please try again.";
        throw new Error(message);
      }
      if (
        payload === null ||
        typeof payload !== "object" ||
        Array.isArray(payload) ||
        !("correct_option" in payload) ||
        typeof payload.correct_option !== "string"
      ) {
        throw new Error("The answer response was invalid.");
      }

      const revealedAnswer = {
        correctOption: payload.correct_option,
        explanation:
          "explanation" in payload &&
          typeof payload.explanation === "string" &&
          payload.explanation.trim().length > 0
            ? payload.explanation
            : null,
      };
      const updatedReveals = {
        ...revealedAnswersRef.current,
        [question.id]: revealedAnswer,
      };
      revealedAnswersRef.current = updatedReveals;
      setRevealedAnswers(updatedReveals);
      sessionStorage.setItem(
        `${storagePrefix}_revealed_answers`,
        JSON.stringify({ attemptId, answers: updatedReveals }),
      );
    } catch (revealError) {
      console.error("Unable to reveal test answer:", revealError);
      setAnswerRevealErrors((previous) => ({
        ...previous,
        [question.id]:
          revealError instanceof Error
            ? revealError.message
            : "Unable to reveal this answer. Please try again.",
      }));
    } finally {
      answerRevealRequests.current.delete(question.id);
      setRevealingAnswers((previous) => ({
        ...previous,
        [question.id]: false,
      }));
    }
  }

  /* =========================
     CLEAR RESPONSE
  ========================= */

  function clearResponse() {
    if (timeLeft === 0 || submissionInProgress) return;
    const current = questions[currentQuestion];

    if (!current) return;

    const questionId = current.id;

    setSelectedAnswers((previous) => {
      const updatedAnswers = {
        ...previous,
      };

      delete updatedAnswers[questionId];
      return updatedAnswers;
    });
  }

  /* =========================
     MARK / UNMARK REVIEW
  ========================= */

  function toggleMarkForReview() {
    if (timeLeft === 0 || submissionInProgress) return;
    const current = questions[currentQuestion];

    if (!current) return;

    const questionId = current.id;

    setMarkedForReview((previous) => {
      return {
        ...previous,
        [questionId]: !previous[questionId],
      };
    });
  }

  const visibleQuestionIndexes = useMemo(
    () =>
      questions.reduce<number[]>((indexes, question, index) => {
        if (
          testConfig.timingMode !== "sectional" ||
          question.section === activeSection
        ) {
          indexes.push(index);
        }
        return indexes;
      }, []),
    [activeSection, questions, testConfig.timingMode],
  );
  const visibleQuestionPosition =
    visibleQuestionIndexes.indexOf(currentQuestion);

  /* =========================
     PREVIOUS
  ========================= */

  function goToPrevious() {
    if (timeLeft === 0 || submissionInProgress) return;
    const visibleIndexes = visibleQuestionIndexes;
    const currentIndex = visibleIndexes.indexOf(currentQuestion);
    if (currentIndex > 0) {
      void navigateToQuestion(visibleIndexes[currentIndex - 1]);
    }
  }

  /* =========================
     NEXT
  ========================= */

  function goToNext() {
    if (timeLeft === 0 || submissionInProgress) return;
    const visibleIndexes = visibleQuestionIndexes;
    const currentIndex = visibleIndexes.indexOf(currentQuestion);
    if (currentIndex >= 0 && currentIndex < visibleIndexes.length - 1) {
      void navigateToQuestion(visibleIndexes[currentIndex + 1]);
    }
  }

  const navigateToQuestion = useCallback(
    (index: number) => {
      if (
        index === currentQuestion ||
        questionNavigationLock.current ||
        timeLeft === 0 ||
        submissionInProgress
      ) {
        return;
      }

      questionNavigationLock.current = true;
      const timingFlush = pauseAndFlushSectionTiming();
      setCurrentQuestion(index);
      questionNavigationLock.current = false;
      void timingFlush.catch((error: unknown) => {
        console.error("Unable to flush question timing:", error);
      });
    },
    [currentQuestion, pauseAndFlushSectionTiming, submissionInProgress, timeLeft],
  );

  const navigateToQuestionRef = useRef<(index: number) => void>(() => {});
  useLayoutEffect(() => {
    navigateToQuestionRef.current = (index) => {
      void navigateToQuestion(index);
    };
  }, [navigateToQuestion]);
  const handlePaletteNavigation = useCallback((index: number) => {
    navigateToQuestionRef.current(index);
  }, []);

  /* =========================
     SAVE & NEXT
  ========================= */

  function saveAndNext() {
    goToNext();
  }

  /* =========================
     SUBMIT
  ========================= */

  const submitTest = useCallback(
    async (automatic = false) => {
      if (!mockId) return;

      if (submitLock.current) {
        return;
      }

      const sectionTimingFlush = pauseAndFlushSectionTiming();
      submitLock.current = true;
      submissionInProgressRef.current = true;
      setSubmissionInProgress(true);
      setShowQuitConfirmation(false);
      setSubmissionError("");

      try {
        const timingSaved = await sectionTimingFlush;
        if (!timingSaved) {
          throw new Error(
            "Test timing is not saved yet. Check your connection and try submitting again.",
          );
        }
        const answersKey = `${storagePrefix}_answers`;

        const stateAnswers = testConfig.isDescriptiveTest
          ? descriptiveAnswers
          : {
              ...Object.fromEntries(
                Object.entries(selectedAnswers).map(([key, value]) => [
                  key,
                  value,
                ]),
              ),
              ...descriptiveAnswers,
            };
        let locallySavedAnswers: Record<string, string> = {};
        const localAnswers = sessionStorage.getItem(answersKey);
        if (localAnswers) {
          try {
            const parsedAnswers: unknown = JSON.parse(localAnswers);
            if (
              parsedAnswers !== null &&
              typeof parsedAnswers === "object" &&
              !Array.isArray(parsedAnswers)
            ) {
              locallySavedAnswers = Object.fromEntries(
                Object.entries(parsedAnswers).filter(
                  (entry): entry is [string, string] =>
                    typeof entry[1] === "string",
                ),
              );
            }
          } catch (error) {
            console.error(
              "Unable to read local test answers before submission:",
              error,
            );
          }
        }
        const answersToSave = {
          ...stateAnswers,
          ...locallySavedAnswers,
        };

        const startedAt = sessionStorage.getItem(`${storagePrefix}_started_at`);
        const attemptId = sessionStorage.getItem(`${storagePrefix}_attempt_id`);
        const submissionKey = sessionStorage.getItem(
          `${storagePrefix}_submission_key`,
        );
        if (!submissionKey || !attemptId || !startedAt) {
          throw new Error("The server-started attempt could not be verified.");
        }

        sessionStorage.setItem(answersKey, JSON.stringify(answersToSave));

        if (
          (automatic || timeLeftRef.current === 0) &&
          draftSaveRequest.current
        ) {
          await draftSaveRequest.current;
        }

        let response: Response | null = null;
        let result: {
          error?: string;
          attempt?: {
            id: string;
            submitted_at: string | null;
          };
        } | null = null;
        let lastError: unknown = null;
        let maxAttempts = automatic || timeLeftRef.current === 0 ? 3 : 1;
        for (
          let requestAttempt = 0;
          requestAttempt < maxAttempts;
          requestAttempt++
        ) {
          try {
            response = await resilientFetch(
              attemptApiUrl,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                timeoutMs: 25_000,
                retry: false,
                body: JSON.stringify({
                  submissionKey,
                  answers: answersToSave,
                }),
              },
            );
            result = (await response.json()) as {
              error?: string;
              attempt?: {
                id: string;
                submitted_at: string | null;
              };
            };
            if (response.ok) break;

            lastError = new Error(
              result.error ?? "Unable to submit this test.",
            );
            if (response.status < 500 || requestAttempt === maxAttempts - 1) {
              throw lastError;
            }
          } catch (requestError) {
            lastError = requestError;
            if (timeLeftRef.current === 0) {
              maxAttempts = 3;
            }
            const canRetry =
              requestAttempt < maxAttempts - 1 &&
              (response === null ||
                (response !== null && response.status >= 500));
            if (!canRetry) throw requestError;
          }
          await new Promise((resolve) =>
            window.setTimeout(
              resolve,
              computeBackoffDelayMs(requestAttempt, 600, 3500),
            ),
          );
        }

        if (!response?.ok || !result) {
          throw lastError instanceof Error
            ? lastError
            : new Error("Unable to submit this test.");
        }
        if (!response.ok) {
          throw new Error(result.error ?? "Unable to submit this test.");
        }
        if (
          !result.attempt ||
          String(result.attempt.id) !== attemptId ||
          !result.attempt.submitted_at
        ) {
          throw new Error("The submitted attempt could not be verified.");
        }

        sessionStorage.setItem(
          `${storagePrefix}_submitted_at`,
          result.attempt.submitted_at,
        );
        sessionStorage.setItem(
          `${storagePrefix}_attempt_id`,
          String(result.attempt.id),
        );

        sessionStorage.removeItem(`${storagePrefix}_started_at`);
        setActiveAttemptId(null);
        setActiveSubmissionKey(null);

        setShowSubmitModal(false);
        const resultHref = normalizedPlayTogetherRoomCode
          ? `/play-together/room/${encodeURIComponent(normalizedPlayTogetherRoomCode)}?attempt=${encodeURIComponent(submissionKey)}`
          : `${resultBaseUrl}?submissionKey=${encodeURIComponent(submissionKey)}`;

        setSubmissionInProgress(false);
        submissionInProgressRef.current = false;
        replaceWithResult(resultHref);
      } catch (error) {
        console.error("Test submit error:", error);

        setSubmissionError(
          formatNetworkErrorMessage(
            error,
            "Unable to submit this test. Your answers are preserved locally — please try again.",
          ),
        );
        setShowSubmitModal(true);
        setSubmissionInProgress(false);
        submissionInProgressRef.current = false;
        submitLock.current = false;
      }
    },
    [
      descriptiveAnswers,
      mockId,
      attemptApiUrl,
      resultBaseUrl,
      replaceWithResult,
      selectedAnswers,
      setShowQuitConfirmation,
      setShowSubmitModal,
      normalizedPlayTogetherRoomCode,
      storagePrefix,
      testConfig.isDescriptiveTest,
      pauseAndFlushSectionTiming,
    ],
  );
  useEffect(() => {
    submitTestRef.current = submitTest;
  }, [submitTest]);

  useEffect(() => {
    if (timeLeft !== 0 || !submissionError || submissionInProgress) return;

    const retryWhenOnline = () => {
      if (navigator.onLine && !submitLock.current) {
        void submitTestRef.current(true);
      }
    };
    window.addEventListener("online", retryWhenOnline);
    window.addEventListener(NETWORK_RECONNECTED_EVENT, retryWhenOnline);
    return () => {
      window.removeEventListener("online", retryWhenOnline);
      window.removeEventListener(NETWORK_RECONNECTED_EVENT, retryWhenOnline);
    };
  }, [submissionError, submissionInProgress, timeLeft]);

  /* =========================
     THEME COLORS
  ========================= */

  const colors = pureBlack
    ? {
        page: "#000000",

        header: "rgba(5, 5, 5, 0.96)",

        card: "#090909",

        cardStrong: "#090909",

        soft: "#101010",

        border: "#242424",

        borderStrong: "rgba(34, 211, 238, 0.42)",

        text: "#ffffff",

        muted: "#a1a1aa",

        blue: "#22d3ee",

        blueStrong: "#0891b2",

        green: "#4ade80",

        greenSoft: "rgba(34, 197, 94, 0.14)",

        review: "#c084fc",

        reviewSoft: "rgba(168, 85, 247, 0.16)",

        orange: "#fb923c",

        orangeSoft: "rgba(249, 115, 22, 0.15)",

        option: "#101010",

        overlay: "rgba(0, 0, 0, 0.88)",

        shadow: "0 18px 44px rgba(0, 0, 0, 0.85)",
      }
    : darkMode
    ? {
        page: "linear-gradient(135deg, #070b14 0%, #0d1424 48%, #111827 100%)",

        header: "rgba(9, 14, 27, 0.92)",

        card: "rgba(17, 24, 39, 0.86)",

        cardStrong: "#111827",

        soft: "rgba(30, 41, 59, 0.72)",

        border: "rgba(148, 163, 184, 0.14)",

        borderStrong: "rgba(96, 165, 250, 0.32)",

        text: "#f8fafc",

        muted: "#94a3b8",

        blue: "#60a5fa",

        blueStrong: "#2563eb",

        green: "#4ade80",

        greenSoft: "rgba(34, 197, 94, 0.13)",

        review: "#c084fc",

        reviewSoft: "rgba(168, 85, 247, 0.14)",

        orange: "#fb923c",

        orangeSoft: "rgba(249, 115, 22, 0.14)",

        option: "rgba(15, 23, 42, 0.72)",

        overlay: "rgba(2, 6, 23, 0.82)",

        shadow: "0 25px 80px rgba(0,0,0,0.34)",
      }
    : {
        page: "linear-gradient(135deg, #f8fbff 0%, #eef4ff 48%, #f8fafc 100%)",

        header: "rgba(255,255,255,0.92)",

        card: "rgba(255,255,255,0.90)",

        cardStrong: "#ffffff",

        soft: "rgba(248,250,252,0.95)",

        border: "rgba(15, 23, 42, 0.09)",

        borderStrong: "rgba(37, 99, 235, 0.22)",

        text: "#0f172a",

        muted: "#64748b",

        blue: "#2563eb",

        blueStrong: "#1d4ed8",

        green: "#16a34a",

        greenSoft: "#dcfce7",

        review: "#9333ea",

        reviewSoft: "#f3e8ff",

        orange: "#ea580c",

        orangeSoft: "#ffedd5",

        option: "#ffffff",

        overlay: "rgba(15,23,42,0.55)",

        shadow: "0 25px 70px rgba(15,23,42,0.10)",
      };

  const paletteColors = useMemo(
    () => ({
      orangeSoft: colors.orangeSoft,
      orange: colors.orange,
      reviewSoft: colors.reviewSoft,
      review: colors.review,
      soft: colors.soft,
      muted: colors.muted,
      border: colors.border,
    }),
    [
      colors.border,
      colors.muted,
      colors.orange,
      colors.orangeSoft,
      colors.review,
      colors.reviewSoft,
      colors.soft,
    ],
  );

  /* =========================
     LOADING
  ========================= */

  if (loading) {
    return (
      <PremiumLoadingExperience
        state="questions"
        appearance={resolvedTheme}
      />
    );
  }

  /* =========================
     ERROR
  ========================= */

  if (error) {
    return (
      <main
        style={{
          ...styles.loadingPage,
          background: colors.page,
        }}
      >
        <div
          style={{
            ...styles.errorCard,
            background: colors.card,
            border: `1px solid ${colors.border}`,
            boxShadow: colors.shadow,
          }}
        >
          <div style={styles.errorIcon}>!</div>

          <h2
            style={{
              color: colors.text,
            }}
          >
            Something went wrong
          </h2>

          <p
            style={{
              color: colors.muted,
            }}
          >
            {error}
          </p>
        </div>
      </main>
    );
  }

  /* =========================
     NO QUESTIONS
  ========================= */

  if (testConfig.isDescriptiveTest) {
    return (
      <main
        data-mock-test-interface
        data-focus-mode={focusMode ? "true" : "false"}
        className="min-h-screen px-4 py-8 sm:px-6"
        style={{ background: colors.page, color: colors.text }}
      >
        <section
          className="mx-auto max-w-4xl rounded-3xl border p-6 shadow-2xl sm:p-9"
          style={{
            background: colors.card,
            borderColor: colors.border,
            boxShadow: colors.shadow,
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-400">
                {exam.name}
              </p>
              <h1 className="mt-2 text-2xl font-black sm:text-3xl">
                {getDistinctDisplayMetadata([
                  testConfig.stage ?? "Descriptive Test",
                  testConfig.paper,
                ]).join(" · ")}
              </h1>
              <p className="mt-2 text-sm" style={{ color: colors.muted }}>
                {getDistinctDisplayMetadata([
                  testConfig.session,
                  testConfig.variantName,
                  testConfig.totalMarks === null
                    ? null
                    : `${testConfig.totalMarks} maximum marks`,
                ]).join(" · ")}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3">
              <div
                aria-live="polite"
                className="rounded-2xl border px-4 py-3 text-center"
                style={{ borderColor: colors.border, background: colors.soft }}
              >
                <span
                  className="block text-xs font-semibold tracking-wider"
                  style={{ color: colors.muted }}
                >
                  TIME LEFT
                </span>
                <strong className="mt-1 block font-mono text-2xl tabular-nums">
                  <CountdownText store={countdownStore} />
                </strong>
              </div>
              <ExamPresentationControls
                focusMode={focusMode}
                zoomLevel={zoomLevel}
                colors={colors}
                onToggleFocusMode={() => void toggleFocusMode()}
                onZoomOut={() =>
                  setZoomLevel((level) =>
                    Math.max(0.8, Number((level - 0.1).toFixed(1))),
                  )
                }
                onZoomIn={() =>
                  setZoomLevel((level) =>
                    Math.min(1.5, Number((level + 0.1).toFixed(1))),
                  )
                }
                onResetZoom={() => setZoomLevel(1)}
              />
            </div>
          </div>

          {showLandscapeHint && (
            <p
              data-exam-orientation-hint
              role="status"
              aria-live="polite"
              className="mt-4 rounded-lg border px-3 py-2 text-sm"
              style={{
                borderColor: colors.borderStrong,
                background: colors.soft,
                color: colors.muted,
              }}
            >
              For a wider exam view, rotate your phone to landscape.
            </p>
          )}

          {timeLeft === 0 && (
            <p
              role="status"
              aria-live="polite"
              className="mt-5 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-sm font-semibold text-amber-700 dark:text-amber-200"
            >
              Time is up. Your responses are locked while this attempt is
              submitted automatically.
              {submissionInProgress ? " Finalizing…" : ""}
              {submissionError && " Submission is pending; retry below."}
            </p>
          )}

          <p className="mt-6 rounded-xl border border-amber-400/20 bg-amber-500/[0.06] p-4 text-sm leading-6 text-amber-100">
            Your writing is autosaved to this authenticated attempt. It will be
            submitted for manual evaluation and will not receive an automatic
            score.
          </p>

          <div className="mt-7 space-y-6">
            {testConfig.notes && (
              <p
                className="rounded-xl border p-4 text-sm leading-6"
                style={{ borderColor: colors.border }}
              >
                {testConfig.notes}
              </p>
            )}
            {testConfig.descriptiveTasks.map((task) => (
              <DescriptiveResponse
                key={task.key}
                label={task.label}
                prompt={task.prompt}
                value={descriptiveAnswers[task.key] ?? ""}
                onChange={(value) => {
                  if (timeLeft === 0 || submissionInProgress) return;
                  const updatedAnswers = {
                    ...descriptiveAnswers,
                    [task.key]: value,
                  };
                  setDescriptiveAnswers(updatedAnswers);
                  sessionStorage.setItem(
                    `${storagePrefix}_answers`,
                    JSON.stringify({
                      ...selectedAnswers,
                      ...updatedAnswers,
                    }),
                  );
                  setDescriptiveSaveState("idle");
                }}
                disabled={timeLeft === 0}
                rows={
                  task.label.toLocaleLowerCase().includes("letter") ? 8 : 10
                }
                textColor={colors.text}
                borderColor={colors.border}
              />
            ))}
            {testConfig.descriptiveTasks.length === 0 && (
              <p
                className="rounded-xl border p-4 text-sm leading-6"
                style={{ borderColor: colors.border }}
              >
                No written task prompt is configured for this blueprint.
              </p>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
            <p
              aria-live="polite"
              className="text-sm"
              style={{ color: colors.muted }}
            >
              {descriptiveSaveState === "saving"
                ? "Saving responses…"
                : descriptiveSaveState === "saved"
                  ? "Responses saved"
                  : descriptiveSaveState === "error"
                    ? "Could not save your responses. Check your connection and keep this page open."
                    : "Changes are saved automatically."}
            </p>
            <button
              type="button"
              onClick={() => void submitTestRef.current()}
              disabled={timeLeft === 0 || submissionInProgress}
              className="rounded-xl bg-blue-600 px-6 py-3 text-sm font-bold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Submit for Manual Evaluation
            </button>
          </div>
        </section>
      </main>
    );
  }

  if (questions.length === 0) {
    return (
      <main
        style={{
          ...styles.loadingPage,
          background: colors.page,
        }}
      >
        <div
          style={{
            ...styles.errorCard,
            background: colors.card,
            border: `1px solid ${colors.border}`,
          }}
        >
          <h2
            style={{
              color: colors.text,
            }}
          >
            Koi question nahi mila.
          </h2>
        </div>
      </main>
    );
  }

  const question = questions[currentQuestion];

  const answeredCount = Object.keys(selectedAnswers).length;

  const reviewCount = Object.values(markedForReview).filter(Boolean).length;

  const unansweredCount = questions.length - answeredCount;

  const progress = ((currentQuestion + 1) / questions.length) * 100;

  const currentAnswer = selectedAnswers[question.id];
  const currentRevealedAnswer = revealedAnswers[question.id];
  const correctOptionIndex = currentRevealedAnswer
    ? getOptionIndex(currentRevealedAnswer.correctOption, question.options)
    : -1;
  const selectedOptionIndex = currentAnswer
    ? getOptionIndex(currentAnswer, question.options)
    : -1;
  const currentAnswerIsCorrect =
    correctOptionIndex >= 0 && selectedOptionIndex === correctOptionIndex;

  const currentReview = Boolean(markedForReview[question.id]);

  const lastQuestion = currentQuestion === questions.length - 1;

  const timerDanger = timeLeft <= 300;
  const standaloneDescriptiveTasks =
    testConfig.hasDescriptiveComponent && !testConfig.isDescriptiveTest
      ? testConfig.descriptiveTasks.filter(
          (task) =>
            !task.sectionName ||
            !questions.some(
              (item) =>
                item.section === task.sectionName &&
                item.responseType === "descriptive",
            ),
        )
      : [];

  /* =========================
     MAIN UI
  ========================= */

  return (
    <>
      <main
        data-mock-test-interface
        data-exam-question-interface
        data-focus-mode={focusMode ? "true" : "false"}
        className="premium-loading-destination"
        style={{
          ...styles.page,
          background: colors.page,
          color: colors.text,
        }}
      >
        {/* =========================
            HEADER
        ========================= */}

        <header
          data-exam-header
          style={{
            ...styles.header,
            background: colors.header,
            borderBottom: `1px solid ${colors.border}`,
            boxShadow: pureBlack
              ? "0 8px 24px rgba(0,0,0,0.8)"
              : darkMode
                ? "0 8px 30px rgba(0,0,0,0.20)"
                : "0 8px 30px rgba(15,23,42,0.05)",
            backdropFilter: "blur(18px)",
          }}
        >
          <div data-exam-brand style={styles.brand}>
            <div style={styles.brandIcon}>✓</div>

            <div>
              <h1
                style={{
                  ...styles.brandTitle,
                  color: colors.text,
                }}
              >
                MockMaster
              </h1>

              <p
                style={{
                  ...styles.brandSubtitle,
                  color: colors.muted,
                }}
              >
                {exam.name}
                {displayMetadata
                  .map((label) => ` • ${label}`)
                  .join("")}
                {testConfig.selectedBranch
                  ? ` • ${
                      testConfig.branchSelection?.options.find(
                        (option) => option.value === testConfig.selectedBranch,
                      )?.label ?? testConfig.selectedBranch
                    }`
                  : ""}
                {" • Mock Test "}
                {mockNumber ?? ""}
              </p>
            </div>
          </div>

          <div data-exam-header-controls style={styles.headerRight}>
            {normalizedPlayTogetherRoomCode && (
              <span
                style={{
                  ...styles.statusBadge,
                  border: "1px solid rgba(34,211,238,0.45)",
                  background: "rgba(34,211,238,0.14)",
                  color: darkMode ? "#a5f3fc" : "#0e7490",
                  fontSize: 10,
                  letterSpacing: "0.08em",
                  whiteSpace: "nowrap",
                }}
              >
                PLAY TOGETHER • {normalizedPlayTogetherRoomCode}
              </span>
            )}
            <span
              data-exam-mode-status
              aria-label={`${answerVisibilityMode} mode`}
              style={{
                ...styles.statusBadge,
                border: `1px solid ${
                  answerVisibilityMode === "learning"
                    ? colors.borderStrong
                    : colors.border
                }`,
                background:
                  answerVisibilityMode === "learning"
                    ? colors.greenSoft
                    : colors.soft,
                color:
                  answerVisibilityMode === "learning"
                    ? colors.green
                    : colors.muted,
                fontSize: 10,
                letterSpacing: "0.08em",
                whiteSpace: "nowrap",
              }}
            >
              {answerVisibilityMode === "learning"
                ? "LEARNING MODE"
                : "EXAM MODE"}
            </span>
            {descriptiveSaveState !== "idle" ? (
              <span
                data-exam-draft-sync-status
                role="status"
                style={{
                  color:
                    descriptiveSaveState === "error"
                      ? colors.orange
                      : descriptiveSaveState === "saved"
                        ? colors.green
                        : colors.muted,
                  fontSize: 10,
                  fontWeight: 700,
                  whiteSpace: "nowrap",
                }}
              >
                {descriptiveSaveState === "saving"
                  ? "Saving…"
                  : descriptiveSaveState === "saved"
                    ? "Saved"
                    : "Saved locally"}
              </span>
            ) : null}
            {sectionActiveTime.timingError ? (
              <span
                data-exam-sync-status
                role="status"
                title={sectionActiveTime.timingError}
                style={{
                  color: colors.orange,
                  fontSize: 10,
                  whiteSpace: "nowrap",
                }}
              >
                Timing sync paused
              </span>
            ) : null}

            {/* THEME */}

            <div data-exam-theme-toggle>
              <ThemeToggle align="right" variant="compact" />
            </div>

            {/* TIMER */}

            <div
              data-exam-timer
              style={{
                ...styles.timerBox,
                background: timerDanger
                  ? darkMode
                    ? "rgba(239,68,68,0.12)"
                    : "#fff1f2"
                  : colors.soft,
                border: `1px solid ${
                  timerDanger ? "rgba(239,68,68,0.30)" : colors.border
                }`,
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  color: timerDanger ? "#ef4444" : colors.muted,
                }}
              >
                <UiIcon name="clock" style={{ width: "16px", height: "16px" }} />
              </span>

              <div>
                <span
                  style={{
                    ...styles.timerLabel,
                    color: colors.muted,
                  }}
                >
                  TIME LEFT
                </span>

                <strong
                  style={{
                    color: timerDanger ? "#ef4444" : colors.text,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <CountdownText store={countdownStore} />
                </strong>
              </div>
            </div>
            <ExamPresentationControls
              focusMode={focusMode}
              zoomLevel={zoomLevel}
              colors={colors}
              onToggleFocusMode={() => void toggleFocusMode()}
              onZoomOut={() =>
                setZoomLevel((level) =>
                  Math.max(0.8, Number((level - 0.1).toFixed(1))),
                )
              }
              onZoomIn={() =>
                setZoomLevel((level) =>
                  Math.min(1.5, Number((level + 0.1).toFixed(1))),
                )
              }
              onResetZoom={() => setZoomLevel(1)}
            />
            {attemptApiBasePath && (
              <button
                type="button"
                onClick={() => {
                  setShowSubmitModal(false);
                  setShowQuitConfirmation(true);
                }}
                disabled={submissionInProgress || abandonmentInProgress}
                style={{
                  border: `1px solid ${colors.borderStrong}`,
                  background: colors.soft,
                  color: colors.text,
                  borderRadius: 10,
                  padding: "7px 12px",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Save & Exit
              </button>
            )}
          </div>
        </header>

        {showLandscapeHint && (
          <p
            data-exam-orientation-hint
            role="status"
            aria-live="polite"
            style={{
              margin: "8px auto 0",
              width: "92%",
              padding: "8px 12px",
              border: `1px solid ${colors.borderStrong}`,
              borderRadius: 10,
              background: colors.soft,
              color: colors.muted,
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            For a wider exam view, rotate your phone to landscape.
          </p>
        )}

        {timeLeft === 0 && (
          <p
            role="status"
            aria-live="polite"
            style={{
              margin: "12px 20px 0",
              padding: "12px 16px",
              border: `1px solid ${colors.orange}`,
              borderRadius: 12,
              color: colors.orange,
              background: colors.orangeSoft,
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            Time is up. Answers and navigation are locked while your attempt is
            submitted automatically.
            {submissionInProgress ? " Finalizing…" : ""}
            {submissionError ? " Submission is pending; retry below." : ""}
          </p>
        )}

        {testConfig.timingMode === "sectional" && (
          <>
            <section
              data-exam-section-navigation
              aria-label="Test sections"
              style={{
                ...styles.topStatsWrapper,
                marginTop: 12,
                marginBottom: 12,
              }}
            >
              {testConfig.sections.map((section, index) => {
                const canNavigate =
                  testConfig.allowSectionNavigation &&
                  !testConfig.sectionOrderSequential &&
                  index !==
                    testConfig.sections.findIndex(
                      (section) => section.name === activeSection,
                    );
                const active = section.name === activeSection;

                return (
                  <button
                    key={section.slug}
                    type="button"
                    onClick={() => void selectSection(section.name)}
                    disabled={
                      timeLeft === 0 ||
                      submissionInProgress ||
                      (!active && (!canNavigate || sectionSwitching))
                    }
                    aria-current={active ? "step" : undefined}
                    style={{
                      ...styles.statBox,
                      background: active ? colors.soft : colors.card,
                      border: `1px solid ${active ? colors.blue : colors.border}`,
                      color: active ? colors.text : colors.muted,
                      opacity: !active && !canNavigate ? 0.5 : 1,
                      cursor:
                        !active && !canNavigate ? "not-allowed" : "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span style={styles.statLabel}>SECTION {index + 1}</span>
                    <strong>{section.name}</strong>
                    {section.questionCount !== null && (
                      <span>{section.questionCount} questions</span>
                    )}
                    <span>
                      {section.durationSeconds
                        ? `${Math.floor(section.durationSeconds / 60)} min`
                        : "Timer unavailable"}
                    </span>
                    <span>
                      +
                      {section.marksPerQuestion ??
                        testConfig.scorePerCorrect ??
                        "—"}{" "}
                      /{" "}
                      {(section.negativeMarks ?? testConfig.negativeMarks) === 0
                        ? "No penalty"
                        : `−${section.negativeMarks ?? testConfig.negativeMarks ?? "—"}`}
                    </span>
                  </button>
                );
              })}
            </section>
            {sectionNavigationError && (
              <p
                role="alert"
                style={{
                  margin: "0 0 12px",
                  color: colors.orange,
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                {sectionNavigationError}
              </p>
            )}
          </>
        )}

        {/* =========================
            TOP STATS
        ========================= */}

        <section data-exam-stats style={styles.topStatsWrapper}>
          <div
            style={{
              ...styles.statBox,
              background: colors.card,
              border: `1px solid ${colors.border}`,
            }}
          >
            <span
              style={{
                ...styles.statLabel,
                color: colors.muted,
              }}
            >
              QUESTIONS
            </span>

            <strong
              style={{
                color: colors.text,
              }}
            >
              {questions.length}
            </strong>
          </div>

          <div
            style={{
              ...styles.statBox,
              background: colors.card,
              border: `1px solid ${colors.border}`,
            }}
          >
            <span
              style={{
                ...styles.statLabel,
                color: colors.muted,
              }}
            >
              ANSWERED
            </span>

            <strong
              style={{
                color: colors.green,
              }}
            >
              {answeredCount}
            </strong>
          </div>

          <div
            style={{
              ...styles.statBox,
              background: colors.card,
              border: `1px solid ${colors.border}`,
            }}
          >
            <span
              style={{
                ...styles.statLabel,
                color: colors.muted,
              }}
            >
              REVIEW
            </span>

            <strong
              style={{
                color: colors.review,
              }}
            >
              {reviewCount}
            </strong>
          </div>

          <div
            style={{
              ...styles.statBox,
              background: colors.card,
              border: `1px solid ${colors.border}`,
            }}
          >
            <span
              style={{
                ...styles.statLabel,
                color: colors.muted,
              }}
            >
              UNANSWERED
            </span>

            <strong
              style={{
                color: colors.orange,
              }}
            >
              {unansweredCount}
            </strong>
          </div>
        </section>

        {/* =========================
            PROGRESS
        ========================= */}

        <div data-exam-progress style={styles.progressWrapper}>
          <div
            style={{
              ...styles.progressInfo,
              color: colors.muted,
            }}
          >
            <span>
              Question{" "}
              <strong
                style={{
                  color: colors.text,
                }}
              >
                {currentQuestion + 1}
              </strong>{" "}
              of{" "}
              <strong
                style={{
                  color: colors.text,
                }}
              >
                {questions.length}
              </strong>
            </span>

            <span>{Math.round(progress)}% completed</span>
          </div>

          <div
            style={{
              ...styles.progressTrack,
              background: pureBlack ? "#242424" : darkMode ? "#1e293b" : "#e2e8f0",
            }}
          >
            <div
              style={{
                ...styles.progressFill,
                width: `${progress}%`,
              }}
            />
          </div>
        </div>

        {/* =========================
            MAIN GRID
        ========================= */}

        <div data-exam-layout style={styles.layout}>
          {/* QUESTION */}

          <section data-exam-question-area style={styles.questionArea}>
            <div
              data-exam-question-card
              style={{
                ...styles.questionCard,
                background: colors.card,
                border: `1px solid ${colors.border}`,
                boxShadow: colors.shadow,
              }}
            >
              {/* QUESTION HEADER */}

              <div
                data-exam-question-header
                style={{
                  ...styles.questionHeader,
                  borderBottom: `1px solid ${colors.border}`,
                }}
              >
                <div>
                  <div
                    style={{
                      ...styles.questionNumber,
                      color: colors.blue,
                    }}
                  >
                    Question {currentQuestion + 1}
                  </div>

                  <div
                    style={{
                      marginTop: "5px",
                      fontSize: "12px",
                      color: colors.muted,
                    }}
                  >
                    Select the correct answer
                  </div>
                </div>

                <div style={styles.statusGroup}>
                  <button
                    type="button"
                    onClick={() => void toggleSavedQuestion(question.id)}
                    disabled={savingQuestion || savedQuestionStateLoading}
                    aria-pressed={savedQuestionIds.has(question.id)}
                    aria-label={
                      savedQuestionIds.has(question.id)
                        ? "Question saved"
                        : "Save question"
                    }
                    style={{
                      ...styles.statusBadge,
                      border: `1px solid ${colors.border}`,
                      background: savedQuestionIds.has(question.id)
                        ? colors.greenSoft
                        : colors.soft,
                      color: savedQuestionIds.has(question.id)
                        ? colors.green
                        : colors.muted,
                      cursor:
                        savingQuestion || savedQuestionStateLoading
                          ? "wait"
                          : "pointer",
                    }}
                  >
                    <svg
                      aria-hidden="true"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill={
                        savedQuestionIds.has(question.id)
                          ? "currentColor"
                          : "none"
                      }
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M6 4.75A1.75 1.75 0 0 1 7.75 3h8.5A1.75 1.75 0 0 1 18 4.75V21l-6-3.75L6 21V4.75Z" />
                    </svg>
                    {savedQuestionStateLoading
                      ? "Checking…"
                      : savingQuestion
                        ? savedQuestionIds.has(question.id)
                          ? "Removing…"
                          : "Saving…"
                        : savedQuestionIds.has(question.id)
                          ? "Saved"
                          : "Save"}
                  </button>
                  {currentReview && (
                    <span
                      style={{
                        ...styles.statusBadge,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "5px",
                        background: colors.reviewSoft,
                        color: colors.review,
                      }}
                    >
                      <UiIcon name="bookmark" style={{ width: "12px", height: "12px" }} />
                      Review
                    </span>
                  )}

                  <span
                    style={{
                      ...styles.statusBadge,
                      background: currentAnswer
                        ? colors.greenSoft
                        : colors.soft,
                      color: currentAnswer ? colors.green : colors.muted,
                    }}
                  >
                    {currentAnswer ? "Answered" : "Not Answered"}
                  </span>
                </div>
              </div>

              {savedQuestionError && (
                <p
                  role="alert"
                  style={{ ...styles.questionBody, color: colors.orange }}
                >
                  {savedQuestionError}
                </p>
              )}

              {/* QUESTION BODY */}

              <div
                key={question.id}
                data-exam-question-body
                className="mock-question-content"
                style={styles.questionBody}
              >
                {question.passage && (
                  <div
                    style={{
                      ...styles.questionText,
                        fontSize: 21 * zoomLevel,
                      marginBottom: 18,
                      padding: 16,
                      border: `1px solid ${colors.border}`,
                      borderRadius: 12,
                      background: colors.soft,
                    }}
                  >
                    {question.passage}
                  </div>
                )}

                {question.responseType === "descriptive" && (
                  <p
                    className="mb-3 text-sm font-semibold"
                    style={{ color: colors.muted }}
                  >
                    Written response · Question {currentQuestion + 1}
                  </p>
                )}

                {question.question.trim() ? (
                  <h2
                    className="whitespace-pre-wrap break-words"
                    style={{
                      ...styles.questionText,
                      color: colors.text,
                      fontSize: 21 * zoomLevel,
                    }}
                  >
                    {question.question}
                  </h2>
                ) : (
                  <p
                    role="alert"
                    className="mb-[26px] text-sm font-semibold text-amber-700 dark:text-amber-300"
                  >
                    Question text is unavailable. Please contact support
                    before continuing.
                  </p>
                )}

                {question.responseType === "objective" && (
                  <p
                    className="mb-4 text-sm"
                    style={{ color: colors.muted }}
                  >
                    Select the correct answer
                  </p>
                )}

                {question.responseType === "descriptive" ? (
                  <div className="mt-6">
                    <DescriptiveResponse
                      label="Written response"
                      prompt={null}
                      value={currentAnswer ?? ""}
                      onChange={(value) => {
                        if (timeLeft === 0 || submissionInProgress) return;
                        const updatedAnswers = {
                          ...selectedAnswers,
                          [question.id]: value,
                        };
                        setSelectedAnswers(updatedAnswers);
                        setDescriptiveSaveState("idle");
                      }}
                      disabled={timeLeft === 0}
                      textColor={colors.text}
                      borderColor={colors.border}
                    />
                    <p
                      aria-live="polite"
                      className="mt-3 text-xs"
                      style={{ color: colors.muted }}
                    >
                      {descriptiveSaveState === "saving"
                        ? "Saving written responses…"
                        : descriptiveSaveState === "saved"
                          ? "Written responses saved"
                          : descriptiveSaveState === "error"
                            ? "Could not save written responses. Check your connection."
                            : "Written responses are autosaved and evaluated manually."}
                    </p>
                  </div>
                ) : (
                  <div data-exam-options style={styles.optionsContainer}>
                    {question.options.map((option, index) => {
                      const isSelected = currentAnswer === getOptionKey(index);

                      return (
                        <motion.button
                          key={`${question.id}-${index}`}
                          data-exam-option
                          onClick={() => selectAnswer(option)}
                          disabled={timeLeft === 0 || submissionInProgress}
                          whileTap={
                            timeLeft === 0 || submissionInProgress
                              ? undefined
                              : { scale: 0.97 }
                          }
                          transition={spatialSpring}
                          style={{
                            ...styles.option,
                            fontSize: 15 * zoomLevel,
                            background: isSelected
                              ? darkMode
                                ? "rgba(37,99,235,0.18)"
                                : "#eff6ff"
                              : colors.option,
                            border: isSelected
                              ? "2px solid #3b82f6"
                              : `1px solid ${colors.border}`,
                            color: colors.text,
                            boxShadow: isSelected
                              ? "0 8px 25px rgba(37,99,235,0.14)"
                              : "none",
                          }}
                        >
                          <span
                            style={{
                              ...styles.optionLetter,
                              background: isSelected ? "#2563eb" : colors.soft,
                              color: isSelected ? "#ffffff" : colors.muted,
                            }}
                          >
                            {String.fromCharCode(65 + index)}
                          </span>
                          <span
                            data-exam-option-text
                            style={{
                              ...styles.optionText,
                              color: colors.text,
                              fontSize: 15 * zoomLevel,
                            }}
                          >
                            {option}
                          </span>
                          {isSelected && (
                            <span style={styles.checkmark}>✓</span>
                          )}
                        </motion.button>
                      );
                    })}
                  </div>
                )}

                {answerVisibilityMode === "learning" &&
                  question.responseType === "objective" && (
                    <div style={{ marginTop: 18 }}>
                      {!currentRevealedAnswer && (
                        <button
                          type="button"
                          onClick={() => void revealAnswer(question)}
                          disabled={
                            revealingAnswers[question.id] ||
                            timeLeft === 0 ||
                            submissionInProgress
                          }
                          style={{
                            ...styles.secondaryAction,
                            border: `1px solid ${colors.borderStrong}`,
                            background: colors.blueStrong,
                            color: "#ffffff",
                            opacity: revealingAnswers[question.id] ? 0.75 : 1,
                            cursor: revealingAnswers[question.id]
                              ? "wait"
                              : "pointer",
                          }}
                        >
                          {revealingAnswers[question.id]
                            ? "Loading answer…"
                            : "Show Answer"}
                        </button>
                      )}

                      {answerRevealErrors[question.id] && (
                        <p
                          role="alert"
                          style={{
                            marginTop: 12,
                            color: colors.orange,
                            fontSize: 13,
                          }}
                        >
                          {answerRevealErrors[question.id]}
                        </p>
                      )}

                      {currentRevealedAnswer && (
                        <div
                          aria-live="polite"
                          style={{
                            marginTop: 14,
                            padding: 16,
                            border: `1px solid ${colors.border}`,
                            borderRadius: 12,
                            background: colors.soft,
                          }}
                        >
                          <p style={{ color: colors.text, fontWeight: 700 }}>
                            Correct answer:{" "}
                            {correctOptionIndex >= 0
                              ? `Option ${String.fromCharCode(
                                  65 + correctOptionIndex,
                                )}${question.options[correctOptionIndex]
                                  ? ` — ${question.options[correctOptionIndex]}`
                                  : ""}`
                              : currentRevealedAnswer.correctOption}
                          </p>
                          <p
                            style={{
                              marginTop: 8,
                              color: colors.muted,
                              fontSize: 14,
                            }}
                          >
                            Your answer:{" "}
                            {selectedOptionIndex >= 0
                              ? `Option ${String.fromCharCode(
                                  65 + selectedOptionIndex,
                                )} — ${question.options[selectedOptionIndex]}`
                              : "Not answered"}
                          </p>
                          <p
                            style={{
                              marginTop: 8,
                              color: currentAnswer
                                ? currentAnswerIsCorrect
                                  ? colors.green
                                  : colors.orange
                                : colors.muted,
                              fontSize: 13,
                              fontWeight: 700,
                            }}
                          >
                            Status:{" "}
                            {currentAnswer
                              ? currentAnswerIsCorrect
                                ? "Correct"
                                : "Incorrect"
                              : "Unanswered"}
                          </p>
                          {currentRevealedAnswer.explanation && (
                            <div
                              style={{
                                marginTop: 14,
                                paddingTop: 12,
                                borderTop: `1px solid ${colors.border}`,
                              }}
                            >
                              <p
                                style={{
                                  color: colors.text,
                                  fontSize: 13,
                                  fontWeight: 700,
                                }}
                              >
                                Explanation
                              </p>
                              <p
                                style={{
                                  marginTop: 6,
                                  color: colors.muted,
                                  fontSize: 14,
                                  lineHeight: 1.6,
                                  whiteSpace: "pre-wrap",
                                }}
                              >
                                {currentRevealedAnswer.explanation}
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
              </div>

              {/* ACTION BAR */}

              <div
                data-exam-actions
                style={{
                  ...styles.actionBar,
                  borderTop: `1px solid ${colors.border}`,
                }}
              >
                <button
                  onClick={clearResponse}
                  disabled={
                    !currentAnswer || timeLeft === 0 || submissionInProgress
                  }
                  style={{
                    ...styles.secondaryAction,
                    color: currentAnswer ? colors.orange : colors.muted,
                    background: currentAnswer ? colors.orangeSoft : colors.soft,
                    border: `1px solid ${
                      currentAnswer ? "rgba(249,115,22,0.25)" : colors.border
                    }`,
                    opacity: currentAnswer ? 1 : 0.55,
                    cursor: currentAnswer ? "pointer" : "not-allowed",
                  }}
                >
                  ✕ Clear Response
                </button>

                <button
                  onClick={toggleMarkForReview}
                  disabled={timeLeft === 0 || submissionInProgress}
                  style={{
                    ...styles.secondaryAction,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    color: currentReview ? colors.review : colors.muted,
                    background: currentReview ? colors.reviewSoft : colors.soft,
                    border: `1px solid ${
                      currentReview ? "rgba(168,85,247,0.28)" : colors.border
                    }`,
                  }}
                >
                  <UiIcon name="bookmark" style={{ width: "13px", height: "13px" }} />
                  {currentReview ? "Unmark Review" : "Mark for Review"}
                </button>
              </div>

              {/* NAVIGATION */}

              <div
                data-exam-navigation
                style={{
                  ...styles.navigation,
                  borderTop: `1px solid ${colors.border}`,
                }}
              >
                <button
                  onClick={goToPrevious}
                  disabled={
                    timeLeft === 0 ||
                    submissionInProgress ||
                    visibleQuestionPosition === 0
                  }
                  style={{
                    ...styles.navButton,
                    background: colors.option,
                    color: colors.text,
                    border: `1px solid ${colors.border}`,
                    opacity:
                      visibleQuestionPosition === 0
                        ? 0.4
                        : 1,
                    cursor:
                      visibleQuestionPosition === 0
                        ? "not-allowed"
                        : "pointer",
                  }}
                >
                  ← Previous
                </button>

                <div
                  style={{
                    ...styles.navCounter,
                    color: colors.muted,
                  }}
                >
                  {visibleQuestionPosition + 1} /{" "}
                  {visibleQuestionIndexes.length}
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    flexWrap: "wrap",
                  }}
                >
                  {!lastQuestion ? (
                    <button
                      onClick={saveAndNext}
                      disabled={timeLeft === 0 || submissionInProgress}
                      style={styles.nextButton}
                    >
                      Save & Next →
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setShowQuitConfirmation(false);
                        setShowSubmitModal(true);
                      }}
                      disabled={timeLeft === 0 || submissionInProgress}
                      style={styles.nextButton}
                    >
                      Finish & Submit →
                    </button>
                  )}

                  <button
                    onClick={() => {
                      setShowQuitConfirmation(false);
                      setShowSubmitModal(true);
                    }}
                    disabled={timeLeft === 0 || submissionInProgress}
                    style={styles.submitButton}
                  >
                    Submit Test ✓
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* QUESTION PALETTE */}

          <aside
            data-exam-palette
            data-mobile-collapsed={!mobilePaletteOpen ? "true" : "false"}
            style={styles.sidebar}
          >
            <div
              data-exam-palette-card
              style={{
                ...styles.paletteCard,
                background: colors.card,
                border: `1px solid ${colors.border}`,
                boxShadow: colors.shadow,
              }}
            >
              <div data-exam-palette-header style={styles.paletteHeader}>
                <div>
                  <h3
                    style={{
                      ...styles.paletteTitle,
                      color: colors.text,
                    }}
                  >
                    Question Palette
                  </h3>

                  <p
                    data-exam-palette-subtitle
                    style={{
                      ...styles.paletteSubtitle,
                      color: colors.muted,
                    }}
                  >
                    Jump to any question
                  </p>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <div
                    style={{
                      ...styles.paletteCount,
                      background: darkMode ? "rgba(37,99,235,0.15)" : "#eff6ff",
                      color: colors.blue,
                    }}
                  >
                    {answeredCount}/{questions.length}
                  </div>
                  <button
                    type="button"
                    aria-expanded={mobilePaletteOpen}
                    onClick={() => setMobilePaletteOpen((open) => !open)}
                    className="exam-mobile-palette-toggle"
                    style={{
                      background: colors.soft,
                      border: `1px solid ${colors.border}`,
                      color: colors.text,
                    }}
                  >
                    {mobilePaletteOpen ? "Hide ▲" : "Jump ▾"}
                  </button>
                </div>
              </div>

              {/* LEGEND */}

              <div
                data-exam-legend
                style={{
                  ...styles.legend,
                  background: colors.soft,
                }}
              >
                <Legend
                  color="#16a34a"
                  label="Answered"
                  textColor={colors.muted}
                />

                <Legend
                  color="#9333ea"
                  label="Review"
                  textColor={colors.muted}
                />

                <Legend
                  color="#ea580c"
                  label="Answered + Review"
                  textColor={colors.muted}
                />

                <Legend
                  color={pureBlack ? "#52525b" : darkMode ? "#475569" : "#cbd5e1"}
                  label="Unanswered"
                  textColor={colors.muted}
                />
              </div>

              {/* PALETTE */}

              <div data-exam-palette-grid style={styles.paletteGrid}>
                {visibleQuestionIndexes.map((index) => {
                  const q = questions[index];
                  return (
                    <QuestionPaletteButton
                      key={q.id}
                      index={index}
                      isCurrent={currentQuestion === index}
                      isAnswered={Boolean(selectedAnswers[q.id])}
                      isReview={Boolean(markedForReview[q.id])}
                      disabled={timeLeft === 0 || submissionInProgress}
                      colors={paletteColors}
                      onNavigate={handlePaletteNavigation}
                    />
                  );
                })}
              </div>

              {/* PALETTE FOOTER */}

              <div
                data-exam-palette-footer
                style={{
                  ...styles.paletteFooter,
                  borderTop: `1px solid ${colors.border}`,
                }}
              >
                <span>{reviewCount} marked</span>

                <span>{unansweredCount} unanswered</span>
              </div>
            </div>
          </aside>
        </div>
        {standaloneDescriptiveTasks.length > 0 && (
          <section
            data-exam-standalone-tasks
            aria-label="Written response tasks"
            className="mx-auto mt-6 w-full max-w-7xl px-4 sm:px-6"
          >
            <div
              className="space-y-6 rounded-3xl border p-6 sm:p-8"
              style={{
                background: colors.card,
                borderColor: colors.border,
                color: colors.text,
              }}
            >
              <div>
                <h2 className="text-xl font-black">Written response tasks</h2>
                <p className="mt-2 text-sm" style={{ color: colors.muted }}>
                  These responses are autosaved and excluded from automatic
                  scoring pending manual evaluation.
                </p>
              </div>
              {standaloneDescriptiveTasks.map((task) => (
                <DescriptiveResponse
                  key={task.key}
                  label={task.label}
                  prompt={task.prompt}
                  value={descriptiveAnswers[task.key] ?? ""}
                  onChange={(value) => {
                    if (timeLeft === 0 || submissionInProgress) return;
                    const updatedAnswers = {
                      ...descriptiveAnswers,
                      [task.key]: value,
                    };
                    setDescriptiveAnswers(updatedAnswers);
                    setDescriptiveSaveState("idle");
                  }}
                  disabled={timeLeft === 0}
                  textColor={colors.text}
                  borderColor={colors.border}
                />
              ))}
              <p
                aria-live="polite"
                className="text-xs"
                style={{ color: colors.muted }}
              >
                {descriptiveSaveState === "saving"
                  ? "Saving written responses…"
                  : descriptiveSaveState === "saved"
                    ? "Written responses saved"
                    : descriptiveSaveState === "error"
                      ? "Could not save written responses. Check your connection."
                      : "Changes are saved automatically."}
              </p>
            </div>
          </section>
        )}
      </main>

      {/* =========================
          SUBMIT MODAL
      ========================= */}

      <MotionPresence present={showSubmitModal}>
        {showSubmitModal && (
          <div
            style={{
              ...styles.modalOverlay,
              background: colors.overlay,
            }}
          >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="submit-test-title"
            style={{
              ...styles.modalCard,
              background: colors.cardStrong,
              border: `1px solid ${colors.border}`,
              boxShadow: "0 30px 100px rgba(0,0,0,0.35)",
            }}
          >
            <div style={styles.modalIcon}>✓</div>

            <h2
              id="submit-test-title"
              style={{
                ...styles.modalTitle,
                color: colors.text,
              }}
            >
              {timeLeft === 0 ? "Time is up" : "Submit Test?"}
            </h2>

            <p
              style={{
                ...styles.modalText,
                color: colors.muted,
              }}
            >
              {timeLeft === 0
                ? "Your answers are locked. The test is being finalized automatically. If the connection failed, retry the submission."
                : "Are you sure you want to submit this test? Once submitted, you cannot change your answers."}
            </p>

            <div style={styles.modalStats}>
              <div
                style={{
                  ...styles.modalStatsBox,
                  background: colors.soft,
                  border: `1px solid ${colors.border}`,
                }}
              >
                <span
                  style={{
                    color: colors.muted,
                  }}
                >
                  Answered
                </span>

                <strong
                  style={{
                    color: colors.green,
                  }}
                >
                  {answeredCount}
                </strong>
              </div>

              <div
                style={{
                  ...styles.modalStatsBox,
                  background: colors.soft,
                  border: `1px solid ${colors.border}`,
                }}
              >
                <span
                  style={{
                    color: colors.muted,
                  }}
                >
                  Unanswered
                </span>

                <strong
                  style={{
                    color: colors.orange,
                  }}
                >
                  {unansweredCount}
                </strong>
              </div>

              <div
                style={{
                  ...styles.modalStatsBox,
                  background: colors.soft,
                  border: `1px solid ${colors.border}`,
                }}
              >
                <span
                  style={{
                    color: colors.muted,
                  }}
                >
                  Review
                </span>

                <strong
                  style={{
                    color: colors.review,
                  }}
                >
                  {reviewCount}
                </strong>
              </div>

              <div
                style={{
                  ...styles.modalStatsBox,
                  background: colors.soft,
                  border: `1px solid ${colors.border}`,
                }}
              >
                <span
                  style={{
                    color: colors.muted,
                  }}
                >
                  Time Left
                </span>

                <strong
                  style={{
                    color: colors.blue,
                  }}
                >
                  <CountdownText store={countdownStore} />
                </strong>
              </div>
            </div>

            <div style={styles.modalActions}>
              {submissionError && (
                <p
                  role="alert"
                  style={{
                    color: colors.orange,
                    margin: "0 0 12px",
                    width: "100%",
                  }}
                >
                  {submissionError}
                </p>
              )}

              <button
                onClick={() => {
                  if (timeLeft === 0) return;
                  setShowSubmitModal(false);
                }}
                disabled={timeLeft === 0 || submissionInProgress}
                style={{
                  ...styles.cancelButton,
                  background: colors.option,
                  color: colors.text,
                  border: `1px solid ${colors.border}`,
                }}
              >
                Continue Test
              </button>

              <button
                onClick={() => void submitTestRef.current(timeLeft === 0)}
                disabled={submissionInProgress}
                style={styles.confirmSubmitButton}
              >
                {submissionInProgress
                  ? "Submitting…"
                  : timeLeft === 0
                    ? "Retry Submission"
                    : "Yes, Submit"}
              </button>
            </div>
          </div>
          </div>
        )}
      </MotionPresence>

      <MotionPresence
        present={showQuitConfirmation && !submissionInProgress}
      >
        {showQuitConfirmation && !submissionInProgress && (
          <div
            style={{
              ...styles.modalOverlay,
              background: colors.overlay,
            }}
          >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="quit-test-title"
            aria-describedby="quit-test-description"
            style={{
              ...styles.modalCard,
              background: colors.cardStrong,
              border: `1px solid ${colors.border}`,
              boxShadow: "0 30px 100px rgba(0,0,0,0.35)",
            }}
          >
            <div style={styles.quitModalIcon}>!</div>
            <h2
              id="quit-test-title"
              style={{ ...styles.modalTitle, color: colors.text }}
            >
              Quit Test?
            </h2>
            <p
              id="quit-test-description"
              style={{ ...styles.modalText, color: colors.muted }}
            >
              Quitting ends this attempt. It will not be resumable, and you
              will return to mock test selection.
            </p>
            {abandonmentError && (
              <p role="alert" style={{ ...styles.modalText, color: colors.orange }}>
                {abandonmentError}
              </p>
            )}
            <div style={styles.modalActions}>
              <button
                autoFocus
                type="button"
                onClick={() => {
                  setAbandonmentError("");
                  setShowQuitConfirmation(false);
                }}
                disabled={abandonmentInProgress}
                style={{
                  ...styles.cancelButton,
                  background: colors.option,
                  color: colors.text,
                  border: `1px solid ${colors.border}`,
                }}
              >
                No, Continue Test
              </button>
              <button
                type="button"
                onClick={() => void leaveActiveTest()}
                disabled={abandonmentInProgress || submissionInProgress}
                style={styles.quitTestButton}
              >
                {abandonmentInProgress ? "Quitting…" : "Yes, Quit Test"}
              </button>
              {attemptApiBasePath && (
                <button
                  type="button"
                  onClick={() => void saveAndExitCustomPaper()}
                  disabled={abandonmentInProgress || submissionInProgress}
                  style={{
                    ...styles.nextButton,
                    width: "100%",
                  }}
                >
                  Save & Exit (Resume Later)
                </button>
              )}
            </div>
          </div>
          </div>
        )}
      </MotionPresence>

      {/* RESPONSIVE CSS */}

      <style jsx global>{`
        * {
          box-sizing: border-box;
        }

        body {
          margin: 0;
        }

        button {
          font-family: inherit;
        }

        button:active {
          transform: translateY(1px);
        }

        @media (max-width: 1050px) {
          .mock-layout {
            grid-template-columns: 1fr;
          }
        }

        @media (max-width: 1050px) {
          aside {
            width: 100%;
          }
        }

        @media (max-width: 700px) {
          header {
            padding: 14px 16px !important;
          }

          .mock-mobile-stats {
            grid-template-columns: repeat(2, 1fr) !important;
          }
        }
      `}</style>
    </>
  );
}

/* =========================
   LEGEND COMPONENT
========================= */

function Legend({
  color,
  label,
  textColor,
}: {
  color: string;
  label: string;
  textColor: string;
}) {
  return (
    <div style={styles.legendItem}>
      <span
        style={{
          ...styles.legendDot,
          background: color,
        }}
      />

      <span
        style={{
          color: textColor,
        }}
      >
        {label}
      </span>
    </div>
  );
}

/* =========================
   STYLES
========================= */

const styles: Record<string, CSSProperties> = {
  page: {
    minHeight: "100vh",
    fontFamily:
      "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    paddingBottom: "60px",
  },

  header: {
    position: "sticky",
    top: 0,
    zIndex: 50,
    padding: "15px 4%",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "18px",
    flexWrap: "wrap",
  },

  brand: {
    display: "flex",
    alignItems: "center",
    gap: "12px",
  },

  brandIcon: {
    width: "44px",
    height: "44px",
    borderRadius: "14px",
    background: "linear-gradient(135deg, #2563eb, #7c3aed)",
    color: "#fff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "21px",
    fontWeight: 900,
    boxShadow: "0 10px 30px rgba(37,99,235,0.28)",
  },

  brandTitle: {
    margin: 0,
    fontSize: "20px",
    fontWeight: 900,
    letterSpacing: "-0.5px",
  },

  brandSubtitle: {
    margin: "3px 0 0",
    fontSize: "12px",
    fontWeight: 600,
  },

  headerRight: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    flexWrap: "wrap",
  },

  themeButton: {
    minHeight: "42px",
    padding: "9px 14px",
    borderRadius: "12px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "7px",
    fontSize: "12px",
    fontWeight: 800,
    cursor: "pointer",
    transition: "all 0.2s ease",
  },

  timerBox: {
    minHeight: "42px",
    padding: "7px 13px",
    borderRadius: "12px",
    display: "flex",
    alignItems: "center",
    gap: "9px",
  },

  timerLabel: {
    display: "block",
    fontSize: "8px",
    fontWeight: 800,
    letterSpacing: "0.7px",
  },

  topStatsWrapper: {
    width: "92%",
    maxWidth: "1400px",
    margin: "18px auto 0",
    display: "grid",
    gridTemplateColumns: "repeat(4, 1fr)",
    gap: "10px",
  },

  statBox: {
    padding: "13px 16px",
    borderRadius: "14px",
    display: "flex",
    flexDirection: "column",
    gap: "3px",
  },

  statLabel: {
    fontSize: "9px",
    fontWeight: 800,
    letterSpacing: "0.7px",
  },

  progressWrapper: {
    width: "92%",
    maxWidth: "1400px",
    margin: "20px auto 0",
  },

  progressInfo: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: "8px",
    fontSize: "12px",
    fontWeight: 600,
  },

  progressTrack: {
    height: "7px",
    borderRadius: "999px",
    overflow: "hidden",
  },

  progressFill: {
    height: "100%",
    background: "linear-gradient(90deg, #2563eb, #7c3aed)",
    borderRadius: "999px",
    transition: "width 0.25s ease",
  },

  layout: {
    width: "92%",
    maxWidth: "1400px",
    margin: "22px auto 0",
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) 350px",
    gap: "20px",
    alignItems: "start",
  },

  questionArea: {
    minWidth: 0,
  },

  questionCard: {
    borderRadius: "22px",
    overflow: "hidden",
  },

  questionHeader: {
    padding: "18px 24px",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "12px",
    flexWrap: "wrap",
  },

  questionNumber: {
    fontSize: "15px",
    fontWeight: 900,
  },

  statusGroup: {
    display: "flex",
    gap: "7px",
    flexWrap: "wrap",
  },

  statusBadge: {
    padding: "6px 10px",
    borderRadius: "999px",
    fontSize: "10px",
    fontWeight: 800,
  },

  questionBody: {
    padding: "30px 28px",
  },

  questionText: {
    margin: "0 0 26px",
    fontSize: "21px",
    lineHeight: 1.55,
    fontWeight: 750,
  },

  optionsContainer: {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  },

  option: {
    width: "100%",
    minHeight: "64px",
    padding: "12px 15px",
    borderRadius: "15px",
    display: "flex",
    alignItems: "center",
    gap: "13px",
    textAlign: "left",
    cursor: "pointer",
    transition: "all 0.18s ease",
    fontSize: "15px",
  },

  optionLetter: {
    width: "36px",
    height: "36px",
    minWidth: "36px",
    borderRadius: "10px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontWeight: 900,
    fontSize: "13px",
  },

  optionText: {
    flex: 1,
    lineHeight: 1.45,
  },

  checkmark: {
    width: "26px",
    height: "26px",
    minWidth: "26px",
    borderRadius: "50%",
    background: "#2563eb",
    color: "#ffffff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "13px",
    fontWeight: 900,
  },

  actionBar: {
    padding: "14px 24px",
    display: "flex",
    alignItems: "center",
    gap: "9px",
    flexWrap: "wrap",
  },

  secondaryAction: {
    padding: "10px 13px",
    borderRadius: "11px",
    fontSize: "11px",
    fontWeight: 800,
    cursor: "pointer",
    transition: "all 0.18s ease",
  },

  navigation: {
    padding: "15px 24px",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "10px",
    flexWrap: "wrap",
  },

  navButton: {
    padding: "11px 17px",
    borderRadius: "11px",
    fontWeight: 800,
    cursor: "pointer",
  },

  navCounter: {
    fontSize: "12px",
    fontWeight: 800,
  },

  nextButton: {
    padding: "11px 19px",
    borderRadius: "11px",
    border: "none",
    background: "linear-gradient(135deg,#2563eb,#4f46e5)",
    color: "#ffffff",
    fontWeight: 800,
    cursor: "pointer",
    boxShadow: "0 8px 20px rgba(37,99,235,0.22)",
  },

  submitButton: {
    padding: "11px 19px",
    borderRadius: "11px",
    border: "none",
    background: "linear-gradient(135deg,#16a34a,#15803d)",
    color: "#ffffff",
    fontWeight: 800,
    cursor: "pointer",
    boxShadow: "0 8px 20px rgba(22,163,74,0.20)",
  },

  sidebar: {
    minWidth: 0,
    position: "sticky",
    top: "82px",
  },

  paletteCard: {
    borderRadius: "22px",
    padding: "20px",
  },

  paletteHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "10px",
    marginBottom: "16px",
  },

  paletteTitle: {
    margin: 0,
    fontSize: "17px",
    fontWeight: 900,
  },

  paletteSubtitle: {
    margin: "4px 0 0",
    fontSize: "11px",
  },

  paletteCount: {
    padding: "7px 10px",
    borderRadius: "9px",
    fontSize: "11px",
    fontWeight: 900,
  },

  legend: {
    display: "flex",
    flexDirection: "column",
    gap: "9px",
    padding: "12px",
    borderRadius: "12px",
    marginBottom: "16px",
  },

  legendItem: {
    display: "flex",
    alignItems: "center",
    gap: "7px",
    fontSize: "10px",
    fontWeight: 700,
  },

  legendDot: {
    width: "8px",
    height: "8px",
    minWidth: "8px",
    borderRadius: "50%",
  },

  paletteGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(5, 1fr)",
    gap: "8px",
    maxHeight: "470px",
    overflowY: "auto",
    paddingRight: "3px",
  },

  paletteButton: {
    position: "relative",
    height: "39px",
    borderRadius: "10px",
    fontSize: "11px",
    fontWeight: 900,
    cursor: "pointer",
    transition: "all 0.15s ease",
  },

  paletteCurrent: {
    background: "#2563eb",
    color: "#ffffff",
    border: "2px solid #1d4ed8",
    boxShadow: "0 6px 16px rgba(37,99,235,0.25)",
  },

  paletteAnswered: {
    background: "#dcfce7",
    color: "#15803d",
    border: "1px solid #86efac",
  },

  reviewDot: {
    position: "absolute",
    right: "4px",
    top: "4px",
    width: "5px",
    height: "5px",
    borderRadius: "50%",
    background: "#ffffff",
  },

  paletteFooter: {
    marginTop: "16px",
    paddingTop: "13px",
    display: "flex",
    justifyContent: "space-between",
    gap: "10px",
    fontSize: "10px",
    fontWeight: 700,
  },

  loadingPage: {
    minHeight: "100vh",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "20px",
  },

  loadingCard: {
    width: "100%",
    maxWidth: "420px",
    padding: "42px",
    borderRadius: "22px",
    textAlign: "center",
  },

  spinner: {
    width: "44px",
    height: "44px",
    margin: "0 auto",
    border: "4px solid",
    borderTop: "4px solid",
    borderRadius: "50%",
    animation: "spin 0.8s linear infinite",
  },

  errorCard: {
    width: "100%",
    maxWidth: "430px",
    padding: "40px",
    borderRadius: "22px",
    textAlign: "center",
  },

  errorIcon: {
    width: "46px",
    height: "46px",
    margin: "0 auto",
    borderRadius: "50%",
    background: "#fee2e2",
    color: "#dc2626",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontWeight: 900,
    fontSize: "20px",
  },

  modalOverlay: {
    position: "fixed",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "20px",
    zIndex: 1000,
  },

  modalCard: {
    width: "100%",
    maxWidth: "500px",
    borderRadius: "24px",
    padding: "30px",
    textAlign: "center",
  },

  modalIcon: {
    width: "52px",
    height: "52px",
    margin: "0 auto 15px",
    borderRadius: "16px",
    background: "linear-gradient(135deg,#2563eb,#4f46e5)",
    color: "#ffffff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "22px",
    fontWeight: 900,
  },

  modalTitle: {
    margin: "0 0 8px",
    fontSize: "23px",
    fontWeight: 900,
  },

  modalText: {
    margin: "0 0 22px",
    fontSize: "13px",
    lineHeight: 1.6,
  },

  modalStats: {
    display: "grid",
    gridTemplateColumns: "repeat(2, 1fr)",
    gap: "10px",
    marginBottom: "22px",
  },

  modalStatsBox: {
    borderRadius: "12px",
    padding: "12px",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },

  modalActions: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "10px",
  },

  cancelButton: {
    padding: "12px 15px",
    borderRadius: "11px",
    fontWeight: 800,
    cursor: "pointer",
  },

  confirmSubmitButton: {
    padding: "12px 15px",
    borderRadius: "11px",
    border: "none",
    background: "linear-gradient(135deg,#16a34a,#15803d)",
    color: "#ffffff",
    fontWeight: 800,
    cursor: "pointer",
    boxShadow: "0 8px 20px rgba(22,163,74,0.20)",
  },

  quitModalIcon: {
    width: "52px",
    height: "52px",
    margin: "0 auto 15px",
    borderRadius: "16px",
    background: "rgba(245,158,11,0.14)",
    color: "#f59e0b",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "22px",
    fontWeight: 900,
  },

  quitTestButton: {
    padding: "12px 15px",
    borderRadius: "11px",
    border: "none",
    background: "linear-gradient(135deg,#dc2626,#b91c1c)",
    color: "#ffffff",
    fontWeight: 800,
    cursor: "pointer",
  },
};
