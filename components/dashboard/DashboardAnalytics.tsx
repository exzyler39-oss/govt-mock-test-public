"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  formatNetworkErrorMessage,
  isAbortError,
  resilientFetch,
} from "@/lib/network-resilience";

type DateRange = "7d" | "30d" | "90d" | "all";

type AnalyticsSection = {
  identity: string;
  sectionKey: string;
  name: string;
  attemptCount: number;
  correct: number;
  wrong: number;
  unanswered: number;
  totalScore: number;
  averageScore: number | null;
  accuracy: number | null;
  averageAccuracy: number | null;
  timedAttemptCount: number;
  averageActiveTimeSeconds: number | null;
  activeTimeSeconds: number | null;
};

type AnalyticsAttemptSection = {
  identity: string;
  sectionKey: string;
  name: string;
  total: number;
  correct: number;
  wrong: number;
  unanswered: number;
  accuracy: number;
  score: number;
  activeTimeSeconds: number | null;
};

type AnalyticsAttempt = {
  id: string;
  testId: number;
  examName: string;
  examSlug: string | null;
  testName: string;
  completedAt: string | null;
  score: number | null;
  accuracy: number | null;
  correct: number;
  wrong: number;
  unanswered: number;
  timeTakenSeconds: number | null;
  sections: AnalyticsAttemptSection[];
};

type AnalyticsData = {
  range: DateRange;
  summary: {
    completedTests: number;
    includedAttempts: number;
    averageScore: number | null;
    averageAccuracy: number | null;
    totalCorrect: number;
    totalWrong: number;
    totalUnanswered: number;
    totalWallClockSeconds: number | null;
    wallClockAttemptCount: number;
    averageWallClockSeconds: number | null;
    totalSectionActiveSeconds: number | null;
  };
  sections: AnalyticsSection[];
  attempts: AnalyticsAttempt[];
  frequency: Array<{ date: string; attempts: number }>;
  limited: boolean;
  timingUnavailable?: boolean;
  sectionScoringUnavailable?: boolean;
};

type ChartPoint = {
  date: string | null;
  label: string;
  value: number;
};

type Props = {
  examIds: string | null;
  examName: string | null;
  filterReady: boolean;
};

type SectionPerformanceStatus = "good" | "developing" | "weak" | "insufficient";

function formatSectionName(value: string): string {
  const normalized = value
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase();
  const knownNames: Record<string, string> = {
    english: "English",
    "english language": "English Language",
    "general awareness": "General Awareness",
    "general intelligence & reasoning": "General Intelligence & Reasoning",
    "general intelligence and reasoning": "General Intelligence & Reasoning",
    "general knowledge": "General Knowledge",
    gk: "General Knowledge",
    quant: "Quantitative Aptitude",
    "quant aptitude": "Quantitative Aptitude",
    "quantitative aptitude": "Quantitative Aptitude",
  };
  const knownName = knownNames[normalized];
  if (knownName) return knownName;

  return normalized.replace(/\b[a-z]/g, (letter) => letter.toLocaleUpperCase());
}

function getSectionPerformanceStatus(
  section: AnalyticsSection,
): SectionPerformanceStatus {
  const answered = section.correct + section.wrong;
  if (
    section.attemptCount < 2 ||
    answered === 0 ||
    section.accuracy === null ||
    !Number.isFinite(section.accuracy)
  ) {
    return "insufficient";
  }
  if (section.accuracy >= 80) return "good";
  return section.accuracy < 50 ? "weak" : "developing";
}

const sectionStatusStyles: Record<
  SectionPerformanceStatus,
  { label: string; className: string; barClassName: string }
> = {
  good: {
    label: "Strong",
    className:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-300",
    barClassName: "bg-emerald-500",
  },
  developing: {
    label: "Needs improvement",
    className:
      "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-300",
    barClassName: "bg-amber-500",
  },
  weak: {
    label: "Weak",
    className:
      "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-300",
    barClassName: "bg-rose-500",
  },
  insufficient: {
    label: "Insufficient data",
    className:
      "border-slate-200 bg-slate-100 text-slate-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-400",
    barClassName: "bg-slate-400",
  },
};

function SummaryIcon({ kind }: { kind: "subjects" | "strong" | "weak" | "accuracy" }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      className="h-5 w-5"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === "subjects" && (
        <>
          <rect x="4" y="4" width="6" height="6" rx="1.5" />
          <rect x="14" y="4" width="6" height="6" rx="1.5" />
          <rect x="4" y="14" width="6" height="6" rx="1.5" />
          <path d="M14 17h6m-3-3v6" />
        </>
      )}
      {kind === "strong" && (
        <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />
      )}
      {kind === "weak" && (
        <>
          <path d="M12 4v15m-6-6 6 6 6-6" />
          <path d="M5 4h14" />
        </>
      )}
      {kind === "accuracy" && (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="4.5" />
          <circle cx="12" cy="12" r="1" />
        </>
      )}
    </svg>
  );
}

function SummaryCard({
  label,
  value,
  detail,
  kind,
  tone,
}: {
  label: string;
  value: string;
  detail: string;
  kind: "subjects" | "strong" | "weak" | "accuracy";
  tone: "blue" | "green" | "rose" | "violet";
}) {
  const iconStyles = {
    blue: "bg-blue-50 text-blue-600 dark:bg-blue-400/10 dark:text-blue-300",
    green:
      "bg-emerald-50 text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300",
    rose: "bg-rose-50 text-rose-600 dark:bg-rose-400/10 dark:text-rose-300",
    violet:
      "bg-violet-50 text-violet-600 dark:bg-violet-400/10 dark:text-violet-300",
  };

  return (
    <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220] sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {label}
          </p>
          <p className="mt-2 min-h-7 break-words text-xl font-black tracking-tight text-slate-950 dark:text-white">
            {value}
          </p>
        </div>
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconStyles[tone]}`}>
          <SummaryIcon kind={kind} />
        </span>
      </div>
      <p className="mt-2 text-[11px] leading-4 text-slate-500 dark:text-slate-500">
        {detail}
      </p>
    </article>
  );
}

function SectionStat({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2.5 dark:border-white/[0.06] dark:bg-white/[0.025]">
      <p className="text-[11px] font-medium leading-4 text-slate-500 dark:text-slate-400">
        {label}
      </p>
      <p className="mt-1 break-words text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
        {value}
      </p>
    </div>
  );
}

function SubjectPerformanceCard({
  section,
  timeShare,
}: {
  section: AnalyticsSection;
  timeShare: number | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const status = sectionStatusStyles[getSectionPerformanceStatus(section)];
  const answered = section.correct + section.wrong;
  const accuracy =
    section.accuracy !== null && Number.isFinite(section.accuracy)
      ? section.accuracy
      : null;
  const accuracyWidth =
    accuracy === null ? 0 : Math.min(100, Math.max(0, accuracy));
  const correctShare =
    answered > 0 ? (section.correct / answered) * 100 : 0;
  const wrongShare =
    answered > 0 ? (section.wrong / answered) * 100 : 0;
  const attemptsLabel = `${section.attemptCount} completed ${
    section.attemptCount === 1 ? "attempt" : "attempts"
  }`;

  return (
    <article className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-colors dark:border-white/[0.07] dark:bg-[#0c1220]">
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="break-words text-base font-bold text-slate-950 dark:text-white">
              {formatSectionName(section.name)}
            </h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {attemptsLabel}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${status.className}`}
          >
            {status.label}
          </span>
        </div>

        <div className="mt-5">
          <div className="flex items-end justify-between gap-3">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Accuracy
            </p>
            <p className="text-lg font-black tabular-nums text-slate-950 dark:text-white">
              {accuracy === null
                ? "Not available"
                : `${accuracy.toFixed(1)}%`}
            </p>
          </div>
          {accuracy === null ? (
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-500">
              Answer questions in this subject to establish accuracy.
            </p>
          ) : (
            <div
              className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
              role="progressbar"
              aria-label={`${formatSectionName(section.name)} accuracy`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(accuracyWidth)}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none ${status.barClassName}`}
                style={{ width: `${accuracyWidth}%` }}
              />
            </div>
          )}
        </div>

        <div className="mt-5 grid grid-cols-3 gap-2">
          <SectionStat label="Correct" value={String(section.correct)} />
          <SectionStat label="Wrong" value={String(section.wrong)} />
          <SectionStat label="Unanswered" value={String(section.unanswered)} />
        </div>

        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded((current) => !current)}
          className="mt-4 flex min-h-11 w-full items-center justify-between rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/[0.04]"
        >
          <span>{expanded ? "Hide details" : "View details"}</span>
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${
              expanded ? "rotate-180" : ""
            }`}
          >
            <path
              d="m5 7.5 5 5 5-5"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <div
          id={detailsId}
          aria-hidden={!expanded}
          inert={!expanded}
          className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${
            expanded
              ? "grid-rows-[1fr] opacity-100"
              : "grid-rows-[0fr] opacity-0"
          }`}
        >
          <div className="overflow-hidden">
            <div className="border-t border-slate-100 pt-4 dark:border-white/[0.06]">
              <div className="grid grid-cols-2 gap-2">
                <SectionStat
                  label="Average score"
                  value={
                    section.averageScore === null
                      ? "Not available"
                      : formatMetric(section.averageScore)
                  }
                />
                <SectionStat
                  label="Average active time"
                  value={formatDuration(section.averageActiveTimeSeconds)}
                />
                <SectionStat
                  label="Timed attempts"
                  value={String(section.timedAttemptCount)}
                />
                <SectionStat
                  label="Total score"
                  value={
                    section.totalScore === null
                      ? "Not available"
                      : formatMetric(section.totalScore)
                  }
                />
                <SectionStat
                  label="Total active time"
                  value={formatDuration(section.activeTimeSeconds)}
                />
                <SectionStat
                  label="Share of recorded section time"
                  value={
                    timeShare === null ? "Not available" : `${timeShare.toFixed(1)}%`
                  }
                />
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Correct and wrong answers
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Unanswered excluded
                  </p>
                </div>
                {answered > 0 ? (
                  <>
                    <div
                      className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
                      role="img"
                      aria-label={`${section.correct} correct and ${section.wrong} wrong out of ${answered} answered questions`}
                    >
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${correctShare}%` }}
                      />
                      <div
                        className="h-full bg-rose-500"
                        style={{ width: `${wrongShare}%` }}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        <span
                          aria-hidden="true"
                          className="mr-1.5 inline-block h-2 w-2 rounded-full bg-emerald-500"
                        />
                        Correct {section.correct}
                      </span>
                      <span>
                        <span
                          aria-hidden="true"
                          className="mr-1.5 inline-block h-2 w-2 rounded-full bg-rose-500"
                        />
                        Wrong {section.wrong}
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    No answered questions are recorded for this subject yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "Timing data unavailable";
  const rounded = Math.max(0, Math.round(seconds));
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const remainingSeconds = rounded % 60;
  return hours > 0
    ? `${hours}h ${minutes}m ${remainingSeconds}s`
    : `${minutes}m ${remainingSeconds}s`;
}

function formatDate(value: string | null): string {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      });
}

function formatMetric(value: number | null, suffix = ""): string {
  return value === null || !Number.isFinite(value)
    ? "—"
    : `${value.toFixed(1)}${suffix}`;
}

function getTrendDirection(values: Array<number | null>) {
  const valid = values.filter(
    (value): value is number => value !== null && Number.isFinite(value),
  );
  if (valid.length < 6) return "Not enough data to identify a trend";
  const latest = valid.slice(-3);
  const previous = valid.slice(-6, -3);
  const difference =
    latest.reduce((sum, value) => sum + value, 0) / latest.length -
    previous.reduce((sum, value) => sum + value, 0) / previous.length;
  return difference > 0.05
    ? "Improving across the latest attempts"
    : difference < -0.05
      ? "Declining across the latest attempts"
      : "Remaining broadly stable";
}

function LineChart({
  title,
  description,
  points,
  color,
  valueSuffix = "",
}: {
  title: string;
  description: string;
  points: ChartPoint[];
  color: string;
  valueSuffix?: string;
}) {
  const width = 320;
  const height = 112;
  const padding = 12;
  const values = points.map((point) => point.value);
  const minimum = values.length ? Math.min(...values) : 0;
  const maximum = values.length ? Math.max(...values) : 1;
  const spread = maximum - minimum || 1;
  const coordinates = points.map((point, index) => ({
    x:
      points.length === 1
        ? width / 2
        : padding + (index / (points.length - 1)) * (width - padding * 2),
    y:
      height -
      padding -
      ((point.value - minimum) / spread) * (height - padding * 2),
  }));
  const path = coordinates
    .map((point, index) =>
      `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
    )
    .join(" ");

  return (
    <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/[0.07] dark:bg-[#0c1220] sm:p-5">
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
      <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
        {description}
      </p>
      {points.length === 0 ? (
        <p className="mt-6 rounded-xl bg-slate-50 px-3 py-4 text-xs text-slate-500 dark:bg-slate-900/70 dark:text-slate-400">
          No recorded data in this period.
        </p>
      ) : (
        <>
          <svg
            className="mt-4 h-28 w-full overflow-visible"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`${title} chart`}
            preserveAspectRatio="none"
          >
            <path
              d={`M${padding} ${height - padding}H${width - padding}`}
              stroke="rgb(148 163 184 / 22%)"
              strokeWidth="1"
            />
            {path && (
              <path
                d={path}
                fill="none"
                stroke={color}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {coordinates.map((point, index) => (
              <circle
                key={`${points[index].date ?? index}-${index}`}
                cx={point.x}
                cy={point.y}
                r="3"
                fill={color}
              >
                <title>
                  {formatDate(points[index].date)} · {points[index].label}:{" "}
                  {points[index].value.toFixed(1)}
                  {valueSuffix}
                </title>
              </circle>
            ))}
          </svg>
          <div className="mt-1 flex justify-between gap-2 text-[10px] text-slate-500">
            <span>
              Low {minimum.toFixed(1)}
              {valueSuffix}
            </span>
            <span className="text-center">
              {formatDate(points[0]?.date ?? null)} –{" "}
              {formatDate(points[points.length - 1]?.date ?? null)}
            </span>
            <span>
              High {maximum.toFixed(1)}
              {valueSuffix}
            </span>
          </div>
        </>
      )}
    </article>
  );
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/[0.07] dark:bg-[#0c1220] sm:p-5">
      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
        {label}
      </p>
      <p className="mt-2 break-words text-2xl font-black tracking-tight text-slate-950 dark:text-white sm:text-3xl">
        {value}
      </p>
      {detail && (
        <p className="mt-1 text-[11px] leading-4 text-slate-500 dark:text-slate-500">
          {detail}
        </p>
      )}
    </article>
  );
}

function ComparisonMetric({
  label,
  left,
  right,
}: {
  label: string;
  left: string;
  right: string;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-slate-100 py-2 text-xs last:border-0 dark:border-white/[0.06]">
      <span className="text-left font-semibold text-slate-700 dark:text-slate-200">
        {left}
      </span>
      <span className="text-center text-[10px] text-slate-500">{label}</span>
      <span className="text-right font-semibold text-slate-700 dark:text-slate-200">
        {right}
      </span>
    </div>
  );
}

export default function DashboardAnalytics({
  examIds,
  examName,
  filterReady,
}: Props) {
  const [range, setRange] = useState<DateRange>("30d");
  const [fetchedData, setFetchedData] = useState<AnalyticsData | null>(null);
  const [dataScope, setDataScope] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadCounter, setReloadCounter] = useState(0);
  const [leftAttemptId, setLeftAttemptId] = useState("");
  const [rightAttemptId, setRightAttemptId] = useState("");
  const [sectionIdentity, setSectionIdentity] = useState("");
  const requestScope = JSON.stringify([range, examIds]);
  const data = dataScope === requestScope ? fetchedData : null;

  useEffect(() => {
    if (!filterReady) return;

    const controller = new AbortController();
    async function loadAnalytics() {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ range });
        if (examIds) params.set("examIds", examIds);
        const response = await resilientFetch(
          `/api/dashboard/analytics?${params.toString()}`,
          {
            signal: controller.signal,
            cache: "no-store",
            timeoutMs: 15_000,
            retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
          },
        );
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.error ?? "Unable to load dashboard analytics.");
        }
        setFetchedData(result as AnalyticsData);
        setDataScope(requestScope);
        const attempts = result.attempts as AnalyticsAttempt[];
        setLeftAttemptId(attempts.at(-2)?.id ?? attempts.at(-1)?.id ?? "");
        setRightAttemptId(attempts.at(-1)?.id ?? "");
        const sections = result.sections as AnalyticsSection[];
        setSectionIdentity(sections[0]?.identity ?? "");
      } catch (loadError) {
        if (controller.signal.aborted || isAbortError(loadError)) return;
        console.error("Failed to load dashboard analytics:", loadError);
        setError(
          formatNetworkErrorMessage(
            loadError,
            "Unable to load dashboard analytics.",
          ),
        );
        setFetchedData(null);
        setDataScope(requestScope);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadAnalytics();
    return () => controller.abort();
  }, [examIds, filterReady, range, reloadCounter, requestScope]);

  const trendPoints = useMemo(() => {
    if (!data) return { score: [], accuracy: [], time: [], frequency: [] };
    const attempts = data.attempts;
    return {
      score: attempts.flatMap((attempt) =>
        attempt.score === null
          ? []
          : [{
              date: attempt.completedAt,
              label: attempt.testName,
              value: attempt.score,
            }],
      ),
      accuracy: attempts.flatMap((attempt) =>
        attempt.accuracy === null
          ? []
          : [{
              date: attempt.completedAt,
              label: attempt.testName,
              value: attempt.accuracy,
            }],
      ),
      time: attempts.flatMap((attempt) =>
        attempt.timeTakenSeconds === null
          ? []
          : [{
              date: attempt.completedAt,
              label: attempt.testName,
              value: attempt.timeTakenSeconds,
            }],
      ),
      frequency: data.frequency.map((point) => ({
        date: point.date,
        label: "Completed tests",
        value: point.attempts,
      })),
    };
  }, [data]);

  const selectedAttempts = useMemo(() => {
    const attempts = data?.attempts ?? [];
    return {
      left: attempts.find((attempt) => attempt.id === leftAttemptId) ?? null,
      right: attempts.find((attempt) => attempt.id === rightAttemptId) ?? null,
    };
  }, [data, leftAttemptId, rightAttemptId]);

  const sectionHistory = useMemo(
    () =>
      (data?.attempts ?? [])
        .flatMap((attempt) => {
          const section = attempt.sections.find(
            (item) => item.identity === sectionIdentity,
          );
          return section
            ? [{
                date: attempt.completedAt,
                label: attempt.testName,
                score: section.score,
                accuracy:
                  section.correct + section.wrong > 0
                    ? section.accuracy
                    : null,
                activeTimeSeconds: section.activeTimeSeconds,
              }]
            : [];
        }),
    [data, sectionIdentity],
  );

  const sectionsWithAttempts = (data?.sections ?? []).filter(
    (section) => section.attemptCount > 0,
  );
  const subjectsAttempted = sectionsWithAttempts.filter(
    (section) =>
      section.correct + section.wrong + section.unanswered > 0,
  );
  const answeredQuestionCount = subjectsAttempted.reduce(
    (total, section) => total + section.correct + section.wrong,
    0,
  );
  const overallSectionAccuracy =
    answeredQuestionCount > 0
      ? (subjectsAttempted.reduce((total, section) => total + section.correct, 0) /
          answeredQuestionCount) *
        100
      : null;
  const comparableSections = subjectsAttempted.filter(
    (section) =>
      getSectionPerformanceStatus(section) !== "insufficient" &&
      section.accuracy !== null &&
      Number.isFinite(section.accuracy),
  );
  const strongestSection =
    comparableSections.length >= 2
      ? comparableSections.reduce((best, current) =>
          (current.accuracy ?? 0) > (best.accuracy ?? 0) ? current : best,
        )
      : null;
  const weakestSection =
    comparableSections.length >= 2
      ? comparableSections.reduce((lowest, current) =>
          (current.accuracy ?? 0) < (lowest.accuracy ?? 0) ? current : lowest,
        )
      : null;
  const timedSections = (data?.sections ?? []).filter(
    (section) =>
      section.attemptCount > 0 && section.averageActiveTimeSeconds !== null,
  );
  const longestTimeSection =
    timedSections.length >= 2
      ? timedSections.reduce((longest, current) =>
          current.averageActiveTimeSeconds! > longest.averageActiveTimeSeconds!
            ? current
            : longest,
        )
      : null;
  const shortestTimeSection =
    timedSections.length >= 2
      ? timedSections.reduce((shortest, current) =>
          current.averageActiveTimeSeconds! < shortest.averageActiveTimeSeconds!
            ? current
            : shortest,
        )
      : null;
  const sectionTimeTotal = timedSections.reduce(
    (total, section) => total + (section.activeTimeSeconds ?? 0),
    0,
  );
  const comparisonSections = useMemo(() => {
    const combined = new Map<string, { name: string; identity: string }>();
    for (const section of [
      ...(selectedAttempts.left?.sections ?? []),
      ...(selectedAttempts.right?.sections ?? []),
    ]) {
      combined.set(section.identity, {
        name: formatSectionName(section.name),
        identity: section.identity,
      });
    }
    return [...combined.values()];
  }, [selectedAttempts]);

  return (
    <section className="mt-10" aria-labelledby="dashboard-analytics-title">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
            {examName
              ? `${examName} attempts`
              : examIds
                ? "Selected exams"
                : "Completed attempts"}
          </p>
          <h2
            id="dashboard-analytics-title"
            className="mt-1 text-2xl font-black tracking-tight text-slate-950 dark:text-white"
          >
            {examName
              ? `${examName} performance & history`
              : "Performance & history"}
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">
            {examName
              ? `Analytics are filtered to completed attempts for ${examName} in the selected period.`
              : examIds
                ? "Analytics are filtered to completed attempts for your selected exams."
                : "Trends and section summaries use completed attempts in the selected period."}{" "}
            Section active time is foreground time with an active question; it
            is not wall-clock duration or thinking time.
          </p>
        </div>
        <label className="flex shrink-0 flex-col gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
          Date range
          <select
            value={range}
            onChange={(event) => setRange(event.target.value as DateRange)}
            className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-white/10 dark:bg-[#0c1220] dark:text-white"
          >
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
            <option value="all">All time</option>
          </select>
        </label>
      </div>

      {loading || !filterReady || dataScope !== requestScope ? (
        <div
          role="status"
          className="mt-5 grid animate-pulse grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5"
        >
          {Array.from({ length: 10 }, (_, index) => (
            <div
              key={index}
              className="h-24 rounded-2xl bg-slate-200 dark:bg-slate-900"
            />
          ))}
          <span className="sr-only">Loading performance analytics</span>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="mt-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300"
        >
          {error}
          <button
            type="button"
            className="ml-3 font-bold underline"
            onClick={() => setReloadCounter((current) => current + 1)}
          >
            Retry
          </button>
        </div>
      ) : !data || data.summary.completedTests === 0 ? (
        <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-[#0c1220]">
          <h3 className="font-bold text-slate-900 dark:text-white">
            No completed attempts in this period
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Choose a wider date range or complete a mock test to see your
            analytics.
          </p>
        </div>
      ) : (
        <div className="mt-5 space-y-8">
          {data.limited && (
            <p
              role="status"
              className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200"
            >
              Analytics totals, detailed trends, and section summaries are
              based on the latest {data.summary.includedAttempts} completed
              attempts. The completed test count reflects the full selected
              period.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            <Metric
              label="Completed tests"
              value={String(data.summary.completedTests)}
              detail={`In selected period${data.limited ? " · recent detail is capped" : ""}`}
            />
            <Metric
              label="Average score"
              value={formatMetric(data.summary.averageScore)}
            />
            <Metric
              label="Average accuracy"
              value={formatMetric(data.summary.averageAccuracy, "%")}
            />
            <Metric
              label="Total correct"
              value={String(data.summary.totalCorrect)}
            />
            <Metric
              label="Total wrong"
              value={String(data.summary.totalWrong)}
            />
            <Metric
              label="Total unanswered"
              value={String(data.summary.totalUnanswered)}
            />
            <Metric
              label="Wall-clock test time"
              value={formatDuration(data.summary.totalWallClockSeconds)}
              detail={`Recorded for ${data.summary.wallClockAttemptCount} attempts`}
            />
            <Metric
              label="Average time per test"
              value={formatDuration(data.summary.averageWallClockSeconds)}
              detail="Only attempts with recorded duration"
            />
            <Metric
              label="Recorded section active time"
              value={formatDuration(data.summary.totalSectionActiveSeconds)}
              detail="May be partial; not equal to wall-clock time"
            />
          </div>

          <div>
            <div className="mb-4">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Historical trends
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Points use actual completion dates. Missing score, accuracy,
                or duration values are omitted rather than inferred.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <LineChart
                title="Score trend"
                description="Score by completed attempt"
                points={trendPoints.score}
                color="#3b82f6"
              />
              <LineChart
                title="Accuracy trend"
                description={getTrendDirection(
                  data.attempts.map((attempt) => attempt.accuracy),
                )}
                points={trendPoints.accuracy}
                color="#a78bfa"
                valueSuffix="%"
              />
              <LineChart
                title="Wall-clock time trend"
                description="Elapsed duration for each completed attempt"
                points={trendPoints.time}
                color="#f59e0b"
                valueSuffix="s"
              />
              <LineChart
                title="Attempt frequency"
                description="Completed attempts grouped by actual UTC completion date"
                points={trendPoints.frequency}
                color="#10b981"
              />
            </div>
          </div>

          <section
            aria-labelledby="subject-performance-heading"
            className="space-y-5"
          >
            <header className="max-w-3xl">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-600 dark:text-blue-400">
                Your learning snapshot
              </p>
              <h3
                id="subject-performance-heading"
                className="mt-1 text-xl font-black tracking-tight text-slate-950 dark:text-white sm:text-2xl"
              >
                Subject-wise Performance
              </h3>
              <p className="mt-1 text-sm leading-6 text-slate-500 dark:text-slate-400">
                Understand your strengths, identify weak subjects, and track
                your preparation.
              </p>
              <p className="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-500">
                Ratings require at least 2 attempts: Strong 80%+, needs
                improvement 50–79%, and weak below 50%. Accuracy excludes
                unanswered questions.
              </p>
            </header>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <SummaryCard
                label="Subjects Attempted"
                value={String(subjectsAttempted.length)}
                detail={
                  subjectsAttempted.length > 0
                    ? "Subjects represented in completed attempts"
                    : "Complete tests to build subject history"
                }
                kind="subjects"
                tone="blue"
              />
              <SummaryCard
                label="Strongest Subject"
                value={
                  strongestSection
                    ? formatSectionName(strongestSection.name)
                    : "Not enough data"
                }
                detail="Compared across subjects with at least 2 attempts"
                kind="strong"
                tone="green"
              />
              <SummaryCard
                label="Weakest Subject"
                value={
                  weakestSection
                    ? formatSectionName(weakestSection.name)
                    : "Not enough data"
                }
                detail="Insufficient history is not ranked as weak"
                kind="weak"
                tone="rose"
              />
              <SummaryCard
                label="Overall Accuracy"
                value={
                  overallSectionAccuracy === null
                    ? "Not available"
                    : `${overallSectionAccuracy.toFixed(1)}%`
                }
                detail="Correct answers ÷ answered questions; unanswered excluded"
                kind="accuracy"
                tone="violet"
              />
            </div>

            {subjectsAttempted.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center dark:border-slate-700 dark:bg-[#0c1220]">
                <h4 className="font-bold text-slate-900 dark:text-white">
                  No subject performance to show yet
                </h4>
                <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-500 dark:text-slate-400">
                  {data.sectionScoringUnavailable
                    ? "Subject-level scoring could not be loaded. Your overall attempt results remain available."
                    : "Complete a test and answer questions to build your subject-by-subject history."}
                </p>
              </div>
            ) : (
              <>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {subjectsAttempted.map((section) => {
                    const timeShare =
                      sectionTimeTotal > 0 &&
                      section.activeTimeSeconds !== null
                        ? (section.activeTimeSeconds / sectionTimeTotal) * 100
                        : null;
                    return (
                      <SubjectPerformanceCard
                        key={section.identity}
                        section={section}
                        timeShare={timeShare}
                      />
                    );
                  })}
                </div>
                <div className="grid gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs dark:border-white/[0.07] dark:bg-[#0c1220] sm:grid-cols-2 sm:px-5">
                  <p className="text-slate-600 dark:text-slate-400">
                    Longest average section time:{" "}
                    <strong className="text-slate-900 dark:text-white">
                      {longestTimeSection
                        ? `${formatSectionName(longestTimeSection.name)} · ${formatDuration(longestTimeSection.averageActiveTimeSeconds)}`
                        : "Not enough timing data"}
                    </strong>
                  </p>
                  <p className="text-slate-600 dark:text-slate-400">
                    Shortest average section time:{" "}
                    <strong className="text-slate-900 dark:text-white">
                      {shortestTimeSection
                        ? `${formatSectionName(shortestTimeSection.name)} · ${formatDuration(shortestTimeSection.averageActiveTimeSeconds)}`
                        : "Not enough timing data"}
                    </strong>
                  </p>
                </div>
              </>
            )}
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/[0.07] dark:bg-[#0c1220] sm:p-5">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Compare attempts
              </h3>
              {data.attempts.length < 2 ? (
                <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                  Complete another test to compare attempts.
                </p>
              ) : (
                <>
                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Earlier attempt
                      <select
                        value={leftAttemptId}
                        onChange={(event) => setLeftAttemptId(event.target.value)}
                        className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800 dark:border-white/10 dark:bg-slate-900 dark:text-white"
                      >
                        {data.attempts.map((attempt) => (
                          <option key={attempt.id} value={attempt.id}>
                            {attempt.examName} · {attempt.testName} ·{" "}
                            {formatDate(attempt.completedAt)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Later attempt
                      <select
                        value={rightAttemptId}
                        onChange={(event) => setRightAttemptId(event.target.value)}
                        className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800 dark:border-white/10 dark:bg-slate-900 dark:text-white"
                      >
                        {data.attempts.map((attempt) => (
                          <option key={attempt.id} value={attempt.id}>
                            {attempt.examName} · {attempt.testName} ·{" "}
                            {formatDate(attempt.completedAt)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {selectedAttempts.left && selectedAttempts.right && (
                    <div className="mt-4">
                      <ComparisonMetric
                        label="Score"
                        left={formatMetric(selectedAttempts.left.score)}
                        right={formatMetric(selectedAttempts.right.score)}
                      />
                      <ComparisonMetric
                        label="Accuracy"
                        left={formatMetric(selectedAttempts.left.accuracy, "%")}
                        right={formatMetric(selectedAttempts.right.accuracy, "%")}
                      />
                      <ComparisonMetric
                        label="Correct / wrong / unanswered"
                        left={`${selectedAttempts.left.correct} / ${selectedAttempts.left.wrong} / ${selectedAttempts.left.unanswered}`}
                        right={`${selectedAttempts.right.correct} / ${selectedAttempts.right.wrong} / ${selectedAttempts.right.unanswered}`}
                      />
                      <ComparisonMetric
                        label="Wall-clock duration"
                        left={formatDuration(selectedAttempts.left.timeTakenSeconds)}
                        right={formatDuration(selectedAttempts.right.timeTakenSeconds)}
                      />
                      {comparisonSections.map((section) => {
                        const left = selectedAttempts.left?.sections.find(
                          (item) => item.identity === section.identity,
                        );
                        const right = selectedAttempts.right?.sections.find(
                          (item) => item.identity === section.identity,
                        );
                        return (
                          <ComparisonMetric
                            key={section.identity}
                            label={`${section.name} active time`}
                            left={
                              !left
                                ? "Not present"
                                : formatDuration(left.activeTimeSeconds)
                            }
                            right={
                              !right
                                ? "Not present"
                                : formatDuration(right.activeTimeSeconds)
                            }
                          />
                        );
                      })}
                      <p className="mt-3 text-[10px] leading-4 text-slate-500">
                        Section comparisons require the same exam configuration
                        and stable section identity. Unmatched sections are not
                        treated as zero.
                      </p>
                    </div>
                  )}
                </>
              )}
            </article>

            <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/[0.07] dark:bg-[#0c1220] sm:p-5">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Section improvement history
              </h3>
              {data.sections.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                  Section trends are unavailable for this period.
                </p>
              ) : (
                <>
                  <label className="mt-3 block text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Section and configuration
                    <select
                      value={sectionIdentity}
                      onChange={(event) => setSectionIdentity(event.target.value)}
                      className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800 dark:border-white/10 dark:bg-slate-900 dark:text-white"
                    >
                      {data.sections.map((section) => (
                        <option key={section.identity} value={section.identity}>
                        {formatSectionName(section.name)} ·{" "}
                        {section.attemptCount} attempts
                        </option>
                      ))}
                    </select>
                  </label>
                  {sectionHistory.length === 0 ? (
                    <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
                      This section does not appear in the selected period.
                    </p>
                  ) : (
                    <div className="mt-4 space-y-3">
                      <LineChart
                        title="Section score"
                        description="Score only when this section was present"
                        points={sectionHistory.map((point) => ({
                          date: point.date,
                          label: point.label,
                          value: point.score,
                        }))}
                        color="#3b82f6"
                      />
                      <LineChart
                        title="Section accuracy"
                        description="Attempts without answered questions are omitted"
                        points={sectionHistory.flatMap((point) =>
                          point.accuracy === null
                            ? []
                            : [{
                                date: point.date,
                                label: point.label,
                                value: point.accuracy,
                              }],
                        )}
                        color="#a78bfa"
                        valueSuffix="%"
                      />
                      <LineChart
                        title="Section active time"
                        description="Only attempts with a timing record are shown"
                        points={sectionHistory.flatMap((point) =>
                          point.activeTimeSeconds === null
                            ? []
                            : [{
                                date: point.date,
                                label: point.label,
                                value: point.activeTimeSeconds,
                              }],
                        )}
                        color="#f59e0b"
                        valueSuffix="s"
                      />
                    </div>
                  )}
                </>
              )}
            </article>
          </div>
          {data.timingUnavailable && (
            <p
              role="status"
              className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200"
            >
              Timing data could not be loaded. Score and accuracy analytics
              remain available; section times are unavailable.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
