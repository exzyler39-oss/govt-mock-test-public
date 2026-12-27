"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { supportRoleLabel } from "@/lib/support-portal-navigation";
import type {
  SupportPortalReportsResult,
  SupportReportPeriodKey,
} from "@/lib/support-portal-reports";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

type ReportsPayload = Extract<SupportPortalReportsResult, { ok: true }>;

const PERIOD_OPTIONS: Array<{ key: SupportReportPeriodKey; label: string }> = [
  { key: "7d", label: "Last 7 days" },
  { key: "14d", label: "Last 14 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "all", label: "All time" },
  { key: "custom", label: "Custom dates" },
];

function formatMinutes(minutes: number | null): string {
  if (minutes === null) return "N/A";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rem = Math.round(minutes % 60);
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

export default function SupportReportsClient({
  initialData,
}: {
  initialData: ReportsPayload;
}) {
  const router = useRouter();
  const [reports, setReports] = useState<ReportsPayload>(initialData);
  const [selectedPeriod, setSelectedPeriod] = useState<SupportReportPeriodKey>(
    initialData.range.key,
  );
  const [startDate, setStartDate] = useState(initialData.range.startDate ?? "");
  const [endDate, setEndDate] = useState(initialData.range.endDate ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadReports(
    nextPeriod: SupportReportPeriodKey,
    nextStart = startDate,
    nextEnd = endDate,
  ) {
    setLoading(true);
    setError("");

    const params = new URLSearchParams({ period: nextPeriod });
    if (nextPeriod === "custom") {
      params.set("startDate", nextStart);
      params.set("endDate", nextEnd);
    }

    try {
      const response = await fetch(
        `/api/support-portal/reports?${params.toString()}`,
        {
          method: "GET",
          cache: "no-store",
          headers: { "Cache-Control": "no-cache" },
        },
      );

      if (response.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }

      const payload = (await response.json().catch(() => null)) as
        | (Partial<ReportsPayload> & { error?: string })
        | null;

      if (!response.ok || !payload?.summary || !payload.range) {
        setError(payload?.error || "Unable to load support reports.");
        return;
      }

      setReports({
        ok: true,
        range: payload.range,
        summary: payload.summary,
        agents: Array.isArray(payload.agents) ? payload.agents : [],
        unassigned: payload.unassigned ?? {
          totalTickets: 0,
          activeTickets: 0,
          escalatedTickets: 0,
          overdueTickets: 0,
          reopenedTickets: 0,
        },
        otherAssigned: payload.otherAssigned ?? {
          totalTickets: 0,
          activeTickets: 0,
          resolvedTickets: 0,
          closedTickets: 0,
          escalatedTickets: 0,
          overdueTickets: 0,
          reopenedTickets: 0,
        },
        breakdowns: payload.breakdowns ?? {
          byStatus: [],
          byPriority: [],
          byCategory: [],
        },
      });
    } catch {
      setError("Network error while loading support reports.");
    } finally {
      setLoading(false);
    }
  }

  function handlePresetClick(key: SupportReportPeriodKey) {
    setSelectedPeriod(key);
    if (key !== "custom") {
      void loadReports(key);
    }
  }

  function handleCustomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSelectedPeriod("custom");
    void loadReports("custom", startDate, endDate);
  }

  const { summary } = reports;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-400">
            Support Analytics · Aggregate Only (No Customer PII)
          </p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">
            Reports &amp; SLA Compliance
          </h1>
          <p className="mt-1 text-sm opacity-80">
            Active reporting window:{" "}
            <span className="font-semibold text-teal-200">
              {reports.range.label}
            </span>
          </p>
        </div>
        <Link
          href="/support-portal/team"
          className="inline-flex items-center justify-center rounded-xl border border-teal-300/30 bg-teal-500/15 px-4 py-2 text-sm font-semibold text-teal-200 transition hover:bg-teal-500/25"
        >
          Team Management →
        </Link>
      </header>

      <section className={styles.card}>
        <div className="flex flex-wrap items-center gap-2">
          {PERIOD_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              disabled={loading}
              onClick={() => handlePresetClick(option.key)}
              className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                selectedPeriod === option.key
                  ? "border-teal-400/60 bg-teal-500/25 text-teal-100"
                  : "border-slate-500/30 hover:border-teal-400/40"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        {selectedPeriod === "custom" && (
          <form
            onSubmit={handleCustomSubmit}
            className="mt-4 flex flex-wrap items-end gap-3"
          >
            <label className="flex flex-col gap-1 text-xs font-semibold">
              <span>Start Date (UTC)</span>
              <input
                type="date"
                required
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className="rounded-xl border border-slate-500/30 bg-black/20 px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold">
              <span>End Date (UTC)</span>
              <input
                type="date"
                required
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                className="rounded-xl border border-slate-500/30 bg-black/20 px-3 py-2 text-sm font-normal"
              />
            </label>
            <button
              type="submit"
              disabled={loading}
              className="rounded-xl border border-teal-300/35 bg-teal-500/20 px-4 py-2 text-sm font-semibold text-teal-100 hover:bg-teal-500/30 disabled:opacity-55"
            >
              {loading ? "Applying…" : "Apply Range"}
            </button>
          </form>
        )}

        {error && (
          <p role="alert" className="mt-3 text-sm font-medium text-rose-300">
            {error}
          </p>
        )}
      </section>

      <section
        aria-busy={loading}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <article className={styles.card}>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">
            Tickets in Period
          </p>
          <p className="mt-2 text-3xl font-black text-teal-300">
            {summary.totalTickets}
          </p>
          <p className="mt-1 text-xs opacity-70">
            {summary.activeTickets} active · {summary.resolvedTickets} resolved ·{" "}
            {summary.closedTickets} closed
          </p>
        </article>
        <article className={styles.card}>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">
            SLA Compliance (Scheduled Completed)
          </p>
          <p className="mt-2 text-3xl font-black text-teal-300">
            {summary.slaCompliancePercent !== null
              ? `${summary.slaCompliancePercent}%`
              : "N/A"}
          </p>
          <p className="mt-1 text-xs opacity-70">
            {summary.slaMetTickets} met / {summary.slaTrackedCompletedTickets}{" "}
            tracked ({summary.unscheduledSlaTickets} without SLA due date)
          </p>
        </article>
        <article className={styles.card}>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">
            Avg First Response &amp; Resolution
          </p>
          <p className="mt-2 text-2xl font-black text-teal-300">
            {formatMinutes(summary.avgFirstResponseMinutes)}
          </p>
          <p className="mt-1 text-xs opacity-70">
            Resolution avg: {formatMinutes(summary.avgResolutionMinutes)}
          </p>
        </article>
        <article className={styles.card}>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">
            Risk &amp; Reopens
          </p>
          <p className="mt-2 text-3xl font-black text-amber-300">
            {summary.overdueActiveTickets}
          </p>
          <p className="mt-1 text-xs opacity-70">
            overdue active · {summary.escalatedTickets} escalated ·{" "}
            {summary.reopenedTickets} reopened ({summary.totalReopenEvents} events)
          </p>
        </article>
      </section>

      <section className={styles.card}>
        <h2 className="text-lg font-bold">
          Agent-Wise Workload &amp; SLA Performance
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[880px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-500/20 text-xs uppercase tracking-wider opacity-70">
                <th className="py-3 pr-4">Staff Member</th>
                <th className="py-3 pr-4">Total</th>
                <th className="py-3 pr-4">Active</th>
                <th className="py-3 pr-4">Resolved / Closed</th>
                <th className="py-3 pr-4">Escalated</th>
                <th className="py-3 pr-4">Overdue</th>
                <th className="py-3 pr-4">Reopened</th>
                <th className="py-3 pr-4">Avg 1st Response</th>
                <th className="py-3 pr-4">Avg Resolution</th>
                <th className="py-3">SLA Compliance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-500/15">
              {reports.agents.map((agent) => (
                <tr key={agent.userId}>
                  <td className="py-3 pr-4">
                    <div className="font-semibold">{agent.displayName}</div>
                    <div className="text-xs opacity-70">
                      {supportRoleLabel(agent.role)} ·{" "}
                      {agent.isActive ? "Active" : "Deactivated"}
                    </div>
                  </td>
                  <td className="py-3 pr-4 font-semibold">{agent.totalTickets}</td>
                  <td className="py-3 pr-4">
                    {agent.activeTickets}
                    <span className="ml-1 text-xs opacity-65">
                      ({agent.openTickets}o/{agent.inProgressTickets}p/
                      {agent.waitingForUserTickets}w)
                    </span>
                  </td>
                  <td className="py-3 pr-4">
                    {agent.resolvedTickets} / {agent.closedTickets}
                  </td>
                  <td className="py-3 pr-4">{agent.escalatedTickets}</td>
                  <td
                    className={`py-3 pr-4 ${
                      agent.overdueTickets > 0 ? "font-semibold text-rose-300" : ""
                    }`}
                  >
                    {agent.overdueTickets}
                  </td>
                  <td className="py-3 pr-4">{agent.reopenedTickets}</td>
                  <td className="py-3 pr-4">
                    {formatMinutes(agent.avgFirstResponseMinutes)}
                  </td>
                  <td className="py-3 pr-4">
                    {formatMinutes(agent.avgResolutionMinutes)}
                  </td>
                  <td className="py-3">
                    {agent.slaCompliancePercent !== null
                      ? `${agent.slaCompliancePercent}% (${agent.slaMetTickets}/${agent.slaTrackedCompletedTickets})`
                      : "N/A"}
                  </td>
                </tr>
              ))}
              <tr className="bg-black/15">
                <td className="py-3 pr-4 font-semibold opacity-85">
                  Unassigned Queue
                </td>
                <td className="py-3 pr-4 font-semibold">
                  {reports.unassigned.totalTickets}
                </td>
                <td className="py-3 pr-4">
                  {reports.unassigned.activeTickets}
                </td>
                <td className="py-3 pr-4">—</td>
                <td className="py-3 pr-4">
                  {reports.unassigned.escalatedTickets}
                </td>
                <td className="py-3 pr-4">
                  {reports.unassigned.overdueTickets}
                </td>
                <td className="py-3 pr-4">
                  {reports.unassigned.reopenedTickets}
                </td>
                <td className="py-3 pr-4">—</td>
                <td className="py-3 pr-4">—</td>
                <td className="py-3">—</td>
              </tr>
              {reports.otherAssigned.totalTickets > 0 && (
                <tr className="bg-black/10">
                  <td className="py-3 pr-4 font-semibold opacity-85">
                    Legacy / Non-Staff Assignee
                  </td>
                  <td className="py-3 pr-4 font-semibold">
                    {reports.otherAssigned.totalTickets}
                  </td>
                  <td className="py-3 pr-4">
                    {reports.otherAssigned.activeTickets}
                  </td>
                  <td className="py-3 pr-4">
                    {reports.otherAssigned.resolvedTickets} /{" "}
                    {reports.otherAssigned.closedTickets}
                  </td>
                  <td className="py-3 pr-4">
                    {reports.otherAssigned.escalatedTickets}
                  </td>
                  <td className="py-3 pr-4">
                    {reports.otherAssigned.overdueTickets}
                  </td>
                  <td className="py-3 pr-4">
                    {reports.otherAssigned.reopenedTickets}
                  </td>
                  <td className="py-3 pr-4">—</td>
                  <td className="py-3 pr-4">—</td>
                  <td className="py-3">—</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        {[
          { title: "By Status", items: reports.breakdowns.byStatus },
          { title: "By Priority", items: reports.breakdowns.byPriority },
          { title: "By Category", items: reports.breakdowns.byCategory },
        ].map((group) => (
          <article key={group.title} className={styles.card}>
            <h2 className="text-base font-bold">{group.title}</h2>
            {group.items.length === 0 ? (
              <p className="mt-3 text-xs opacity-70">No tickets in period.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {group.items.map((item) => (
                  <li
                    key={item.key}
                    className="flex items-center justify-between rounded-lg border border-slate-500/20 px-3 py-2"
                  >
                    <span>{item.label}</span>
                    <span className="font-bold text-teal-300">{item.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
