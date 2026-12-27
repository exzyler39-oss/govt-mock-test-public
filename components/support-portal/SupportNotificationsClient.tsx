"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  ListSupportNotificationsResult,
  SupportNotificationItem,
} from "@/lib/support-portal-operations";
import {
  dispatchSupportNotificationsUpdated,
  fetchSupportNotificationsClient,
  getSupportNotificationBadge,
  markSupportNotificationsReadClient,
  SUPPORT_NOTIFICATIONS_UPDATED_EVENT,
  type SupportNotificationTone,
} from "@/lib/support-notifications-client";
import { formatSupportDateTime } from "@/lib/support-portal-ui";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

const TONE_CLASS: Record<SupportNotificationTone, string> = {
  sky: styles.notifToneSky,
  violet: styles.notifToneViolet,
  teal: styles.notifToneTeal,
  amber: styles.notifToneAmber,
  rose: styles.notifToneRose,
  slate: styles.notifToneSlate,
};

export default function SupportNotificationsClient({
  initialData,
}: {
  initialData: Extract<ListSupportNotificationsResult, { ok: true }>;
}) {
  const router = useRouter();
  const [notifications, setNotifications] = useState<SupportNotificationItem[]>(
    initialData.notifications,
  );
  const [unreadCount, setUnreadCount] = useState(initialData.unreadCount);
  const [filterMode, setFilterMode] = useState<"all" | "unread">("all");
  const [loading, setLoading] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");

  const visibleNotifications = useMemo(
    () =>
      filterMode === "unread"
        ? notifications.filter((item) => !item.isRead)
        : notifications,
    [filterMode, notifications],
  );

  const refreshNotifications = useCallback(
    async (nextUnreadOnly = filterMode === "unread") => {
      setLoading(true);
      setError("");
      const result = await fetchSupportNotificationsClient({
        unreadOnly: nextUnreadOnly,
        limit: 50,
      });

      if (!result.ok) {
        if (result.status === 401) {
          router.replace("/support-portal/login");
          router.refresh();
          setLoading(false);
          return;
        }
        if (result.status !== 0) {
          setError(result.error);
        }
        setLoading(false);
        return;
      }

      setNotifications(result.notifications);
      setUnreadCount(result.unreadCount);
      dispatchSupportNotificationsUpdated(result.unreadCount, "inbox");
      setLoading(false);
    },
    [filterMode, router],
  );

  useEffect(() => {
    dispatchSupportNotificationsUpdated(initialData.unreadCount, "inbox");
  }, [initialData.unreadCount]);

  useEffect(() => {
    function handleExternalUpdate(event: Event) {
      const detail = (
        event as CustomEvent<{ unreadCount?: number; source?: string }>
      ).detail;
      if (detail?.source === "inbox") return;
      void fetchSupportNotificationsClient({
        unreadOnly: filterMode === "unread",
        limit: 50,
      }).then((result) => {
        if (!result.ok) return;
        setNotifications(result.notifications);
        setUnreadCount(result.unreadCount);
      });
    }

    window.addEventListener(
      SUPPORT_NOTIFICATIONS_UPDATED_EVENT,
      handleExternalUpdate,
    );
    return () => {
      window.removeEventListener(
        SUPPORT_NOTIFICATIONS_UPDATED_EVENT,
        handleExternalUpdate,
      );
    };
  }, [filterMode]);

  async function handleMarkRead(notificationId: string) {
    if (pendingId || markingAll) return;
    setPendingId(notificationId);
    setError("");

    const result = await markSupportNotificationsReadClient({ notificationId });
    setPendingId(null);

    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }
      setError(result.error);
      return;
    }

    const nowIso = new Date().toISOString();
    setNotifications((current) =>
      current.map((item) =>
        item.id === notificationId
          ? { ...item, isRead: true, readAt: item.readAt ?? nowIso }
          : item,
      ),
    );
    setUnreadCount(result.unreadCount);
    dispatchSupportNotificationsUpdated(result.unreadCount, "inbox");
  }

  async function handleMarkAllRead() {
    if (markingAll || pendingId || unreadCount === 0) return;
    setMarkingAll(true);
    setError("");

    const result = await markSupportNotificationsReadClient({ markAll: true });
    setMarkingAll(false);

    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }
      setError(result.error);
      return;
    }

    const nowIso = new Date().toISOString();
    setNotifications((current) =>
      current.map((item) => ({
        ...item,
        isRead: true,
        readAt: item.readAt ?? nowIso,
      })),
    );
    setUnreadCount(result.unreadCount);
    dispatchSupportNotificationsUpdated(result.unreadCount, "inbox");
  }

  return (
    <div className="space-y-6">
      <section className={styles.card}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className={styles.eyebrow}>Staff Inbox</p>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight">
              Support Notifications
            </h1>
            <p className="mt-1 text-sm opacity-75">
              New tickets, student replies, assignments, and escalations scoped
              to your support account.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className={styles.notifUnreadPill}>
              {unreadCount} unread
            </span>
            <button
              type="button"
              onClick={() => void refreshNotifications(filterMode === "unread")}
              disabled={loading}
              className={styles.notifSecondaryButton}
            >
              {loading ? "Refreshing…" : "Refresh"}
            </button>
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              disabled={markingAll || unreadCount === 0 || loading}
              className={`${styles.notifFilterTab} ${styles.notifFilterTabActive} disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {markingAll ? "Updating…" : "Mark all read"}
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-400/15 pt-4">
          <button
            type="button"
            aria-pressed={filterMode === "all"}
            onClick={() => {
              setFilterMode("all");
              void refreshNotifications(false);
            }}
            className={`${styles.notifFilterTab} ${
              filterMode === "all" ? styles.notifFilterTabActive : ""
            }`}
          >
            All ({notifications.length})
          </button>
          <button
            type="button"
            aria-pressed={filterMode === "unread"}
            onClick={() => {
              setFilterMode("unread");
              void refreshNotifications(true);
            }}
            className={`${styles.notifFilterTab} ${
              filterMode === "unread" ? styles.notifFilterTabActive : ""
            }`}
          >
            Unread ({unreadCount})
          </button>
        </div>

        {error && (
          <p role="alert" className={styles.notifInboxError}>
            {error}
          </p>
        )}
      </section>

      <section className={styles.card}>
        {loading && notifications.length === 0 ? (
          <div className={styles.notifStateBox} role="status" aria-live="polite">
            <span aria-hidden="true" className={styles.notifSpinner} />
            <span>Loading support notifications…</span>
          </div>
        ) : visibleNotifications.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm font-semibold">
              {filterMode === "unread"
                ? "You have no unread support notifications."
                : "No support notifications yet."}
            </p>
            <p className="mt-1 text-xs opacity-70">
              New student tickets, student replies, assignments, and escalations
              appear here automatically.
            </p>
          </div>
        ) : (
          <ul className={styles.notifList}>
            {visibleNotifications.map((item) => {
              const badge = getSupportNotificationBadge(item.notificationType);
              const ticketHref = `/support-portal/tickets/${item.ticketId}`;
              return (
                <li
                  key={item.id}
                  className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 transition ${
                    !item.isRead
                      ? styles.notifItemUnread
                      : styles.notifItem
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`${styles.notifTag} ${TONE_CLASS[badge.tone]}`}
                      >
                        {badge.label}
                      </span>
                      {!item.isRead && (
                        <span className={styles.notifUnreadPill}>Unread</span>
                      )}
                      <time className={styles.notifTime}>
                        {formatSupportDateTime(item.createdAt)}
                      </time>
                    </div>
                    <Link
                      href={ticketHref}
                      className={styles.notifItemLink}
                      onClick={() => {
                        if (!item.isRead) {
                          void handleMarkRead(item.id);
                        }
                      }}
                    >
                      <p className="text-sm font-semibold">{item.title}</p>
                      <p className={styles.notifTicketRef}>
                        Ticket #{item.ticketId.slice(0, 8).toUpperCase()}
                      </p>
                    </Link>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {!item.isRead && (
                      <button
                        type="button"
                        disabled={pendingId === item.id || markingAll}
                        onClick={() => void handleMarkRead(item.id)}
                        className={styles.notifSecondaryButton}
                      >
                        {pendingId === item.id ? "Saving…" : "Mark read"}
                      </button>
                    )}
                    <Link
                      href={ticketHref}
                      onClick={() => {
                        if (!item.isRead) {
                          void handleMarkRead(item.id);
                        }
                      }}
                      className={`${styles.notifFilterTab} ${styles.notifFilterTabActive}`}
                    >
                      Open ticket →
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
