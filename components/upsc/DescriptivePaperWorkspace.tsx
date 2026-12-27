"use client";

import Link from "@/components/MotionLink";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Blueprint = {
  id: number;
  paper_code: string;
  paper_name: string;
  duration_minutes: number | null;
  total_marks: number | null;
  metadata: unknown;
};

type Submission = {
  id: string;
  status: string;
  created_at: string;
  submitted_at: string | null;
  evaluated_at: string | null;
  optional_subject: string | null;
  awarded_marks: number | null;
  evaluator_notes: string | null;
};

type AnswerDraft = {
  questionKey: string;
  answerText: string;
  awardedMarks?: number | null;
  evaluatorNotes?: string | null;
  evaluatedAt?: string | null;
};

type Props = {
  blueprint: Blueprint;
};

const endpoint = "/api/upsc/descriptive-submissions";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readResponse(response: Response) {
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response.");
  }
  if (!isRecord(value))
    throw new Error("The server returned an invalid response.");
  if (!response.ok) {
    throw new Error(
      typeof value.error === "string"
        ? value.error
        : "The request could not be completed.",
    );
  }
  return value;
}

function formatTime(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function displayStatus(status: string | null | undefined) {
  switch (status?.toLocaleLowerCase().replaceAll("-", "_")) {
    case "submitted":
      return "Submitted";
    case "under_review":
      return "Under Review";
    case "evaluated":
      return "Evaluated";
    default:
      return "Draft";
  }
}

function answerOrder(left: AnswerDraft, right: AnswerDraft) {
  const leftNumber = Number(left.questionKey.match(/answer-(\d+)$/)?.[1] ?? 0);
  const rightNumber = Number(
    right.questionKey.match(/answer-(\d+)$/)?.[1] ?? 0,
  );
  return (
    leftNumber - rightNumber ||
    left.questionKey.localeCompare(right.questionKey)
  );
}

export default function DescriptivePaperWorkspace({ blueprint }: Props) {
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [answers, setAnswers] = useState<AnswerDraft[]>([]);
  const [optionalSubject, setOptionalSubject] = useState("");
  const [sharedOptionalSubject, setSharedOptionalSubject] = useState<
    string | null
  >(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [answersLoaded, setAnswersLoaded] = useState(false);
  const lastSavedAnswers = useRef("");
  const saveRequest = useRef<Promise<boolean> | null>(null);
  const optionalSubjectRequired =
    isRecord(blueprint.metadata) &&
    blueprint.metadata.optional_subject_required === true;
  const durationSeconds = Math.max(0, (blueprint.duration_minutes ?? 0) * 60);
  const isDraft = !submission || submission.status === "draft";
  const timeExpired = Boolean(submission) && remainingSeconds <= 0;
  const isLocked = !isDraft || timeExpired;
  const { wordCount, characterCount } = useMemo(
    () => ({
      wordCount: answers.reduce(
        (total, answer) =>
          total + (answer.answerText.trim().match(/\S+/g)?.length ?? 0),
        0,
      ),
      characterCount: answers.reduce(
        (total, answer) => total + answer.answerText.length,
        0,
      ),
    }),
    [answers],
  );

  useEffect(() => {
    let active = true;
    async function loadDraft() {
      setLoading(true);
      setError("");
      setAnswersLoaded(false);
      try {
        const response = await fetch(
          `${endpoint}?blueprintId=${encodeURIComponent(String(blueprint.id))}`,
          { cache: "no-store" },
        );
        const result = await readResponse(response);
        if (!active) return;
        const loadedSubmission = isRecord(result.submission)
          ? (result.submission as Submission)
          : null;
        const loadedAnswers = Array.isArray(result.answers)
          ? result.answers
              .flatMap((answer): AnswerDraft[] =>
                isRecord(answer) &&
                typeof answer.question_key === "string" &&
                typeof answer.answer_text === "string"
                  ? [
                      {
                        questionKey: answer.question_key,
                        answerText: answer.answer_text,
                        awardedMarks:
                          typeof answer.awarded_marks === "number"
                            ? answer.awarded_marks
                            : null,
                        evaluatorNotes:
                          typeof answer.evaluator_notes === "string"
                            ? answer.evaluator_notes
                            : null,
                        evaluatedAt:
                          typeof answer.evaluated_at === "string"
                            ? answer.evaluated_at
                            : null,
                      },
                    ]
                  : [],
              )
              .sort(answerOrder)
          : [];
        setSubmission(loadedSubmission);
        setAnswers(loadedAnswers);
        const savedSubject =
          loadedSubmission?.optional_subject ??
          (typeof result.optionalSubject === "string"
            ? result.optionalSubject
            : "");
        setOptionalSubject(savedSubject);
        setSharedOptionalSubject(savedSubject || null);
        lastSavedAnswers.current = JSON.stringify(loadedAnswers);
        setAnswersLoaded(true);
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Unable to load this paper.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadDraft();
    return () => {
      active = false;
    };
  }, [blueprint.id]);

  useEffect(() => {
    if (!submission || !submission.created_at || !durationSeconds) return;
    const updateRemaining = () => {
      const startedAt = Date.parse(submission.created_at);
      const elapsed = Number.isFinite(startedAt)
        ? Math.floor((Date.now() - startedAt) / 1000)
        : durationSeconds;
      setRemainingSeconds(Math.max(0, durationSeconds - elapsed));
    };
    updateRemaining();
    const timer = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [durationSeconds, submission]);

  const persistDraft = useCallback(
    async (draftAnswers = answers) => {
      if (!submission || submission.status !== "draft" || timeExpired)
        return false;
      setSaving(true);
      setError("");
      setNotice("");
      const previousRequest = saveRequest.current;
      const request = (async () => {
        try {
          if (previousRequest) await previousRequest;
          if (!submission || submission.status !== "draft" || timeExpired)
            return false;
          const response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "save-draft",
              submissionId: submission.id,
              answers: draftAnswers,
            }),
          });
          await readResponse(response);
          lastSavedAnswers.current = JSON.stringify(draftAnswers);
          setNotice("Draft saved.");
          return true;
        } catch (saveError) {
          setError(
            saveError instanceof Error
              ? saveError.message
              : "Unable to save this draft.",
          );
          return false;
        }
      })();
      saveRequest.current = request;
      void request.finally(() => {
        if (saveRequest.current === request) {
          saveRequest.current = null;
          setSaving(false);
        }
      });
      return request;
    },
    [answers, submission, timeExpired],
  );

  useEffect(() => {
    if (
      !answersLoaded ||
      !submission ||
      submission.status !== "draft" ||
      timeExpired ||
      answers.length === 0 ||
      JSON.stringify(answers) === lastSavedAnswers.current
    )
      return;
    const timer = window.setTimeout(() => void persistDraft(), 700);
    return () => window.clearTimeout(timer);
  }, [answers, answersLoaded, persistDraft, submission, timeExpired]);

  useEffect(() => {
    if (!submission || submission.status !== "draft") return;
    const hasUnsavedChanges =
      JSON.stringify(answers) !== lastSavedAnswers.current;
    if (!hasUnsavedChanges) return;
    const preventUnsavedExit = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventUnsavedExit);
    return () => window.removeEventListener("beforeunload", preventUnsavedExit);
  }, [answers, submission]);

  async function startPaper() {
    setStarting(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          blueprintId: blueprint.id,
          optionalSubject: optionalSubject.trim(),
        }),
      });
      const result = await readResponse(response);
      if (!isRecord(result.submission))
        throw new Error("The paper draft could not be verified.");
      const startedSubmission = result.submission as Submission;
      setSubmission(startedSubmission);
      if (startedSubmission.optional_subject) {
        setOptionalSubject(startedSubmission.optional_subject);
        setSharedOptionalSubject(startedSubmission.optional_subject);
      }
      const firstAnswer = [
        {
          questionKey: `${blueprint.paper_code}:answer-1`,
          answerText: "",
        },
      ];
      setAnswers(firstAnswer);
      lastSavedAnswers.current = "";
      setAnswersLoaded(true);
    } catch (startError) {
      setError(
        startError instanceof Error
          ? startError.message
          : "Unable to start this paper.",
      );
    } finally {
      setStarting(false);
    }
  }

  function addAnswer() {
    setAnswers((current) => {
      const nextNumber = current.length + 1;
      return [
        ...current,
        {
          questionKey: `${blueprint.paper_code}:answer-${nextNumber}`,
          answerText: "",
        },
      ];
    });
  }

  async function submitPaper() {
    if (!submission || submitting) return;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      if (JSON.stringify(answers) !== lastSavedAnswers.current) {
        const saved = await persistDraft(answers);
        if (!saved) return;
      }
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "submit", submissionId: submission.id }),
      });
      const result = await readResponse(response);
      if (!isRecord(result.submission))
        throw new Error("The submitted paper could not be verified.");
      setSubmission(result.submission as Submission);
      setNotice("Paper submitted for evaluation.");
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Unable to submit this paper.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <p className="rounded-xl border border-white/10 bg-white/[0.03] p-5 text-sm text-slate-400">
        Loading your paper draft…
      </p>
    );
  }

  return (
    <section className="mt-6 rounded-2xl border border-white/[0.09] bg-[#091225] p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-200">
            Descriptive answer writing
          </p>
          <h2 className="mt-1 text-xl font-bold text-white">
            {blueprint.paper_name}
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Objective scoring and negative marking do not apply. Marks remain
            pending until evaluation.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-full border border-white/10 px-3 py-1.5 text-xs font-semibold text-slate-200">
            {displayStatus(submission?.status)}
          </span>
          {submission && (
            <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-right">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-500">
                Paper time
              </span>
              <strong
                className={`font-mono text-lg tabular-nums ${timeExpired ? "text-rose-300" : "text-white"}`}
              >
                {formatTime(remainingSeconds)}
              </strong>
            </div>
          )}
        </div>
      </header>

      {optionalSubjectRequired && !submission && (
        <label className="mt-5 block max-w-xl text-sm font-semibold text-slate-200">
          Optional subject
          {sharedOptionalSubject ? (
            <input
              className="mt-2 min-h-11 w-full rounded-lg border border-white/10 bg-[#070d18] px-3 text-sm text-slate-100 disabled:opacity-70"
              value={sharedOptionalSubject}
              disabled
              readOnly
            />
          ) : (
            <input
              className="mt-2 min-h-11 w-full rounded-lg border border-white/10 bg-[#070d18] px-3 text-sm text-slate-100 outline-none focus:border-cyan-300/50"
              value={optionalSubject}
              onChange={(event) => setOptionalSubject(event.target.value)}
              maxLength={120}
              placeholder="Enter your selected optional subject"
              required
            />
          )}
          <span className="mt-1 block text-xs font-normal text-slate-500">
            {sharedOptionalSubject
              ? "This selection is shared by Optional Subject Papers I and II."
              : "This selection will be stored with both optional paper submissions."}
          </span>
        </label>
      )}

      {submission ? (
        <>
          {submission.optional_subject && (
            <p className="mt-4 text-sm text-slate-300">
              Optional subject:{" "}
              <strong className="text-white">
                {submission.optional_subject}
              </strong>
            </p>
          )}
          {submission.status === "evaluated" &&
            submission.awarded_marks !== null && (
              <p className="mt-4 text-sm font-semibold text-emerald-200">
                Evaluated marks: {submission.awarded_marks} /{" "}
                {blueprint.total_marks ?? "—"}
              </p>
            )}
          {submission.evaluated_at && (
            <p className="mt-3 text-xs text-slate-500">
              Evaluated {new Date(submission.evaluated_at).toLocaleString()}
            </p>
          )}
          {(submission.evaluator_notes ||
            answers.some((answer) => answer.answerText)) && (
            <div className="mt-4 space-y-3">
              {submission.evaluator_notes && (
                <p className="rounded-lg border border-emerald-300/15 bg-emerald-300/[0.04] p-3 text-sm leading-6 text-emerald-100">
                  Evaluator notes: {submission.evaluator_notes}
                </p>
              )}
              {answers.map((answer) => {
                return answer.evaluatorNotes ? (
                  <p
                    key={answer.questionKey}
                    className="rounded-lg border border-emerald-300/15 bg-emerald-300/[0.04] p-3 text-sm leading-6 text-emerald-100"
                  >
                    {answer.questionKey}: {answer.evaluatorNotes}
                  </p>
                ) : null;
              })}
            </div>
          )}
          <div className="mt-5 space-y-4">
            {answers.map((answer, index) => (
              <label key={answer.questionKey} className="block">
                <span className="mb-2 flex items-center justify-between gap-3 text-sm font-semibold text-slate-200">
                  <span>Answer {index + 1}</span>
                  {answer.answerText && (
                    <span className="text-[10px] font-normal text-slate-500">
                      {answer.answerText.trim().match(/\S+/g)?.length ?? 0}{" "}
                      words
                    </span>
                  )}
                </span>
                <textarea
                  className="min-h-[280px] w-full resize-y rounded-xl border border-white/10 bg-[#060b14] p-4 text-sm leading-7 text-slate-100 outline-none placeholder:text-slate-600 focus:border-cyan-300/40 disabled:cursor-not-allowed disabled:opacity-75 sm:min-h-[360px]"
                  value={answer.answerText}
                  onChange={(event) => {
                    const answerText = event.target.value;
                    setAnswers((current) =>
                      current.map((item) =>
                        item.questionKey === answer.questionKey
                          ? { ...item, answerText }
                          : item,
                      ),
                    );
                    setNotice("");
                  }}
                  placeholder="Write your answer here…"
                  maxLength={200_000}
                  disabled={isLocked || saving || submitting}
                />
                {answer.awardedMarks !== null &&
                  answer.awardedMarks !== undefined && (
                    <span className="mt-1 block text-xs font-semibold text-emerald-200">
                      Awarded marks: {answer.awardedMarks}
                    </span>
                  )}
              </label>
            ))}
          </div>
          {isDraft && !timeExpired && (
            <button
              type="button"
              onClick={addAnswer}
              disabled={saving}
              className="mt-4 min-h-10 rounded-lg border border-white/10 px-3 text-sm font-semibold text-slate-200 hover:bg-white/[0.04] disabled:opacity-50"
            >
              Add another answer
            </button>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
            <p className="text-xs tabular-nums text-slate-400">
              {wordCount} words · {characterCount} characters
            </p>
            {isDraft ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void persistDraft()}
                  disabled={saving || submitting || timeExpired}
                  className="min-h-10 rounded-lg border border-white/10 px-4 text-sm font-semibold text-slate-200 hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save Draft"}
                </button>
                <button
                  type="button"
                  onClick={() => void submitPaper()}
                  disabled={
                    saving ||
                    submitting ||
                    answers.every((answer) => !answer.answerText.trim())
                  }
                  className="min-h-10 rounded-lg bg-cyan-300 px-4 text-sm font-bold text-slate-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting ? "Submitting…" : "Submit Paper"}
                </button>
              </div>
            ) : (
              <p className="text-xs font-semibold text-emerald-200">
                Submitted answers require human evaluation; no automatic score
                is assigned.
              </p>
            )}
          </div>
          {timeExpired && isDraft && (
            <p role="status" className="mt-3 text-sm text-rose-200">
              Paper time has ended. Your saved draft is preserved; submit it to
              send it for evaluation.
            </p>
          )}
        </>
      ) : (
        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-slate-200">
              Start a timed paper draft
            </p>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Your draft is autosaved while you write and can be reopened after
              refresh.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void startPaper()}
            disabled={
              starting ||
              (optionalSubjectRequired &&
                !optionalSubject.trim() &&
                !sharedOptionalSubject)
            }
            className="min-h-11 rounded-lg bg-cyan-300 px-5 text-sm font-bold text-slate-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {starting ? "Starting…" : "Start Paper"}
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-rose-300/20 bg-rose-300/[0.05] p-3 text-sm text-rose-100"
        >
          {error}
          {error.includes("Authentication required") && (
            <Link
              href="/login"
              className="ml-2 font-semibold underline underline-offset-4"
            >
              Sign in
            </Link>
          )}
        </div>
      )}
      {notice && (
        <p role="status" className="mt-3 text-sm text-emerald-200">
          {notice}
        </p>
      )}
    </section>
  );
}
