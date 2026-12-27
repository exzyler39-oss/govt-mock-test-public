"use client";

import Link from "@/components/MotionLink";
import { motion } from "framer-motion";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { spatialSpring } from "@/lib/spatial-motion";
import {
  SUPPORT_CATEGORIES,
  getSupportCategoryLabel,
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
  subject: string;
  category: SupportCategory;
  status: SupportStatus;
  priority: SupportPriority;
  last_message_at: string | null;
  created_at: string;
};

type SupportMessage = {
  id: string;
  sender_type: "customer" | "admin";
  body: string;
  created_at: string;
};

type Faq = {
  category: string;
  question: string;
  answer: string;
  forgotPasswordLink?: boolean;
};

class SupportApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "SupportApiError";
  }
}

const faqs: Faq[] = [
  {
    category: "GETTING STARTED",
    question: "How do I start preparing?",
    answer:
      "Choose your target exam, open its exam page, select a mock test and read the instructions before starting.",
  },
  {
    category: "GETTING STARTED",
    question: "How do I choose an exam?",
    answer:
      "Select SSC, Banking, Railway or More Exams according to your preparation target.",
  },
  {
    category: "MOCK TESTS",
    question: "How do mock tests work?",
    answer:
      "Open a published mock test, review its instructions and begin your timed practice. After submission, view your result and performance summary.",
  },
  {
    category: "MOCK TESTS",
    question: "Can I review my answers?",
    answer:
      "Open the result page after submission to review the available answer and explanation details.",
  },
  {
    category: "PREMIUM & PAYMENTS",
    question: "My payment succeeded but Premium is not active.",
    answer:
      "Open a support request under Premium & Payments. Never share your OTP, UPI PIN, card number or CVV with anyone.",
  },
  {
    category: "PREMIUM & PAYMENTS",
    question: "How can I check my subscription?",
    answer:
      "Open your account or subscription section to view the available subscription information.",
  },
  {
    category: "ACCOUNT & LOGIN",
    question: "I cannot log in.",
    answer:
      "Check your registered email and password. You can also use the Forgot Password page to recover account access.",
    forgotPasswordLink: true,
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function requestSupportApi(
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
    throw new SupportApiError("The server returned an unreadable response.", response.status);
  }

  if (!isRecord(payload)) {
    throw new SupportApiError("The server returned an invalid response.", response.status);
  }
  if (!response.ok) {
    throw new SupportApiError(
      typeof payload.error === "string" ? payload.error : "Support request failed.",
      response.status,
    );
  }

  return payload;
}

function parseTickets(value: unknown): SupportTicket[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((ticket): SupportTicket[] => {
    if (!isRecord(ticket)) return [];

    const category = normalizeSupportCategory(ticket.category);
    if (
      typeof ticket.id !== "string" ||
      typeof ticket.subject !== "string" ||
      !category ||
      !isSupportStatus(ticket.status) ||
      !isSupportPriority(ticket.priority) ||
      (ticket.last_message_at !== null &&
        typeof ticket.last_message_at !== "string") ||
      typeof ticket.created_at !== "string"
    ) {
      return [];
    }

    return [{
      id: ticket.id,
      subject: ticket.subject,
      category,
      status: ticket.status,
      priority: ticket.priority,
      last_message_at: ticket.last_message_at,
      created_at: ticket.created_at,
    }];
  });
}

function parseMessages(value: unknown): SupportMessage[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (message): message is SupportMessage =>
      isRecord(message) &&
      typeof message.id === "string" &&
      (message.sender_type === "customer" ||
        message.sender_type === "admin") &&
      typeof message.body === "string" &&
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

function statusStyle(status: string) {
  switch (status) {
    case "open":
      return "border-cyan-300/20 bg-cyan-400/10 text-cyan-200";
    case "in_progress":
      return "border-violet-300/20 bg-violet-400/10 text-violet-200";
    case "waiting_for_user":
      return "border-amber-300/20 bg-amber-400/10 text-amber-200";
    case "resolved":
      return "border-emerald-300/20 bg-emerald-400/10 text-emerald-200";
    default:
      return "border-white/10 bg-white/[0.05] text-slate-400";
  }
}

function readableStatus(status: string) {
  return status.replaceAll("_", " ");
}

export default function SupportCenter({
  open,
  onOpenChange,
  requestedTicketId = null,
  requestNonce = 0,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requestedTicketId?: string | null;
  requestNonce?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const restoreTriggerFocusRef = useRef(true);
  const handledRequestedTicketRef = useRef<string | null>(null);
  const hasInitialTicketRequest = Boolean(
    open && requestedTicketId && isUuid(requestedTicketId),
  );
  const [activeTab, setActiveTab] = useState<"quick" | "requests">(
    hasInitialTicketRequest ? "requests" : "quick",
  );
  const [search, setSearch] = useState("");
  const [expandedFaq, setExpandedFaq] = useState<string | null>(null);
  const [view, setView] = useState<"faq" | "form" | "conversation">("faq");
  const [authStatus, setAuthStatus] = useState<
    "unknown" | "authenticated" | "guest"
  >("unknown");
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(hasInitialTicketRequest);
  const [requestsError, setRequestsError] = useState("");
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(
    null,
  );
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [conversationError, setConversationError] = useState("");
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<SupportCategory>("getting_started");
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState("");
  const [formError, setFormError] = useState("");
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [ticketSuccess, setTicketSuccess] = useState("");
  const [replySubmitting, setReplySubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      restoreTriggerFocusRef.current = true;
      closeRef.current?.focus();
    } else if (wasOpen.current && restoreTriggerFocusRef.current) {
      triggerRef.current?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        restoreTriggerFocusRef.current = true;
        onOpenChange(false);
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const container = containerRef.current;
      if (
        container &&
        event.target instanceof Node &&
        !container.contains(event.target)
      ) {
        restoreTriggerFocusRef.current = false;
        onOpenChange(false);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [onOpenChange, open]);

  useEffect(() => {
    if (!open) {
      handledRequestedTicketRef.current = null;
      return;
    }
    if (!requestedTicketId || !isUuid(requestedTicketId)) return;
    const normalizedTicketId = requestedTicketId.toLowerCase();
    const requestKey = `${normalizedTicketId}:${requestNonce}`;
    if (handledRequestedTicketRef.current === requestKey) return;

    let cancelled = false;
    void requestSupportApi("/api/support/tickets")
      .then(async (payload) => {
        if (cancelled) return;
        handledRequestedTicketRef.current = requestKey;
        const loaded = parseTickets(payload.tickets);
        setTickets(loaded);
        setTicketsLoading(false);
        setAuthStatus("authenticated");
        setActiveTab("requests");
        setRequestsError("");
        const matched = loaded.find(
          (item) => item.id.toLowerCase() === normalizedTicketId,
        );
        if (matched) {
          await loadConversation(matched);
        } else {
          setView("faq");
          setSelectedTicket(null);
          setRequestsError(
            "This support request could not be found in your account.",
          );
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        handledRequestedTicketRef.current = requestKey;
        setTicketsLoading(false);
        setActiveTab("requests");
        setView("faq");
        if (error instanceof SupportApiError && error.status === 401) {
          setAuthStatus("guest");
        } else {
          setRequestsError(
            error instanceof Error
              ? error.message
              : "Unable to load support requests.",
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, requestedTicketId, requestNonce]);

  async function loadTickets() {
    setTicketsLoading(true);
    setRequestsError("");
    try {
      const payload = await requestSupportApi("/api/support/tickets");
      const loaded = parseTickets(payload.tickets);
      setTickets(loaded);
      setAuthStatus("authenticated");
      return loaded;
    } catch (error) {
      if (error instanceof SupportApiError && error.status === 401) {
        setAuthStatus("guest");
      } else {
        setRequestsError(
          error instanceof Error ? error.message : "Unable to load requests.",
        );
      }
      return null;
    } finally {
      setTicketsLoading(false);
    }
  }

  async function loadConversation(ticket: SupportTicket) {
    setSelectedTicket(ticket);
    setView("conversation");
    setMessagesLoading(true);
    setMessages([]);
    setConversationError("");
    try {
      const payload = await requestSupportApi(
        `/api/support/tickets/${ticket.id}/messages`,
      );
      setMessages(parseMessages(payload.messages));
      if (isRecord(payload.ticket) && isSupportStatus(payload.ticket.status)) {
        const status = payload.ticket.status;
        setSelectedTicket((current) =>
          current?.id === ticket.id
            ? { ...current, status }
            : current,
        );
      }
    } catch (error) {
      setConversationError(
        error instanceof Error ? error.message : "Unable to load conversation.",
      );
    } finally {
      setMessagesLoading(false);
    }
  }

  async function startTicketForm() {
    setView("form");
    setFormError("");
    setTicketSuccess("");
    if (authStatus === "unknown") {
      const loaded = await loadTickets();
      if (loaded === null) {
        setFormError("Unable to verify your sign-in. Please try again.");
      }
    }
  }

  async function submitTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();
    if (cleanSubject.length < 3 || cleanSubject.length > 120) {
      setFormError("Subject must be between 3 and 120 characters.");
      return;
    }
    if (cleanMessage.length < 1 || cleanMessage.length > 5000) {
      setFormError("Message must be between 1 and 5000 characters.");
      return;
    }

    setFormSubmitting(true);
    try {
      const payload = await requestSupportApi("/api/support/tickets", {
        method: "POST",
        body: JSON.stringify({
          subject: cleanSubject,
          category,
          message: cleanMessage,
        }),
      });
      const created = payload.ticket;
      if (!isRecord(created) || typeof created.id !== "string") {
        throw new Error("Support request was created, but its reference is missing.");
      }

      const ticket: SupportTicket = {
        id: created.id,
        subject: typeof created.subject === "string" ? created.subject : cleanSubject,
        category,
        status: "open",
        priority: "normal",
        last_message_at:
          typeof created.last_message_at === "string"
            ? created.last_message_at
            : new Date().toISOString(),
        created_at:
          typeof created.created_at === "string"
            ? created.created_at
            : new Date().toISOString(),
      };
      setTicketSuccess(
        typeof payload.reference === "string"
          ? payload.reference
          : ticket.id.slice(0, 8).toUpperCase(),
      );
      setSubject("");
      setMessage("");
      setActiveTab("requests");
      await loadTickets();
      await loadConversation(ticket);
    } catch (error) {
      if (error instanceof SupportApiError && error.status === 401) {
        setAuthStatus("guest");
      }
      setFormError(
        error instanceof Error ? error.message : "Unable to create request.",
      );
    } finally {
      setFormSubmitting(false);
    }
  }

  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTicket || selectedTicket.status === "closed") return;
    const cleanReply = reply.trim();
    if (cleanReply.length < 1 || cleanReply.length > 5000) {
      setConversationError("Reply must be between 1 and 5000 characters.");
      return;
    }

    setReplySubmitting(true);
    setConversationError("");
    try {
      await requestSupportApi(
        `/api/support/tickets/${selectedTicket.id}/messages`,
        {
          method: "POST",
          body: JSON.stringify({ body: cleanReply }),
        },
      );
      setReply("");
      const updated = {
        ...selectedTicket,
        status:
          selectedTicket.status === "resolved" ||
          selectedTicket.status === "waiting_for_user"
            ? ("open" as const)
            : selectedTicket.status,
        last_message_at: new Date().toISOString(),
      };
      setSelectedTicket(updated);
      await Promise.all([loadConversation(updated), loadTickets()]);
    } catch (error) {
      setConversationError(
        error instanceof Error ? error.message : "Unable to send reply.",
      );
      if (error instanceof SupportApiError && error.status === 409) {
        await loadTickets();
      }
    } finally {
      setReplySubmitting(false);
    }
  }

  const matchingFaqs = faqs.filter((faq) => {
    const query = search.trim().toLowerCase();
    return (
      query.length === 0 ||
      faq.category.toLowerCase().includes(query) ||
      faq.question.toLowerCase().includes(query) ||
      faq.answer.toLowerCase().includes(query)
    );
  });

  const panelVisible = open
    ? "translate-y-0 scale-100 opacity-100"
    : "pointer-events-none invisible translate-y-4 scale-[0.94] opacity-0";

  return (
    <div
      ref={containerRef}
      className="fixed bottom-4 right-4 z-[100] sm:bottom-6 sm:right-6"
    >
      <section
      id="support-center-panel"
      aria-label="Support Center"
        aria-hidden={!open}
        inert={!open}
        style={{ transformOrigin: "bottom right" }}
        className={`absolute bottom-[calc(100%+0.75rem)] right-0 flex max-h-[min(82dvh,48rem)] w-[min(30rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-[26px] border border-cyan-300/15 bg-slate-950/95 text-white shadow-[0_30px_90px_rgba(2,6,23,0.82),0_0_38px_rgba(34,211,238,0.09)] backdrop-blur-2xl transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none max-sm:fixed max-sm:inset-x-2.5 max-sm:bottom-[4.85rem] max-sm:w-auto max-sm:max-h-[min(78dvh,42rem)] max-sm:rounded-[28px] ${panelVisible}`}
      >
        <div
          aria-hidden="true"
          className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/15 sm:hidden"
        />
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-4 pb-4 pt-4 sm:px-5 sm:pt-5">
          <div className="min-w-0">
            <p className="text-[10px] font-bold tracking-[0.2em] text-cyan-300">
              HOW CAN WE HELP YOU?
            </p>
            <p className="mt-2 text-xs leading-5 text-slate-400">
              Find answers, track your requests or talk to our support team.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close support center"
            onClick={() => {
              restoreTriggerFocusRef.current = true;
              onOpenChange(false);
            }}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-lg text-white/70 transition hover:border-cyan-400/30 hover:bg-cyan-400/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            ×
          </button>
        </header>

        <div className="grid grid-cols-2 gap-2 border-b border-white/[0.08] px-4 py-3 sm:px-5">
          <button
            type="button"
            aria-pressed={activeTab === "quick"}
            onClick={() => {
              setActiveTab("quick");
              setView("faq");
            }}
            className={`relative overflow-hidden rounded-xl border px-3 py-2.5 text-[10px] font-extrabold tracking-[0.14em] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${
              activeTab === "quick"
                ? "border-cyan-300/35 text-cyan-100"
                : "border-white/10 bg-white/[0.02] text-slate-400 hover:text-white"
            }`}
          >
            {activeTab === "quick" && (
              <motion.span
                layoutId="support-center-active-tab"
                transition={spatialSpring}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-xl bg-cyan-400/12"
              />
            )}
            <span className="relative z-10">QUICK HELP</span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "requests"}
            onClick={async () => {
              setActiveTab("requests");
              setView("faq");
              await loadTickets();
            }}
            className={`relative overflow-hidden rounded-xl border px-3 py-2.5 text-[10px] font-extrabold tracking-[0.14em] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${
              activeTab === "requests"
                ? "border-violet-300/35 text-violet-100"
                : "border-white/10 bg-white/[0.02] text-slate-400 hover:text-white"
            }`}
          >
            {activeTab === "requests" && (
              <motion.span
                layoutId="support-center-active-tab"
                transition={spatialSpring}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-xl bg-violet-400/14"
              />
            )}
            <span className="relative z-10">MY REQUESTS</span>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          {activeTab === "quick" && view === "faq" && (
            <div>
              <label className="sr-only" htmlFor="support-search">
                Search for help
              </label>
              <input
                id="support-search"
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setExpandedFaq(null);
                }}
                placeholder="Search for help..."
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-cyan-300/40 focus:ring-2 focus:ring-cyan-300/10"
              />

              {matchingFaqs.length > 0 ? (
                <div className="mt-4 space-y-4">
                  {Array.from(new Set(matchingFaqs.map((faq) => faq.category))).map(
                    (faqCategory) => (
                      <section key={faqCategory}>
                        <h2 className="mb-2 px-1 text-[9px] font-bold tracking-[0.18em] text-violet-300">
                          {faqCategory}
                        </h2>
                        <div className="space-y-2">
                          {matchingFaqs
                            .filter((faq) => faq.category === faqCategory)
                            .map((faq) => {
                              const expanded = expandedFaq === faq.question;
                              return (
                                <div
                                  key={faq.question}
                                  className="overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.025]"
                                >
                                  <button
                                    type="button"
                                    aria-expanded={expanded}
                                    onClick={() =>
                                      setExpandedFaq(
                                        expanded ? null : faq.question,
                                      )
                                    }
                                    className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left text-xs font-semibold leading-5 text-white/85 transition hover:bg-cyan-400/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
                                  >
                                    {faq.question}
                                    <span
                                      aria-hidden="true"
                                      className={`shrink-0 text-cyan-300 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                                        expanded ? "rotate-45" : "rotate-0"
                                      }`}
                                    >
                                      +
                                    </span>
                                  </button>
                                  <div
                                    aria-hidden={!expanded}
                                    inert={!expanded}
                                    className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                                      expanded
                                        ? "grid-rows-[1fr] opacity-100"
                                        : "grid-rows-[0fr] opacity-0"
                                    }`}
                                  >
                                    <div className="overflow-hidden">
                                      <div className="border-t border-white/[0.06] px-3 pb-3 pt-2 text-xs leading-5 text-slate-400">
                                        <p>{faq.answer}</p>
                                        {faq.forgotPasswordLink && (
                                          <Link
                                            href="/forgot-password"
                                            tabIndex={expanded ? undefined : -1}
                                            className="mt-2 inline-flex font-semibold text-cyan-200 underline decoration-cyan-300/30 underline-offset-4 hover:text-white"
                                          >
                                            Go to Forgot Password
                                          </Link>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </section>
                    ),
                  )}
                </div>
              ) : (
                <p className="mt-6 rounded-2xl border border-white/[0.08] bg-white/[0.025] px-4 py-5 text-center text-xs leading-5 text-slate-400">
                  No help articles match that search. Try another term or create
                  a support request.
                </p>
              )}

              <div className="mt-5 rounded-2xl border border-cyan-300/15 bg-[linear-gradient(135deg,rgba(34,211,238,0.07),rgba(139,92,246,0.06))] p-4">
                <p className="text-[10px] font-extrabold tracking-[0.16em] text-cyan-200">
                  STILL NEED HELP?
                </p>
                <button
                  type="button"
                  onClick={startTicketForm}
                  className="mt-3 w-full rounded-xl border border-cyan-300/25 bg-cyan-400/10 px-4 py-3 text-xs font-bold text-white transition hover:border-cyan-200/40 hover:bg-cyan-400/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
                >
                  Create Support Request
                </button>
              </div>
            </div>
          )}

          {activeTab === "quick" && view === "form" && (
            <div>
              <button
                type="button"
                onClick={() => setView("faq")}
                className="mb-4 text-xs font-semibold text-cyan-200 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
              >
                ← Back to Quick Help
              </button>
              <h2 className="text-base font-bold text-white">
                Create Support Request
              </h2>
              {authStatus === "guest" ? (
                <div className="mt-4 rounded-2xl border border-amber-300/20 bg-amber-400/[0.07] p-4">
                  <p className="text-sm font-semibold text-amber-100">
                    Sign in to contact support
                  </p>
                  <p className="mt-2 text-xs leading-5 text-slate-400">
                    Support requests are available to signed-in students so you
                    can follow the conversation.
                  </p>
                  <Link
                    href="/login"
                    className="mt-4 inline-flex rounded-xl border border-cyan-300/25 bg-cyan-400/10 px-4 py-2.5 text-xs font-bold text-cyan-100 hover:bg-cyan-400/15"
                  >
                    Sign in
                  </Link>
                </div>
              ) : authStatus === "unknown" || ticketsLoading ? (
                formError ? (
                  <p role="alert" className="mt-4 text-xs text-rose-300">
                    {formError}
                  </p>
                ) : (
                  <p role="status" className="mt-4 text-xs text-slate-400">
                    Checking sign-in status…
                  </p>
                )
              ) : (
                <form onSubmit={submitTicket} className="mt-4 space-y-4">
                  <label className="block text-xs font-semibold text-slate-300">
                    Subject
                    <input
                      required
                      minLength={3}
                      maxLength={120}
                      value={subject}
                      onChange={(event) => setSubject(event.target.value)}
                      className="mt-2 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-sm text-white outline-none focus:border-cyan-300/40"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-300">
                    Category
                    <select
                      value={category}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (isSupportCategory(value)) setCategory(value);
                      }}
                      className="mt-2 w-full rounded-xl border border-white/10 bg-slate-900 px-3 py-3 text-sm text-white outline-none focus:border-cyan-300/40"
                    >
                      {SUPPORT_CATEGORIES.map((item) => (
                        <option key={item} value={item}>
                          {getSupportCategoryLabel(item)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-slate-300">
                    Message
                    <textarea
                      required
                      minLength={1}
                      maxLength={5000}
                      rows={5}
                      value={message}
                      onChange={(event) => setMessage(event.target.value)}
                      className="mt-2 w-full resize-y rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-sm leading-5 text-white outline-none focus:border-cyan-300/40"
                    />
                  </label>
                  {formError && (
                    <p role="alert" className="text-xs leading-5 text-rose-300">
                      {formError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={formSubmitting}
                    className="w-full rounded-xl border border-cyan-300/25 bg-cyan-400/10 px-4 py-3 text-[10px] font-extrabold tracking-[0.16em] text-cyan-100 transition hover:bg-cyan-400/15 disabled:cursor-wait disabled:opacity-60"
                  >
                    {formSubmitting ? "SUBMITTING…" : "SUBMIT REQUEST"}
                  </button>
                </form>
              )}
            </div>
          )}

          {activeTab === "requests" && (
            <>
              {view === "conversation" && selectedTicket ? (
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setView("faq");
                      setTicketSuccess("");
                    }}
                    className="mb-4 text-xs font-semibold text-cyan-200 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
                  >
                    ← Back to My Requests
                  </button>
                  <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="break-words text-sm font-bold text-white">
                          {selectedTicket.subject}
                        </h2>
                        <p className="mt-1 text-[10px] text-slate-500">
                          {getSupportCategoryLabel(selectedTicket.category)} · Ref{" "}
                          {selectedTicket.id.slice(0, 8).toUpperCase()}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-1 text-[9px] font-bold capitalize ${statusStyle(selectedTicket.status)}`}
                      >
                        {readableStatus(selectedTicket.status)}
                      </span>
                    </div>
                  </div>

                  {ticketSuccess && (
                    <p
                      role="status"
                      className="mt-3 rounded-xl border border-emerald-300/20 bg-emerald-400/[0.07] px-3 py-2 text-xs text-emerald-200"
                    >
                      Request created successfully. Reference{" "}
                      <span className="font-bold">{ticketSuccess}</span>.
                    </p>
                  )}

                  <div className="mt-3 space-y-2">
                    {messagesLoading ? (
                      <p role="status" className="py-4 text-center text-xs text-slate-400">
                        Loading conversation…
                      </p>
                    ) : messages.length > 0 ? (
                      messages.map((item) => (
                        <div
                          key={item.id}
                          className={`max-w-[90%] rounded-2xl border px-3 py-2.5 ${
                            item.sender_type === "customer"
                              ? "ml-auto border-cyan-300/15 bg-cyan-400/[0.07]"
                              : "mr-auto border-violet-300/15 bg-violet-400/[0.07]"
                          }`}
                        >
                          <p className="mb-1 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                            {item.sender_type === "customer" ? "You" : "Support"} ·{" "}
                            {formatTime(item.created_at)}
                          </p>
                          <p className="whitespace-pre-wrap break-words text-xs leading-5 text-slate-200">
                            {item.body}
                          </p>
                        </div>
                      ))
                    ) : !conversationError ? (
                      <p className="py-4 text-center text-xs text-slate-500">
                        No messages in this request yet.
                      </p>
                    ) : null}
                  </div>

                  {conversationError && (
                    <p role="alert" className="mt-3 text-xs leading-5 text-rose-300">
                      {conversationError}
                    </p>
                  )}

                  {selectedTicket.status === "closed" ? (
                    <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs leading-5 text-slate-400">
                      This request is closed and can no longer receive replies.
                      Create a new request if you still need help.
                    </div>
                  ) : (
                    <form onSubmit={submitReply} className="mt-4 space-y-2">
                      <label className="sr-only" htmlFor="support-reply">
                        Reply to support
                      </label>
                      <textarea
                        id="support-reply"
                        required
                        maxLength={5000}
                        rows={3}
                        value={reply}
                        onChange={(event) => setReply(event.target.value)}
                        placeholder="Write a reply..."
                        className="w-full resize-y rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-xs leading-5 text-white outline-none placeholder:text-slate-500 focus:border-cyan-300/40"
                      />
                      <button
                        type="submit"
                        disabled={replySubmitting || messagesLoading}
                        className="w-full rounded-xl border border-cyan-300/25 bg-cyan-400/10 px-4 py-2.5 text-xs font-bold text-cyan-100 hover:bg-cyan-400/15 disabled:cursor-wait disabled:opacity-50"
                      >
                        {replySubmitting ? "Sending…" : "Send reply"}
                      </button>
                    </form>
                  )}
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-sm font-bold text-white">My Requests</h2>
                    <button
                      type="button"
                      aria-label="Refresh support requests"
                      onClick={() => void loadTickets()}
                      disabled={ticketsLoading}
                      className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[10px] font-semibold text-slate-300 hover:border-cyan-300/25 hover:text-white disabled:opacity-50"
                    >
                      {ticketsLoading ? "Refreshing…" : "Refresh"}
                    </button>
                  </div>
                  {ticketsLoading && tickets.length === 0 ? (
                    <p role="status" className="mt-5 text-center text-xs text-slate-400">
                      Loading your requests…
                    </p>
                  ) : authStatus === "guest" ? (
                    <div className="mt-4 rounded-2xl border border-amber-300/20 bg-amber-400/[0.07] p-4">
                      <p className="text-sm font-semibold text-amber-100">
                        Sign in to view your requests
                      </p>
                      <Link
                        href="/login"
                        className="mt-3 inline-flex rounded-xl border border-cyan-300/25 bg-cyan-400/10 px-4 py-2.5 text-xs font-bold text-cyan-100 hover:bg-cyan-400/15"
                      >
                        Sign in
                      </Link>
                    </div>
                  ) : requestsError ? (
                    <p role="alert" className="mt-4 text-xs leading-5 text-rose-300">
                      {requestsError}
                    </p>
                  ) : tickets.length === 0 ? (
                    <p className="mt-5 rounded-2xl border border-white/[0.08] bg-white/[0.025] px-4 py-5 text-center text-xs leading-5 text-slate-400">
                      You have no support requests yet.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {tickets.map((ticket) => (
                        <button
                          key={ticket.id}
                          type="button"
                          onClick={() => void loadConversation(ticket)}
                          className="w-full rounded-2xl border border-white/[0.08] bg-white/[0.025] px-3.5 py-3 text-left transition hover:border-cyan-300/20 hover:bg-cyan-400/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
                        >
                          <span className="block break-words text-xs font-semibold leading-5 text-white">
                            {ticket.subject}
                          </span>
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] leading-4 text-slate-400">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              <span>{getSupportCategoryLabel(ticket.category)}</span>
                              <span aria-hidden="true" className="text-slate-600">
                                ·
                              </span>
                              <span className="font-mono text-slate-500">
                                Ref {ticket.id.slice(0, 8).toUpperCase()}
                              </span>
                            </div>
                            <span className="shrink-0 text-slate-500">
                              {formatTime(ticket.last_message_at)}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </section>

      <button
        ref={triggerRef}
        type="button"
        aria-label={open ? "Close support center" : "Open support center"}
        aria-expanded={open}
        aria-controls="support-center-panel"
        onClick={() => {
          restoreTriggerFocusRef.current = true;
          onOpenChange(!open);
        }}
        className="group relative flex items-center justify-center rounded-full border border-cyan-400/20 bg-slate-950/80 p-3 text-sm font-bold text-white shadow-[0_20px_50px_rgba(34,211,238,0.18)] backdrop-blur-xl transition duration-300 hover:-translate-y-0.5 hover:border-cyan-400/35 hover:bg-slate-900/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
      >
        <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-[radial-gradient(circle,_rgba(34,211,238,0.24),_rgba(168,85,247,0.18)_42%,_transparent_72%)] text-lg text-cyan-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_0_20px_rgba(34,211,238,0.25)] transition group-hover:scale-110">
          ✦
        </span>
      </button>
    </div>
  );
}
