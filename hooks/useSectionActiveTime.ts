"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  SectionTimingIdentity,
  SectionTimingRecord,
} from "@/lib/section-timing";

type PendingCheckpoint = {
  checkpointId: string;
  sectionKey: string;
  sectionName: string;
  questionId: number;
  activeSeconds: number;
  visitCount: 0 | 1;
  firstViewedAt: string | null;
  lastViewedAt: string;
};

type PendingQuestionTiming = {
  sectionKey: string;
  sectionName: string;
  questionId: number;
  activeMilliseconds: number;
  visitCount: number;
  firstViewedAt: string | null;
  lastViewedAt: string;
};

type PersistedState = {
  version: 2;
  queue: PendingCheckpoint[];
  pending: PendingQuestionTiming[];
};

type TimingResponse = {
  error?: string;
  code?: string;
  timings?: unknown;
  questionTimings?: unknown;
  checkpointId?: string;
  duplicate?: boolean;
};

type ActiveSegment = {
  section: SectionTimingIdentity;
  questionId: number;
  lastTick: number;
};

const checkpointIntervalMilliseconds = 10_000;
const requestTimeoutMilliseconds = 20_000;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getQuestionKey(sectionKey: string, questionId: number) {
  return JSON.stringify([sectionKey, questionId]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSectionTimingRecord(value: unknown): value is SectionTimingRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.section_key === "string" &&
    typeof value.section_name === "string" &&
    typeof value.active_time_seconds === "number" &&
    Number.isSafeInteger(value.active_time_seconds) &&
    value.active_time_seconds >= 0 &&
    (value.last_active_at === null ||
      (typeof value.last_active_at === "string" &&
        Number.isFinite(Date.parse(value.last_active_at))))
  );
}

function isQuestionTimingRecord(value: unknown) {
  return (
    isRecord(value) &&
    typeof value.question_id === "number" &&
    Number.isSafeInteger(value.question_id) &&
    value.question_id > 0 &&
    typeof value.section_key === "string" &&
    typeof value.section_name === "string" &&
    typeof value.active_time_seconds === "number" &&
    Number.isSafeInteger(value.active_time_seconds) &&
    value.active_time_seconds >= 0 &&
    typeof value.visit_count === "number" &&
    Number.isSafeInteger(value.visit_count) &&
    value.visit_count >= 0 &&
    (value.first_viewed_at === null ||
      (typeof value.first_viewed_at === "string" &&
        Number.isFinite(Date.parse(value.first_viewed_at)))) &&
    typeof value.last_viewed_at === "string" &&
    Number.isFinite(Date.parse(value.last_viewed_at))
  );
}

function isPendingCheckpoint(value: unknown): value is PendingCheckpoint {
  return (
    isRecord(value) &&
    typeof value.checkpointId === "string" &&
    uuidPattern.test(value.checkpointId) &&
    typeof value.sectionKey === "string" &&
    typeof value.sectionName === "string" &&
    typeof value.questionId === "number" &&
    Number.isSafeInteger(value.questionId) &&
    value.questionId > 0 &&
    typeof value.activeSeconds === "number" &&
    Number.isSafeInteger(value.activeSeconds) &&
    value.activeSeconds >= 0 &&
    (value.visitCount === 0 || value.visitCount === 1) &&
    (value.firstViewedAt === null ||
      (typeof value.firstViewedAt === "string" &&
        Number.isFinite(Date.parse(value.firstViewedAt)))) &&
    typeof value.lastViewedAt === "string" &&
    Number.isFinite(Date.parse(value.lastViewedAt)) &&
    (value.activeSeconds > 0 || value.visitCount === 1) &&
    ((value.visitCount === 0 && value.firstViewedAt === null) ||
      (value.visitCount === 1 && value.firstViewedAt !== null))
  );
}

function isPendingQuestionTiming(value: unknown): value is PendingQuestionTiming {
  return (
    isRecord(value) &&
    typeof value.sectionKey === "string" &&
    typeof value.sectionName === "string" &&
    typeof value.questionId === "number" &&
    Number.isSafeInteger(value.questionId) &&
    value.questionId > 0 &&
    typeof value.activeMilliseconds === "number" &&
    Number.isFinite(value.activeMilliseconds) &&
    value.activeMilliseconds >= 0 &&
    typeof value.visitCount === "number" &&
    Number.isSafeInteger(value.visitCount) &&
    value.visitCount >= 0 &&
    (value.firstViewedAt === null ||
      (typeof value.firstViewedAt === "string" &&
        Number.isFinite(Date.parse(value.firstViewedAt)))) &&
    typeof value.lastViewedAt === "string" &&
    Number.isFinite(Date.parse(value.lastViewedAt))
  );
}

function makeCheckpoint(
  timing: PendingQuestionTiming,
  activeSeconds: number,
  lastViewedAt: string,
): PendingCheckpoint {
  const visitCount = timing.visitCount > 0 ? 1 : 0;
  return {
    checkpointId: crypto.randomUUID(),
    sectionKey: timing.sectionKey,
    sectionName: timing.sectionName,
    questionId: timing.questionId,
    activeSeconds,
    visitCount,
    firstViewedAt: visitCount === 1 ? timing.firstViewedAt : null,
    lastViewedAt,
  };
}

export default function useSectionActiveTime({
  enabled,
  attemptId,
  submissionKey,
  apiUrl,
  storageKey,
  section,
  questionId,
}: {
  enabled: boolean;
  attemptId: string | null;
  submissionKey: string | null;
  apiUrl: string;
  storageKey: string;
  section: SectionTimingIdentity | null;
  questionId: number | null;
}) {
  const [documentVisible, setDocumentVisible] = useState(false);
  const [lockHeld, setLockHeld] = useState(false);
  const [serverAttemptActive, setServerAttemptActive] = useState(true);
  const [restoredAttemptId, setRestoredAttemptId] = useState<string | null>(null);
  const [timingError, setTimingError] = useState("");
  const serverAttemptActiveRef = useRef(true);
  const pendingByQuestion = useRef(new Map<string, PendingQuestionTiming>());
  const queue = useRef<PendingCheckpoint[]>([]);
  const activeSegment = useRef<ActiveSegment | null>(null);
  const timingReady = useRef(false);
  const loadingState = useRef(false);
  const flushing = useRef<Promise<boolean> | null>(null);
  const retryAfter = useRef(0);
  const retryDelay = useRef(1000);
  const lockRelease = useRef<(() => void) | null>(null);
  const loadStateCallback = useRef<() => Promise<void>>(async () => {});
  const flushCallback = useRef<(keepalive?: boolean) => Promise<boolean>>(
    async () => false,
  );
  const latestValues = useRef({
    enabled,
    attemptId,
    submissionKey,
    apiUrl,
    storageKey,
    section,
    questionId,
    documentVisible,
    lockHeld,
  });

  useEffect(() => {
    latestValues.current = {
      enabled,
      attemptId,
      submissionKey,
      apiUrl,
      storageKey,
      section,
      questionId,
      documentVisible,
      lockHeld,
    };
  }, [
    apiUrl,
    attemptId,
    documentVisible,
    enabled,
    lockHeld,
    questionId,
    section,
    storageKey,
    submissionKey,
  ]);

  const persist = useCallback(() => {
    const currentStorageKey = latestValues.current.storageKey;
    if (!currentStorageKey) return;
    try {
      const state: PersistedState = {
        version: 2,
        queue: queue.current,
        pending: [...pendingByQuestion.current.values()],
      };
      sessionStorage.setItem(currentStorageKey, JSON.stringify(state));
    } catch (error) {
      console.error("Unable to persist local timing checkpoints:", error);
      setTimingError("Timing is not saved locally. Keep this tab open.");
    }
  }, []);

  const loadPersistedState = useCallback(() => {
    const currentStorageKey = latestValues.current.storageKey;
    if (!currentStorageKey) return;

    try {
      const saved = sessionStorage.getItem(currentStorageKey);
      if (!saved) return;
      const parsed: unknown = JSON.parse(saved);
      if (!isRecord(parsed) || !Array.isArray(parsed.queue)) {
        throw new Error("Stored timing data has an invalid format.");
      }

      if (parsed.version === 2) {
        if (
          !parsed.queue.every(isPendingCheckpoint) ||
          !Array.isArray(parsed.pending) ||
          !parsed.pending.every(isPendingQuestionTiming)
        ) {
          throw new Error("Stored timing checkpoints are invalid.");
        }
        queue.current = parsed.queue;
        pendingByQuestion.current = new Map(
          parsed.pending.map((timing) => [
            getQuestionKey(timing.sectionKey, timing.questionId),
            timing,
          ]),
        );
        return;
      }

      const legacyQueue = parsed.queue.flatMap((item) => {
        if (
          !isRecord(item) ||
          typeof item.sectionKey !== "string" ||
          typeof item.sectionName !== "string" ||
          typeof item.questionId !== "number" ||
          !Number.isSafeInteger(item.questionId) ||
          item.questionId <= 0 ||
          typeof item.activeSeconds !== "number" ||
          !Number.isSafeInteger(item.activeSeconds) ||
          item.activeSeconds <= 0 ||
          typeof item.checkpointAt !== "string" ||
          !Number.isFinite(Date.parse(item.checkpointAt))
        ) {
          return [];
        }
        return [{
          checkpointId: crypto.randomUUID(),
          sectionKey: item.sectionKey,
          sectionName: item.sectionName,
          questionId: item.questionId,
          activeSeconds: item.activeSeconds,
          visitCount: 0 as const,
          firstViewedAt: null,
          lastViewedAt: item.checkpointAt,
        }];
      });
      queue.current = legacyQueue;
      pendingByQuestion.current.clear();
      persist();
    } catch (error) {
      console.error("Unable to restore local timing checkpoints:", error);
      setTimingError(
        "Saved timing could not be restored; new timing will still be recorded.",
      );
      queue.current = [];
      pendingByQuestion.current.clear();
      persist();
    }
  }, [persist]);

  const enqueue = useCallback(
    (
      timing: PendingQuestionTiming,
      activeSeconds: number,
      lastViewedAt: string,
    ) => {
      const checkpoint = makeCheckpoint(timing, activeSeconds, lastViewedAt);
      queue.current.push(checkpoint);
      persist();
      if (timingReady.current) void flushCallback.current();
    },
    [persist],
  );

  const flushPending = useCallback(
    (force: boolean) => {
      for (const [key, timing] of pendingByQuestion.current) {
        const wholeSeconds = Math.floor(timing.activeMilliseconds / 1000);
        if (
          wholeSeconds === 0 &&
          timing.visitCount === 0
        ) {
          continue;
        }
        if (
          !force &&
          timing.activeMilliseconds < checkpointIntervalMilliseconds
        ) {
          continue;
        }

        const activeMilliseconds = wholeSeconds * 1000;
        const remainingMilliseconds =
          timing.activeMilliseconds - activeMilliseconds;
        const remainingTiming: PendingQuestionTiming = {
          ...timing,
          activeMilliseconds: remainingMilliseconds,
          visitCount: 0,
          firstViewedAt: null,
        };
        if (remainingMilliseconds === 0) {
          pendingByQuestion.current.delete(key);
        } else {
          pendingByQuestion.current.set(key, remainingTiming);
        }
        enqueue(timing, wholeSeconds, timing.lastViewedAt);
      }
      persist();
    },
    [enqueue, persist],
  );

  const loadServerState = useCallback(async () => {
    const values = latestValues.current;
    if (
      loadingState.current ||
      !values.attemptId ||
      !values.submissionKey
    ) {
      return;
    }
    loadingState.current = true;
    try {
      const response = await fetch(
        `${values.apiUrl}?attemptId=${encodeURIComponent(values.attemptId)}&submissionKey=${encodeURIComponent(values.submissionKey)}`,
        {
          cache: "no-store",
          signal: AbortSignal.timeout(requestTimeoutMilliseconds),
        },
      );
      const payload = (await response.json()) as TimingResponse;
      if (payload.code === "attempt_inactive") {
        activeSegment.current = null;
        timingReady.current = false;
        serverAttemptActiveRef.current = false;
        lockRelease.current?.();
        setServerAttemptActive(false);
        setTimingError(payload.error ?? "This attempt is no longer active.");
        return;
      }
      if (
        !response.ok ||
        !Array.isArray(payload.timings) ||
        !payload.timings.every(isSectionTimingRecord) ||
        !Array.isArray(payload.questionTimings) ||
        !payload.questionTimings.every(isQuestionTimingRecord)
      ) {
        throw new Error(payload.error ?? "Unable to load saved test timing.");
      }

      timingReady.current = true;
      serverAttemptActiveRef.current = true;
      setServerAttemptActive(true);
      setTimingError("");
      flushPending(true);
      await flushCallback.current();
    } catch (error) {
      console.error("Unable to synchronize test timing:", error);
      setTimingError(
        error instanceof Error
          ? error.message
          : "Unable to synchronize test timing.",
      );
      timingReady.current = false;
    } finally {
      loadingState.current = false;
    }
  }, [flushPending]);
  useEffect(() => {
    loadStateCallback.current = loadServerState;
  }, [loadServerState]);

  const flush = useCallback(
    async (keepalive = false) => {
      if (flushing.current) {
        await flushing.current;
        return queue.current.length === 0;
      }
      const work = (async () => {
        const values = latestValues.current;
        if (!keepalive && Date.now() < retryAfter.current) {
          return queue.current.length === 0;
        }
        if (
          !timingReady.current ||
          !values.attemptId ||
          !values.submissionKey
        ) {
          persist();
          return queue.current.length === 0;
        }

        while (queue.current.length > 0) {
          const checkpoint = queue.current[0];
          let response: Response;
          let payload: TimingResponse;
          try {
            response = await fetch(values.apiUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              keepalive,
              signal: AbortSignal.timeout(requestTimeoutMilliseconds),
              body: JSON.stringify({
                attemptId: values.attemptId,
                submissionKey: values.submissionKey,
                ...checkpoint,
              }),
            });
            payload = (await response.json()) as TimingResponse;
          } catch (error) {
            console.error("Timing checkpoint request failed:", error);
            setTimingError("Timing is waiting for a network connection.");
            retryAfter.current = Date.now() + retryDelay.current;
            retryDelay.current = Math.min(retryDelay.current * 2, 30_000);
            persist();
            return false;
          }

          if (payload.code === "attempt_inactive") {
            activeSegment.current = null;
            timingReady.current = false;
            serverAttemptActiveRef.current = false;
            lockRelease.current?.();
            setServerAttemptActive(false);
            setTimingError(payload.error ?? "This attempt is no longer active.");
            persist();
            return false;
          }
          if (
            !response.ok ||
            payload.checkpointId !== checkpoint.checkpointId ||
            typeof payload.duplicate !== "boolean"
          ) {
            setTimingError(payload.error ?? "Unable to save test timing.");
            retryAfter.current = Date.now() + retryDelay.current;
            retryDelay.current = Math.min(retryDelay.current * 2, 30_000);
            persist();
            return false;
          }

          queue.current.shift();
          retryAfter.current = 0;
          retryDelay.current = 1000;
          persist();
          setTimingError("");
        }
        return queue.current.length === 0;
      })();
      flushing.current = work;
      try {
        return await work;
      } finally {
        if (flushing.current === work) flushing.current = null;
      }
    },
    [persist],
  );
  useEffect(() => {
    flushCallback.current = flush;
  }, [flush]);

  const accountActiveTime = useCallback(
    (forceCheckpoint: boolean, includeHiddenTransition = false) => {
      const segment = activeSegment.current;
      if (!segment) return;
      if (
        document.visibilityState !== "visible" &&
        !includeHiddenTransition
      ) {
        activeSegment.current = null;
        return;
      }

      const now = performance.now();
      const elapsed = Math.max(0, now - segment.lastTick);
      segment.lastTick = now;
      const key = getQuestionKey(
        segment.section.sectionKey,
        segment.questionId,
      );
      const timing = pendingByQuestion.current.get(key);
      if (!timing) return;
      timing.activeMilliseconds += elapsed;
      timing.lastViewedAt = new Date().toISOString();
      flushPending(forceCheckpoint);
      persist();
    },
    [flushPending, persist],
  );

  const pause = useCallback(
    (keepalive = false) => {
      accountActiveTime(true, true);
      activeSegment.current = null;
      persist();
      void flushCallback.current(keepalive);
    },
    [accountActiveTime, persist],
  );

  const pauseAndFlush = useCallback(async () => {
    accountActiveTime(true, true);
    activeSegment.current = null;
    persist();
    if (!timingReady.current) {
      await loadStateCallback.current();
    }
    await flushCallback.current(true);
    return queue.current.length === 0;
  }, [accountActiveTime, persist]);

  useEffect(() => {
    if (!attemptId) return;
    queue.current = [];
    pendingByQuestion.current.clear();
    activeSegment.current = null;
    timingReady.current = false;
    serverAttemptActiveRef.current = true;
    const timer = window.setTimeout(() => {
      loadPersistedState();
      setRestoredAttemptId(attemptId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [attemptId, loadPersistedState]);

  useEffect(() => {
    const updateVisibility = () => {
      const visible = document.visibilityState === "visible";
      if (visible) {
        setDocumentVisible(true);
        return;
      }

      accountActiveTime(true, true);
      activeSegment.current = null;
      persist();
      void flushCallback
        .current(true)
        .finally(() =>
          setDocumentVisible(document.visibilityState === "visible"),
        );
    };
    const handlePageHide = () => {
      pause(true);
      setDocumentVisible(false);
    };
    const handleOnline = () => {
      retryAfter.current = 0;
      void loadStateCallback.current();
      void flushCallback.current();
    };

    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("pageshow", updateVisibility);
    window.addEventListener("online", handleOnline);
    return () => {
      document.removeEventListener("visibilitychange", updateVisibility);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("pageshow", updateVisibility);
      window.removeEventListener("online", handleOnline);
      pause(true);
    };
  }, [accountActiveTime, pause, persist]);

  useEffect(() => {
    if (
      !enabled ||
      !serverAttemptActive ||
      !attemptId ||
      restoredAttemptId !== attemptId ||
      !documentVisible
    ) {
      lockRelease.current?.();
      lockRelease.current = null;
      return;
    }
    if (!navigator.locks) {
      window.setTimeout(
        () =>
          setTimingError(
            "This browser cannot coordinate test timing across tabs; timing is paused.",
          ),
        0,
      );
      return;
    }

    let cancelled = false;
    let acquired = false;
    let releaseCurrentLock: (() => void) | null = null;
    const lockName = `mock-test-active-timing:${attemptId}`;

    const requestLock = () => {
      if (cancelled || acquired || !documentVisible) return;
      void navigator.locks
        .request(lockName, { mode: "exclusive", ifAvailable: true }, async (lock) => {
          if (!lock || cancelled) {
            if (!cancelled) {
              window.setTimeout(
                () =>
                  setTimingError(
                    "Timing is paused because this attempt is active in another tab.",
                  ),
                0,
              );
            }
            return;
          }
          acquired = true;
          await loadStateCallback.current();
          if (cancelled || !serverAttemptActiveRef.current) return;
          setLockHeld(true);
          await new Promise<void>((resolve) => {
            releaseCurrentLock = resolve;
            lockRelease.current = resolve;
          });
          acquired = false;
          releaseCurrentLock = null;
          if (lockRelease.current) lockRelease.current = null;
          setLockHeld(false);
        })
        .catch((error: unknown) => {
          console.error("Unable to acquire the timing lock:", error);
          setTimingError("Unable to coordinate timing across browser tabs.");
        });
    };

    requestLock();
    const retryTimer = window.setInterval(requestLock, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(retryTimer);
      releaseCurrentLock?.();
      if (lockRelease.current === releaseCurrentLock) {
        lockRelease.current = null;
      }
      setLockHeld(false);
    };
  }, [
    attemptId,
    documentVisible,
    enabled,
    restoredAttemptId,
    serverAttemptActive,
  ]);

  useEffect(() => {
    const desiredQuestionId =
      typeof questionId === "number" && questionId > 0 ? questionId : null;
    const desiredSection =
      enabled &&
      serverAttemptActive &&
      documentVisible &&
      lockHeld &&
      restoredAttemptId === attemptId &&
      section &&
      desiredQuestionId !== null
        ? section
        : null;
    const current = activeSegment.current;

    if (
      current &&
      (!desiredSection ||
        current.section.sectionKey !== desiredSection.sectionKey ||
        current.questionId !== desiredQuestionId)
    ) {
      accountActiveTime(true);
      activeSegment.current = null;
      void flushCallback.current();
    }

    if (
      desiredSection &&
      desiredQuestionId !== null &&
      !activeSegment.current
    ) {
      const key = getQuestionKey(
        desiredSection.sectionKey,
        desiredQuestionId,
      );
      const now = new Date().toISOString();
      const timing = pendingByQuestion.current.get(key) ?? {
        sectionKey: desiredSection.sectionKey,
        sectionName: desiredSection.sectionName,
        questionId: desiredQuestionId,
        activeMilliseconds: 0,
        visitCount: 0,
        firstViewedAt: null,
        lastViewedAt: now,
      };
      if (timing.visitCount === 0) {
        timing.firstViewedAt = now;
      }
      timing.visitCount += 1;
      timing.lastViewedAt = now;
      pendingByQuestion.current.set(key, timing);
      activeSegment.current = {
        section: desiredSection,
        questionId: desiredQuestionId,
        lastTick: performance.now(),
      };
      persist();
    }
  }, [
    accountActiveTime,
    documentVisible,
    enabled,
    lockHeld,
    persist,
    questionId,
    restoredAttemptId,
    section,
    serverAttemptActive,
    attemptId,
  ]);

  useEffect(() => {
    if (
      !enabled ||
      !serverAttemptActive ||
      !documentVisible ||
      !lockHeld ||
      restoredAttemptId !== attemptId
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      accountActiveTime(false);
      if (queue.current.length > 0) void flushCallback.current();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [
    accountActiveTime,
    documentVisible,
    enabled,
    attemptId,
    lockHeld,
    restoredAttemptId,
    serverAttemptActive,
  ]);

  return { pauseAndFlush, timingError };
}
