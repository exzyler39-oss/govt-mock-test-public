import {
  isSupportPriority,
  isSupportStatus,
  type SupportPriority,
  type SupportStaffRole,
  type SupportStatus,
} from "@/lib/support";

/**
 * Matches the priority-to-SLA policy encoded inside Phase 2A SQL RPCs
 * (assign_support_ticket_atomically & update_support_ticket_atomically).
 */
export const SUPPORT_SLA_TARGET_HOURS: Record<SupportPriority, number> = {
  urgent: 4,
  high: 12,
  normal: 24,
  low: 48,
};

const SUPPORT_SLA_DUE_SOON_MS = 2 * 60 * 60 * 1000;

export const SUPPORT_LIFECYCLE_TRANSITIONS: Record<
  SupportStatus,
  readonly SupportStatus[]
> = {
  open: ["in_progress", "waiting_for_user", "resolved", "closed"],
  in_progress: ["open", "waiting_for_user", "resolved", "closed"],
  waiting_for_user: ["open", "in_progress", "resolved", "closed"],
  resolved: ["open", "in_progress", "waiting_for_user", "closed"],
  closed: ["open", "in_progress"],
};

export type SupportSlaState =
  | "completed"
  | "overdue"
  | "due_soon"
  | "on_track"
  | "unscheduled";

export type SupportSlaEvaluation = {
  priority: SupportPriority;
  targetHours: number;
  dueAt: string | null;
  state: SupportSlaState;
  label: string;
};

export function evaluateSupportSla(input: {
  priority: string;
  status: string;
  slaDueAt: string | null | undefined;
  nowMs?: number;
}): SupportSlaEvaluation {
  const priority: SupportPriority = isSupportPriority(input.priority)
    ? input.priority
    : "normal";
  const targetHours = SUPPORT_SLA_TARGET_HOURS[priority];
  const dueAt = input.slaDueAt ?? null;

  if (input.status === "resolved" || input.status === "closed") {
    return {
      priority,
      targetHours,
      dueAt,
      state: "completed",
      label: "Completed",
    };
  }

  if (!dueAt) {
    return {
      priority,
      targetHours,
      dueAt: null,
      state: "unscheduled",
      label: `Target ${targetHours}h (awaiting assignment/update)`,
    };
  }

  const dueMs = new Date(dueAt).getTime();
  if (Number.isNaN(dueMs)) {
    return {
      priority,
      targetHours,
      dueAt: null,
      state: "unscheduled",
      label: `Target ${targetHours}h`,
    };
  }

  const nowMs = input.nowMs ?? Date.now();
  const remainingMs = dueMs - nowMs;

  if (remainingMs <= 0) {
    return {
      priority,
      targetHours,
      dueAt,
      state: "overdue",
      label: "SLA Overdue",
    };
  }

  if (remainingMs <= SUPPORT_SLA_DUE_SOON_MS) {
    return {
      priority,
      targetHours,
      dueAt,
      state: "due_soon",
      label: "Due Soon",
    };
  }

  return {
    priority,
    targetHours,
    dueAt,
    state: "on_track",
    label: "On Track",
  };
}

export function getAllowedNextSupportStatuses(input: {
  currentStatus: string;
  actorRole: SupportStaffRole;
  isEscalatedAfterUpdate: boolean;
}): readonly SupportStatus[] {
  if (!isSupportStatus(input.currentStatus)) {
    return [];
  }

  const candidates = SUPPORT_LIFECYCLE_TRANSITIONS[input.currentStatus];
  return candidates.filter((nextStatus) => {
    if (nextStatus === "closed" && input.actorRole !== "support_manager") {
      return false;
    }
    if (
      input.currentStatus === "closed" &&
      input.actorRole !== "support_manager"
    ) {
      return false;
    }
    if (
      input.isEscalatedAfterUpdate &&
      (nextStatus === "resolved" || nextStatus === "closed")
    ) {
      return false;
    }
    return true;
  });
}

export function validateSupportLifecycleTransition(input: {
  currentStatus: string;
  nextStatus: string;
  actorRole: SupportStaffRole;
  isEscalatedAfterUpdate: boolean;
}):
  | { ok: true }
  | { ok: false; status: 400 | 403 | 409; error: string } {
  if (!isSupportStatus(input.currentStatus) || !isSupportStatus(input.nextStatus)) {
    return {
      ok: false,
      status: 400,
      error: "Choose a valid support ticket status.",
    };
  }

  if (input.currentStatus === input.nextStatus) {
    if (
      input.isEscalatedAfterUpdate &&
      (input.nextStatus === "resolved" || input.nextStatus === "closed")
    ) {
      return {
        ok: false,
        status: 409,
        error: "Clear escalation before resolving or closing an escalated ticket.",
      };
    }
    return { ok: true };
  }

  const allowedBase = SUPPORT_LIFECYCLE_TRANSITIONS[input.currentStatus];
  if (!allowedBase.includes(input.nextStatus)) {
    return {
      ok: false,
      status: 409,
      error:
        input.currentStatus === "closed"
          ? "Reopen a closed ticket to Open or In Progress before setting other statuses."
          : `Transition from ${input.currentStatus} to ${input.nextStatus} is not permitted.`,
    };
  }

  if (input.nextStatus === "closed" && input.actorRole !== "support_manager") {
    return {
      ok: false,
      status: 403,
      error: "Only a support manager can close tickets.",
    };
  }

  if (
    input.currentStatus === "closed" &&
    input.actorRole !== "support_manager"
  ) {
    return {
      ok: false,
      status: 403,
      error: "Only a support manager can reopen closed tickets.",
    };
  }

  if (
    input.isEscalatedAfterUpdate &&
    (input.nextStatus === "resolved" || input.nextStatus === "closed")
  ) {
    return {
      ok: false,
      status: 409,
      error: "Clear escalation before resolving or closing an escalated ticket.",
    };
  }

  return { ok: true };
}
