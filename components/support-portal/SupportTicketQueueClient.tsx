"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_STATUSES,
} from "@/lib/support";
import { evaluateSupportSla } from "@/lib/support-portal-lifecycle";
import { supportRoleLabel } from "@/lib/support-portal-navigation";
import type {
  SupportTicketQueueRow,
  SupportTicketScope,
} from "@/lib/support-portal-tickets";
import {
  buildSupportQueueApiParams,
  createDefaultSupportQueueFilters,
  formatSupportDateTime,
  getSupportPriorityBadgeClass,
  getSupportPriorityLabel,
  getSupportSlaBadgeClass,
  getSupportStatusBadgeClass,
  getSupportStatusLabel,
  hasActiveSupportQueueFilters,
  SUPPORT_TICKET_QUEUE_PATH,
  type SupportQueueAssignmentValue,
  type SupportQueueFilterState,
} from "@/lib/support-portal-ui";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

type QueueState =
  | {
      ok: true;
      scope: SupportTicketScope;
      canViewAssignedStaff: boolean;
      tickets: SupportTicketQueueRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    };

type QueueApiPayload = {
  scope?: SupportTicketScope;
  canViewAssignedStaff?: boolean;
  tickets?: SupportTicketQueueRow[];
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
  error?: string;
  unavailable?: boolean;
};

export default function SupportTicketQueueClient({
  initialQueue,
  initialFilters,
}: {
  initialQueue: QueueState;
  initialFilters: SupportQueueFilterState;
}) {
  const router = useRouter();
  const [queue, setQueue] = useState<QueueState>(initialQueue);
  const [filters, setFilters] =
    useState<SupportQueueFilterState>(initialFilters);
  const [searchDraft, setSearchDraft] = useState(initialFilters.search);
  const [loading, setLoading] = useState(false);

  const scope = queue.ok ? queue.scope : "assigned";
  const canViewAssignedStaff = queue.ok ? queue.canViewAssignedStaff : false;
  const hasActiveFilters = hasActiveSupportQueueFilters(filters);

  async function fetchQueue(nextFilters: SupportQueueFilterState) {
    setLoading(true);
    setFilters(nextFilters);

    const includeAssignment =
      (queue.ok && queue.scope === "team") || !queue.ok;
    const params = buildSupportQueueApiParams(nextFilters, includeAssignment);

    try {
      const response = await fetch(
        `/api/support-portal/tickets?${params.toString()}`,
        {
          method: "GET",
          cache: "no-store",
          headers: { "Cache-Control": "no-cache" },
        },
      );

      const payload = (await response
        .json()
        .catch(() => null)) as QueueApiPayload | null;

      if (response.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }

      if (!response.ok || !payload?.tickets || !payload.scope) {
        const errorStatus =
          response.status === 400 || response.status === 403
            ? response.status
            : 500;
        setQueue({
          ok: false,
          status: errorStatus,
          error: payload?.error || "Unable to load support ticket queue.",
          unavailable: Boolean(payload?.unavailable),
        });
        return;
      }

      setQueue({
        ok: true,
        scope: payload.scope,
        canViewAssignedStaff: Boolean(payload.canViewAssignedStaff),
        tickets: payload.tickets,
        page: payload.page ?? nextFilters.page,
        pageSize: payload.pageSize ?? 20,
        total: payload.total ?? 0,
        totalPages: payload.totalPages ?? 1,
      });
    } catch {
      setQueue({
        ok: false,
        status: 500,
        error: "Unable to connect while loading the ticket queue.",
        unavailable: false,
      });
    } finally {
      setLoading(false);
    }
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void fetchQueue({
      ...filters,
      search: searchDraft.trim(),
      page: 1,
    });
  }

  function handleClearFilters() {
    const defaultFilters = createDefaultSupportQueueFilters();
    setSearchDraft("");
    router.replace(SUPPORT_TICKET_QUEUE_PATH);
    void fetchQueue(defaultFilters);
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-400">
            {scope === "team"
              ? "Support Manager · Team Ticket Queue"
              : "Support Agent · My Assigned Tickets"}
          </p>
          <h1 className="text-3xl font-extrabold tracking-tight">
            Ticket Queue
          </h1>
          <p className="max-w-2xl text-sm leading-6 opacity-80">
            {scope === "team"
              ? "Showing team-wide and unassigned support requests permitted by support.tickets.view_team."
              : "Showing only support tickets assigned to your active support staff membership. Unassigned and other agents' tickets are excluded server-side."}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchQueue(filters)}
          disabled={loading}
          className="inline-flex items-center justify-center rounded-xl border border-slate-400/25 px-4 py-2 text-sm font-semibold transition hover:border-teal-300/40 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Loading…" : "Refresh queue"}
        </button>
      </header>

      <section className={styles.card}>
        <form
          className="grid gap-3 md:grid-cols-12"
          onSubmit={handleSearchSubmit}
        >
          <div className="md:col-span-5">
            <label
              htmlFor="ticket-search"
              className="mb-1.5 block text-xs font-semibold opacity-75"
            >
              Search subject or ticket ID
            </label>
            <div className="flex gap-2">
              <input
                id="ticket-search"
                type="search"
                value={searchDraft}
                maxLength={120}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder="Search subject or 8-char ID..."
                className="h-10 w-full rounded-xl border border-slate-400/25 bg-slate-950/35 px-3 text-sm outline-none transition focus:border-teal-400/60"
              />
              <button
                type="submit"
                disabled={loading}
                className="inline-flex h-10 shrink-0 items-center justify-center rounded-xl border border-teal-300/35 bg-teal-500/15 px-3.5 text-xs font-bold text-teal-200 transition hover:bg-teal-500/25 disabled:opacity-60"
              >
                Search
              </button>
            </div>
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="ticket-status-filter"
              className="mb-1.5 block text-xs font-semibold opacity-75"
            >
              Status
            </label>
            <select
              id="ticket-status-filter"
              value={filters.status}
              disabled={loading}
              onChange={(event) =>
                void fetchQueue({
                  ...filters,
                  status: event.target.value,
                  page: 1,
                })
              }
              className="h-10 w-full rounded-xl border border-slate-400/25 bg-slate-950/35 px-3 text-sm outline-none transition focus:border-teal-400/60"
            >
              <option value="all">All statuses</option>
              {SUPPORT_STATUSES.map((statusValue) => (
                <option key={statusValue} value={statusValue}>
                  {getSupportStatusLabel(statusValue)}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="ticket-category-filter"
              className="mb-1.5 block text-xs font-semibold opacity-75"
            >
              Category
            </label>
            <select
              id="ticket-category-filter"
              value={filters.category}
              disabled={loading}
              onChange={(event) =>
                void fetchQueue({
                  ...filters,
                  category: event.target.value,
                  page: 1,
                })
              }
              className="h-10 w-full rounded-xl border border-slate-400/25 bg-slate-950/35 px-3 text-sm outline-none transition focus:border-teal-400/60"
            >
              <option value="all">All categories</option>
              {SUPPORT_CATEGORIES.map((categoryValue) => (
                <option key={categoryValue} value={categoryValue}>
                  {SUPPORT_CATEGORY_LABELS[categoryValue]}
                </option>
              ))}
            </select>
          </div>

          {scope === "team" && (
            <div className="md:col-span-2">
              <label
                htmlFor="ticket-assignment-filter"
                className="mb-1.5 block text-xs font-semibold opacity-75"
              >
                Assignment
              </label>
              <select
                id="ticket-assignment-filter"
                value={filters.assignment}
                disabled={loading}
                onChange={(event) =>
                  void fetchQueue({
                    ...filters,
                    assignment: event.target.value as SupportQueueAssignmentValue,
                    page: 1,
                  })
                }
                className="h-10 w-full rounded-xl border border-slate-400/25 bg-slate-950/35 px-3 text-sm outline-none transition focus:border-teal-400/60"
              >
                <option value="all">All visible</option>
                <option value="unassigned">Unassigned</option>
                <option value="assigned">Assigned</option>
                <option value="mine">Assigned to me</option>
              </select>
            </div>
          )}
        </form>

        {hasActiveFilters && (
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-400/15 pt-3 text-xs">
            <span className="opacity-75">Active filters applied</span>
            <button
              type="button"
              onClick={handleClearFilters}
              disabled={loading}
              className="font-semibold text-teal-300 transition hover:text-teal-200"
            >
              Clear all filters
            </button>
          </div>
        )}
      </section>

      {!queue.ok ? (
        <section
          role="alert"
          className={`${styles.card} border-amber-400/30 bg-amber-500/10`}
        >
          <h2 className="text-base font-bold">
            {queue.unavailable
              ? "Ticket queue temporarily unavailable"
              : "Unable to load ticket queue"}
          </h2>
          <p className="mt-2 text-sm leading-6 opacity-85">{queue.error}</p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void fetchQueue(filters)}
              disabled={loading}
              className="inline-flex items-center justify-center rounded-xl border border-teal-300/35 bg-teal-500/20 px-4 py-2 text-sm font-semibold transition hover:bg-teal-500/30 disabled:opacity-60"
            >
              {loading ? "Retrying…" : "Retry"}
            </button>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                disabled={loading}
                className="inline-flex items-center justify-center rounded-xl border border-slate-400/30 px-4 py-2 text-sm font-semibold transition hover:border-teal-300/40 disabled:opacity-60"
              >
                Clear filters
              </button>
            )}
          </div>
        </section>
      ) : loading ? (
        <section
          aria-live="polite"
          aria-busy="true"
          className={`${styles.card} py-12 text-center`}
        >
          <p className="text-sm font-semibold text-teal-300">
            Loading visible tickets…
          </p>
          <p className="mt-1 text-xs opacity-70">
            Applying server-side role filters and pagination.
          </p>
        </section>
      ) : queue.tickets.length === 0 ? (
        <section className={`${styles.card} py-12 text-center`}>
          <h2 className="text-lg font-bold">
            {hasActiveFilters
              ? "No matching support tickets"
              : scope === "team"
                ? "No support tickets in queue"
                : "No tickets assigned to you"}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm opacity-75">
            {hasActiveFilters
              ? "Try broadening your search text or resetting the active status and category filters."
              : scope === "team"
                ? "Support tickets created by students will appear here once submitted."
                : "Tickets assigned to your support account will appear here."}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="mt-4 inline-flex items-center justify-center rounded-xl border border-teal-300/35 bg-teal-500/15 px-4 py-2 text-sm font-semibold text-teal-200 transition hover:bg-teal-500/25"
            >
              Reset filters
            </button>
          )}
        </section>
      ) : (
        <section className={styles.card}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs opacity-80">
            <span>
              Showing page <strong>{queue.page}</strong> of{" "}
              <strong>{queue.totalPages}</strong> ({queue.total} matching{" "}
              {queue.total === 1 ? "ticket" : "tickets"})
            </span>
            <span>Read-only queue view (Phase 2C)</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-400/20 text-[11px] font-bold uppercase tracking-[0.1em] opacity-70">
                  <th className="py-3 pr-4">Ticket ID</th>
                  <th className="py-3 pr-4">Subject</th>
                  <th className="py-3 pr-4">Category</th>
                  <th className="py-3 pr-4">Status</th>
                  <th className="py-3 pr-4">Student</th>
                  {canViewAssignedStaff && (
                    <th className="py-3 pr-4">Assigned Staff</th>
                  )}
                  <th className="py-3 pr-4">Created</th>
                  <th className="py-3">Last Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-400/15">
                {queue.tickets.map((ticket) => {
                  const sla = evaluateSupportSla({
                    priority: ticket.priority,
                    status: ticket.status,
                    slaDueAt: ticket.slaDueAt,
                  });

                  return (
                    <tr key={ticket.id} className="align-top">
                      <td className="py-3.5 pr-4 font-mono text-xs">
                        <Link
                          href={`/support-portal/tickets/${ticket.id}`}
                          className="group block transition hover:opacity-90"
                        >
                          <span className="block font-bold text-teal-300 group-hover:underline">
                            #{ticket.reference}
                          </span>
                          <span className="mt-0.5 block max-w-[140px] truncate opacity-60">
                            {ticket.id}
                          </span>
                        </Link>
                      </td>
                      <td className="py-3.5 pr-4 font-semibold">
                        <Link
                          href={`/support-portal/tickets/${ticket.id}`}
                          className="line-clamp-2 max-w-xs transition hover:text-teal-300"
                        >
                          {ticket.subject}
                        </Link>
                      </td>
                      <td className="py-3.5 pr-4 text-xs opacity-85">
                        {ticket.categoryLabel}
                      </td>
                      <td className="py-3.5 pr-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getSupportStatusBadgeClass(ticket.status)}`}
                          >
                            {getSupportStatusLabel(ticket.status)}
                          </span>
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getSupportPriorityBadgeClass(ticket.priority)}`}
                          >
                            {getSupportPriorityLabel(ticket.priority)}
                          </span>
                          {ticket.isEscalated && (
                            <span className="inline-flex rounded-full border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] text-rose-200">
                              Escalated
                            </span>
                          )}
                          {ticket.slaDueAt && (
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getSupportSlaBadgeClass(sla.state)}`}
                              title={`SLA due ${formatSupportDateTime(ticket.slaDueAt)}`}
                            >
                              {sla.label}
                            </span>
                          )}
                        </div>
                      </td>
                    <td className="py-3.5 pr-4 text-xs">
                      <span className="block font-semibold">
                        {ticket.student.displayName}
                      </span>
                      {ticket.student.username && (
                        <span className="block opacity-65">
                          @{ticket.student.username}
                        </span>
                      )}
                    </td>
                    {canViewAssignedStaff && (
                      <td className="py-3.5 pr-4 text-xs">
                        {ticket.assignedStaff ? (
                          <>
                            <span className="block font-semibold">
                              {ticket.assignedStaff.displayName}
                            </span>
                            {ticket.assignedStaff.role && (
                              <span className="block opacity-65">
                                {supportRoleLabel(ticket.assignedStaff.role)}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="rounded-md border border-slate-400/25 px-2 py-0.5 text-[11px] opacity-75">
                            Unassigned
                          </span>
                        )}
                      </td>
                    )}
                    <td className="py-3.5 pr-4 text-xs whitespace-nowrap opacity-80">
                      {formatSupportDateTime(ticket.createdAt)}
                    </td>
                    <td className="py-3.5 text-xs whitespace-nowrap opacity-80">
                      {formatSupportDateTime(ticket.updatedAt)}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-400/15 pt-4">
            <p className="text-xs opacity-75">
              Page {queue.page} of {queue.totalPages}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loading || queue.page <= 1}
                onClick={() =>
                  void fetchQueue({ ...filters, page: queue.page - 1 })
                }
                className="inline-flex items-center justify-center rounded-xl border border-slate-400/25 px-3.5 py-1.5 text-xs font-semibold transition hover:border-teal-300/40 disabled:cursor-not-allowed disabled:opacity-45"
              >
                ← Previous
              </button>
              <button
                type="button"
                disabled={loading || queue.page >= queue.totalPages}
                onClick={() =>
                  void fetchQueue({ ...filters, page: queue.page + 1 })
                }
                className="inline-flex items-center justify-center rounded-xl border border-slate-400/25 px-3.5 py-1.5 text-xs font-semibold transition hover:border-teal-300/40 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Next →
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
