"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  SUPPORT_PRIORITIES,
  type SupportStaffRole,
} from "@/lib/support";
import {
  formatSupportAttachmentSize,
  SUPPORT_ATTACHMENT_MAX_BYTES,
  SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE,
} from "@/lib/support-portal-attachments";
import {
  evaluateSupportSla,
  getAllowedNextSupportStatuses,
} from "@/lib/support-portal-lifecycle";
import { supportRoleLabel } from "@/lib/support-portal-navigation";
import type { AssignableSupportStaffItem } from "@/lib/support-portal-operations";
import type {
  SupportTicketAttachmentItem,
  SupportTicketDetailData,
  SupportTicketEventItem,
  SupportTicketMessageItem,
} from "@/lib/support-portal-ticket-detail";
import {
  formatSupportDateTime,
  formatSupportEventLabel,
  getSupportPriorityBadgeClass,
  getSupportPriorityLabel,
  getSupportSlaBadgeClass,
  getSupportStatusBadgeClass,
  getSupportStatusLabel,
  SUPPORT_TICKET_QUEUE_PATH,
} from "@/lib/support-portal-ui";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

type TicketDetailPayload = {
  scope: "team" | "assigned";
  staffRole: SupportStaffRole;
  canViewAssignedStaff: boolean;
  canReplyPublic: boolean;
  canAddInternalNote: boolean;
  canAssignTicket: boolean;
  canChangeStatus: boolean;
  canEscalate: boolean;
  canClearEscalation: boolean;
  ticket: SupportTicketDetailData;
  messages: SupportTicketMessageItem[];
  attachments: SupportTicketAttachmentItem[];
  events: SupportTicketEventItem[];
};

function MessageComposer({
  mode,
  ticketId,
  disabledReason,
  onSubmitted,
  onUnauthenticated,
}: {
  mode: "public" | "internal";
  ticketId: string;
  disabledReason: string | null;
  onSubmitted: (notice: string) => Promise<void>;
  onUnauthenticated: () => void;
}) {
  const isInternal = mode === "internal";
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [clientSubmissionId, setClientSubmissionId] = useState(() =>
    crypto.randomUUID(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setError("");
    const selected = Array.from(event.target.files ?? []);
    if (selected.length === 0) return;

    const combined = [...files, ...selected].slice(
      0,
      SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE,
    );
    if (files.length + selected.length > SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE) {
      setError(
        `Attach at most ${SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE} files per message.`,
      );
    }

    const oversized = combined.find(
      (file) => file.size === 0 || file.size > SUPPORT_ATTACHMENT_MAX_BYTES,
    );
    if (oversized) {
      setError(
        oversized.size === 0
          ? "Attached files cannot be empty."
          : "Each attachment must be 5 MB or smaller.",
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setFiles(combined);
    setClientSubmissionId(crypto.randomUUID());
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function removeFile(index: number) {
    setFiles((current) => current.filter((_, idx) => idx !== index));
    setClientSubmissionId(crypto.randomUUID());
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || disabledReason) return;

    const trimmed = body.trim();
    if (!trimmed) {
      setError("Enter a message before submitting.");
      return;
    }

    setSubmitting(true);
    setError("");
    setSuccess("");

    try {
      let response: Response;
      if (files.length > 0) {
        const formData = new FormData();
        formData.set("body", trimmed);
        formData.set("isInternal", isInternal ? "true" : "false");
        formData.set("clientSubmissionId", clientSubmissionId);
        for (const file of files) {
          formData.append("attachments", file);
        }
        response = await fetch(
          `/api/support-portal/tickets/${ticketId}/messages`,
          {
            method: "POST",
            cache: "no-store",
            body: formData,
          },
        );
      } else {
        response = await fetch(
          `/api/support-portal/tickets/${ticketId}/messages`,
          {
            method: "POST",
            cache: "no-store",
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "no-cache",
            },
            body: JSON.stringify({
              body: trimmed,
              isInternal,
              clientSubmissionId,
            }),
          },
        );
      }

      if (response.status === 401) {
        onUnauthenticated();
        return;
      }

      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        duplicate?: boolean;
        attachmentWarning?: string | null;
      } | null;

      if (!response.ok) {
        if (response.status === 409 && payload?.duplicate) {
          setBody("");
          setFiles([]);
          setClientSubmissionId(crypto.randomUUID());
          setSuccess(
            payload.error ||
              "This message was already submitted. Conversation refreshed.",
          );
          await onSubmitted("");
          return;
        }
        setError(payload?.error || "Unable to submit support message.");
        return;
      }

      setBody("");
      setFiles([]);
      setClientSubmissionId(crypto.randomUUID());
      const okMessage = payload?.attachmentWarning
        ? payload.attachmentWarning
        : isInternal
          ? "Internal note added (staff only)."
          : "Public reply sent to student.";
      setSuccess(okMessage);
      await onSubmitted(okMessage);
    } catch {
      setError("Network error while sending message. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={`${styles.card} space-y-4 ${
        isInternal ? "border-amber-400/30 bg-amber-500/5" : "border-teal-400/25"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold">
            {isInternal ? "Internal Staff Note" : "Public Reply to Student"}
          </h3>
          <p className="mt-1 text-xs opacity-75">
            {isInternal
              ? "Internal notes and their attachments stay hidden from the student."
              : "Visible in the student Support Centre and notifies the student."}
          </p>
        </div>
        <span
          className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] ${
            isInternal
              ? "border-amber-400/35 bg-amber-500/15 text-amber-200"
              : "border-teal-400/35 bg-teal-500/15 text-teal-200"
          }`}
        >
          {isInternal ? "Staff Only" : "Student Visible"}
        </span>
      </div>

      {disabledReason && (
        <p className="rounded-xl border border-slate-400/25 bg-slate-900/40 px-3 py-2 text-xs opacity-85">
          {disabledReason}
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </p>
      )}

      {success && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
        >
          {success}
        </p>
      )}

      <div>
        <label
          htmlFor={`composer-${mode}`}
          className="mb-1.5 block text-xs font-semibold opacity-75"
        >
          {isInternal ? "Internal note details" : "Reply message"}
        </label>
        <textarea
          id={`composer-${mode}`}
          rows={4}
          maxLength={5000}
          required
          disabled={submitting || Boolean(disabledReason)}
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
            setClientSubmissionId(crypto.randomUUID());
          }}
          placeholder={
            isInternal
              ? "Record internal investigation notes for support staff…"
              : "Write a clear, helpful response for the student…"
          }
          className="w-full rounded-xl border border-slate-400/25 bg-slate-950/35 p-3 text-sm outline-none transition focus:border-teal-400/60 disabled:opacity-60"
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor={`attachments-${mode}`}
            className="text-xs font-semibold opacity-75"
          >
            Attachments (optional · JPEG, PNG, WebP, PDF, TXT · max 5 MB each)
          </label>
          <input
            ref={fileInputRef}
            id={`attachments-${mode}`}
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.webp,.pdf,.txt,image/jpeg,image/png,image/webp,application/pdf,text/plain"
            disabled={
              submitting ||
              Boolean(disabledReason) ||
              files.length >= SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE
            }
            onChange={handleFileChange}
            className="block max-w-xs text-xs file:mr-2 file:rounded-lg file:border file:border-slate-400/30 file:bg-slate-800/60 file:px-2.5 file:py-1 file:text-xs file:font-semibold"
          />
        </div>

        {files.length > 0 && (
          <ul className="space-y-1.5">
            {files.map((file, index) => (
              <li
                key={`${file.name}-${file.size}-${index}`}
                className="flex items-center justify-between gap-3 rounded-lg border border-slate-400/20 px-3 py-1.5 text-xs"
              >
                <span className="truncate">
                  {file.name} ({formatSupportAttachmentSize(file.size)})
                </span>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => removeFile(index)}
                  className="font-semibold text-rose-300 hover:text-rose-200"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={submitting || Boolean(disabledReason)}
          className={`inline-flex items-center justify-center rounded-xl border px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
            isInternal
              ? "border-amber-400/40 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30"
              : "border-teal-300/40 bg-teal-500/20 text-teal-100 hover:bg-teal-500/30"
          }`}
        >
          {submitting
            ? "Sending…"
            : isInternal
              ? "Save Internal Note"
              : "Send Public Reply"}
        </button>
      </div>
    </form>
  );
}

function TicketAssignmentCard({
  ticket,
  onMutated,
  onUnauthenticated,
}: {
  ticket: SupportTicketDetailData;
  onMutated: () => Promise<void>;
  onUnauthenticated: () => void;
}) {
  const [staff, setStaff] = useState<AssignableSupportStaffItem[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(true);
  const [staffError, setStaffError] = useState("");
  const [draftAssigneeId, setDraftAssigneeId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "error" | "success";
    message: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadAssignable() {
      setLoadingStaff(true);
      setStaffError("");
      try {
        const response = await fetch("/api/support-portal/staff/assignable", {
          method: "GET",
          cache: "no-store",
        });

        if (response.status === 401) {
          if (!cancelled) onUnauthenticated();
          return;
        }

        const payload = (await response.json().catch(() => null)) as {
          staff?: AssignableSupportStaffItem[];
          error?: string;
        } | null;

        if (!cancelled) {
          if (!response.ok || !Array.isArray(payload?.staff)) {
            setStaffError(
              payload?.error || "Unable to load assignable support staff.",
            );
          } else {
            setStaff(payload.staff);
          }
        }
      } catch {
        if (!cancelled) {
          setStaffError("Unable to load assignable support staff.");
        }
      } finally {
        if (!cancelled) setLoadingStaff(false);
      }
    }

    void loadAssignable();
    return () => {
      cancelled = true;
    };
  }, [onUnauthenticated]);

  const currentAssigneeId = ticket.assignedStaff?.userId ?? "";
  const assigneeId = draftAssigneeId ?? currentAssigneeId;
  const isClosed = ticket.status === "closed";
  const hasChange = assigneeId !== currentAssigneeId;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !hasChange || isClosed) return;
    setSaving(true);
    setFeedback(null);

    try {
      const response = await fetch(
        `/api/support-portal/tickets/${ticket.id}/assign`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            assigneeId: assigneeId || null,
            ...(reason.trim() ? { reason: reason.trim() } : {}),
          }),
        },
      );

      if (response.status === 401) {
        onUnauthenticated();
        return;
      }

      const payload = (await response.json().catch(() => null)) as {
        changed?: boolean;
        error?: string;
      } | null;

      if (!response.ok) {
        setFeedback({
          kind: "error",
          message: payload?.error || "Unable to update ticket assignment.",
        });
        return;
      }

      setDraftAssigneeId(null);
      setReason("");
      await onMutated();
      setFeedback({
        kind: "success",
        message: assigneeId ? "Ticket assignment updated." : "Ticket unassigned.",
      });
    } catch {
      setFeedback({
        kind: "error",
        message: "Unable to connect while updating assignment.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className={`${styles.card} space-y-3`}>
      <div>
        <h2 className="text-sm font-bold">Assignment & Ownership</h2>
        <p className="mt-1 text-xs opacity-70">
          Assign or reassign to active support staff only.
        </p>
      </div>

      {isClosed && (
        <p className="rounded-xl border border-slate-400/25 bg-slate-950/35 px-3 py-2 text-xs opacity-80">
          Reopen closed tickets before changing assignment.
        </p>
      )}

      {staffError && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          {staffError}
        </p>
      )}

      {feedback && (
        <p
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`rounded-xl border px-3 py-2 text-xs ${
            feedback.kind === "error"
              ? "border-rose-400/30 bg-rose-500/10 text-rose-100"
              : "border-emerald-400/30 bg-emerald-500/10 text-emerald-100"
          }`}
        >
          {feedback.message}
        </p>
      )}

      <div className="space-y-1.5">
        <label
          htmlFor="ticket-assignee-select"
          className="block text-[11px] font-semibold uppercase tracking-[0.1em] opacity-70"
        >
          Assignee
        </label>
        <select
          id="ticket-assignee-select"
          value={assigneeId}
          disabled={loadingStaff || saving || isClosed}
          onChange={(e) => setDraftAssigneeId(e.target.value)}
          className="w-full rounded-xl border border-slate-400/25 bg-slate-950/60 px-3 py-2 text-sm text-inherit outline-none transition focus:border-teal-300/50"
        >
          <option value="">Unassigned</option>
          {staff.map((member) => (
            <option key={member.userId} value={member.userId}>
              {member.displayName} ({supportRoleLabel(member.role)})
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="ticket-assignment-reason"
          className="block text-[11px] font-semibold uppercase tracking-[0.1em] opacity-70"
        >
          Handoff Reason (optional)
        </label>
        <input
          id="ticket-assignment-reason"
          type="text"
          maxLength={500}
          value={reason}
          disabled={saving || isClosed}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Optional note recorded in assignment history"
          className="w-full rounded-xl border border-slate-400/25 bg-slate-950/45 px-3 py-2 text-sm text-inherit outline-none transition focus:border-teal-300/50"
        />
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving || loadingStaff || !hasChange || isClosed}
          className="inline-flex items-center justify-center rounded-xl border border-teal-300/40 bg-teal-500/20 px-4 py-2 text-xs font-semibold text-teal-100 transition hover:bg-teal-500/30 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {saving ? "Saving…" : "Update assignment"}
        </button>
      </div>
    </form>
  );
}

function TicketLifecycleCard({
  ticket,
  staffRole,
  onMutated,
  onUnauthenticated,
}: {
  ticket: SupportTicketDetailData;
  staffRole: SupportStaffRole;
  onMutated: () => Promise<void>;
  onUnauthenticated: () => void;
}) {
  const [draftStatus, setDraftStatus] = useState<string | null>(null);
  const [draftPriority, setDraftPriority] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "error" | "success";
    message: string;
  } | null>(null);

  const status = draftStatus ?? ticket.status;
  const priority = draftPriority ?? ticket.priority;

  const allowedNext = useMemo(
    () =>
      getAllowedNextSupportStatuses({
        currentStatus: ticket.status,
        actorRole: staffRole,
        isEscalatedAfterUpdate: ticket.isEscalated,
      }),
    [staffRole, ticket.isEscalated, ticket.status],
  );

  const statusOptions = useMemo(() => {
    const seen = new Set<string>([ticket.status]);
    const list = [ticket.status];
    for (const candidate of allowedNext) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        list.push(candidate);
      }
    }
    return list;
  }, [allowedNext, ticket.status]);

  const hasChanges = status !== ticket.status || priority !== ticket.priority;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !hasChanges) return;
    setSaving(true);
    setFeedback(null);

    try {
      const response = await fetch(`/api/support-portal/tickets/${ticket.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(status !== ticket.status ? { status } : {}),
          ...(priority !== ticket.priority ? { priority } : {}),
        }),
      });

      if (response.status === 401) {
        onUnauthenticated();
        return;
      }

      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!response.ok) {
        setFeedback({
          kind: "error",
          message: payload?.error || "Unable to update ticket lifecycle.",
        });
        return;
      }

      setDraftStatus(null);
      setDraftPriority(null);
      await onMutated();
      setFeedback({
        kind: "success",
        message: "Ticket status & priority updated.",
      });
    } catch {
      setFeedback({
        kind: "error",
        message: "Unable to connect while updating ticket.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className={`${styles.card} space-y-3`}>
      <div>
        <h2 className="text-sm font-bold">Lifecycle & Priority</h2>
        <p className="mt-1 text-xs opacity-70">
          Updates SLA deadlines and records audit history.
        </p>
      </div>

      {ticket.isEscalated && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          Escalated tickets cannot be resolved or closed until a support manager
          clears escalation.
        </p>
      )}

      {ticket.status === "closed" && staffRole !== "support_manager" && (
        <p className="rounded-xl border border-slate-400/25 bg-slate-950/35 px-3 py-2 text-xs opacity-80">
          Only a support manager can reopen a closed ticket.
        </p>
      )}

      {feedback && (
        <p
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`rounded-xl border px-3 py-2 text-xs ${
            feedback.kind === "error"
              ? "border-rose-400/30 bg-rose-500/10 text-rose-100"
              : "border-emerald-400/30 bg-emerald-500/10 text-emerald-100"
          }`}
        >
          {feedback.message}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="ticket-status-select"
            className="block text-[11px] font-semibold uppercase tracking-[0.1em] opacity-70"
          >
            Status
          </label>
          <select
            id="ticket-status-select"
            value={status}
            disabled={saving}
            onChange={(e) => setDraftStatus(e.target.value)}
            className="w-full rounded-xl border border-slate-400/25 bg-slate-950/60 px-3 py-2 text-sm text-inherit outline-none transition focus:border-teal-300/50"
          >
            {statusOptions.map((option) => (
              <option key={option} value={option}>
                {getSupportStatusLabel(option)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="ticket-priority-select"
            className="block text-[11px] font-semibold uppercase tracking-[0.1em] opacity-70"
          >
            Priority
          </label>
          <select
            id="ticket-priority-select"
            value={priority}
            disabled={saving}
            onChange={(e) => setDraftPriority(e.target.value)}
            className="w-full rounded-xl border border-slate-400/25 bg-slate-950/60 px-3 py-2 text-sm text-inherit outline-none transition focus:border-teal-300/50"
          >
            {SUPPORT_PRIORITIES.map((option) => (
              <option key={option} value={option}>
                {getSupportPriorityLabel(option)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving || !hasChanges}
          className="inline-flex items-center justify-center rounded-xl border border-teal-300/40 bg-teal-500/20 px-4 py-2 text-xs font-semibold text-teal-100 transition hover:bg-teal-500/30 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {saving ? "Saving…" : "Save status & priority"}
        </button>
      </div>
    </form>
  );
}

function TicketEscalationCard({
  ticket,
  canEscalate,
  canClearEscalation,
  onMutated,
  onUnauthenticated,
}: {
  ticket: SupportTicketDetailData;
  canEscalate: boolean;
  canClearEscalation: boolean;
  onMutated: () => Promise<void>;
  onUnauthenticated: () => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "error" | "success";
    message: string;
  } | null>(null);

  async function handleEscalationAction(escalate: boolean) {
    if (saving) return;
    const trimmed = reason.trim();
    if (escalate && !trimmed) {
      setFeedback({
        kind: "error",
        message: "Provide a clear escalation reason before escalating.",
      });
      return;
    }

    setSaving(true);
    setFeedback(null);

    try {
      const response = await fetch(`/api/support-portal/tickets/${ticket.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          escalate,
          ...(trimmed ? { escalationReason: trimmed } : {}),
        }),
      });

      if (response.status === 401) {
        onUnauthenticated();
        return;
      }

      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!response.ok) {
        setFeedback({
          kind: "error",
          message:
            payload?.error ||
            (escalate
              ? "Unable to escalate ticket."
              : "Unable to clear ticket escalation."),
        });
        return;
      }

      setReason("");
      await onMutated();
      setFeedback({
        kind: "success",
        message: escalate ? "Ticket escalated." : "Escalation cleared.",
      });
    } catch {
      setFeedback({
        kind: "error",
        message: "Unable to connect while updating escalation state.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`${styles.card} space-y-3`}>
      <div>
        <h2 className="text-sm font-bold">Escalation Controls</h2>
        <p className="mt-1 text-xs opacity-70">
          Alerts support managers when urgent review is needed.
        </p>
      </div>

      {feedback && (
        <p
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`rounded-xl border px-3 py-2 text-xs ${
            feedback.kind === "error"
              ? "border-rose-400/30 bg-rose-500/10 text-rose-100"
              : "border-emerald-400/30 bg-emerald-500/10 text-emerald-100"
          }`}
        >
          {feedback.message}
        </p>
      )}

      {ticket.isEscalated ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 p-3 text-xs text-rose-100">
            <p className="font-bold uppercase tracking-[0.08em]">
              Currently Escalated
            </p>
            {ticket.escalationReason && (
              <p className="mt-1 leading-5">{ticket.escalationReason}</p>
            )}
            <p className="mt-1 opacity-75">
              Escalated {formatSupportDateTime(ticket.escalatedAt)}
              {ticket.escalatedByName ? ` by ${ticket.escalatedByName}` : ""}
            </p>
          </div>

          {canClearEscalation ? (
            <>
              <input
                type="text"
                maxLength={500}
                value={reason}
                disabled={saving}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Optional note when clearing escalation"
                className="w-full rounded-xl border border-slate-400/25 bg-slate-950/45 px-3 py-2 text-sm text-inherit outline-none transition focus:border-teal-300/50"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleEscalationAction(false)}
                  className="inline-flex items-center justify-center rounded-xl border border-emerald-300/40 bg-emerald-500/20 px-4 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/30 disabled:opacity-55"
                >
                  {saving ? "Clearing…" : "Clear escalation"}
                </button>
              </div>
            </>
          ) : (
            <p className="text-xs opacity-75">
              Only a support manager can clear escalation on this ticket.
            </p>
          )}
        </div>
      ) : canEscalate ? (
        <div className="space-y-3">
          <textarea
            rows={2}
            maxLength={500}
            value={reason}
            disabled={saving}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for escalating this ticket (required, max 500 chars)"
            className="w-full rounded-xl border border-slate-400/25 bg-slate-950/45 px-3 py-2 text-sm text-inherit outline-none transition focus:border-rose-300/50"
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving || !reason.trim()}
              onClick={() => void handleEscalationAction(true)}
              className="inline-flex items-center justify-center rounded-xl border border-rose-400/40 bg-rose-500/20 px-4 py-2 text-xs font-semibold text-rose-100 transition hover:bg-rose-500/30 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {saving ? "Escalating…" : "Escalate ticket"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function SupportTicketDetailClient({
  initialDetail,
}: {
  initialDetail: TicketDetailPayload;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<TicketDetailPayload>(initialDetail);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<
    string | null
  >(null);
  const [downloadError, setDownloadError] = useState("");

  const attachmentsByMessageId = useMemo(() => {
    const grouped = new Map<string, SupportTicketAttachmentItem[]>();
    for (const attachment of detail.attachments) {
      const list = grouped.get(attachment.messageId) ?? [];
      list.push(attachment);
      grouped.set(attachment.messageId, list);
    }
    return grouped;
  }, [detail.attachments]);

  async function refreshDetail() {
    setRefreshing(true);
    setRefreshError("");

    try {
      const response = await fetch(
        `/api/support-portal/tickets/${detail.ticket.id}`,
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
        | (TicketDetailPayload & { error?: string })
        | null;

      if (!response.ok || !payload?.ticket) {
        setRefreshError(
          payload?.error || "Unable to refresh conversation right now.",
        );
        return;
      }

      setDetail(payload);
    } catch {
      setRefreshError("Unable to connect while refreshing ticket detail.");
    } finally {
      setRefreshing(false);
    }
  }

  async function handleDownloadAttachment(attachmentId: string) {
    if (downloadingAttachmentId) return;
    setDownloadingAttachmentId(attachmentId);
    setDownloadError("");

    try {
      const response = await fetch(
        `/api/support-portal/tickets/${detail.ticket.id}/attachments/${attachmentId}`,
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

      const payload = (await response.json().catch(() => null)) as {
        signedUrl?: string;
        error?: string;
      } | null;

      if (!response.ok || !payload?.signedUrl) {
        setDownloadError(
          payload?.error || "Unable to generate secure attachment download URL.",
        );
        return;
      }

      window.open(payload.signedUrl, "_blank", "noopener,noreferrer");
    } catch {
      setDownloadError("Unable to connect while preparing attachment download.");
    } finally {
      setDownloadingAttachmentId(null);
    }
  }

  const { ticket } = detail;
  const sla = evaluateSupportSla({
    priority: ticket.priority,
    status: ticket.status,
    slaDueAt: ticket.slaDueAt,
  });
  const handleUnauthenticated = useCallback(() => {
    router.replace("/support-portal/login");
    router.refresh();
  }, [router]);
  const handleMutated = async () => {
    await refreshDetail();
    router.refresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={SUPPORT_TICKET_QUEUE_PATH}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-400/25 px-3.5 py-2 text-xs font-semibold transition hover:border-teal-300/40"
        >
          ← Back to Ticket Queue
        </Link>

        <button
          type="button"
          onClick={() => void refreshDetail()}
          disabled={refreshing}
          className="inline-flex items-center justify-center rounded-xl border border-slate-400/25 px-3.5 py-2 text-xs font-semibold transition hover:border-teal-300/40 disabled:opacity-60"
        >
          {refreshing ? "Refreshing…" : "Refresh conversation"}
        </button>
      </div>

      {refreshError && (
        <p
          role="alert"
          className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
        >
          {refreshError}
        </p>
      )}

      {downloadError && (
        <p
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100"
        >
          {downloadError}
        </p>
      )}

      <section className={styles.card}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono font-bold text-teal-300">
                #{ticket.reference}
              </span>
              <span className="font-mono opacity-60">{ticket.id}</span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight">
              {ticket.subject}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-slate-400/25 px-3 py-1 text-xs font-semibold">
              {ticket.categoryLabel}
            </span>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${getSupportStatusBadgeClass(ticket.status)}`}
            >
              {getSupportStatusLabel(ticket.status)}
            </span>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${getSupportPriorityBadgeClass(ticket.priority)}`}
            >
              {getSupportPriorityLabel(ticket.priority)} Priority
            </span>
            {ticket.isEscalated && (
              <span className="rounded-full border border-rose-400/40 bg-rose-500/20 px-3 py-1 text-xs font-bold uppercase tracking-[0.06em] text-rose-200">
                Escalated
              </span>
            )}
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${getSupportSlaBadgeClass(sla.state)}`}
            >
              SLA · {sla.label}
            </span>
          </div>
        </div>

        {ticket.isEscalated && (
          <div className="mt-4 rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-100">
            <span className="font-bold uppercase tracking-[0.08em]">
              Escalated Ticket
            </span>
            {ticket.escalationReason ? `: ${ticket.escalationReason}` : ""}
            {ticket.escalatedAt && (
              <span className="ml-2 opacity-75">
                ({formatSupportDateTime(ticket.escalatedAt)})
              </span>
            )}
          </div>
        )}

        {ticket.description && (
          <div className="mt-5 rounded-xl border border-slate-400/20 bg-slate-950/35 p-4">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] opacity-65">
              Initial Ticket Description
            </p>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6">
              {ticket.description}
            </p>
          </div>
        )}

        <div className="mt-5 grid gap-4 border-t border-slate-400/15 pt-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="font-semibold uppercase tracking-[0.1em] opacity-60">
              Created
            </p>
            <p className="mt-1 font-medium">
              {formatSupportDateTime(ticket.createdAt)}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-[0.1em] opacity-60">
              Last Updated
            </p>
            <p className="mt-1 font-medium">
              {formatSupportDateTime(ticket.updatedAt)}
            </p>
          </div>
          {ticket.student && (
            <div>
              <p className="font-semibold uppercase tracking-[0.1em] opacity-60">
                Student
              </p>
              <p className="mt-1 font-semibold">{ticket.student.displayName}</p>
              {ticket.student.username && (
                <p className="opacity-70">@{ticket.student.username}</p>
              )}
            </div>
          )}
          {detail.canViewAssignedStaff && (
            <div>
              <p className="font-semibold uppercase tracking-[0.1em] opacity-60">
                Assigned Staff
              </p>
              {ticket.assignedStaff ? (
                <>
                  <p className="mt-1 font-semibold">
                    {ticket.assignedStaff.displayName}
                  </p>
                  {ticket.assignedStaff.role && (
                    <p className="opacity-70">
                      {supportRoleLabel(ticket.assignedStaff.role)}
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-1 opacity-75">Unassigned</p>
              )}
            </div>
          )}
          <div>
            <p className="font-semibold uppercase tracking-[0.1em] opacity-60">
              SLA Deadline ({sla.targetHours}h policy)
            </p>
            <p className="mt-1 font-medium">
              {ticket.slaDueAt
                ? formatSupportDateTime(ticket.slaDueAt)
                : sla.label}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-[0.1em] opacity-60">
              First Response
            </p>
            <p className="mt-1 font-medium">
              {formatSupportDateTime(ticket.firstRespondedAt)}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-[0.1em] opacity-60">
              Resolved / Closed
            </p>
            <p className="mt-1 font-medium">
              {ticket.closedAt
                ? `Closed ${formatSupportDateTime(ticket.closedAt)}`
                : ticket.resolvedAt
                  ? `Resolved ${formatSupportDateTime(ticket.resolvedAt)}`
                  : "Active"}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-[0.1em] opacity-60">
              Reopened
            </p>
            <p className="mt-1 font-medium">
              {ticket.reopenedCount > 0
                ? `${ticket.reopenedCount}× (${formatSupportDateTime(ticket.reopenedAt)})`
                : "Never"}
            </p>
          </div>
        </div>
      </section>

      {(detail.canAssignTicket ||
        detail.canChangeStatus ||
        detail.canEscalate ||
        detail.canClearEscalation) && (
        <section className="grid gap-4 lg:grid-cols-3">
          {detail.canAssignTicket && (
            <TicketAssignmentCard
              onMutated={handleMutated}
              onUnauthenticated={handleUnauthenticated}
              ticket={ticket}
            />
          )}
          {detail.canChangeStatus && (
            <TicketLifecycleCard
              onMutated={handleMutated}
              onUnauthenticated={handleUnauthenticated}
              staffRole={detail.staffRole}
              ticket={ticket}
            />
          )}
          {(detail.canEscalate || detail.canClearEscalation) && (
            <TicketEscalationCard
              canClearEscalation={detail.canClearEscalation}
              canEscalate={detail.canEscalate}
              onMutated={handleMutated}
              onUnauthenticated={handleUnauthenticated}
              ticket={ticket}
            />
          )}
        </section>
      )}

      <section className={styles.card}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-400/15 pb-3">
          <h2 className="text-lg font-bold">Conversation Timeline</h2>
          <span className="text-xs opacity-70">
            {detail.messages.length}{" "}
            {detail.messages.length === 1 ? "message" : "messages"} ·
            chronological order
          </span>
        </div>

        {detail.messages.length === 0 ? (
          <p className="py-8 text-center text-sm opacity-75">
            No messages have been recorded on this ticket yet.
          </p>
        ) : (
          <ol className="mt-4 space-y-4">
            {detail.messages.map((message) => {
              const messageAttachments =
                attachmentsByMessageId.get(message.id) ?? [];

              return (
                <li
                  key={message.id}
                  className={`rounded-2xl border p-4 ${
                    message.isInternal
                      ? "border-amber-400/35 bg-amber-500/10"
                      : message.senderType === "customer"
                        ? "border-slate-400/25 bg-slate-950/35"
                        : "border-teal-400/30 bg-teal-500/10"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold">
                        {message.senderDisplayName}
                      </span>
                      <span className="rounded-md border border-slate-400/25 px-2 py-0.5 text-[10px] font-semibold">
                        {message.senderRoleLabel}
                      </span>
                      {message.isInternal ? (
                        <span className="rounded-full border border-amber-400/40 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-amber-200">
                          Internal Note · Not Visible to Student
                        </span>
                      ) : (
                        <span className="rounded-full border border-teal-400/30 bg-teal-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-teal-200">
                          Public Conversation
                        </span>
                      )}
                    </div>
                    <time className="text-xs opacity-70">
                      {formatSupportDateTime(message.createdAt)}
                    </time>
                  </div>

                  <p className="mt-3 whitespace-pre-wrap text-sm leading-6">
                    {message.body}
                  </p>

                  {messageAttachments.length > 0 && (
                    <ul className="mt-3 space-y-2 border-t border-slate-400/20 pt-3">
                      {messageAttachments.map((attachment) => (
                        <li
                          key={attachment.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-400/25 bg-slate-950/40 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="block truncate font-semibold">
                              {attachment.fileName}
                            </span>
                            <span className="block opacity-70">
                              {attachment.mimeType} ·{" "}
                              {formatSupportAttachmentSize(attachment.byteSize)}
                              {attachment.isInternal
                                ? " · Internal Attachment"
                                : ""}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={
                              downloadingAttachmentId === attachment.id
                            }
                            onClick={() =>
                              void handleDownloadAttachment(attachment.id)
                            }
                            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-teal-300/35 bg-teal-500/15 px-3 py-1.5 text-xs font-semibold text-teal-200 transition hover:bg-teal-500/25 disabled:opacity-55"
                          >
                            {downloadingAttachmentId === attachment.id
                              ? "Preparing link…"
                              : "Download"}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        {detail.canReplyPublic && (
          <MessageComposer
            disabledReason={
              ticket.status === "closed"
                ? "Closed tickets cannot receive public replies until reopened."
                : null
            }
            mode="public"
            onSubmitted={async () => {
              await refreshDetail();
            }}
            onUnauthenticated={() => {
              router.replace("/support-portal/login");
              router.refresh();
            }}
            ticketId={ticket.id}
          />
        )}

        {detail.canAddInternalNote && (
          <MessageComposer
            disabledReason={null}
            mode="internal"
            onSubmitted={async () => {
              await refreshDetail();
            }}
            onUnauthenticated={() => {
              router.replace("/support-portal/login");
              router.refresh();
            }}
            ticketId={ticket.id}
          />
        )}
      </section>

      <section className={styles.card}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-400/15 pb-3">
          <h2 className="text-lg font-bold">Audit & Activity Timeline</h2>
          <span className="text-xs opacity-70">
            {detail.events.length}{" "}
            {detail.events.length === 1 ? "event" : "events"}
          </span>
        </div>

        {detail.events.length === 0 ? (
          <p className="py-6 text-center text-sm opacity-75">
            No lifecycle or assignment events recorded yet.
          </p>
        ) : (
          <ol className="mt-4 space-y-2.5">
            {detail.events.map((eventItem) => (
              <li
                key={eventItem.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-400/20 bg-slate-950/30 px-3.5 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">
                    {formatSupportEventLabel(eventItem.eventType)}
                  </span>
                  <span className="opacity-70">
                    by {eventItem.actorDisplayName} ({eventItem.actorType})
                  </span>
                </div>
                <time className="opacity-70">
                  {formatSupportDateTime(eventItem.createdAt)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
