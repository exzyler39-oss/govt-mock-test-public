"use client";

import Link from "@/components/MotionLink";
import { UiIcon } from "@/components/icons/UiIcons";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatNetworkErrorMessage,
  isAbortError,
  NETWORK_RECONNECTED_EVENT,
  resilientFetch,
} from "@/lib/network-resilience";
import type { PlayTogetherCatalogExamItem } from "@/lib/play-together/service";
import {
  getPlayTogetherRoomCodeValidationError,
  normalizeRoomCode,
  type PlayTogetherEligibility,
  type PlayTogetherRoomSummary,
} from "@/lib/play-together/types";

type HubPayload = {
  authenticated: boolean;
  eligibility: PlayTogetherEligibility;
  activeRoom: PlayTogetherRoomSummary | null;
  recentRooms: PlayTogetherRoomSummary[];
  schemaUnavailable: boolean;
  error?: string;
};

export default function PlayTogetherWorkspaceClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialMode = searchParams.get("mode");
  const initialCode = searchParams.get("code") ?? "";

  const [loading, setLoading] = useState(true);
  const [hub, setHub] = useState<HubPayload | null>(null);
  const [hubError, setHubError] = useState("");

  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [exams, setExams] = useState<PlayTogetherCatalogExamItem[]>([]);
  const [selectedExamSlug, setSelectedExamSlug] = useState("");
  const [selectedMockId, setSelectedMockId] = useState("");

  const [creatingRoom, setCreatingRoom] = useState(false);
  const [createError, setCreateError] = useState("");

  const [roomCodeInput, setRoomCodeInput] = useState(() =>
    initialCode ? normalizeRoomCode(initialCode) : "",
  );
  const [joiningRoom, setJoiningRoom] = useState(false);
  const [joinError, setJoinError] = useState("");
  const hubAbortRef = useRef<AbortController | null>(null);

  const loadHub = useCallback(async (showSpinner = false) => {
    if (showSpinner) {
      setLoading(true);
      setHubError("");
    }
    hubAbortRef.current?.abort();
    const controller = new AbortController();
    hubAbortRef.current = controller;

    try {
      const response = await resilientFetch("/api/play-together", {
        cache: "no-store",
        signal: controller.signal,
        timeoutMs: 12_000,
        retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
      });
      const data = (await response.json()) as HubPayload;
      if (!response.ok) {
        throw new Error(data.error ?? "Unable to load Play Together.");
      }
      if (controller.signal.aborted) return;
      setHub(data);
      setHubError("");

      if (data.authenticated && data.eligibility?.eligible) {
        setCatalogLoading(true);
        setCatalogError("");
        const catalogResponse = await resilientFetch("/api/play-together/catalog", {
          cache: "no-store",
          signal: controller.signal,
          timeoutMs: 12_000,
          retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
        });
        const catalogPayload = (await catalogResponse.json()) as {
          exams?: PlayTogetherCatalogExamItem[];
          error?: string;
        };
        if (controller.signal.aborted) return;
        if (!catalogResponse.ok) {
          setCatalogError(
            catalogPayload.error ?? "Unable to load exam mock tests.",
          );
        } else {
          const examList = catalogPayload.exams ?? [];
          setExams(examList);
          if (examList.length > 0) {
            setSelectedExamSlug((current) => current || examList[0].slug);
            const firstAccessible =
              examList[0].tests.find((t) => t.accessible) ??
              examList[0].tests[0];
            if (firstAccessible) {
              setSelectedMockId(
                (current) => current || firstAccessible.mockIdentifier,
              );
            }
          }
        }
        setCatalogLoading(false);
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      setHubError(
        formatNetworkErrorMessage(
          error,
          "Unable to load Play Together right now.",
        ),
      );
      setCatalogLoading(false);
    } finally {
      if (hubAbortRef.current === controller) {
        hubAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadHub(false);
    }, 0);
    const handleReconnected = () => {
      if (hubError) {
        void loadHub(true);
      }
    };
    window.addEventListener(NETWORK_RECONNECTED_EVENT, handleReconnected);
    return () => {
      window.clearTimeout(timer);
      hubAbortRef.current?.abort();
      window.removeEventListener(NETWORK_RECONNECTED_EVENT, handleReconnected);
    };
  }, [hubError, loadHub]);

  const selectedExam = useMemo(
    () => exams.find((exam) => exam.slug === selectedExamSlug) ?? null,
    [exams, selectedExamSlug],
  );

  const selectedTest = useMemo(
    () =>
      selectedExam?.tests.find(
        (test) => test.mockIdentifier === selectedMockId,
      ) ?? null,
    [selectedExam, selectedMockId],
  );

  async function handleCreateRoom(event: React.FormEvent) {
    event.preventDefault();
    if (creatingRoom || !selectedExamSlug || !selectedMockId) return;

    setCreatingRoom(true);
    setCreateError("");
    try {
      const response = await resilientFetch("/api/play-together/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 15_000,
        retry: false,
        body: JSON.stringify({
          examSlug: selectedExamSlug,
          mockId: selectedMockId,
        }),
      });
      const payload = (await response.json()) as {
        room?: PlayTogetherRoomSummary;
        error?: string;
      };
      if (!response.ok || !payload.room) {
        throw new Error(payload.error ?? "Unable to create Play Together room.");
      }

      router.push(
        `/play-together/room/${encodeURIComponent(payload.room.roomCode)}`,
      );
    } catch (error) {
      setCreateError(
        error instanceof Error
          ? error.message
          : "Unable to create Play Together room.",
      );
      setCreatingRoom(false);
    }
  }

  async function handleJoinRoom(event: React.FormEvent) {
    event.preventDefault();
    if (joiningRoom) return;

    const normalized = normalizeRoomCode(roomCodeInput);
    const validationError = getPlayTogetherRoomCodeValidationError(normalized);
    if (validationError) {
      setJoinError(validationError);
      return;
    }

    setJoiningRoom(true);
    setJoinError("");
    try {
      const response = await resilientFetch("/api/play-together/rooms/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 15_000,
        retry: false,
        body: JSON.stringify({ roomCode: normalized }),
      });
      const payload = (await response.json()) as {
        room?: PlayTogetherRoomSummary;
        error?: string;
      };
      if (!response.ok || !payload.room) {
        throw new Error(payload.error ?? "Unable to join room.");
      }

      router.push(
        `/play-together/room/${encodeURIComponent(payload.room.roomCode)}`,
      );
    } catch (error) {
      setJoinError(
        error instanceof Error ? error.message : "Unable to join room.",
      );
      setJoiningRoom(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#020617] px-4 py-8 text-white sm:px-6 lg:px-8 lg:py-10">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-cyan-300">
              PLUS &amp; PRO LIVE COLLABORATION
            </p>
            <h1 className="mt-1 text-3xl font-black tracking-tight text-white sm:text-4xl">
              Play Together
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-300">
              Take the exact same published mock test simultaneously with 2–3 students inside a private room, then compare your score, accuracy, and ranking.
            </p>
          </div>
          <Link
            href="/dashboard"
            className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/15 bg-white/[0.05] px-4 py-2 text-xs font-bold text-slate-200 transition hover:bg-white/[0.1]"
          >
            ← Back to Dashboard
          </Link>
        </div>

        {loading ? (
          <div className="mt-8 rounded-3xl border border-white/10 bg-white/[0.03] p-10 text-center">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-cyan-300" />
            <p className="mt-3 text-sm text-slate-300">
              Verifying Play Together eligibility...
            </p>
          </div>
        ) : hubError ? (
          <div className="mt-8 rounded-3xl border border-red-400/25 bg-red-500/10 p-6">
            <p className="text-sm font-semibold text-red-200">{hubError}</p>
            <button
              type="button"
              onClick={() => void loadHub(true)}
              className="mt-4 rounded-xl border border-red-300/35 bg-red-500/20 px-4 py-2 text-xs font-bold text-white hover:bg-red-500/30"
            >
              Retry
            </button>
          </div>
        ) : !hub?.authenticated ? (
          <section className="mt-8 rounded-3xl border border-cyan-300/25 bg-gradient-to-b from-cyan-400/[0.08] to-white/[0.02] p-6 sm:p-8">
            <h2 className="text-xl font-black text-white">
              Sign in with Plus or Pro to Play Together
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-slate-300">
              Create private rooms, invite up to 3 subscribers with a room code, start the same mock test at the exact same moment, and compare results afterward. Available exclusively for Plus (₹249) and Pro (₹379) plans.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link
                href="/login?next=/play-together"
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-gradient-to-r from-cyan-300 to-sky-400 px-5 py-2.5 text-sm font-extrabold text-slate-950 transition hover:brightness-105"
              >
                Sign in to Continue
              </Link>
              <Link
                href="/subscription#play-together-comparison"
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-white/[0.12]"
              >
                Compare Plus &amp; Pro Plans
              </Link>
            </div>
          </section>
        ) : hub?.schemaUnavailable || !hub.eligibility.eligible ? (
          <section className="mt-8 rounded-3xl border border-amber-300/25 bg-gradient-to-b from-amber-400/[0.08] to-slate-950/80 p-6 sm:p-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-300/35 bg-amber-400/15 px-3 py-1 text-xs font-extrabold text-amber-100">
              {hub?.schemaUnavailable ||
              hub.eligibility.reason === "schema_unavailable" ? (
                "Database Migration Pending"
              ) : hub.eligibility.reason === "starter_plan" ? (
                <>
                  <UiIcon name="lock" className="h-3.5 w-3.5" />
                  Starter Plan — Play Together Locked
                </>
              ) : (
                <>
                  <UiIcon name="lock" className="h-3.5 w-3.5" />
                  Plus or Pro Subscription Required
                </>
              )}
            </div>
            <h2 className="mt-3 text-2xl font-black text-white">
              {hub?.schemaUnavailable ||
              hub.eligibility.reason === "schema_unavailable"
                ? "Play Together Database Setup Pending"
                : hub.eligibility.reason === "starter_plan"
                  ? "Upgrade to Plus or Pro to Unlock Play Together"
                  : "Play Together Requires an Active Plus or Pro Plan"}
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-200">
              {hub?.schemaUnavailable ||
              hub.eligibility.reason === "schema_unavailable"
                ? "Play Together database setup is pending migration. Existing mock tests and subscriptions remain unaffected."
                : hub.eligibility.message}
            </p>
            {!hub?.schemaUnavailable &&
              hub.eligibility.reason !== "schema_unavailable" && (
                <>
                  <div className="motion-stagger-grid mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      "Create Private Room",
                      "Join Private Room",
                      "Play with 2–3 Students",
                      "Compare Room Results",
                    ].map((item) => (
                      <div
                        key={item}
                        className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-xs font-semibold text-slate-200"
                      >
                        <UiIcon name="lock" className="h-3.5 w-3.5 text-slate-400" />
                        <span>{item}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-6 flex flex-wrap gap-3">
                    <Link
                      href="/subscription#play-together-comparison"
                      className="inline-flex min-h-11 items-center justify-center rounded-xl bg-gradient-to-r from-cyan-300 to-sky-400 px-5 py-2.5 text-sm font-extrabold text-slate-950 transition hover:brightness-105"
                    >
                      Upgrade to Plus or Pro →
                    </Link>
                  </div>
                </>
              )}
          </section>
        ) : (
          <div className="mt-8 space-y-6">
            {hub.activeRoom && (
              <section className="rounded-2xl border border-emerald-300/40 bg-emerald-400/[0.1] p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-emerald-200">
                      ACTIVE ROOM IN PROGRESS
                    </p>
                    <h2 className="mt-1 text-lg font-black text-white">
                      Room {hub.activeRoom.roomCode} · {hub.activeRoom.examName} —{" "}
                      {hub.activeRoom.testTitle}
                    </h2>
                    <p className="mt-0.5 text-xs text-emerald-100/80">
                      Status: {hub.activeRoom.status.replace("_", " ").toUpperCase()}
                    </p>
                  </div>
                  <Link
                    href={`/play-together/room/${encodeURIComponent(hub.activeRoom.roomCode)}`}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl bg-emerald-300 px-5 py-2.5 text-sm font-extrabold text-slate-950 transition hover:bg-emerald-200"
                  >
                    Enter Room {hub.activeRoom.roomCode} →
                  </Link>
                </div>
              </section>
            )}

            <div className="motion-stagger-grid grid gap-6 lg:grid-cols-2">
              {/* CREATE ROOM */}
              <form
                onSubmit={handleCreateRoom}
                className={`flex flex-col rounded-3xl border p-6 ${
                  initialMode === "create"
                    ? "border-cyan-300/50 bg-gradient-to-b from-cyan-400/[0.09] to-slate-950/75"
                    : "border-white/10 bg-white/[0.03]"
                }`}
              >
                <span className="w-fit rounded-full border border-cyan-300/30 bg-cyan-400/10 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-cyan-200">
                  HOST A SESSION
                </span>
                <h2 className="mt-2.5 text-xl font-black text-white">
                  Create Private Room
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  Choose the exam and mock test. Share the private room code with 1 or 2 friends (2–3 total students).
                </p>

                {catalogLoading ? (
                  <p className="mt-6 text-xs text-slate-400">
                    Loading available exams and mock tests...
                  </p>
                ) : catalogError ? (
                  <p className="mt-6 rounded-xl border border-red-400/25 bg-red-500/10 p-3 text-xs text-red-200">
                    {catalogError}
                  </p>
                ) : (
                  <div className="mt-5 space-y-4">
                    <div>
                      <label
                        htmlFor="pt-exam-select"
                        className="block text-xs font-bold uppercase tracking-wider text-slate-300"
                      >
                        1. Select Exam
                      </label>
                      <select
                        id="pt-exam-select"
                        value={selectedExamSlug}
                        onChange={(event) => {
                          const nextSlug = event.target.value;
                          setSelectedExamSlug(nextSlug);
                          const nextExam = exams.find(
                            (item) => item.slug === nextSlug,
                          );
                          const firstTest =
                            nextExam?.tests.find((t) => t.accessible) ??
                            nextExam?.tests[0];
                          setSelectedMockId(firstTest?.mockIdentifier ?? "");
                        }}
                        className="mt-1.5 w-full rounded-xl border border-white/15 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-cyan-300 focus:outline-none"
                      >
                        {exams.map((exam) => (
                          <option key={exam.slug} value={exam.slug}>
                            {exam.name} ({exam.tests.length} mock tests)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="pt-test-select"
                        className="block text-xs font-bold uppercase tracking-wider text-slate-300"
                      >
                        2. Select Mock Test
                      </label>
                      <select
                        id="pt-test-select"
                        value={selectedMockId}
                        onChange={(event) =>
                          setSelectedMockId(event.target.value)
                        }
                        className="mt-1.5 w-full rounded-xl border border-white/15 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-cyan-300 focus:outline-none"
                      >
                        {(selectedExam?.tests ?? []).map((test) => (
                          <option
                            key={test.id}
                            value={test.mockIdentifier}
                            disabled={!test.accessible}
                          >
                            {test.title} · {test.durationMinutes} min
                            {test.totalQuestions
                              ? ` · ${test.totalQuestions} Qs`
                              : ""}
                            {!test.accessible ? " (Locked)" : ""}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedTest && (
                      <div className="rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-300">
                        Duration:{" "}
                        <strong className="text-white">
                          {selectedTest.durationMinutes} minutes
                        </strong>
                        {selectedTest.totalQuestions ? (
                          <>
                            {" · "}Questions:{" "}
                            <strong className="text-white">
                              {selectedTest.totalQuestions}
                            </strong>
                          </>
                        ) : null}
                      </div>
                    )}
                  </div>
                )}

                {createError && (
                  <p
                    role="alert"
                    className="mt-4 rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-semibold text-red-200"
                  >
                    {createError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={
                    creatingRoom ||
                    catalogLoading ||
                    !selectedExamSlug ||
                    !selectedMockId ||
                    !selectedTest?.accessible ||
                    Boolean(hub.activeRoom)
                  }
                  className="mt-auto inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-cyan-300 to-sky-400 px-5 py-2.5 text-sm font-extrabold text-slate-950 transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50 sm:mt-6"
                >
                  {creatingRoom
                    ? "Creating Room..."
                    : hub.activeRoom
                      ? "Finish or Leave Active Room First"
                      : "Create Private Room"}
                </button>
              </form>

              {/* JOIN ROOM */}
              <form
                onSubmit={handleJoinRoom}
                className={`flex flex-col rounded-3xl border p-6 ${
                  initialMode === "join"
                    ? "border-emerald-300/50 bg-gradient-to-b from-emerald-400/[0.09] to-slate-950/75"
                    : "border-white/10 bg-white/[0.03]"
                }`}
              >
                <span className="w-fit rounded-full border border-emerald-300/30 bg-emerald-400/10 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-emerald-200">
                  ENTER ROOM CODE
                </span>
                <h2 className="mt-2.5 text-xl font-black text-white">
                  Join Private Room
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  Ask the host for the 8-character room code generated when they created their room (starts with <code className="font-mono text-emerald-200">GMT</code>). Referral coupon codes cannot be used to join a room.
                </p>

                <div className="mt-5">
                  <label
                    htmlFor="pt-room-code"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-300"
                  >
                    Private Room Code (Not a Referral Coupon)
                  </label>
                  <input
                    id="pt-room-code"
                    name="playTogetherRoomCode"
                    type="text"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    data-lpignore="true"
                    value={roomCodeInput}
                    onChange={(event) => {
                      setRoomCodeInput(normalizeRoomCode(event.target.value));
                      setJoinError("");
                    }}
                    placeholder="Enter 8-character room code"
                    maxLength={15}
                    className="mt-1.5 w-full rounded-xl border border-white/15 bg-slate-950 px-4 py-3 font-mono text-base font-bold uppercase tracking-[0.18em] text-white placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-500 focus:border-emerald-300 focus:outline-none"
                  />
                  <p className="mt-2 text-[11px] text-slate-400">
                    Example format: <code className="font-mono text-slate-200">GMT7K9P2</code>. Private rooms hold 2–3 students and stay hidden from public lists; referral coupons apply only at subscription checkout.
                  </p>
                </div>

                {joinError && (
                  <p
                    role="alert"
                    className="mt-4 rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-semibold text-red-200"
                  >
                    {joinError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={
                    joiningRoom ||
                    roomCodeInput.trim().length === 0 ||
                    Boolean(hub.activeRoom)
                  }
                  className="mt-auto inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-emerald-300/40 bg-emerald-400/15 px-5 py-2.5 text-sm font-extrabold text-emerald-100 transition hover:bg-emerald-400/25 disabled:cursor-not-allowed disabled:opacity-50 sm:mt-6"
                >
                  {joiningRoom
                    ? "Joining Room..."
                    : hub.activeRoom
                      ? "Finish or Leave Active Room First"
                      : "Join Waiting Lobby"}
                </button>
              </form>
            </div>

            {hub.recentRooms.length > 0 && (
              <section className="rounded-3xl border border-white/10 bg-white/[0.02] p-6">
                <h2 className="text-base font-black text-white">
                  Recent Play Together Results
                </h2>
                <div className="mt-4 divide-y divide-white/[0.06]">
                  {hub.recentRooms.map((room) => (
                    <div
                      key={room.id}
                      className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-sm font-bold text-white">
                          {room.examName} — {room.testTitle}
                        </p>
                        <p className="text-xs text-slate-400">
                          Room {room.roomCode} · Completed
                        </p>
                      </div>
                      <Link
                        href={`/play-together/room/${encodeURIComponent(room.roomCode)}`}
                        className="inline-flex min-h-9 w-fit items-center justify-center rounded-lg border border-white/15 bg-white/[0.05] px-3.5 py-1.5 text-xs font-bold text-cyan-200 hover:bg-white/[0.1]"
                      >
                        Compare Results →
                      </Link>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
