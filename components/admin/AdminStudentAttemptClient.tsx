"use client";

import Link from "@/components/MotionLink";
import { useEffect, useState } from "react";
import {
  AdminBadge,
  AdminButton,
  AdminCard,
  AdminPageHeader,
  AdminStatCard,
} from "@/components/admin/AdminUI";
import { getDistinctDisplayMetadata } from "@/lib/display-metadata";

type AttemptDetails = {
  attempt: {
    id: string;
    status: string;
    score: number | null;
    maximumMarks: number | null;
    accuracy: number | null;
    correct: number | null;
    incorrect: number | null;
    skipped: number | null;
    timeTakenSeconds: number | null;
    createdAt: string;
    startedAt: string | null;
    submittedAt: string | null;
  };
  test: {
    id: number;
    title: string;
    examName: string | null;
  };
  sections: Array<{
    name: string;
    total: number;
    correct: number;
    incorrect: number;
    skipped: number;
    score: number;
    accuracy: number;
    maximumMarks: number | null;
    timeSpentSeconds: number | null;
  }>;
  questions: Array<{
    id: string;
    number: number;
    section: string | null;
    text: string;
    passage: string | null;
    options: Array<{ key: string; text: string }>;
    selectedAnswer: string | null;
    selectedAnswerLabel: string | null;
    correctAnswer: string | null;
    explanation: string | null;
    responseType: string | null;
    status: "correct" | "incorrect" | "skipped" | "descriptive" | "ungraded";
    timeSpentSeconds: number | null;
    visitCount: number | null;
    firstViewedAt: string | null;
    lastViewedAt: string | null;
  }>;
  descriptiveSubmissions: Array<{
    id: string;
    status: string;
    submittedAt: string | null;
    evaluatedAt: string | null;
    awardedMarks: number | null;
    maxMarks?: number | null;
    paperName?: string | null;
    stageName?: string | null;
    evaluatorNotes?: string | null;
    optionalSubject: string | null;
    totalAnswerCount?: number;
    answersTruncated?: boolean;
    answers?: Array<{
      id: string;
      questionKey: string;
      answerText: string | null;
      answerTextLength?: number;
      answerTruncated?: boolean;
      wordCount: number | null;
      awardedMarks: number | null;
      evaluatorNotes: string | null;
    }>;
  }> | null;
  timingErrors: {
    section: boolean;
    question: boolean;
    descriptiveSubmission: boolean;
    descriptiveMigrationPending?: boolean;
  };
};

function formatDate(value: string | null | undefined, withTime = false) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" as const } : {}),
  }).format(date);
}

function formatNumber(value: number | null, digits = 1) {
  if (value === null || !Number.isFinite(value)) return "Not recorded";
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: digits,
  }).format(value);
}

function formatDuration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "Not recorded";
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${remainder}s`;
  return `${remainder}s`;
}

async function readResponse<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? "Unable to load attempt details.");
  }
  return body;
}

function statusTone(
  status: AttemptDetails["questions"][number]["status"],
): "success" | "danger" | "warning" | "neutral" {
  if (status === "correct") return "success";
  if (status === "incorrect") return "danger";
  if (status === "skipped") return "warning";
  return "neutral";
}

export default function AdminStudentAttemptClient({
  studentId,
  attemptId,
}: {
  studentId: string;
  attemptId: string;
}) {
  const [details, setDetails] = useState<AttemptDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function loadDetails() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(
          `/api/admin/students/${encodeURIComponent(studentId)}/attempts/${encodeURIComponent(attemptId)}`,
          { cache: "no-store", signal: controller.signal },
        );
        setDetails(await readResponse<AttemptDetails>(response));
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load attempt details.",
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadDetails();
    return () => controller.abort();
  }, [attemptId, retry, studentId]);

  if (loading && !details) {
    return (
      <AdminCard>
        <p className="py-12 text-center text-sm text-[var(--admin-muted)]">
          Loading attempt details…
        </p>
      </AdminCard>
    );
  }
  if (error || !details) {
    return (
      <AdminCard>
        <p
          className="rounded-lg border border-rose-400/25 bg-rose-500/10 p-4 text-sm text-rose-200"
          role="alert"
        >
          {error || "Attempt details are unavailable."}
        </p>
        <AdminButton className="mt-4" onClick={() => setRetry((value) => value + 1)}>
          Retry
        </AdminButton>
        <Link
          className="ml-3 text-sm font-semibold text-[var(--admin-accent)] hover:underline"
          href={`/admin/students/${studentId}`}
        >
          Back to student profile
        </Link>
      </AdminCard>
    );
  }

  const { attempt, test } = details;
  return (
    <main className="space-y-5">
      <AdminPageHeader
        eyebrow="Student management · Attempt detail"
        title={test.title}
        description={test.examName ?? "Exam category not recorded"}
        actions={
          <Link
            className="inline-flex min-h-10 items-center rounded-xl border border-[var(--admin-border)] px-4 text-sm font-semibold text-[var(--admin-text)] transition hover:bg-[var(--admin-panel-raised)]"
            href={`/admin/students/${studentId}`}
          >
            Back to student
          </Link>
        }
      />

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard
          label="Score"
          value={`${formatNumber(attempt.score, 2)} / ${formatNumber(attempt.maximumMarks, 2)}`}
        />
        <AdminStatCard
          label="Accuracy"
          value={
            attempt.accuracy === null
              ? "Not recorded"
              : `${formatNumber(attempt.accuracy)}%`
          }
        />
        <AdminStatCard
          label="Correct · Incorrect · Skipped"
          value={`${formatNumber(attempt.correct, 0)} · ${formatNumber(attempt.incorrect, 0)} · ${formatNumber(attempt.skipped, 0)}`}
        />
        <AdminStatCard
          label="Time taken"
          value={formatDuration(attempt.timeTakenSeconds)}
        />
      </section>

      <AdminCard title="Submission information">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Info label="Status" value={attempt.status} />
          <Info label="Attempt created" value={formatDate(attempt.createdAt, true)} />
          <Info label="Started" value={formatDate(attempt.startedAt, true)} />
          <Info label="Submitted" value={formatDate(attempt.submittedAt, true)} />
        </div>
      </AdminCard>

      <AdminCard title="Section performance and time">
        {details.sections.length === 0 ? (
          <EmptyText>Section performance is not available for this attempt.</EmptyText>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--admin-border)] text-[10px] uppercase tracking-wider text-[var(--admin-subtle)]">
                  {["Section", "Score", "Correct", "Incorrect", "Skipped", "Accuracy", "Active time"].map((item) => (
                    <th className="px-3 py-3 font-semibold" key={item}>{item}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--admin-border)]">
                {details.sections.map((section) => (
                  <tr key={section.name}>
                    <td className="px-3 py-3 font-semibold text-[var(--admin-text)]">{section.name}</td>
                    <td className="px-3 py-3">{formatNumber(section.score, 2)} / {formatNumber(section.maximumMarks, 2)}</td>
                    <td className="px-3 py-3 text-emerald-300">{section.correct}</td>
                    <td className="px-3 py-3 text-rose-300">{section.incorrect}</td>
                    <td className="px-3 py-3 text-[var(--admin-muted)]">{section.skipped}</td>
                    <td className="px-3 py-3">{formatNumber(section.accuracy)}%</td>
                    <td className="px-3 py-3">{formatDuration(section.timeSpentSeconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      {(details.timingErrors.section || details.timingErrors.question) && (
        <p
          className="rounded-xl border border-amber-400/25 bg-amber-500/10 p-4 text-sm text-amber-200"
          role="status"
        >
          Some timing records could not be loaded. Missing timing values are shown as unavailable.
        </p>
      )}

      {details.descriptiveSubmissions && details.descriptiveSubmissions.length > 0 && (
        <AdminCard title="Descriptive evaluation">
          <div className="space-y-4">
            {details.descriptiveSubmissions.map((submission) => (
              <div
                className="space-y-3 rounded-xl border border-[var(--admin-border)] bg-[var(--admin-panel-raised)] p-4"
                key={submission.id}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-[var(--admin-text)]">
                      {getDistinctDisplayMetadata([
                        submission.optionalSubject,
                        submission.stageName,
                        submission.paperName,
                      ]).join(" · ") || "Descriptive submission"}
                    </p>
                    <p className="mt-1 text-xs text-[var(--admin-muted)]">
                      Submitted {formatDate(submission.submittedAt, true)} · Evaluated{" "}
                      {formatDate(submission.evaluatedAt, true)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <AdminBadge>{submission.status}</AdminBadge>
                    <span className="text-sm text-[var(--admin-text)]">
                      {formatNumber(submission.awardedMarks, 2)}
                      {submission.maxMarks !== undefined && submission.maxMarks !== null
                        ? ` / ${formatNumber(submission.maxMarks, 2)}`
                        : ""}{" "}
                      marks
                    </span>
                  </div>
                </div>
                {submission.evaluatorNotes && (
                  <p className="text-xs text-[var(--admin-muted)]">
                    Evaluator notes: {submission.evaluatorNotes}
                  </p>
                )}
                {submission.answersTruncated && (
                  <p className="text-xs text-amber-300" role="status">
                    Showing the first {submission.answers?.length ?? 0} of{" "}
                    {submission.totalAnswerCount ?? submission.answers?.length ?? 0}{" "}
                    answers to keep response sizes bounded.
                  </p>
                )}
                {submission.answers && submission.answers.length > 0 && (
                  <div className="space-y-2 border-t border-[var(--admin-border)] pt-3">
                    {submission.answers.map((answer, index) => (
                      <div
                        className="rounded-lg border border-[var(--admin-border)] bg-[var(--admin-bg)] p-3"
                        key={answer.id}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[var(--admin-text)]">
                            Answer {index + 1} · {answer.questionKey}
                          </span>
                          <span className="text-[var(--admin-subtle)]">
                            {answer.wordCount ?? 0} words
                            {answer.awardedMarks !== null && answer.awardedMarks !== undefined
                              ? ` · ${formatNumber(answer.awardedMarks, 2)} marks`
                              : ""}
                          </span>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-6 text-[var(--admin-muted)]">
                          {answer.answerText || "No response text."}
                        </p>
                        {answer.answerTruncated && (
                          <p className="mt-1.5 text-[11px] text-amber-300">
                            Preview truncated to {answer.answerText?.length ?? 0} of{" "}
                            {answer.answerTextLength ?? answer.answerText?.length ?? 0}{" "}
                            characters.
                          </p>
                        )}
                        {answer.evaluatorNotes && (
                          <p className="mt-1.5 text-[11px] text-[var(--admin-muted)]">
                            Evaluator notes: {answer.evaluatorNotes}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </AdminCard>
      )}
      {details.timingErrors.descriptiveSubmission && (
        <p className="text-xs text-amber-300" role="status">
          {details.timingErrors.descriptiveMigrationPending
            ? "Descriptive evaluation data is unavailable until the admin read RPC migration is applied."
            : "Descriptive evaluation data could not be loaded."}
        </p>
      )}

      <AdminCard
        description="Answers, answer keys and explanations are visible only to staff with result and answer-review permissions."
        title={`Question-by-question review · ${details.questions.length}`}
      >
        {details.questions.length === 0 ? (
          <EmptyText>No question records are available for this test.</EmptyText>
        ) : (
          <div className="space-y-4">
            {details.questions.map((question) => (
              <article
                className="rounded-xl border border-[var(--admin-border)] bg-[var(--admin-panel-raised)] p-4 sm:p-5"
                key={question.id}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[var(--admin-subtle)]">
                      Question {question.number}
                      {question.section ? ` · ${question.section}` : ""}
                    </p>
                    <div className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[var(--admin-text)]">
                      {question.text}
                    </div>
                    {question.passage && (
                      <div className="mt-3 whitespace-pre-wrap rounded-lg border border-[var(--admin-border)] bg-[var(--admin-input)] p-3 text-xs leading-5 text-[var(--admin-muted)]">
                        {question.passage}
                      </div>
                    )}
                  </div>
                  <AdminBadge tone={statusTone(question.status)}>
                    {question.status}
                  </AdminBadge>
                </div>
                {question.options.length > 0 && (
                  <ol className="mt-4 grid gap-2 sm:grid-cols-2">
                    {question.options.map((option) => (
                      <li
                        className={`rounded-lg border p-3 text-xs ${
                          question.selectedAnswerLabel?.startsWith(`${option.key}.`)
                            ? "border-[var(--admin-accent)] bg-[var(--admin-accent-soft)] text-[var(--admin-text)]"
                            : "border-[var(--admin-border)] text-[var(--admin-muted)]"
                        }`}
                        key={`${question.id}-${option.key}`}
                      >
                        <span className="mr-2 font-bold">{option.key}.</span>
                        {option.text}
                      </li>
                    ))}
                  </ol>
                )}
                <div className="mt-4 grid gap-3 border-t border-[var(--admin-border)] pt-4 sm:grid-cols-2">
                  <AnswerValue
                    label="Student response"
                    value={question.selectedAnswerLabel ?? "No response recorded"}
                  />
                  <AnswerValue
                    label="Correct answer"
                    value={question.correctAnswer ?? "Not available for this response"}
                  />
                  <AnswerValue
                    label="Time on question"
                    value={formatDuration(question.timeSpentSeconds)}
                  />
                  <AnswerValue
                    label="Recorded visits"
                    value={
                      question.visitCount === null
                        ? "Not recorded"
                        : String(question.visitCount)
                    }
                  />
                </div>
                {question.explanation && (
                  <div className="mt-4 rounded-lg border border-[var(--admin-border)] bg-[var(--admin-bg)] p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--admin-subtle)]">
                      Explanation
                    </p>
                    <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-[var(--admin-muted)]">
                      {question.explanation}
                    </p>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </AdminCard>
    </main>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-[var(--admin-subtle)]">{label}</p>
      <p className="mt-1 text-sm font-medium text-[var(--admin-text)]">{value}</p>
    </div>
  );
}

function AnswerValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--admin-subtle)]">{label}</p>
      <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[var(--admin-text)]">{value}</p>
    </div>
  );
}

function EmptyText({ children }: { children: string }) {
  return <p className="py-8 text-center text-sm text-[var(--admin-muted)]">{children}</p>;
}
