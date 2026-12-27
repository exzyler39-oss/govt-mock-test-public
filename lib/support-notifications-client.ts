import type { SupportNotificationItem } from "@/lib/support-portal-operations";

export type FetchSupportNotificationsResult =
  | {
      ok: true;
      notifications: SupportNotificationItem[];
      unreadCount: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
      unavailable: boolean;
    };

export type MarkSupportNotificationsReadClientResult =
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

export type SupportNotificationTone =
  | "sky"
  | "violet"
  | "teal"
  | "amber"
  | "rose"
  | "slate";

export const SUPPORT_NOTIFICATIONS_UPDATED_EVENT =
  "support-notifications-updated";

export function formatSupportNotificationBadgeCount(unreadCount: number): string {
  if (!Number.isFinite(unreadCount) || unreadCount <= 0) return "";
  if (unreadCount > 99) return "99+";
  return String(Math.floor(unreadCount));
}

export function getSupportNotificationBadge(notificationType: string): {
  label: string;
  tone: SupportNotificationTone;
} {
  switch (notificationType) {
    case "ticket_created":
      return { label: "New Ticket", tone: "sky" };
    case "customer_replied":
      return { label: "Student Reply", tone: "violet" };
    case "ticket_escalated":
      return { label: "Escalated", tone: "rose" };
    case "ticket_reassigned":
      return { label: "Reassigned", tone: "amber" };
    case "ticket_assigned":
      return { label: "Assigned", tone: "teal" };
    case "sla_overdue":
      return { label: "SLA Overdue", tone: "rose" };
    default:
      return {
        label: notificationType.replace(/_/g, " "),
        tone: "slate",
      };
  }
}

export function dispatchSupportNotificationsUpdated(
  unreadCount?: number,
  source?: "bell" | "inbox",
) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ unreadCount?: number; source?: "bell" | "inbox" }>(
      SUPPORT_NOTIFICATIONS_UPDATED_EVENT,
      {
        detail: { unreadCount, source },
      },
    ),
  );
}

export async function fetchSupportNotificationsClient(
  params: { unreadOnly?: boolean; limit?: number; signal?: AbortSignal } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<FetchSupportNotificationsResult> {
  const search = new URLSearchParams();
  if (params.unreadOnly) search.set("unreadOnly", "true");
  if (typeof params.limit === "number") search.set("limit", String(params.limit));
  const query = search.toString();

  try {
    const response = await fetchImpl(
      `/api/support-portal/notifications${query ? `?${query}` : ""}`,
      {
        method: "GET",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
        signal: params.signal,
      },
    );

    const payload = (await response.json().catch(() => ({}))) as {
      notifications?: SupportNotificationItem[];
      unreadCount?: number;
      error?: string;
      unavailable?: boolean;
    };

    if (!response.ok || !Array.isArray(payload.notifications)) {
      return {
        ok: false,
        status: response.status,
        error:
          typeof payload.error === "string" && payload.error
            ? payload.error
            : "Unable to load support notifications.",
        unavailable: Boolean(payload.unavailable),
      };
    }

    return {
      ok: true,
      notifications: payload.notifications,
      unreadCount:
        typeof payload.unreadCount === "number" ? payload.unreadCount : 0,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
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
      error: "Unable to connect while loading notifications.",
      unavailable: false,
    };
  }
}

export async function markSupportNotificationsReadClient(
  payload: { notificationId: string } | { markAll: true },
  fetchImpl: typeof fetch = fetch,
): Promise<MarkSupportNotificationsReadClientResult> {
  try {
    const response = await fetchImpl("/api/support-portal/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify(payload),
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
            : "Unable to update notification status.",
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
      error: "Unable to connect while updating notification status.",
      unavailable: false,
    };
  }
}
