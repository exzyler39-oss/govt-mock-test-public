"use client";

import Link from "@/components/MotionLink";
import { useEffect, useState, type FormEvent } from "react";
import {
  SUPPORT_CATEGORIES,
  SUPPORT_PRIORITIES,
  SUPPORT_STATUSES,
  getSupportCategoryLabel,
  isRecord,
  isSupportCategory,
  isSupportPriority,
  isSupportStatus,
  isUuid,
  normalizeSupportCategory,
  type SupportCategory,
  type SupportPriority,
  type SupportStatus,
} from "@/lib/support";

type SupportTicket = {
  id: string;
  user_id: string;
  subject: string;
  category: SupportCategory;
  status: SupportStatus;
  priority: SupportPriority;
  assigned_to: string | null;
  last_message_at: string | null;
  created_at: string;
  customer: { full_name: string | null; username: string | null } | null;
};

type SupportMessage = {
  id: string;
  sender_id: string;
  sender_type: "customer" | "admin";
  body: string;
  is_internal: boolean;
  created_at: string;
};

class AdminSupportError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AdminSupportError";
  }
}

async function callAdminApi(
  path: string,
  init?: RequestInit,
): Promise<Record<string, unknown>> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AdminSupportError(
      "The server returned an unreadable response.",
      response.status,
    );
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new AdminSupportError(
      "The server returned an invalid response.",
      response.status,
    );
  }
  const result = payload as Record<string, unknown>;
  if (!response.ok) {
    throw new AdminSupportError(
      typeof result.error === "string"
        ? result.error
        : "Unable to complete the support operation.",
      response.status,
    );
  }
  return result;
}

function parseTickets(value: unknown): SupportTicket[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((ticket): SupportTicket[] => {
    if (!isRecord(ticket)) return [];
    const record = ticket;
    const category = normalizeSupportCategory(record.category);
    if (
      typeof record.id !== "string" ||
      typeof record.user_id !== "string" ||
      typeof record.subject !== "string" ||
      !category ||
      !isSupportStatus(record.status) ||
      !isSupportPriority(record.priority) ||
      (typeof record.assigned_to !== "string" &&
        record.assigned_to !== null) ||
      (typeof record.last_message_at !== "string" &&
        record.last_message_at !== null) ||
      typeof record.created_at !== "string"
    ) {
      return [];
    }

    let customer: SupportTicket["customer"];
    if (record.customer === null) {
      customer = null;
    } else if (
      isRecord(record.customer) &&
      (typeof record.customer.full_name === "string" ||
        record.customer.full_name === null) &&
      (typeof record.customer.username === "string" ||
        record.customer.username === null)
    ) {
      customer = {
        full_name: record.customer.full_name,
        username: record.customer.username,
      };
    } else {
      return [];
    }

    return [{
      id: record.id,
      user_id: record.user_id,
      subject: record.subject,
      category,
      status: record.status,
      priority: record.priority,
      assigned_to: record.assigned_to,
      last_message_at: record.last_message_at,
      created_at: record.created_at,
      customer,
    }];
  });
}

function parseMessages(value: unknown): SupportMessage[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (message): message is SupportMessage =>
      typeof message === "object" &&
      message !== null &&
      !Array.isArray(message) &&
      typeof message.id === "string" &&
      typeof message.sender_id === "string" &&
      (message.sender_type === "customer" ||
        message.sender_type === "admin") &&
      typeof message.body === "string" &&
      typeof message.is_internal === "boolean" &&
      typeof message.created_at === "string",
  );
}

function formatTime(value: string | null) {
  if (!value) return "No messages yet";
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "Recently";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(time);
}

function statusStyle(status: SupportStatus) {
  switch (status) {
    case "open":
      return "border-cyan-300/20 bg-cyan-400/10 text-cyan-200";
    case "in_progress":
      return "border-violet-300/20 bg-violet-400/10 text-violet-200";
    case "waiting_for_user":
      return "border-amber-300/20 bg-amber-400/10 text-amber-200";
    case "resolved":
      return "border-emerald-300/20 bg-emerald-400/10 text-emerald-200";
    case "closed":
      return "border-white/10 bg-white/[0.05] text-slate-400";
  }
}

function customerName(ticket: SupportTicket) {
  return (
    ticket.customer?.full_name?.trim() ||
    ticket.customer?.username?.trim() ||
    "Student"
  );
}

export default function AdminSupportClient() {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(
    null,
  );
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [statusFilter, setStatusFilter] = useState<SupportStatus | "all">(
    "all",
  );
  const [categoryFilter, setCategoryFilter] = useState<SupportCategory | "all">(
    "all",
  );
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [total, setTotal] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [statusCode, setStatusCode] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [conversationError, setConversationError] = useState("");
  const [reply, setReply] = useState("");
  const [internalNote, setInternalNote] = useState(false);
  const [sending, setSending] = useState(false);
  const [assignment, setAssignment] = useState("");
  const [assignmentError, setAssignmentError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    async function loadTickets() {
      setLoading(true);
      setError("");
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        status: statusFilter,
        category: categoryFilter,
      });
      if (search) params.set("search", search);

      try {
        const result = await callAdminApi(
          `/api/admin/support/tickets?${params.toString()}`,
        );
        if (!active) return;
        const loaded = parseTickets(result.tickets);
        setTickets(loaded);
        setTotal(typeof result.total === "number" ? result.total : 0);
        setStatusCode(200);
        setSelectedTicket((current) => {
          if (!current) return null;
          return loaded.find((ticket) => ticket.id === current.id) ?? null;
        });
      } catch (loadError) {
        if (!active) return;
        const responseStatus =
          loadError instanceof AdminSupportError ? loadError.status : null;
        setStatusCode(responseStatus);
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Unable to load support tickets.",
        );
        setTickets([]);
        setTotal(0);
        setSelectedTicket(null);
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadTickets();
    return () => {
      active = false;
    };
  }, [categoryFilter, page, pageSize, refreshKey, search, statusFilter]);

  const selectedTicketId = selectedTicket?.id;
  const selectedAssignee = selectedTicket?.assigned_to;
  useEffect(() => {
    if (!selectedTicketId) return;
    let active = true;
    async function loadConversation() {
      setConversationError("");
      try {
        const result = await callAdminApi(
          `/api/admin/support/tickets/${selectedTicketId}/messages`,
        );
        if (!active) return;
        setMessages(parseMessages(result.messages));
        setAssignment(selectedAssignee ?? "");
      } catch (loadError) {
        if (!active) return;
        setConversationError(
          loadError instanceof Error
            ? loadError.message
            : "Unable to load this conversation.",
        );
      } finally {
        if (active) setConversationLoading(false);
      }
    }

    void loadConversation();
    return () => {
      active = false;
    };
  }, [refreshKey, selectedAssignee, selectedTicketId]);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const filteredTickets = tickets;

  async function updateTicket(patch: {
    status?: SupportStatus;
    priority?: SupportPriority;
    assigned_to?: string | null;
  }): Promise<boolean> {
    if (!selectedTicket) return false;
    setError("");
    try {
      const result = await callAdminApi(
        `/api/admin/support/tickets/${selectedTicket.id}`,
        {
          method: "PATCH",
          body: JSON.stringify(patch),
        },
      );
      if (
        typeof result.ticket === "object" &&
        result.ticket !== null &&
        !Array.isArray(result.ticket)
      ) {
        const updatedRecord = result.ticket as Record<string, unknown>;
        setSelectedTicket((current) =>
          current
            ? {
                ...current,
                ...(isSupportStatus(updatedRecord.status)
                  ? { status: updatedRecord.status }
                  : {}),
                ...(isSupportPriority(updatedRecord.priority)
                  ? { priority: updatedRecord.priority }
                  : {}),
                ...(typeof updatedRecord.assigned_to === "string" ||
                updatedRecord.assigned_to === null
                  ? { assigned_to: updatedRecord.assigned_to }
                  : {}),
              }
            : current,
        );
      }
      setConversationLoading(true);
      setRefreshKey((current) => current + 1);
      return true;
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : "Unable to update this ticket.",
      );
      return false;
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTicket) return;
    const cleanReply = reply.trim();
    if (cleanReply.length < 1 || cleanReply.length > 5000) {
      setConversationError("Message must be between 1 and 5000 characters.");
      return;
    }

    setSending(true);
    setConversationError("");
    try {
      await callAdminApi(
        `/api/admin/support/tickets/${selectedTicket.id}/messages`,
        {
          method: "POST",
          body: JSON.stringify({
            body: cleanReply,
            is_internal: internalNote,
          }),
        },
      );
      setReply("");
      setInternalNote(false);
      if (!internalNote) {
        setSelectedTicket((current) =>
          current ? { ...current, status: "waiting_for_user" } : current,
        );
      }
      setConversationLoading(true);
      setRefreshKey((current) => current + 1);
    } catch (sendError) {
      setConversationError(
        sendError instanceof Error
          ? sendError.message
          : "Unable to send this message.",
      );
    } finally {
      setSending(false);
    }
  }

  async function assignTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAssignmentError("");
    if (assignment && !isUuid(assignment)) {
      setAssignmentError("Enter a valid active admin user ID or leave blank.");
      return;
    }
    const updated = await updateTicket({ assigned_to: assignment || null });
    if (updated) setAssignmentError("");
    else setAssignmentError("Unable to assign this ticket.");
  }

  return (
    <main className="min-h-screen bg-[#020617] px-4 py-8 text-white sm:px-8 sm:py-10">
      <div className="mx-auto max-w-7xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">
              Admin · Support
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
              Support Inbox
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Review requests, respond to students and manage ticket status.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRefreshKey((current) => current + 1)}
              className="rounded-xl border border-cyan-300/20 bg-cyan-400/[0.06] px-4 py-2.5 text-sm font-semibold text-cyan-100 hover:bg-cyan-400/10"
            >
              Refresh
            </button>
            <Link
              href="/admin"
              className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-white/[0.06]"
            >
              Overview
            </Link>
          </div>
        </header>

        {error && (
          <div
            role="alert"
            className="mt-6 rounded-2xl border border-rose-400/20 bg-rose-500/[0.08] p-4 text-sm text-rose-200"
          >
            <p className="font-semibold">
              {statusCode === 401
                ? "Sign in required"
                : statusCode === 403
                  ? "Admin access required"
                  : "Support inbox error"}
            </p>
            <p className="mt-1 text-rose-100/75">{error}</p>
            {statusCode === 401 && (
              <Link
                href="/admin/login"
                className="mt-3 inline-flex rounded-lg bg-white/10 px-3 py-2 text-xs font-bold hover:bg-white/15"
              >
                Sign in
              </Link>
            )}
          </div>
        )}

        {!error && (
          <div className="mt-7 grid gap-5 lg:grid-cols-[minmax(18rem,0.82fr)_minmax(0,1.5fr)]">
            <section className="min-w-0 overflow-hidden rounded-[26px] border border-white/10 bg-slate-950/70 shadow-[0_25px_70px_rgba(2,6,23,0.5)]">
              <div className="border-b border-white/[0.08] p-4 sm:p-5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-base font-bold">Tickets</h2>
                  <span className="text-xs text-slate-500">{total} total</span>
                </div>
                <label className="mt-4 block">
                  <span className="sr-only">Search subject or ticket reference</span>
                  <input
                    type="search"
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Search subject or full reference..."
                    className="w-full rounded-xl border border-white/10 bg-white/[0.035] px-3 py-2.5 text-xs text-white outline-none placeholder:text-slate-500 focus:border-cyan-300/40"
                  />
                </label>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <label className="text-[10px] font-semibold text-slate-500">
                    STATUS
                    <select
                      value={statusFilter}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        if (nextValue === "all" || isSupportStatus(nextValue)) {
                          setStatusFilter(nextValue);
                          setPage(1);
                        }
                      }}
                      className="mt-1.5 w-full rounded-lg border border-white/10 bg-slate-900 px-2 py-2 text-xs capitalize text-white outline-none focus:border-cyan-300/40"
                    >
                      <option value="all">All tickets</option>
                      {SUPPORT_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status.replaceAll("_", " ")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[10px] font-semibold text-slate-500">
                    CATEGORY
                    <select
                      value={categoryFilter}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        if (nextValue === "all" || isSupportCategory(nextValue)) {
                          setCategoryFilter(nextValue);
                          setPage(1);
                        }
                      }}
                      className="mt-1.5 w-full rounded-lg border border-white/10 bg-slate-900 px-2 py-2 text-xs text-white outline-none focus:border-cyan-300/40"
                    >
                      <option value="all">All categories</option>
                      {SUPPORT_CATEGORIES.map((item) => (
                        <option key={item} value={item}>
                          {getSupportCategoryLabel(item)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              <div className="max-h-[52vh] min-h-40 overflow-y-auto p-3 lg:max-h-[calc(100vh-22rem)]">
                {loading ? (
                  <p role="status" className="px-3 py-8 text-center text-xs text-slate-400">
                    Loading support tickets…
                  </p>
                ) : filteredTickets.length === 0 ? (
                  <p className="px-3 py-8 text-center text-xs text-slate-500">
                    No tickets match these filters.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {filteredTickets.map((ticket) => (
                      <button
                        key={ticket.id}
                        type="button"
                        onClick={() => {
                          setConversationLoading(true);
                          setSelectedTicket(ticket);
                        }}
                        aria-pressed={selectedTicket?.id === ticket.id}
                        className={`w-full rounded-2xl border p-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${
                          selectedTicket?.id === ticket.id
                            ? "border-cyan-300/30 bg-cyan-400/[0.07]"
                            : "border-white/[0.07] bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.04]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="break-words text-xs font-semibold leading-5 text-white">
                            {ticket.subject}
                          </span>
                          <span
                            className={`shrink-0 rounded-full border px-2 py-1 text-[8px] font-bold capitalize ${statusStyle(ticket.status)}`}
                          >
                            {ticket.status.replaceAll("_", " ")}
                          </span>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2 text-[9px] text-slate-500">
                          <span className="truncate">{customerName(ticket)}</span>
                          <span className="shrink-0">{getSupportCategoryLabel(ticket.category)}</span>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2 text-[9px] text-slate-600">
                          <span className="truncate" title={ticket.id}>
                            Ref {ticket.id}
                          </span>
                          <span className="shrink-0">
                            {formatTime(ticket.last_message_at)}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-white/[0.08] px-4 py-3 text-xs text-slate-400">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  className="rounded-lg border border-white/10 px-3 py-2 hover:bg-white/[0.05] disabled:opacity-40"
                >
                  Previous
                </button>
                <span>
                  Page {page} of {pageCount}
                </span>
                <button
                  type="button"
                  disabled={page >= pageCount || loading}
                  onClick={() =>
                    setPage((current) => Math.min(pageCount, current + 1))
                  }
                  className="rounded-lg border border-white/10 px-3 py-2 hover:bg-white/[0.05] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </section>

            <section className="min-w-0 overflow-hidden rounded-[26px] border border-white/10 bg-slate-950/70 shadow-[0_25px_70px_rgba(2,6,23,0.5)]">
              {selectedTicket ? (
                <>
                  <header className="border-b border-white/[0.08] p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-full border px-2.5 py-1 text-[9px] font-bold capitalize ${statusStyle(selectedTicket.status)}`}
                          >
                            {selectedTicket.status.replaceAll("_", " ")}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {getSupportCategoryLabel(selectedTicket.category)} · Ref {selectedTicket.id}
                          </span>
                        </div>
                        <h2 className="mt-3 break-words text-lg font-bold text-white">
                          {selectedTicket.subject}
                        </h2>
                        <p className="mt-1 text-xs text-slate-400">
                          {customerName(selectedTicket)}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label="Refresh conversation"
                        onClick={() => {
                          setConversationLoading(true);
                          setRefreshKey((current) => current + 1);
                        }}
                        className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-white/[0.05]"
                      >
                        Refresh
                      </button>
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <label className="text-[10px] font-bold tracking-wider text-slate-500">
                        STATUS
                        <select
                          value={selectedTicket.status}
                          onChange={(event) => {
                            if (isSupportStatus(event.target.value)) {
                              void updateTicket({ status: event.target.value });
                            }
                          }}
                          className="mt-1.5 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2.5 text-xs capitalize text-white outline-none focus:border-cyan-300/40"
                        >
                          {SUPPORT_STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {status.replaceAll("_", " ")}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-[10px] font-bold tracking-wider text-slate-500">
                        PRIORITY
                        <select
                          value={selectedTicket.priority}
                          onChange={(event) => {
                            if (isSupportPriority(event.target.value)) {
                              void updateTicket({ priority: event.target.value });
                            }
                          }}
                          className="mt-1.5 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2.5 text-xs capitalize text-white outline-none focus:border-violet-300/40"
                        >
                          {SUPPORT_PRIORITIES.map((priority) => (
                            <option key={priority} value={priority}>
                              {priority}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <form
                      onSubmit={assignTicket}
                      className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3"
                    >
                      <label className="block text-[10px] font-bold tracking-wider text-slate-500">
                        ASSIGN TO ACTIVE ADMIN USER ID
                        <div className="mt-1.5 flex gap-2">
                          <input
                            value={assignment}
                            onChange={(event) => setAssignment(event.target.value)}
                            placeholder="UUID · blank to unassign"
                            className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-xs text-white outline-none placeholder:text-slate-600 focus:border-cyan-300/40"
                          />
                          <button
                            type="submit"
                            className="rounded-lg border border-cyan-300/20 bg-cyan-400/[0.07] px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-400/15"
                          >
                            Save
                          </button>
                        </div>
                      </label>
                      {assignmentError && (
                        <p role="alert" className="mt-2 text-[10px] text-rose-300">
                          {assignmentError}
                        </p>
                      )}
                    </form>
                  </header>

                  {error && (
                    <p role="alert" className="border-b border-rose-400/10 px-5 py-2 text-xs text-rose-300">
                      {error}
                    </p>
                  )}

                  <div className="max-h-[48vh] min-h-56 space-y-3 overflow-y-auto p-4 sm:p-5 lg:max-h-[calc(100vh-35rem)]">
                    {conversationLoading ? (
                      <p role="status" className="py-8 text-center text-xs text-slate-400">
                        Loading conversation…
                      </p>
                    ) : messages.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No messages in this request yet.
                      </p>
                    ) : (
                      messages.map((item) => (
                        <article
                          key={item.id}
                          className={`max-w-[92%] rounded-2xl border p-3 ${
                            item.is_internal
                              ? "mx-auto border-amber-300/20 bg-amber-400/[0.06]"
                              : item.sender_type === "admin"
                                ? "ml-auto border-violet-300/15 bg-violet-400/[0.06]"
                                : "mr-auto border-cyan-300/15 bg-cyan-400/[0.05]"
                          }`}
                        >
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                            <span>
                              {item.is_internal
                                ? "Private internal note"
                                : item.sender_type === "admin"
                                  ? "Support"
                                  : "Student"}
                            </span>
                            <time>{formatTime(item.created_at)}</time>
                          </div>
                          <p className="whitespace-pre-wrap break-words text-xs leading-5 text-slate-200">
                            {item.body}
                          </p>
                        </article>
                      ))
                    )}
                  </div>

                  <footer className="border-t border-white/[0.08] p-4 sm:p-5">
                    {conversationError && (
                      <p role="alert" className="mb-3 text-xs text-rose-300">
                        {conversationError}
                      </p>
                    )}
                    <form onSubmit={sendMessage} className="space-y-3">
                      <label className="sr-only" htmlFor="admin-support-reply">
                        Reply or write an internal note
                      </label>
                      <textarea
                        id="admin-support-reply"
                        value={reply}
                        maxLength={5000}
                        required
                        rows={3}
                        onChange={(event) => setReply(event.target.value)}
                        placeholder={
                          internalNote
                            ? "Write a private internal note..."
                            : "Reply to the student..."
                        }
                        className="w-full resize-y rounded-xl border border-white/10 bg-white/[0.035] px-3 py-3 text-xs leading-5 text-white outline-none placeholder:text-slate-500 focus:border-cyan-300/35"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="inline-flex items-center gap-2 text-xs text-slate-400">
                          <input
                            type="checkbox"
                            checked={internalNote}
                            onChange={(event) =>
                              setInternalNote(event.target.checked)
                            }
                            className="accent-amber-300"
                          />
                          Private internal note
                        </label>
                        <button
                          type="submit"
                          disabled={sending || conversationLoading}
                          className={`rounded-xl border px-4 py-2.5 text-xs font-bold transition disabled:cursor-wait disabled:opacity-50 ${
                            internalNote
                              ? "border-amber-300/25 bg-amber-400/[0.08] text-amber-100 hover:bg-amber-400/[0.14]"
                              : "border-cyan-300/25 bg-cyan-400/[0.08] text-cyan-100 hover:bg-cyan-400/[0.14]"
                          }`}
                        >
                          {sending
                            ? "Sending…"
                            : internalNote
                              ? "Add internal note"
                              : "Reply to student"}
                        </button>
                      </div>
                    </form>
                  </footer>
                </>
              ) : (
                <div className="flex min-h-[26rem] items-center justify-center p-8 text-center">
                  <div>
                    <p className="text-lg font-bold text-white">
                      Select a support request
                    </p>
                    <p className="mt-2 max-w-sm text-sm leading-6 text-slate-400">
                      Ticket details, conversation, and response controls will
                      appear here.
                    </p>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
