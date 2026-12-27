"use client";

import Image from "next/image";
import Link from "@/components/MotionLink";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  AdminBadge,
  AdminButton,
  AdminCard,
  AdminPageHeader,
  AdminStatCard,
} from "@/components/admin/AdminUI";
import { getDistinctDisplayMetadata } from "@/lib/display-metadata";

type MetricValue = number | null;
type StudentOverview = {
  student: {
    id: string;
    fullName: string | null;
    username: string | null;
    email: string | null;
    avatarAvailable: boolean;
    createdAt: string | null;
    updatedAt: string | null;
    lastSignInAt: string | null;
    lastActivityAt: string | null;
    bannedUntil: string | null;
    isBanned: boolean;
  };
  summary: {
    totalAttempts: number;
    completedTests: number;
    averageScore: MetricValue;
    highestScore: MetricValue;
    scoreDataAttempts: number;
    averageAccuracy: MetricValue;
    accuracyDataAttempts: number;
    correct: MetricValue;
    correctDataAttempts: number;
    incorrect: MetricValue;
    incorrectDataAttempts: number;
    skipped: MetricValue;
    skippedDataAttempts: number;
    totalQuestionsAttempted: MetricValue;
    timeTakenSeconds: MetricValue;
    timeDataAttempts: number;
  };
  progress: {
    current: number;
    longest: number;
    recentActivity: Array<{ date: string; attempts: number }>;
  };
  dashboard: {
    selectedExams: Array<{
      id: number;
      name: string | null;
      selectedAt: string;
      isPrimary: boolean;
    }>;
    savedQuestionsCount: number | null;
    error: boolean;
  };
  recentAttempts: Array<{
    id: string;
    status: string;
    score: MetricValue;
    accuracy: MetricValue;
    createdAt: string;
    startedAt: string | null;
    submittedAt: string | null;
    testName: string | null;
    examName: string | null;
  }>;
  performance:
    | {
        sampleSize: number;
        completedTests: number;
        limited: boolean;
        sections: Breakdown[];
        subjects: Breakdown[];
        topics: Breakdown[];
        trends: Array<{
          attemptId: string;
          testName: string;
          completedAt: string | null;
          score: MetricValue;
          accuracy: MetricValue;
        }>;
      }
    | null;
  performanceError: boolean;
  descriptiveSubmissions?: {
    available: boolean;
    limited?: boolean;
    items: Array<{
      id: string;
      attemptId: string | null;
      status: string;
      submittedAt: string | null;
      evaluatedAt: string | null;
      awardedMarks: MetricValue;
      maxMarks: MetricValue;
      paperName: string | null;
      stageName?: string | null;
      optionalSubject: string | null;
      evaluatorNotes: string | null;
      totalAnswerCount?: number;
      answersTruncated?: boolean;
      answers?: Array<{
        id: string;
        questionKey: string;
        answerText: string | null;
        answerTextLength?: number;
        answerTruncated?: boolean;
        wordCount: number | null;
        awardedMarks: MetricValue;
      }>;
    }>;
  };
};

type Breakdown = {
  id: string;
  name: string;
  attempts: number;
  total: number;
  correct: number;
  incorrect: number;
  skipped: number;
  score: number;
  accuracy: MetricValue;
};

type HistoryData = {
  attempts: Array<{
    id: string;
    status: string;
    score: MetricValue;
    maximumMarks: MetricValue;
    accuracy: MetricValue;
    correct: MetricValue;
    incorrect: MetricValue;
    skipped: MetricValue;
    timeTakenSeconds: MetricValue;
    createdAt: string;
    startedAt: string | null;
    submittedAt: string | null;
    testName: string;
    examName: string | null;
  }>;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

type AccountData = {
  page: number;
  pageSize: number;
  payments: {
    available: boolean;
    error: boolean;
    orders: Array<{
      id: string;
      planName: string | null;
      provider: string | null;
      amount: string | number | null;
      currency: string | null;
      status: string;
      createdAt: string | null;
      paidAt: string | null;
    }>;
    subscriptions: Array<{
      id: string;
      planName: string | null;
      status: string;
      startDate: string | null;
      endDate: string | null;
      createdAt: string | null;
    }>;
    entitlements: Array<{
      id: string;
      type: string;
      status: string;
      startsAt: string | null;
      expiresAt: string | null;
      createdAt: string | null;
    }>;
    totals: {
      orders: number;
      subscriptions: number;
      entitlements: number;
    };
  };
  support: {
    available: boolean;
    error: boolean;
    tickets: Array<{
      id: string;
      subject: string;
      category: string;
      status: string;
      priority: string;
      createdAt: string;
      updatedAt: string;
      lastMessageAt: string;
    }>;
    total: number;
  };
  audit: {
    available: boolean;
    error: boolean;
    limited: boolean;
    scannedEvents: number;
    events: Array<{
      id: string | null;
      actorId: string | null;
      action: string;
      targetType: string | null;
      metadata: Record<string, unknown> | null;
      createdAt: string | null;
    }>;
  };
};

type Tab = "overview" | "results" | "history" | "account" | "activity";

const tabs: Array<{ id: Tab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "results", label: "Results" },
  { id: "history", label: "Test history" },
  { id: "account", label: "Account" },
  { id: "activity", label: "Activity" },
];

function formatDate(value: string | null | undefined, withTime = false) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" as const } : {}),
  }).format(date);
}

function formatNumber(value: MetricValue, digits = 1) {
  if (value === null || !Number.isFinite(value)) return "Not recorded";
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: digits,
  }).format(value);
}

function formatDuration(seconds: MetricValue) {
  if (seconds === null || !Number.isFinite(seconds)) return "Not recorded";
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${remainder}s`;
  return `${remainder}s`;
}

function getAttemptStatusPresentation(status: string): {
  label: string;
  tone: "success" | "warning" | "info" | "neutral";
} {
  if (status === "completed") return { label: "Completed", tone: "success" };
  if (status === "abandoned") return { label: "Abandoned", tone: "warning" };
  if (status === "in_progress") return { label: "In progress", tone: "info" };
  return { label: status.replaceAll("_", " "), tone: "neutral" };
}

async function readResponse<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? "Unable to load student information.");
  }
  return body;
}

function DataTable({
  headers,
  children,
  minWidth = 680,
}: {
  headers: string[];
  children: ReactNode;
  minWidth?: number;
}) {
  return (
    <div className="overflow-x-auto">
      <table
        className="w-full border-collapse text-left text-sm"
        style={{ minWidth }}
      >
        <thead>
          <tr className="border-b border-[var(--admin-border)] text-[10px] uppercase tracking-[0.12em] text-[var(--admin-subtle)]">
            {headers.map((header) => (
              <th className="px-3 py-3 font-semibold" key={header}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--admin-border)]">
          {children}
        </tbody>
      </table>
    </div>
  );
}

function EmptyText({ children }: { children: ReactNode }) {
  return (
    <p className="px-3 py-8 text-center text-sm text-[var(--admin-subtle)]">
      {children}
    </p>
  );
}

export default function AdminStudentDetailClient({
  studentId,
  canManageStudents,
}: {
  studentId: string;
  canManageStudents: boolean;
}) {
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [overview, setOverview] = useState<StudentOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState("");
  const [overviewVersion, setOverviewVersion] = useState(0);
  const [history, setHistory] = useState<HistoryData | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyPage, setHistoryPage] = useState(1);
  const [account, setAccount] = useState<AccountData | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [accountPage, setAccountPage] = useState(1);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function loadOverview() {
      setOverviewLoading(true);
      setOverviewError("");
      try {
        const response = await fetch(
          `/api/admin/students/${encodeURIComponent(studentId)}`,
          { cache: "no-store", signal: controller.signal },
        );
        setOverview(await readResponse<StudentOverview>(response));
      } catch (error) {
        if (!controller.signal.aborted) {
          setOverviewError(
            error instanceof Error ? error.message : "Unable to load profile.",
          );
        }
      } finally {
        if (!controller.signal.aborted) setOverviewLoading(false);
      }
    }
    void loadOverview();
    return () => controller.abort();
  }, [studentId, overviewVersion]);

  useEffect(() => {
    if (activeTab !== "history") return;
    const controller = new AbortController();
    async function loadHistory() {
      setHistoryLoading(true);
      setHistoryError("");
      try {
        const response = await fetch(
          `/api/admin/students/${encodeURIComponent(studentId)}/history?page=${historyPage}`,
          { cache: "no-store", signal: controller.signal },
        );
        setHistory(await readResponse<HistoryData>(response));
      } catch (error) {
        if (!controller.signal.aborted) {
          setHistoryError(
            error instanceof Error ? error.message : "Unable to load test history.",
          );
        }
      } finally {
        if (!controller.signal.aborted) setHistoryLoading(false);
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [activeTab, historyPage, studentId]);

  useEffect(() => {
    if (activeTab !== "account" && activeTab !== "activity") return;
    const controller = new AbortController();
    async function loadAccount() {
      setAccountLoading(true);
      setAccountError("");
      try {
        const response = await fetch(
          `/api/admin/students/${encodeURIComponent(studentId)}/account?page=${accountPage}`,
          { cache: "no-store", signal: controller.signal },
        );
        setAccount(await readResponse<AccountData>(response));
      } catch (error) {
        if (!controller.signal.aborted) {
          setAccountError(
            error instanceof Error ? error.message : "Unable to load account history.",
          );
        }
      } finally {
        if (!controller.signal.aborted) setAccountLoading(false);
      }
    }
    void loadAccount();
    return () => controller.abort();
  }, [activeTab, accountPage, studentId]);

  const student = overview?.student;
  const refreshOverview = useCallback(() => {
    setOverviewVersion((version) => version + 1);
  }, []);

  async function changeAccountStatus(action: "ban" | "unban", duration?: "24h" | "7d") {
    if (!student || !canManageStudents) return;
    const prompt =
      action === "unban"
        ? `Lift the sign-in restriction for ${student.email ?? student.id}?`
        : `Suspend ${student.email ?? student.id} for ${
            duration === "24h" ? "24 hours" : "7 days"
          }? The student will be unable to sign in or refresh their session.`;
    if (!window.confirm(prompt)) return;

    setActionBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      const response = await fetch("/api/admin/students", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: student.id,
          action,
          ...(duration ? { duration } : {}),
        }),
      });
      await readResponse<{ user: { is_banned: boolean } }>(response);
      setActionNotice(
        action === "ban"
          ? "Student sign-in suspended. The action was recorded in audit history."
          : "Student sign-in restriction lifted. The action was recorded in audit history.",
      );
      refreshOverview();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Unable to update account status.",
      );
    } finally {
      setActionBusy(false);
    }
  }

  const sortedActivity = useMemo(
    () => [...(overview?.progress.recentActivity ?? [])],
    [overview?.progress.recentActivity],
  );

  return (
    <main className="space-y-5">
      <AdminPageHeader
        eyebrow="Student management · 360° profile"
        title={student?.fullName || student?.username || "Student profile"}
        description="Read-only academic, account and activity context assembled from this student's records."
        actions={
          <Link
            href="/admin/students"
            className="inline-flex min-h-10 items-center rounded-xl border border-[var(--admin-border)] px-4 text-sm font-semibold text-[var(--admin-text)] transition hover:bg-[var(--admin-panel-raised)]"
          >
            Back to students
          </Link>
        }
      />

      {overviewLoading && !overview ? (
        <AdminCard>
          <p className="py-12 text-center text-sm text-[var(--admin-muted)]">
            Loading student profile…
          </p>
        </AdminCard>
      ) : overviewError ? (
        <AdminCard>
          <div
            className="rounded-xl border border-rose-400/25 bg-rose-500/10 p-4 text-sm text-rose-200"
            role="alert"
          >
            {overviewError}
          </div>
          <AdminButton className="mt-4" onClick={refreshOverview}>
            Retry
          </AdminButton>
        </AdminCard>
      ) : overview ? (
        <>
          <AdminCard className="overflow-hidden">
            <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
              <div className="flex min-w-0 items-center gap-4">
                {student?.avatarAvailable ? (
                  <Image
                    alt=""
                    className="h-16 w-16 rounded-2xl border border-[var(--admin-border)] object-cover"
                    height={64}
                    src={`/api/admin/students/${encodeURIComponent(studentId)}/avatar`}
                    unoptimized
                    width={64}
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl border border-[var(--admin-border)] bg-[var(--admin-accent-soft)] text-xl font-bold text-[var(--admin-accent)]"
                  >
                    {(student?.fullName ?? student?.username ?? "S")
                      .slice(0, 1)
                      .toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="truncate text-xl font-bold text-[var(--admin-text)]">
                    {student?.fullName ?? "Name not set"}
                  </h2>
                  <p className="mt-1 truncate text-sm text-[var(--admin-muted)]">
                    {student?.email ?? "Email not available"}
                  </p>
                  <p className="mt-1 break-all font-mono text-[11px] text-[var(--admin-subtle)]">
                    {student?.id}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <AdminBadge tone={student?.isBanned ? "danger" : "success"}>
                  {student?.isBanned ? "Suspended" : "Active"}
                </AdminBadge>
                {canManageStudents &&
                  (student?.isBanned ? (
                    <AdminButton
                      disabled={actionBusy}
                      onClick={() => void changeAccountStatus("unban")}
                      variant="primary"
                    >
                      {actionBusy ? "Saving…" : "Lift restriction"}
                    </AdminButton>
                  ) : (
                    <>
                      <AdminButton
                        disabled={actionBusy}
                        onClick={() => void changeAccountStatus("ban", "24h")}
                        variant="secondary"
                      >
                        Suspend 24h
                      </AdminButton>
                      <AdminButton
                        disabled={actionBusy}
                        onClick={() => void changeAccountStatus("ban", "7d")}
                        variant="danger"
                      >
                        Suspend 7d
                      </AdminButton>
                    </>
                  ))}
              </div>
            </div>
            {actionError && (
              <p
                className="mt-4 rounded-lg border border-rose-400/25 bg-rose-500/10 p-3 text-sm text-rose-200"
                role="alert"
              >
                {actionError}
              </p>
            )}
            {actionNotice && (
              <p
                className="mt-4 rounded-lg border border-emerald-400/20 bg-emerald-500/10 p-3 text-sm text-emerald-200"
                role="status"
              >
                {actionNotice}
              </p>
            )}
            {student?.isBanned && student.bannedUntil && (
              <p className="mt-3 text-xs text-[var(--admin-muted)]">
                Restriction expires {formatDate(student.bannedUntil, true)}.
              </p>
            )}
          </AdminCard>

          <nav
            aria-label="Student profile sections"
            className="flex gap-1 overflow-x-auto border-b border-[var(--admin-border)]"
          >
            {tabs.map((tab) => (
              <button
                aria-current={activeTab === tab.id ? "page" : undefined}
                className={`shrink-0 border-b-2 px-4 py-3 text-sm font-semibold transition ${
                  activeTab === tab.id
                    ? "border-[var(--admin-accent-strong)] text-[var(--admin-text)]"
                    : "border-transparent text-[var(--admin-muted)] hover:text-[var(--admin-text)]"
                }`}
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                type="button"
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {activeTab === "overview" && (
            <OverviewTab
              overview={overview}
              student={student}
              activity={sortedActivity}
            />
          )}
          {activeTab === "results" && (
            <ResultsTab
              performance={overview.performance}
              unavailable={overview.performanceError}
              completedTests={overview.summary.completedTests}
              descriptiveSubmissions={overview.descriptiveSubmissions}
              studentId={studentId}
            />
          )}
          {activeTab === "history" && (
            <HistoryTab
              data={history}
              error={historyError}
              loading={historyLoading}
              onPageChange={setHistoryPage}
              studentId={studentId}
            />
          )}
          {activeTab === "account" && (
            <AccountTab
              account={account}
              error={accountError}
              loading={accountLoading}
            />
          )}
          {activeTab === "activity" && (
            <ActivityTab
              account={account}
              error={accountError}
              loading={accountLoading}
              onPageChange={setAccountPage}
            />
          )}
        </>
      ) : null}
    </main>
  );
}

function OverviewTab({
  overview,
  student,
  activity,
}: {
  overview: StudentOverview;
  student: StudentOverview["student"] | undefined;
  activity: StudentOverview["progress"]["recentActivity"];
}) {
  const summary = overview.summary;
  return (
    <div className="space-y-5">
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard
          hint={`${summary.scoreDataAttempts} scored completed attempts`}
          label="Average score"
          value={formatNumber(summary.averageScore, 2)}
        />
        <AdminStatCard
          hint={`${summary.completedTests} completed tests`}
          label="Highest score"
          value={formatNumber(summary.highestScore, 2)}
        />
        <AdminStatCard
          hint={`${summary.accuracyDataAttempts} attempts with accuracy`}
          label="Average accuracy"
          value={
            summary.averageAccuracy === null
              ? "Not recorded"
              : `${formatNumber(summary.averageAccuracy)}%`
          }
        />
        <AdminStatCard
          hint={`${summary.totalAttempts} total attempts`}
          label="Completed tests"
          value={formatNumber(summary.completedTests, 0)}
        />
        <AdminStatCard
          hint={`${summary.correctDataAttempts} attempts with recorded count`}
          label="Correct answers"
          value={formatNumber(summary.correct, 0)}
        />
        <AdminStatCard
          hint={`${summary.incorrectDataAttempts} attempts with recorded count`}
          label="Incorrect answers"
          value={formatNumber(summary.incorrect, 0)}
        />
        <AdminStatCard
          hint={`${summary.skippedDataAttempts} attempts with recorded count`}
          label="Skipped questions"
          value={formatNumber(summary.skipped, 0)}
        />
        <AdminStatCard
          hint="Sum of recorded correct and incorrect answers"
          label="Questions attempted"
          value={formatNumber(summary.totalQuestionsAttempted, 0)}
        />
        <AdminStatCard
          hint={`${summary.timeDataAttempts} attempts with recorded time`}
          label="Recorded test time"
          value={formatDuration(summary.timeTakenSeconds)}
        />
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(280px,0.7fr)]">
        <AdminCard
          description="Recent activity days are calculated from this student's persisted test attempts."
          title="Progress and activity"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--admin-border)] bg-[var(--admin-panel-raised)] p-4">
              <p className="text-xs text-[var(--admin-muted)]">Current study streak</p>
              <p className="mt-2 text-2xl font-bold text-[var(--admin-text)]">
                {overview.progress.current} days
              </p>
            </div>
            <div className="rounded-xl border border-[var(--admin-border)] bg-[var(--admin-panel-raised)] p-4">
              <p className="text-xs text-[var(--admin-muted)]">Longest study streak</p>
              <p className="mt-2 text-2xl font-bold text-[var(--admin-text)]">
                {overview.progress.longest} days
              </p>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-7 gap-2 sm:grid-cols-14">
            {activity.map((day) => (
              <div className="text-center" key={day.date}>
                <div
                  aria-label={`${day.date}: ${day.attempts} attempts`}
                  className={`mx-auto h-7 w-7 rounded-lg border ${
                    day.attempts > 0
                      ? "border-[var(--admin-accent)] bg-[var(--admin-accent-soft)]"
                      : "border-[var(--admin-border)] bg-[var(--admin-panel-raised)]"
                  }`}
                  title={`${day.date}: ${day.attempts} attempts`}
                />
                <span className="mt-1 block text-[9px] text-[var(--admin-subtle)]">
                  {day.date.slice(8)}
                </span>
              </div>
            ))}
          </div>
        </AdminCard>

        <AdminCard title="Account overview">
          <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
            <InfoRow label="Registered" value={formatDate(student?.createdAt)} />
            <InfoRow label="Profile updated" value={formatDate(student?.updatedAt)} />
            <InfoRow
              label="Last sign-in"
              value={formatDate(student?.lastSignInAt, true)}
            />
            <InfoRow
              label="Last test activity"
              value={formatDate(student?.lastActivityAt, true)}
            />
            <InfoRow
              label="Username"
              value={student?.username ? `@${student.username}` : "Not set"}
            />
          </dl>
        </AdminCard>
      </div>

      <AdminCard
        description="Read-only snapshot of exam preferences and saved-question progress from the student dashboard."
        title="Student dashboard"
      >
        {overview.dashboard.error && (
          <p
            className="mb-4 rounded-lg border border-amber-400/25 bg-amber-500/10 p-3 text-xs text-amber-200"
            role="status"
          >
            Some dashboard preference data could not be loaded.
          </p>
        )}
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_220px]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--admin-subtle)]">
              Selected exams
            </p>
            {overview.dashboard.selectedExams.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--admin-muted)]">
                {overview.dashboard.error
                  ? "Selected exam data is unavailable."
                  : "No exams are selected."}
              </p>
            ) : (
              <ul className="mt-3 flex flex-wrap gap-2">
                {overview.dashboard.selectedExams.map((exam) => (
                  <li
                    className="flex items-center gap-2 rounded-xl border border-[var(--admin-border)] bg-[var(--admin-panel-raised)] px-3 py-2 text-sm text-[var(--admin-text)]"
                    key={exam.id}
                  >
                    {exam.name ?? "Exam details unavailable"}
                    {exam.isPrimary && <AdminBadge tone="info">Primary</AdminBadge>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-xl border border-[var(--admin-border)] bg-[var(--admin-panel-raised)] p-4">
            <p className="text-xs text-[var(--admin-muted)]">Saved questions</p>
            <p className="mt-2 text-2xl font-bold text-[var(--admin-text)]">
              {overview.dashboard.savedQuestionsCount === null
                ? "Not available"
                : formatNumber(overview.dashboard.savedQuestionsCount, 0)}
            </p>
          </div>
        </div>
      </AdminCard>

      <AdminCard
        description="Latest attempts are shown here; use Test history for the complete paginated record."
        title="Recent attempts"
      >
        {overview.recentAttempts.length === 0 ? (
          <EmptyText>No test attempts are recorded for this student.</EmptyText>
        ) : (
          <DataTable headers={["Test", "Exam", "Date", "Score", "Accuracy", "Status"]}>
            {overview.recentAttempts.map((attempt) => (
              <tr key={attempt.id}>
                <td className="px-3 py-3">
                  <Link
                    className="font-semibold text-[var(--admin-accent)] hover:underline"
                    href={`/admin/students/${student?.id}/attempts/${attempt.id}`}
                  >
                    {attempt.testName ?? "Test details unavailable"}
                  </Link>
                </td>
                <td className="px-3 py-3 text-[var(--admin-muted)]">
                  {attempt.examName ?? "Not recorded"}
                </td>
                <td className="px-3 py-3 text-[var(--admin-muted)]">
                  {formatDate(attempt.submittedAt ?? attempt.createdAt, true)}
                </td>
                <td className="px-3 py-3 text-[var(--admin-text)]">
                  {formatNumber(attempt.score, 2)}
                </td>
                <td className="px-3 py-3 text-[var(--admin-muted)]">
                  {attempt.accuracy === null
                    ? "Not recorded"
                    : `${formatNumber(attempt.accuracy)}%`}
                </td>
                <td className="px-3 py-3">
                  {(() => {
                    const statusView = getAttemptStatusPresentation(attempt.status);
                    return (
                      <AdminBadge tone={statusView.tone}>
                        {statusView.label}
                      </AdminBadge>
                    );
                  })()}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </AdminCard>
    </div>
  );
}

function ResultsTab({
  performance,
  unavailable,
  completedTests,
  descriptiveSubmissions,
  studentId,
}: {
  performance: StudentOverview["performance"];
  unavailable: boolean;
  completedTests: number;
  descriptiveSubmissions?: StudentOverview["descriptiveSubmissions"];
  studentId: string;
}) {
  const descriptiveCard = (
    <AdminCard
      description="Descriptive written submissions and evaluator feedback."
      title="Descriptive submissions"
    >
      {!descriptiveSubmissions || !descriptiveSubmissions.available ? (
        <p className="text-sm text-[var(--admin-muted)]">
          Descriptive submission data is unavailable until the admin read RPC migration is applied.
        </p>
      ) : descriptiveSubmissions.items.length === 0 ? (
        <EmptyText>No descriptive submissions are recorded for this student.</EmptyText>
      ) : (
        <div className="space-y-3">
          {descriptiveSubmissions.items.map((submission) => (
            <div
              className="rounded-xl border border-[var(--admin-border)] bg-[var(--admin-panel-raised)] p-4"
              key={submission.id}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-[var(--admin-text)]">
                    {getDistinctDisplayMetadata([
                      submission.optionalSubject,
                      submission.stageName,
                      submission.paperName,
                    ]).join(" · ") || "Descriptive submission"}
                  </p>
                  <p className="mt-1 text-xs text-[var(--admin-muted)]">
                    Submitted {formatDate(submission.submittedAt, true)} ·{" "}
                    {submission.answers?.length ?? 0} answer(s)
                    {submission.answersTruncated && submission.totalAnswerCount
                      ? ` (showing first ${submission.answers?.length ?? 0} of ${submission.totalAnswerCount})`
                      : ""}
                  </p>
                  {submission.evaluatorNotes && (
                    <p className="mt-1 text-xs text-[var(--admin-muted)]">
                      Evaluator notes: {submission.evaluatorNotes}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <AdminBadge tone={submission.status === "evaluated" ? "success" : "info"}>
                    {submission.status}
                  </AdminBadge>
                  <span className="text-sm font-semibold text-[var(--admin-text)]">
                    {formatNumber(submission.awardedMarks, 2)}
                    {submission.maxMarks !== null ? ` / ${formatNumber(submission.maxMarks, 2)}` : ""} marks
                  </span>
                  {submission.attemptId && (
                    <Link
                      className="text-xs font-semibold text-[var(--admin-accent)] hover:underline"
                      href={`/admin/students/${studentId}/attempts/${submission.attemptId}`}
                    >
                      Inspect →
                    </Link>
                  )}
                </div>
              </div>
            </div>
          ))}
          {descriptiveSubmissions.limited && (
            <p className="text-xs text-amber-300" role="status">
              Showing the latest {descriptiveSubmissions.items.length} descriptive submissions for this student.
            </p>
          )}
        </div>
      )}
    </AdminCard>
  );

  if (unavailable) {
    return (
      <div className="space-y-5">
        <AdminCard>
          <p className="text-sm text-rose-300" role="alert">
            Performance breakdown could not be loaded. Summary metrics remain available.
          </p>
        </AdminCard>
        {descriptiveCard}
      </div>
    );
  }
  if (!performance || completedTests === 0) {
    return (
      <div className="space-y-5">
        <AdminCard title="Performance breakdown">
          <EmptyText>No completed test results are recorded.</EmptyText>
        </AdminCard>
        {descriptiveCard}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminCard
        description={
          performance.limited
            ? `Breakdowns use the latest ${performance.sampleSize} of ${performance.completedTests} completed attempts.`
            : `Breakdowns use all ${performance.sampleSize} completed attempts with available question records.`
        }
        title="Performance trends"
      >
        {performance.trends.length === 0 ? (
          <EmptyText>No trend values are recorded for completed attempts.</EmptyText>
        ) : (
          <DataTable headers={["Completed", "Test", "Score", "Accuracy"]}>
            {performance.trends.map((attempt) => (
              <tr key={attempt.attemptId}>
                <td className="px-3 py-3 text-[var(--admin-muted)]">
                  {formatDate(attempt.completedAt, true)}
                </td>
                <td className="px-3 py-3">
                  <Link
                    className="font-semibold text-[var(--admin-accent)] hover:underline"
                    href={`/admin/students/${studentId}/attempts/${attempt.attemptId}`}
                  >
                    {attempt.testName}
                  </Link>
                </td>
                <td className="px-3 py-3 text-[var(--admin-text)]">
                  {formatNumber(attempt.score, 2)}
                </td>
                <td className="px-3 py-3 text-[var(--admin-muted)]">
                  {attempt.accuracy === null
                    ? "Not recorded"
                    : `${formatNumber(attempt.accuracy)}%`}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </AdminCard>
      <div className="grid gap-5 xl:grid-cols-2">
        <BreakdownCard title="Section-wise performance" rows={performance.sections} />
        <BreakdownCard title="Subject-wise performance" rows={performance.subjects} />
      </div>
      <BreakdownCard title="Topic-wise performance" rows={performance.topics} />
      {descriptiveCard}
    </div>
  );
}

function BreakdownCard({
  title,
  rows,
}: {
  title: string;
  rows: Breakdown[];
}) {
  return (
    <AdminCard title={title}>
      {rows.length === 0 ? (
        <EmptyText>No mapped performance records are available.</EmptyText>
      ) : (
        <DataTable
          headers={["Name", "Questions", "Correct", "Incorrect", "Skipped", "Accuracy"]}
          minWidth={600}
        >
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="px-3 py-3 font-semibold text-[var(--admin-text)]">
                {row.name}
              </td>
              <td className="px-3 py-3 text-[var(--admin-muted)]">{row.total}</td>
              <td className="px-3 py-3 text-emerald-300">{row.correct}</td>
              <td className="px-3 py-3 text-rose-300">{row.incorrect}</td>
              <td className="px-3 py-3 text-[var(--admin-muted)]">{row.skipped}</td>
              <td className="px-3 py-3 text-[var(--admin-text)]">
                {row.accuracy === null
                  ? "Not recorded"
                  : `${formatNumber(row.accuracy)}%`}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </AdminCard>
  );
}

function HistoryTab({
  data,
  error,
  loading,
  onPageChange,
  studentId,
}: {
  data: HistoryData | null;
  error: string;
  loading: boolean;
  onPageChange: (page: number) => void;
  studentId: string;
}) {
  return (
    <AdminCard
      description="Paginated records; each attempt opens its result and question-level review."
      title="Complete test history"
    >
      {loading && <p className="py-8 text-center text-sm text-[var(--admin-muted)]">Loading test history…</p>}
      {error && <p className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200" role="alert">{error}</p>}
      {!loading && !error && data && data.attempts.length === 0 && (
        <EmptyText>No test attempts are recorded.</EmptyText>
      )}
      {!loading && !error && data && data.attempts.length > 0 && (
        <>
          <DataTable headers={["Test", "Exam category", "Attempt date", "Score", "Maximum", "Accuracy", "Time", "Status"]} minWidth={980}>
            {data.attempts.map((attempt) => (
              <tr key={attempt.id}>
                <td className="px-3 py-3">
                  <Link
                    className="font-semibold text-[var(--admin-accent)] hover:underline"
                    href={`/admin/students/${studentId}/attempts/${attempt.id}`}
                  >
                    {attempt.testName}
                  </Link>
                </td>
                <td className="px-3 py-3 text-[var(--admin-muted)]">{attempt.examName ?? "Not recorded"}</td>
                <td className="px-3 py-3 text-[var(--admin-muted)]">{formatDate(attempt.submittedAt ?? attempt.createdAt, true)}</td>
                <td className="px-3 py-3">{formatNumber(attempt.score, 2)}</td>
                <td className="px-3 py-3">{formatNumber(attempt.maximumMarks, 2)}</td>
                <td className="px-3 py-3">{attempt.accuracy === null ? "Not recorded" : `${formatNumber(attempt.accuracy)}%`}</td>
                <td className="px-3 py-3">{formatDuration(attempt.timeTakenSeconds)}</td>
                <td className="px-3 py-3">
                  {(() => {
                    const statusView = getAttemptStatusPresentation(attempt.status);
                    return (
                      <AdminBadge tone={statusView.tone}>
                        {statusView.label}
                      </AdminBadge>
                    );
                  })()}
                </td>
              </tr>
            ))}
          </DataTable>
          <Pagination
            onPageChange={onPageChange}
            page={data.page}
            totalPages={data.totalPages}
            total={data.total}
          />
        </>
      )}
    </AdminCard>
  );
}

function AccountTab({
  account,
  error,
  loading,
}: {
  account: AccountData | null;
  error: string;
  loading: boolean;
}) {
  if (loading && !account) return <LoadingCard label="Loading account history…" />;
  if (error) return <ErrorCard error={error} />;
  if (!account) return <LoadingCard label="Account history is not available." />;

  return (
    <div className="space-y-5">
      <AdminCard title="Payment history">
        {!account.payments.available ? (
          <RestrictedText />
        ) : account.payments.error ? (
          <PartialError />
        ) : account.payments.orders.length === 0 ? (
          <EmptyText>No payment orders are recorded.</EmptyText>
        ) : (
          <DataTable headers={["Plan", "Provider", "Amount", "Status", "Created", "Paid"]}>
            {account.payments.orders.map((order) => (
              <tr key={order.id}>
                <td className="px-3 py-3">{order.planName ?? "Plan not available"}</td>
                <td className="px-3 py-3 text-[var(--admin-muted)]">{order.provider ?? "Not recorded"}</td>
                <td className="px-3 py-3">{order.amount === null ? "Not recorded" : `${order.currency ?? ""} ${order.amount}`}</td>
                <td className="px-3 py-3"><AdminBadge>{order.status}</AdminBadge></td>
                <td className="px-3 py-3 text-[var(--admin-muted)]">{formatDate(order.createdAt, true)}</td>
                <td className="px-3 py-3 text-[var(--admin-muted)]">{formatDate(order.paidAt, true)}</td>
              </tr>
            ))}
          </DataTable>
        )}
        {account.payments.available && (
          <p className="mt-3 text-xs text-[var(--admin-subtle)]">
            {account.payments.totals.orders} payment orders · {account.payments.totals.subscriptions} subscriptions · {account.payments.totals.entitlements} entitlements
          </p>
        )}
      </AdminCard>

      <AdminCard title="Subscriptions and entitlements">
        {!account.payments.available ? (
          <RestrictedText />
        ) : account.payments.error ? (
          <PartialError />
        ) : (
          <div className="grid gap-5 xl:grid-cols-2">
            <RecordList
              empty="No subscriptions are recorded."
              items={account.payments.subscriptions.map((item) => ({
                id: item.id,
                title: item.planName ?? "Plan not available",
                detail: `${item.status} · ${formatDate(item.startDate)} to ${formatDate(item.endDate)}`,
                date: item.createdAt,
              }))}
            />
            <RecordList
              empty="No entitlements are recorded."
              items={account.payments.entitlements.map((item) => ({
                id: item.id,
                title: item.type,
                detail: `${item.status} · ${formatDate(item.startsAt)} to ${formatDate(item.expiresAt)}`,
                date: item.createdAt,
              }))}
            />
          </div>
        )}
      </AdminCard>

    </div>
  );
}

function ActivityTab({
  account,
  error,
  loading,
  onPageChange,
}: {
  account: AccountData | null;
  error: string;
  loading: boolean;
  onPageChange: (page: number) => void;
}) {
  if (loading && !account) return <LoadingCard label="Loading activity history…" />;
  if (error) return <ErrorCard error={error} />;
  if (!account) return <LoadingCard label="Activity history is not available." />;
  return (
    <div className="space-y-5">
      <AdminCard
        description={
          account.audit.limited
            ? `Events are filtered from the latest ${account.audit.scannedEvents} global audit entries; older matching events may not be included.`
            : "Administrative events recorded for this student."
        }
        title="Administrative audit events"
      >
        {!account.audit.available ? (
          <RestrictedText />
        ) : account.audit.error ? (
          <PartialError />
        ) : account.audit.events.length === 0 ? (
          <EmptyText>No matching events were found in the available audit window.</EmptyText>
        ) : (
          <div className="divide-y divide-[var(--admin-border)]">
            {account.audit.events.map((event, index) => (
              <div
                className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between"
                key={event.id ?? `${event.action}-${index}`}
              >
                <div>
                  <p className="text-sm font-semibold text-[var(--admin-text)]">
                    {event.action}
                  </p>
                  <p className="mt-1 text-xs text-[var(--admin-subtle)]">
                    Actor {event.actorId ?? "not recorded"}
                  </p>
                </div>
                <time className="text-xs text-[var(--admin-muted)]">
                  {formatDate(event.createdAt, true)}
                </time>
              </div>
            ))}
          </div>
        )}
      </AdminCard>
      <AdminCard title="Support ticket history">
        <SupportHistoryContent
          account={account}
          onPageChange={onPageChange}
        />
      </AdminCard>
    </div>
  );
}

function SupportHistoryContent({
  account,
  onPageChange,
}: {
  account: AccountData;
  onPageChange: (page: number) => void;
}) {
  if (!account.support.available) return <RestrictedText />;
  if (account.support.error) return <PartialError />;
  if (account.support.tickets.length === 0) {
    return <EmptyText>No support tickets are recorded.</EmptyText>;
  }
  return (
    <>
      <DataTable headers={["Subject", "Category", "Status", "Priority", "Created", "Updated"]} minWidth={760}>
        {account.support.tickets.map((ticket) => (
          <tr key={ticket.id}>
            <td className="px-3 py-3 font-medium text-[var(--admin-text)]">{ticket.subject}</td>
            <td className="px-3 py-3 text-[var(--admin-muted)]">{ticket.category}</td>
            <td className="px-3 py-3"><AdminBadge>{ticket.status}</AdminBadge></td>
            <td className="px-3 py-3 text-[var(--admin-muted)]">{ticket.priority}</td>
            <td className="px-3 py-3 text-[var(--admin-muted)]">{formatDate(ticket.createdAt, true)}</td>
            <td className="px-3 py-3 text-[var(--admin-muted)]">{formatDate(ticket.lastMessageAt || ticket.updatedAt, true)}</td>
          </tr>
        ))}
      </DataTable>
      <Pagination
        onPageChange={onPageChange}
        page={account.page}
        totalPages={Math.ceil(account.support.total / account.pageSize)}
        total={account.support.total}
      />
    </>
  );
}

function RecordList({
  items,
  empty,
}: {
  items: Array<{ id: string; title: string; detail: string; date: string | null }>;
  empty: string;
}) {
  if (items.length === 0) return <EmptyText>{empty}</EmptyText>;
  return (
    <div className="divide-y divide-[var(--admin-border)] rounded-xl border border-[var(--admin-border)] px-4">
      {items.map((item) => (
        <div className="flex items-start justify-between gap-4 py-3" key={item.id}>
          <div>
            <p className="text-sm font-semibold text-[var(--admin-text)]">{item.title}</p>
            <p className="mt-1 text-xs text-[var(--admin-muted)]">{item.detail}</p>
          </div>
          <time className="shrink-0 text-[10px] text-[var(--admin-subtle)]">
            {formatDate(item.date)}
          </time>
        </div>
      ))}
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-[var(--admin-subtle)]">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium text-[var(--admin-text)]">
        {value}
      </dd>
    </div>
  );
}

function Pagination({
  page,
  totalPages,
  total,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-[var(--admin-muted)]">
        {total} records · Page {page} of {Math.max(totalPages, 1)}
      </p>
      <div className="flex gap-2">
        <AdminButton
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </AdminButton>
        <AdminButton
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </AdminButton>
      </div>
    </div>
  );
}

function RestrictedText() {
  return (
    <p className="rounded-lg border border-[var(--admin-border)] bg-[var(--admin-panel-raised)] p-4 text-sm text-[var(--admin-muted)]">
      This role does not have permission to view this information.
    </p>
  );
}

function PartialError() {
  return (
    <p className="rounded-lg border border-rose-400/25 bg-rose-500/10 p-4 text-sm text-rose-200" role="alert">
      This account-history source could not be loaded.
    </p>
  );
}

function LoadingCard({ label }: { label: string }) {
  return (
    <AdminCard>
      <p className="py-10 text-center text-sm text-[var(--admin-muted)]">{label}</p>
    </AdminCard>
  );
}

function ErrorCard({ error }: { error: string }) {
  return (
    <AdminCard>
      <p className="rounded-lg border border-rose-400/25 bg-rose-500/10 p-4 text-sm text-rose-200" role="alert">
        {error}
      </p>
    </AdminCard>
  );
}
