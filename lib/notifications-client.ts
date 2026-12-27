import type { NotificationItem } from "@/lib/notifications";
import {
  formatNetworkErrorMessage,
  isAbortError,
  resilientFetch,
} from "@/lib/network-resilience";

export type NotificationFeedState = {
  notifications: NotificationItem[];
  unreadCount: number;
};

export type FetchNotificationsResult =
  | {
      ok: true;
      notifications: NotificationItem[];
      unreadCount: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
      unavailable: boolean;
    };

export type MarkNotificationsReadResult =
  | {
      ok: true;
      updatedCount: number;
      unreadCount: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
      unavailable: boolean;
    };

export const NOTIFICATIONS_UPDATED_EVENT = "notifications-updated";
export const OPEN_SUPPORT_TICKET_EVENT = "open-support-ticket";
export const OPEN_RESULT_ATTEMPT_EVENT = "open-result-attempt";

const SUPPORT_TICKET_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeSafeAttemptId(
  rawAttemptId: string | null | undefined,
): string | null {
  const trimmed = typeof rawAttemptId === "string" ? rawAttemptId.trim() : "";
  if (!trimmed || /[\s/?#\\]/.test(trimmed) || trimmed.length > 128) {
    return null;
  }
  return SUPPORT_TICKET_UUID_REGEX.test(trimmed)
    ? trimmed.toLowerCase()
    : trimmed;
}

export function extractSupportTicketIdFromUrl(
  actionUrl: string | null | undefined,
): string | null {
  const safe = sanitizeNotificationActionUrl(actionUrl);
  if (!safe || typeof URL === "undefined") return null;
  try {
    const parsed = new URL(safe, "http://localhost");
    const rawId = parsed.searchParams.get("supportTicket")?.trim() ?? "";
    return SUPPORT_TICKET_UUID_REGEX.test(rawId) ? rawId.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function extractResultAttemptIdFromUrl(
  actionUrl: string | null | undefined,
): string | null {
  const safe = sanitizeNotificationActionUrl(actionUrl);
  if (!safe || typeof URL === "undefined") return null;
  try {
    const parsed = new URL(safe, "http://localhost");
    if (parsed.pathname !== "/dashboard") return null;
    return normalizeSafeAttemptId(parsed.searchParams.get("attemptId"));
  } catch {
    return null;
  }
}

export function resolveNotificationActionUrl(notification: {
  notificationType?: string | null;
  actionUrl?: string | null;
  metadata?: Record<string, unknown> | null;
}): string | null {
  if (
    notification.notificationType === "result_available" &&
    notification.metadata &&
    typeof notification.metadata.attempt_id === "string"
  ) {
    const attemptId = normalizeSafeAttemptId(notification.metadata.attempt_id);
    if (attemptId) {
      return `/dashboard?attemptId=${encodeURIComponent(attemptId)}`;
    }
  }
  return sanitizeNotificationActionUrl(notification.actionUrl);
}

export function dispatchOpenSupportTicket(
  actionUrl: string | null | undefined,
) {
  if (typeof window === "undefined") return;
  const ticketId = extractSupportTicketIdFromUrl(actionUrl);
  if (!ticketId) return;
  window.dispatchEvent(
    new CustomEvent<{ ticketId: string }>(OPEN_SUPPORT_TICKET_EVENT, {
      detail: { ticketId },
    }),
  );
}

export function dispatchOpenResultAttempt(
  actionUrl: string | null | undefined,
) {
  if (typeof window === "undefined") return;
  const attemptId = extractResultAttemptIdFromUrl(actionUrl);
  if (!attemptId) return;
  window.dispatchEvent(
    new CustomEvent<{ attemptId: string }>(OPEN_RESULT_ATTEMPT_EVENT, {
      detail: { attemptId },
    }),
  );
}

export function formatNotificationBadgeCount(unreadCount: number): string {
  if (!Number.isFinite(unreadCount) || unreadCount <= 0) return "";
  if (unreadCount > 99) return "99+";
  return String(Math.floor(unreadCount));
}

export function getNotificationCategoryLabel(category: string): string {
  switch (category) {
    case "support":
      return "Support";
    case "tests":
      return "New Test";
    case "results":
      return "Result";
    case "payments":
      return "Payment";
    case "referrals":
      return "Referral";
    default:
      return "Update";
  }
}

export function sanitizeNotificationActionUrl(
  actionUrl: string | null | undefined,
): string | null {
  if (typeof actionUrl !== "string") return null;
  const trimmed = actionUrl.trim();
  if (!trimmed || trimmed.length > 500 || !/^\/([^/]|$)/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function formatNotificationTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSeconds < 60) return "Just now";
  if (diffSeconds < 3600) {
    const mins = Math.floor(diffSeconds / 60);
    return `${mins}m ago`;
  }
  if (diffSeconds < 86_400) {
    const hours = Math.floor(diffSeconds / 3600);
    return `${hours}h ago`;
  }
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function applyNotificationMarkReadState(
  state: NotificationFeedState,
  notificationId: string,
  nextUnreadCount?: number,
): NotificationFeedState {
  let decremented = 0;
  const notifications = state.notifications.map((item) => {
    if (item.id !== notificationId || item.isRead) return item;
    decremented = 1;
    return {
      ...item,
      isRead: true,
      readAt: item.readAt ?? new Date().toISOString(),
    };
  });

  return {
    notifications,
    unreadCount:
      typeof nextUnreadCount === "number" && Number.isFinite(nextUnreadCount)
        ? Math.max(0, nextUnreadCount)
        : Math.max(0, state.unreadCount - decremented),
  };
}

export function applyNotificationMarkAllReadState(
  state: NotificationFeedState,
): NotificationFeedState {
  const nowIso = new Date().toISOString();
  return {
    notifications: state.notifications.map((item) =>
      item.isRead ? item : { ...item, isRead: true, readAt: item.readAt ?? nowIso },
    ),
    unreadCount: 0,
  };
}

export function dispatchNotificationsUpdated(
  unreadCount?: number,
  source?: "bell" | "center",
) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ unreadCount?: number; source?: "bell" | "center" }>(
      NOTIFICATIONS_UPDATED_EVENT,
      {
        detail: { unreadCount, source },
      },
    ),
  );
}

export async function fetchNotificationsClient(
  params: { unreadOnly?: boolean; limit?: number; signal?: AbortSignal } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<FetchNotificationsResult> {
  const search = new URLSearchParams();
  if (params.unreadOnly) search.set("unreadOnly", "true");
  if (typeof params.limit === "number") search.set("limit", String(params.limit));
  const query = search.toString();

  try {
    const response = await resilientFetch(
      `/api/notifications${query ? `?${query}` : ""}`,
      {
        method: "GET",
        cache: "no-store",
        signal: params.signal,
        timeoutMs: 12_000,
        retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2000 },
        fetchImpl,
      },
    );
    const payload = (await response.json().catch(() => ({}))) as {
      notifications?: NotificationItem[];
      unreadCount?: number;
      error?: string;
      unavailable?: boolean;
    };

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error:
          typeof payload.error === "string" && payload.error
            ? payload.error
            : "Unable to load notifications.",
        unavailable: Boolean(payload.unavailable),
      };
    }

    return {
      ok: true,
      notifications: Array.isArray(payload.notifications)
        ? payload.notifications
        : [],
      unreadCount:
        typeof payload.unreadCount === "number" ? payload.unreadCount : 0,
    };
  } catch (err) {
    if (isAbortError(err) || params.signal?.aborted) {
      return {
        ok: false,
        status: 0,
        error: "Request cancelled.",
        unavailable: false,
      };
    }
    return {
      ok: false,
      status: 500,
      error: formatNetworkErrorMessage(
        err,
        "Unable to load notifications right now.",
      ),
      unavailable: false,
    };
  }
}

export async function markNotificationsReadClient(
  payload: { notificationId: string } | { markAll: true },
  fetchImpl: typeof fetch = fetch,
): Promise<MarkNotificationsReadResult> {
  try {
    const response = await resilientFetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify(payload),
      timeoutMs: 12_000,
      retry: false,
      fetchImpl,
    });

    const data = (await response.json().catch(() => ({}))) as {
      updatedCount?: number;
      unreadCount?: number;
      error?: string;
      unavailable?: boolean;
    };

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error:
          typeof data.error === "string" && data.error
            ? data.error
            : "Unable to update notifications.",
        unavailable: Boolean(data.unavailable),
      };
    }

    return {
      ok: true,
      updatedCount: typeof data.updatedCount === "number" ? data.updatedCount : 0,
      unreadCount: typeof data.unreadCount === "number" ? data.unreadCount : 0,
    };
  } catch {
    return {
      ok: false,
      status: 500,
      error: "Unable to update notification status right now.",
      unavailable: false,
    };
  }
}
