"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SupportNotificationItem } from "@/lib/support-portal-operations";
import {
  dispatchSupportNotificationsUpdated,
  fetchSupportNotificationsClient,
  formatSupportNotificationBadgeCount,
  getSupportNotificationBadge,
  markSupportNotificationsReadClient,
  SUPPORT_NOTIFICATIONS_UPDATED_EVENT,
  type SupportNotificationTone,
} from "@/lib/support-notifications-client";
import { formatSupportDateTime } from "@/lib/support-portal-ui";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

const DROPDOWN_LIMIT = 8;

const TONE_CLASS: Record<SupportNotificationTone, string> = {
  sky: styles.notifToneSky,
  violet: styles.notifToneViolet,
  teal: styles.notifToneTeal,
  amber: styles.notifToneAmber,
  rose: styles.notifToneRose,
  slate: styles.notifToneSlate,
};

export default function SupportNotificationBell({
  onUnreadCountChange,
}: {
  onUnreadCountChange?: (unreadCount: number) => void;
}) {
  const pathname = usePathname() ?? "/support-portal";
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const lastSilentFetchRef = useRef(0);

  const [openPathname, setOpenPathname] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<SupportNotificationItem[]>(
    [],
  );
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [markingAll, setMarkingAll] = useState(false);

  const open = openPathname === pathname;

  const updateUnreadCount = useCallback(
    (nextUnread: number) => {
      const clamped = Math.max(0, nextUnread);
      setUnreadCount(clamped);
      onUnreadCountChange?.(clamped);
    },
    [onUnreadCountChange],
  );

  const applyFetchResult = useCallback(
    (
      result: Awaited<ReturnType<typeof fetchSupportNotificationsClient>>,
      aborted = false,
    ) => {
      if (aborted) return;
      if (!result.ok) {
        if (result.status === 401) {
          router.replace("/support-portal/login");
          router.refresh();
          return;
        }
        if (result.status !== 0) {
          setError(result.error);
        }
        setLoading(false);
        return;
      }

      lastSilentFetchRef.current = Date.now();
      setNotifications(result.notifications);
      updateUnreadCount(result.unreadCount);
      setError(null);
      setLoading(false);
    },
    [router, updateUnreadCount],
  );

  const loadNotifications = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      const result = await fetchSupportNotificationsClient({
        limit: DROPDOWN_LIMIT,
        signal,
      });
      applyFetchResult(result, Boolean(signal?.aborted));
    },
    [applyFetchResult],
  );

  const refreshSilently = useCallback(() => {
    const now = Date.now();
    if (now - lastSilentFetchRef.current < 10_000) return;
    lastSilentFetchRef.current = now;
    void fetchSupportNotificationsClient({ limit: DROPDOWN_LIMIT }).then(
      (result) => applyFetchResult(result, false),
    );
  }, [applyFetchResult]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchSupportNotificationsClient({
      limit: DROPDOWN_LIMIT,
      signal: controller.signal,
    }).then((result) => applyFetchResult(result, controller.signal.aborted));
    return () => controller.abort();
  }, [applyFetchResult]);

  useEffect(() => {
    function handleExternalUpdate(event: Event) {
      const detail = (
        event as CustomEvent<{ unreadCount?: number; source?: string }>
      ).detail;
      if (detail?.source === "bell") return;
      if (typeof detail?.unreadCount === "number") {
        updateUnreadCount(detail.unreadCount);
      }
      void fetchSupportNotificationsClient({ limit: DROPDOWN_LIMIT }).then(
        (result) => applyFetchResult(result, false),
      );
    }

    function handleFocus() {
      refreshSilently();
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        refreshSilently();
      }
    }

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshSilently();
      }
    }, 30_000);

    window.addEventListener(
      SUPPORT_NOTIFICATIONS_UPDATED_EVENT,
      handleExternalUpdate,
    );
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener(
        SUPPORT_NOTIFICATIONS_UPDATED_EVENT,
        handleExternalUpdate,
      );
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [applyFetchResult, refreshSilently, updateUnreadCount]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenPathname(null);
        triggerRef.current?.focus();
      }
    }

    function handlePointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpenPathname(null);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open]);

  function handleToggle() {
    const nextOpen = !open;
    setOpenPathname(nextOpen ? pathname : null);
    setActionError(null);
    if (nextOpen) {
      void loadNotifications();
    }
  }

  async function handleMarkRead(notificationId: string) {
    setActionError(null);
    setBusyIds((prev) => ({ ...prev, [notificationId]: true }));
    const res = await markSupportNotificationsReadClient({ notificationId });
    setBusyIds((prev) => {
      const next = { ...prev };
      delete next[notificationId];
      return next;
    });

    if (!res.ok) {
      if (res.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }
      setActionError(res.error);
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
    updateUnreadCount(res.unreadCount);
    dispatchSupportNotificationsUpdated(res.unreadCount, "bell");
  }

  async function handleMarkAllRead() {
    if (unreadCount <= 0 || markingAll) return;
    setActionError(null);
    setMarkingAll(true);
    const res = await markSupportNotificationsReadClient({ markAll: true });
    setMarkingAll(false);

    if (!res.ok) {
      if (res.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }
      setActionError(res.error);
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
    updateUnreadCount(res.unreadCount);
    dispatchSupportNotificationsUpdated(res.unreadCount, "bell");
  }

  const badgeText = formatSupportNotificationBadgeCount(unreadCount);

  return (
    <div className={styles.notifBellWrap} ref={containerRef}>
      <button
        aria-controls="support-notifications-dropdown"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Support notifications, ${unreadCount} unread`
            : "Support notifications"
        }
        className={`${styles.actionButton} ${styles.notifBellButton} ${open ? styles.notifBellButtonOpen : ""}`}
        onClick={handleToggle}
        ref={triggerRef}
        title="Support Notifications"
        type="button"
      >
        <svg
          aria-hidden="true"
          className={styles.navIcon}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.7}
          viewBox="0 0 24 24"
        >
          <path d="M6.5 9.5a5.5 5.5 0 1 1 11 0c0 4.5 1.8 6 1.8 6H4.7s1.8-1.5 1.8-6" />
          <path d="M10 18.5a2 2 0 0 0 4 0" />
        </svg>
        {badgeText && (
          <span aria-hidden="true" className={styles.notifBellBadge}>
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          aria-label="Recent support notifications"
          className={styles.notifDropdown}
          id="support-notifications-dropdown"
          role="dialog"
        >
          <div className={styles.notifDropdownHeader}>
            <div className={styles.notifDropdownTitleGroup}>
              <span className={styles.notifDropdownTitle}>Support Alerts</span>
              {unreadCount > 0 && (
                <span className={styles.notifUnreadPill}>
                  {unreadCount} unread
                </span>
              )}
            </div>
            <button
              className={styles.notifSecondaryButton}
              disabled={unreadCount === 0 || markingAll || loading}
              onClick={() => void handleMarkAllRead()}
              type="button"
            >
              {markingAll ? "Marking…" : "Mark all read"}
            </button>
          </div>

          {actionError && (
            <div className={styles.notifActionError} role="alert">
              {actionError}
            </div>
          )}

          <div className={styles.notifDropdownBody}>
            {loading ? (
              <div
                aria-live="polite"
                className={styles.notifStateBox}
                role="status"
              >
                <span aria-hidden="true" className={styles.notifSpinner} />
                <span>Loading support notifications…</span>
              </div>
            ) : error ? (
              <div className={styles.notifStateBox} role="alert">
                <p className={styles.notifStateTitle}>
                  Unable to load notifications
                </p>
                <p className={styles.notifStateCopy}>{error}</p>
                <button
                  className={styles.notifSecondaryButton}
                  onClick={() => void loadNotifications()}
                  type="button"
                >
                  Try again
                </button>
              </div>
            ) : notifications.length === 0 ? (
              <div className={styles.notifStateBox}>
                <p className={styles.notifStateTitle}>No notifications yet</p>
                <p className={styles.notifStateCopy}>
                  New student tickets, replies, assignments, and escalations
                  appear here automatically.
                </p>
              </div>
            ) : (
              <ul className={styles.notifList}>
                {notifications.map((item) => {
                  const badge = getSupportNotificationBadge(
                    item.notificationType,
                  );
                  const isBusy = Boolean(busyIds[item.id]);
                  const ticketHref = `/support-portal/tickets/${item.ticketId}`;

                  return (
                    <li
                      className={`${styles.notifItem} ${!item.isRead ? styles.notifItemUnread : ""}`}
                      key={item.id}
                    >
                      <div className={styles.notifItemMeta}>
                        <span
                          className={`${styles.notifTag} ${TONE_CLASS[badge.tone]}`}
                        >
                          {badge.label}
                        </span>
                        <time className={styles.notifTime}>
                          {formatSupportDateTime(item.createdAt)}
                        </time>
                      </div>

                      <Link
                        className={styles.notifItemLink}
                        href={ticketHref}
                        onClick={() => {
                          if (!item.isRead) {
                            void handleMarkRead(item.id);
                          }
                          setOpenPathname(null);
                        }}
                      >
                        <div className={styles.notifItemTitleRow}>
                          {!item.isRead && (
                            <span
                              aria-label="Unread"
                              className={styles.notifUnreadDot}
                            />
                          )}
                          <p className={styles.notifItemTitle}>{item.title}</p>
                        </div>
                        <p className={styles.notifTicketRef}>
                          Ticket #{item.ticketId.slice(0, 8).toUpperCase()}
                        </p>
                      </Link>

                      <div className={styles.notifItemActions}>
                        <Link
                          className={styles.notifOpenLink}
                          href={ticketHref}
                          onClick={() => {
                            if (!item.isRead) {
                              void handleMarkRead(item.id);
                            }
                            setOpenPathname(null);
                          }}
                        >
                          Open ticket →
                        </Link>
                        {!item.isRead && (
                          <button
                            className={styles.notifSecondaryButton}
                            disabled={isBusy}
                            onClick={() => void handleMarkRead(item.id)}
                            type="button"
                          >
                            {isBusy ? "Saving…" : "Mark read"}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className={styles.notifDropdownFooter}>
            <Link
              className={styles.notifOpenLink}
              href="/support-portal/notifications"
              onClick={() => setOpenPathname(null)}
            >
              View all notifications →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
