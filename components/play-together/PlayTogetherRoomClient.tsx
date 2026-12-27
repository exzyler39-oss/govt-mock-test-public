"use client";

import Link from "@/components/MotionLink";
import { AnimatePresence, motion } from "framer-motion";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  modalBackdropMotionProps,
  modalPanelMotionProps,
} from "@/lib/spatial-motion";
import {
  formatNetworkErrorMessage,
  getNetworkProfile,
  isAbortError,
  NETWORK_RECONNECTED_EVENT,
  resilientFetch,
} from "@/lib/network-resilience";
import { createClient } from "@/lib/supabase/client";
import type { PlayTogetherRoomSnapshot } from "@/lib/play-together/types";

type Props = {
  roomCode: string;
  initialSubmissionKey?: string | null;
};

function formatDurationSeconds(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

function formatCountdown(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "00:00";
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return hrs > 0
    ? `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export default function PlayTogetherRoomClient({
  roomCode,
  initialSubmissionKey = null,
}: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<PlayTogetherRoomSnapshot | null>(
    null,
  );
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmModal, setConfirmModal] = useState<"leave" | "cancel" | null>(
    null,
  );
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [realtimeState, setRealtimeState] = useState<
    "connecting" | "live" | "reconnecting" | "offline"
  >("connecting");

  const serverClockOffsetRef = useRef(0);
  const prevStatusRef = useRef<string | null>(null);
  const autoRedirectedRef = useRef(false);
  const snapshotInFlightRef = useRef(false);
  const snapshotAbortRef = useRef<AbortController | null>(null);

  const fetchSnapshot = useCallback(async () => {
    if (snapshotInFlightRef.current) return;
    snapshotInFlightRef.current = true;
    snapshotAbortRef.current?.abort();
    const controller = new AbortController();
    snapshotAbortRef.current = controller;

    try {
      const response = await resilientFetch(
        `/api/play-together/rooms/${encodeURIComponent(roomCode)}`,
        {
          cache: "no-store",
          signal: controller.signal,
          timeoutMs: 10_000,
          retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2000 },
        },
      );
      const data = (await response.json()) as PlayTogetherRoomSnapshot & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error ?? "Unable to load Play Together room.");
      }

      if (controller.signal.aborted) return;

      if (data.serverNow) {
        const parsedServer = Date.parse(data.serverNow);
        if (Number.isFinite(parsedServer)) {
          serverClockOffsetRef.current = parsedServer - Date.now();
        }
      }

      const previousStatus = prevStatusRef.current;
      prevStatusRef.current = data.room.status;

      setSnapshot(data);
      setError("");
      setRemainingSeconds(data.remainingSeconds);

      if (
        previousStatus === "waiting" &&
        data.room.status === "in_progress" &&
        data.currentUser.participationState === "in_test" &&
        !autoRedirectedRef.current
      ) {
        autoRedirectedRef.current = true;
        router.push(
          `/test/${data.room.examSlug}/${data.room.mockIdentifier}?room=${encodeURIComponent(
            data.room.roomCode,
          )}`,
        );
      }
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      setError(
        formatNetworkErrorMessage(err, "Unable to load Play Together room."),
      );
    } finally {
      if (snapshotAbortRef.current === controller) {
        snapshotAbortRef.current = null;
      }
      snapshotInFlightRef.current = false;
      setLoading(false);
    }
  }, [roomCode, router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchSnapshot();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      snapshotAbortRef.current?.abort();
    };
  }, [fetchSnapshot]);

  // Synchronized countdown ticker using server clock offset
  useEffect(() => {
    const endsAt = snapshot?.room.endsAt;
    if (snapshot?.room.status !== "in_progress" || !endsAt) {
      return;
    }

    const endsMs = Date.parse(endsAt);
    if (!Number.isFinite(endsMs)) return;

    const tick = () => {
      const nowServerMs = Date.now() + serverClockOffsetRef.current;
      const secs = Math.max(0, Math.floor((endsMs - nowServerMs) / 1000));
      setRemainingSeconds(secs);
      if (secs === 0) {
        void fetchSnapshot();
      }
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [snapshot?.room.status, snapshot?.room.endsAt, fetchSnapshot]);

  // Supabase Realtime updates + focus/interval resilience
  const roomId = snapshot?.room.id ?? null;
  const roomStatus = snapshot?.room.status ?? null;

  useEffect(() => {
    if (!roomId || (roomStatus !== "waiting" && roomStatus !== "in_progress")) {
      return;
    }

    const syncConnectionHint = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setRealtimeState("offline");
      }
    };
    syncConnectionHint();

    const supabase = createClient();
    const channel = supabase
      .channel(`play-together-room-${roomId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "play_together_rooms",
          filter: `id=eq.${roomId}`,
        },
        () => {
          void fetchSnapshot();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "play_together_participants",
          filter: `room_id=eq.${roomId}`,
        },
        () => {
          void fetchSnapshot();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setRealtimeState(
            typeof navigator !== "undefined" && !navigator.onLine
              ? "offline"
              : "live",
          );
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setRealtimeState(
            typeof navigator !== "undefined" && !navigator.onLine
              ? "offline"
              : "reconnecting",
          );
        }
      });

    const profile = getNetworkProfile();
    const pollIntervalMs =
      realtimeState === "reconnecting"
        ? 8000
        : profile.isSlowConnection
          ? 28_000
          : 18_000;

    const fallbackInterval = setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        (typeof navigator === "undefined" || navigator.onLine)
      ) {
        void fetchSnapshot();
      }
    }, pollIntervalMs);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchSnapshot();
      }
    };
    const handleOnline = () => {
      setRealtimeState("reconnecting");
      void fetchSnapshot();
    };
    const handleOffline = () => {
      setRealtimeState("offline");
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener(NETWORK_RECONNECTED_EVENT, handleOnline);

    return () => {
      clearInterval(fallbackInterval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener(NETWORK_RECONNECTED_EVENT, handleOnline);
      void supabase.removeChannel(channel);
    };
  }, [roomId, roomStatus, realtimeState, fetchSnapshot]);

  async function handleToggleReady() {
    if (!snapshot || busyAction) return;
    setBusyAction("ready");
    setActionError("");
    try {
      const response = await resilientFetch(
        `/api/play-together/rooms/${encodeURIComponent(snapshot.room.roomCode)}/ready`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          timeoutMs: 12_000,
          retry: false,
          body: JSON.stringify({ isReady: !snapshot.currentUser.isReady }),
        },
      );
      const data = (await response.json()) as PlayTogetherRoomSnapshot & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error ?? "Unable to update Ready status.");
      }
      setSnapshot(data);
    } catch (err) {
      setActionError(
        formatNetworkErrorMessage(err, "Unable to update Ready status."),
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStartTest() {
    if (!snapshot || busyAction || !snapshot.canStart) return;
    setBusyAction("start");
    setActionError("");
    try {
      const response = await resilientFetch(
        `/api/play-together/rooms/${encodeURIComponent(snapshot.room.roomCode)}/start`,
        {
          method: "POST",
          timeoutMs: 15_000,
          retry: false,
        },
      );
      const data = (await response.json()) as PlayTogetherRoomSnapshot & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error ?? "Unable to start synchronized test.");
      }
      setSnapshot(data);
      autoRedirectedRef.current = true;
      router.push(
        `/test/${data.room.examSlug}/${data.room.mockIdentifier}?room=${encodeURIComponent(
          data.room.roomCode,
        )}`,
      );
    } catch (err) {
      setActionError(
        formatNetworkErrorMessage(
          err,
          "Unable to start synchronized test.",
        ),
      );
      setBusyAction(null);
    }
  }

  async function handleConfirmRoomAction() {
    if (!snapshot || !confirmModal || busyAction) return;
    const actionType = confirmModal;
    setBusyAction(actionType);
    setActionError("");
    try {
      const response = await resilientFetch(
        `/api/play-together/rooms/${encodeURIComponent(snapshot.room.roomCode)}/${actionType}`,
        {
          method: "POST",
          timeoutMs: 12_000,
          retry: false,
        },
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? `Unable to ${actionType} room.`);
      }
      setConfirmModal(null);
      if (actionType === "leave") {
        router.push("/play-together");
      } else {
        await fetchSnapshot();
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : `Unable to ${actionType} room.`,
      );
      setConfirmModal(null);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCopyRoomCode() {
    if (!snapshot) return;
    try {
      await navigator.clipboard.writeText(snapshot.room.roomCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  }

  const testHref = useMemo(() => {
    if (!snapshot) return null;
    return `/test/${snapshot.room.examSlug}/${snapshot.room.mockIdentifier}?room=${encodeURIComponent(
      snapshot.room.roomCode,
    )}`;
  }, [snapshot]);

  const ownResultSubmissionKey =
    snapshot?.currentUser.submissionKey ?? initialSubmissionKey ?? null;

  const ownResultHref = useMemo(() => {
    if (!snapshot || !ownResultSubmissionKey) return null;
    return `/test/${snapshot.room.examSlug}/${snapshot.room.mockIdentifier}/result?submissionKey=${encodeURIComponent(
      ownResultSubmissionKey,
    )}`;
  }, [snapshot, ownResultSubmissionKey]);

  const statusBadge = useMemo(() => {
    switch (snapshot?.room.status) {
      case "waiting":
        return {
          label: "WAITING LOBBY",
          classes:
            "border-cyan-300/35 bg-cyan-400/15 text-cyan-100",
        };
      case "in_progress":
        return {
          label: "TEST IN PROGRESS",
          classes:
            "border-emerald-300/35 bg-emerald-400/15 text-emerald-100",
        };
      case "completed":
        return {
          label: "COMPLETED",
          classes:
            "border-violet-300/35 bg-violet-400/15 text-violet-100",
        };
      case "cancelled":
        return {
          label: "CANCELLED",
          classes: "border-red-300/35 bg-red-400/15 text-red-200",
        };
      default:
        return {
          label: "EXPIRED",
          classes: "border-amber-300/35 bg-amber-400/15 text-amber-100",
        };
    }
  }, [snapshot?.room.status]);

  if (loading) {
    return (
      <main className="min-h-screen bg-[#020617] px-4 py-12 text-white">
        <div className="mx-auto max-w-4xl rounded-3xl border border-white/10 bg-white/[0.03] p-10 text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-cyan-300" />
          <p className="mt-4 text-sm text-slate-300">
            Loading Play Together room...
          </p>
        </div>
      </main>
    );
  }

  if (error || !snapshot) {
    return (
      <main className="min-h-screen bg-[#020617] px-4 py-12 text-white">
        <div className="mx-auto max-w-2xl rounded-3xl border border-red-400/25 bg-red-500/10 p-6 sm:p-8">
          <h1 className="text-xl font-black text-white">Room Unavailable</h1>
          <p className="mt-2 text-sm text-red-200">
            {error || "This Play Together room could not be loaded."}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            {error.toLowerCase().includes("join using the valid room code") && (
              <Link
                href={`/play-together?mode=join&code=${encodeURIComponent(roomCode)}`}
                className="inline-flex min-h-10 items-center justify-center rounded-xl bg-gradient-to-r from-emerald-300 to-cyan-300 px-4 py-2 text-xs font-extrabold text-slate-950"
              >
                Join Room {roomCode} →
              </Link>
            )}
            <Link
              href="/play-together"
              className="inline-flex min-h-10 items-center justify-center rounded-xl bg-cyan-300 px-4 py-2 text-xs font-extrabold text-slate-950"
            >
              Back to Play Together
            </Link>
            <button
              type="button"
              onClick={() => void fetchSnapshot()}
              className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-bold text-white"
            >
              Retry
            </button>
          </div>
        </div>
      </main>
    );
  }

  const { room, participants, currentUser, comparison } = snapshot;
  const openSlotCount = Math.max(0, room.maxParticipants - participants.length);

  return (
    <main className="min-h-screen bg-[#020617] px-4 py-8 text-white sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* TOP HEADER */}
        <section className="rounded-3xl border border-white/10 bg-gradient-to-b from-white/[0.05] to-white/[0.02] p-5 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full border px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] ${statusBadge.classes}`}
                >
                  {statusBadge.label}
                </span>
                <span className="rounded-full border border-white/15 bg-slate-950 px-3 py-0.5 font-mono text-xs font-extrabold tracking-widest text-white">
                  {room.roomCode}
                </span>
                <button
                  type="button"
                  onClick={handleCopyRoomCode}
                  className="inline-flex min-h-10 items-center rounded-lg border border-cyan-300/30 bg-cyan-400/10 px-3 py-1 text-xs font-bold text-cyan-100 hover:bg-cyan-400/20"
                >
                  {copiedCode ? "✓ Code Copied" : "Copy Code"}
                </button>
                {(room.status === "waiting" || room.status === "in_progress") && (
                  <span
                    data-play-together-sync-state={realtimeState}
                    role="status"
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                      realtimeState === "live"
                        ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
                        : realtimeState === "offline"
                          ? "border-amber-400/35 bg-amber-400/10 text-amber-200"
                          : "border-cyan-400/30 bg-cyan-400/10 text-cyan-200"
                    }`}
                  >
                    {realtimeState === "live"
                      ? "● Live Sync"
                      : realtimeState === "offline"
                        ? "Offline · Waiting to sync"
                        : "Syncing live room…"}
                  </span>
                )}
              </div>
              <h1 className="mt-2.5 text-2xl font-black tracking-tight text-white sm:text-3xl">
                {room.examName} — {room.testTitle}
              </h1>
              <p className="mt-1 text-xs text-slate-300">
                Duration:{" "}
                <strong className="text-white">
                  {Math.max(1, Math.round(room.durationSeconds / 60))} minutes
                </strong>{" "}
                · Capacity:{" "}
                <strong className="text-white">
                  {participants.length}/{room.maxParticipants} students
                </strong>{" "}
                · Private room (same exam &amp; same mock test for all)
              </p>
            </div>

            {room.status === "in_progress" && remainingSeconds !== null && (
              <div className="shrink-0 rounded-2xl border border-emerald-300/35 bg-emerald-400/10 px-4 py-2.5 text-center">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-emerald-200">
                  SYNC TIME LEFT
                </p>
                <p className="mt-0.5 font-mono text-2xl font-black tabular-nums text-white">
                  {formatCountdown(remainingSeconds)}
                </p>
              </div>
            )}
          </div>
        </section>

        {actionError && (
          <p
            role="alert"
            className="rounded-2xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm font-semibold text-red-200"
          >
            {actionError}
          </p>
        )}

        {/* WAITING LOBBY */}
        {room.status === "waiting" && (
          <>
            <section
              aria-label="Waiting Lobby Participants"
              className="rounded-3xl border border-white/10 bg-white/[0.025] p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-black text-white">
                    Participants ({participants.length}/{room.maxParticipants})
                  </h2>
                  <p className="text-xs text-slate-400">
                    Share room code <strong className="text-white">{room.roomCode}</strong> with 1 or 2 Plus/Pro friends. Live updates appear automatically.
                  </p>
                </div>
                <span className="text-xs font-semibold text-cyan-200">
                  Minimum 2 ready to start
                </span>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {participants.map((part) => (
                  <div
                    key={part.id}
                    className={`rounded-2xl border p-4 ${
                      part.isCurrentUser
                        ? "border-cyan-300/45 bg-cyan-400/[0.08]"
                        : "border-white/10 bg-slate-950/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-bold text-white">
                        {part.displayName}
                        {part.isCurrentUser ? " (You)" : ""}
                      </span>
                      {part.role === "host" && (
                        <span className="rounded-full border border-amber-300/35 bg-amber-400/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-amber-100">
                          HOST
                        </span>
                      )}
                    </div>
                    <div className="mt-3">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                          part.isReady
                            ? "border-emerald-300/40 bg-emerald-400/15 text-emerald-100"
                            : "border-white/15 bg-white/[0.05] text-slate-300"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            part.isReady ? "bg-emerald-300" : "bg-slate-400"
                          }`}
                        />
                        {part.isReady ? "Ready" : "Not Ready"}
                      </span>
                    </div>
                  </div>
                ))}

                {Array.from({ length: openSlotCount }).map((_, index) => (
                  <div
                    key={`empty-slot-${index}`}
                    className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-4 text-center"
                  >
                    <p className="text-xs font-semibold text-slate-400">
                      Waiting for player...
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Up to {room.maxParticipants} students total
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-5">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleToggleReady()}
                    className={`inline-flex min-h-11 items-center justify-center rounded-xl px-5 py-2.5 text-sm font-extrabold transition ${
                      currentUser.isReady
                        ? "border border-white/20 bg-white/[0.08] text-white hover:bg-white/[0.14]"
                        : "bg-gradient-to-r from-emerald-300 to-cyan-300 text-slate-950 hover:brightness-105"
                    } disabled:opacity-50`}
                  >
                    {busyAction === "ready"
                      ? "Updating..."
                      : currentUser.isReady
                        ? "Mark Not Ready"
                        : "Mark Ready"}
                  </button>

                  {currentUser.role === "host" && (
                    <button
                      type="button"
                      disabled={!snapshot.canStart || busyAction !== null}
                      onClick={() => void handleStartTest()}
                      className="inline-flex min-h-11 items-center justify-center rounded-xl bg-gradient-to-r from-cyan-300 to-sky-400 px-6 py-2.5 text-sm font-extrabold text-slate-950 transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {busyAction === "start"
                        ? "Starting Synchronized Test..."
                        : "Start Test Together →"}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmModal("leave")}
                    className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/15 bg-white/[0.05] px-4 py-2 text-xs font-bold text-slate-200 hover:bg-white/[0.1]"
                  >
                    Leave Room
                  </button>
                  {currentUser.role === "host" && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => setConfirmModal("cancel")}
                      className="inline-flex min-h-10 items-center justify-center rounded-xl border border-red-400/35 bg-red-500/15 px-4 py-2 text-xs font-bold text-red-200 hover:bg-red-500/25"
                    >
                      Cancel Room
                    </button>
                  )}
                </div>
              </div>

              {snapshot.startBlockedReason && (
                <p className="mt-3 text-xs text-slate-400">
                  {snapshot.startBlockedReason}
                </p>
              )}
            </section>
          </>
        )}

        {/* IN PROGRESS BANNER (RECONNECT OR WAITING FOR PEERS AFTER EARLY SUBMIT) */}
        {room.status === "in_progress" && (
          <section className="rounded-3xl border border-emerald-300/35 bg-emerald-400/[0.08] p-5 sm:p-6">
            {currentUser.participationState === "in_test" && testHref ? (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-xl font-black text-white">
                    Synchronized Test Is Active
                  </h2>
                  <p className="mt-1 text-sm text-emerald-100/85">
                    Your attempt and saved answers are preserved under your account. Rejoin immediately without losing your timer.
                  </p>
                </div>
                <Link
                  href={testHref}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-emerald-300 to-cyan-300 px-6 py-2.5 text-sm font-extrabold text-slate-950 transition hover:brightness-105"
                >
                  {currentUser.attemptId
                    ? "Resume Synchronized Test →"
                    : "Enter Synchronized Test →"}
                </Link>
              </div>
            ) : (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-xl font-black text-white">
                    Your Attempt Is{" "}
                    {currentUser.participationState === "completed"
                      ? "Submitted"
                      : "Finished"}
                  </h2>
                  <p className="mt-1 text-sm text-slate-200">
                    Other room members can continue until their timer ends. Comparison standings update automatically below.
                  </p>
                </div>
                {ownResultHref && (
                  <Link
                    href={ownResultHref}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-cyan-300/40 bg-cyan-400/15 px-5 py-2.5 text-sm font-extrabold text-cyan-100 hover:bg-cyan-400/25"
                  >
                    View My Detailed Answers →
                  </Link>
                )}
              </div>
            )}
          </section>
        )}

        {/* COMPARISON LEADERBOARD (VISIBLE WHILE FINISHING & WHEN COMPLETED) */}
        {(room.status === "in_progress" || room.status === "completed") && (
          <section
            aria-label="Room Comparison Results"
            className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.025]"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4 sm:px-6">
              <div>
                <p className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-cyan-200">
                  ROOM COMPARISON
                </p>
                <h2 className="mt-0.5 text-lg font-black text-white">
                  Participant Scores &amp; Room Ranking
                </h2>
              </div>
              {room.status === "completed" && ownResultHref && (
                <Link
                  href={ownResultHref}
                  className="inline-flex min-h-9 items-center justify-center rounded-xl border border-cyan-300/35 bg-cyan-400/10 px-4 py-1.5 text-xs font-extrabold text-cyan-100 hover:bg-cyan-400/20"
                >
                  Open My Detailed Result →
                </Link>
              )}
            </div>

            <div className="divide-y divide-white/[0.06] md:hidden">
              {comparison.map((entry) => (
                <div
                  key={`mobile-${entry.participantId}`}
                  className={`p-4 ${
                    entry.isCurrentUser ? "bg-cyan-400/[0.06]" : ""
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-sm font-black text-white">
                        {entry.rank !== null ? `#${entry.rank}` : "—"}
                      </span>
                      <span className="truncate text-sm font-bold text-white">
                        {entry.displayName}
                        {entry.isCurrentUser ? " (You)" : ""}
                      </span>
                      {entry.role === "host" ? (
                        <span className="shrink-0 rounded-full border border-amber-300/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                          Host
                        </span>
                      ) : null}
                    </div>
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        entry.participationState === "completed"
                          ? "bg-emerald-400/15 text-emerald-200"
                          : entry.participationState === "in_test"
                            ? "bg-cyan-400/15 text-cyan-200"
                            : "bg-white/10 text-slate-300"
                      }`}
                    >
                      {entry.participationState === "completed"
                        ? "Completed"
                        : entry.participationState === "in_test"
                          ? "In Test"
                          : entry.participationState === "abandoned"
                            ? "Exited"
                            : entry.participationState}
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl bg-white/[0.03] px-3 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Score
                      </span>
                      <span className="font-extrabold tabular-nums text-white">
                        {entry.score !== null ? entry.score : "—"}
                      </span>
                    </div>
                    <div className="rounded-xl bg-white/[0.03] px-3 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Accuracy
                      </span>
                      <span className="font-bold tabular-nums text-cyan-200">
                        {entry.accuracy !== null ? `${entry.accuracy}%` : "—"}
                      </span>
                    </div>
                    <div className="rounded-xl bg-white/[0.03] px-3 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Correct / Wrong
                      </span>
                      <span className="font-semibold tabular-nums text-slate-200">
                        <span className="text-emerald-300">
                          {entry.correctCount !== null ? entry.correctCount : "—"}
                        </span>{" "}
                        /{" "}
                        <span className="text-red-300">
                          {entry.wrongCount !== null ? entry.wrongCount : "—"}
                        </span>
                      </span>
                    </div>
                    <div className="rounded-xl bg-white/[0.03] px-3 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Time
                      </span>
                      <span className="font-semibold tabular-nums text-slate-300">
                        {formatDurationSeconds(entry.timeTakenSeconds)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-slate-950/60 text-[11px] font-extrabold uppercase tracking-[0.09em] text-slate-400">
                    <th className="px-4 py-3 sm:px-6">Rank</th>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Score</th>
                    <th className="px-4 py-3 text-right">Accuracy</th>
                    <th className="px-4 py-3 text-right">Correct</th>
                    <th className="px-4 py-3 text-right">Incorrect</th>
                    <th className="px-4 py-3 text-right sm:pr-6">Time Taken</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {comparison.map((entry) => (
                    <tr
                      key={entry.participantId}
                      className={
                        entry.isCurrentUser ? "bg-cyan-400/[0.06]" : undefined
                      }
                    >
                      <td className="px-4 py-3 font-black text-white sm:px-6">
                        {entry.rank !== null ? `#${entry.rank}` : "—"}
                      </td>
                      <td className="px-4 py-3 font-bold text-white">
                        {entry.displayName}
                        {entry.isCurrentUser ? " (You)" : ""}
                        {entry.role === "host" ? (
                          <span className="ml-2 rounded-full border border-amber-300/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                            Host
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            entry.participationState === "completed"
                              ? "bg-emerald-400/15 text-emerald-200"
                              : entry.participationState === "in_test"
                                ? "bg-cyan-400/15 text-cyan-200"
                                : "bg-white/10 text-slate-300"
                          }`}
                        >
                          {entry.participationState === "completed"
                            ? "Completed"
                            : entry.participationState === "in_test"
                              ? "In Test"
                              : entry.participationState === "abandoned"
                                ? "Exited"
                                : entry.participationState}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-extrabold tabular-nums text-white">
                        {entry.score !== null ? entry.score : "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-cyan-200">
                        {entry.accuracy !== null ? `${entry.accuracy}%` : "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-300">
                        {entry.correctCount !== null ? entry.correctCount : "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-red-300">
                        {entry.wrongCount !== null ? entry.wrongCount : "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-300 sm:pr-6">
                        {formatDurationSeconds(entry.timeTakenSeconds)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {(room.status === "cancelled" || room.status === "expired") && (
          <section className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 text-center">
            <h2 className="text-xl font-black text-white">
              {room.status === "cancelled"
                ? "This Room Was Cancelled"
                : "This Waiting Room Expired"}
            </h2>
            <p className="mt-2 text-sm text-slate-300">
              Create a new room or enter another friend&apos;s room code to play together.
            </p>
            <Link
              href="/play-together"
              className="mt-5 inline-flex min-h-10 items-center justify-center rounded-xl bg-cyan-300 px-5 py-2 text-xs font-extrabold text-slate-950"
            >
              Return to Play Together
            </Link>
          </section>
        )}

        <div className="flex justify-between">
          <Link
            href="/play-together"
            className="text-xs font-bold text-slate-400 hover:text-white"
          >
            ← Play Together Hub
          </Link>
          <Link
            href="/dashboard"
            className="text-xs font-bold text-slate-400 hover:text-white"
          >
            Dashboard →
          </Link>
        </div>
      </div>

      {/* CONFIRMATION DIALOG */}
      <AnimatePresence initial={false}>
        {confirmModal && (
          <motion.div
            role="dialog"
            aria-modal="true"
            onClick={(event) => {
              if (event.target === event.currentTarget && !busyAction) {
                setConfirmModal(null);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !busyAction) {
                setConfirmModal(null);
              }
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            {...modalBackdropMotionProps}
          >
            <motion.div
              className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-950 p-6 shadow-2xl"
              {...modalPanelMotionProps}
            >
              <h3 className="text-lg font-black text-white">
                {confirmModal === "cancel"
                  ? "Cancel Play Together Room?"
                  : "Leave Waiting Lobby?"}
              </h3>
              <p className="mt-2 text-sm text-slate-300">
                {confirmModal === "cancel"
                  ? "Cancelling closes this room for all waiting participants."
                  : currentUser.role === "host"
                    ? "Since you are the host, ownership will automatically transfer to the next waiting participant (or cancel if none remain)."
                    : "You will be removed from this waiting room before the test starts."}
              </p>
              <div className="mt-5 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setConfirmModal(null)}
                  className="rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-bold text-white"
                >
                  Keep Waiting
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleConfirmRoomAction()}
                  className="rounded-xl bg-red-500 px-4 py-2 text-xs font-extrabold text-white hover:bg-red-600"
                >
                  {busyAction ? "Processing..." : confirmModal === "cancel" ? "Yes, Cancel Room" : "Yes, Leave Room"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
