"use client";

import Link from "@/components/MotionLink";
import { useCallback, useEffect, useState } from "react";
import { useNavigationProfile } from "@/components/NavigationProfileProvider";
import {
  getCachedNotificationsSnapshot,
  setCachedNotificationsSnapshot,
} from "@/lib/header-route-cache";
import type { NotificationItem } from "@/lib/notifications";
import {
  applyNotificationMarkAllReadState,
  applyNotificationMarkReadState,
  dispatchNotificationsUpdated,
  dispatchOpenResultAttempt,
  dispatchOpenSupportTicket,
  fetchNotificationsClient,
  formatNotificationTimestamp,
  getNotificationCategoryLabel,
  markNotificationsReadClient,
  NOTIFICATIONS_UPDATED_EVENT,
  resolveNotificationActionUrl,
} from "@/lib/notifications-client";
import styles from "./NotificationsCenter.module.css";

type FilterMode = "all" | "unread";

export default function NotificationsCenterClient() {
  const { user, authLoading } = useNavigationProfile();
  const [filter, setFilter] = useState<FilterMode>("all");
  const [notifications, setNotifications] = useState<NotificationItem[]>(
    () => getCachedNotificationsSnapshot(user?.id, "all")?.notifications ?? [],
  );
  const [unreadCount, setUnreadCount] = useState(
    () => getCachedNotificationsSnapshot(user?.id, "all")?.unreadCount ?? 0,
  );
  const [loading, setLoading] = useState(
    () => getCachedNotificationsSnapshot(user?.id, "all") === null,
  );
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [markingAll, setMarkingAll] = useState(false);

  const applyFetchResult = useCallback(
    (
      res: Awaited<ReturnType<typeof fetchNotificationsClient>>,
      aborted = false,
    ) => {
      if (aborted) return;
      if (!res.ok) {
        if (res.status !== 0) {
          setError(res.error);
        }
        setLoading(false);
        return;
      }

      if (user?.id) {
        setCachedNotificationsSnapshot(
          user.id,
          filter,
          res.notifications,
          res.unreadCount,
        );
      }
      setNotifications(res.notifications);
      setUnreadCount(res.unreadCount);
      setError(null);
      setLoading(false);
    },
    [filter, user],
  );

  const loadNotifications = useCallback(
    async (mode: FilterMode, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      const res = await fetchNotificationsClient({
        unreadOnly: mode === "unread",
        limit: 50,
        signal,
      });
      applyFetchResult(res, Boolean(signal?.aborted));
    },
    [applyFetchResult],
  );

  useEffect(() => {
    if (authLoading || !user) return;

    const controller = new AbortController();
    void fetchNotificationsClient({
      unreadOnly: filter === "unread",
      limit: 50,
      signal: controller.signal,
    }).then((res) => applyFetchResult(res, controller.signal.aborted));
    return () => controller.abort();
  }, [authLoading, user, filter, applyFetchResult]);

  function handleChangeFilter(nextFilter: FilterMode) {
    if (nextFilter === filter) return;
    setLoading(true);
    setError(null);
    setFilter(nextFilter);
  }

  useEffect(() => {
    if (!user) return;
    function handleExternalUpdate(event: Event) {
      const detail = (
        event as CustomEvent<{ unreadCount?: number; source?: string }>
      ).detail;
      if (detail?.source === "center") return;
      void fetchNotificationsClient({
        unreadOnly: filter === "unread",
        limit: 50,
      }).then((res) => applyFetchResult(res, false));
    }
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, handleExternalUpdate);
    return () => {
      window.removeEventListener(
        NOTIFICATIONS_UPDATED_EVENT,
        handleExternalUpdate,
      );
    };
  }, [user, filter, applyFetchResult]);

  async function handleMarkRead(notificationId: string) {
    setActionError(null);
    setBusyIds((prev) => ({ ...prev, [notificationId]: true }));
    const res = await markNotificationsReadClient({ notificationId });
    setBusyIds((prev) => {
      const next = { ...prev };
      delete next[notificationId];
      return next;
    });

    if (!res.ok) {
      setActionError(res.error);
      return;
    }

    const nextState = applyNotificationMarkReadState(
      { notifications, unreadCount },
      notificationId,
      res.unreadCount,
    );
    setNotifications(
      filter === "unread"
        ? nextState.notifications.filter((item) => !item.isRead)
        : nextState.notifications,
    );
    setUnreadCount(nextState.unreadCount);
    dispatchNotificationsUpdated(nextState.unreadCount, "center");
  }

  async function handleMarkAllRead() {
    if (unreadCount <= 0 || markingAll) return;
    setActionError(null);
    setMarkingAll(true);
    const res = await markNotificationsReadClient({ markAll: true });
    setMarkingAll(false);

    if (!res.ok) {
      setActionError(res.error);
      return;
    }

    const nextState = applyNotificationMarkAllReadState({
      notifications,
      unreadCount,
    });
    setNotifications(filter === "unread" ? [] : nextState.notifications);
    setUnreadCount(res.unreadCount);
    dispatchNotificationsUpdated(res.unreadCount, "center");
  }

  if (authLoading) {
    return (
      <main className={styles.page}>
        <section className={styles.card}>
          <div className={styles.stateBox} role="status" aria-live="polite">
            <span className={styles.spinner} aria-hidden="true" />
            <span>Checking your session...</span>
          </div>
        </section>
      </main>
    );
  }

  if (!user) {
    return (
      <main className={styles.page}>
        <section className={styles.card}>
          <div className={styles.stateBox}>
            <h1 className={styles.title}>Notifications</h1>
            <p className={styles.stateCopy}>
              Sign in to view your support replies, test publications, mock test
              results, and subscription updates.
            </p>
            <div className={styles.authLinks}>
              <Link href="/login" className={styles.primaryButton}>
                Log in
              </Link>
              <Link href="/signup" className={styles.secondaryButton}>
                Create account
              </Link>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <header className={styles.pageHeader}>
        <div>
          <p className={styles.eyebrow}>ACCOUNT UPDATES</p>
          <h1 className={styles.title}>Notifications</h1>
          <p className={styles.subtitle}>
            Stay up to date on support replies, new mock tests, result updates,
            and payments.
          </p>
        </div>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={loading}
            onClick={() => void loadNotifications(filter)}
          >
            Refresh
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={unreadCount === 0 || markingAll || loading}
            onClick={() => void handleMarkAllRead()}
          >
            {markingAll ? "Marking all..." : "Mark all as read"}
          </button>
        </div>
      </header>

      <div className={styles.toolbar}>
        <div className={styles.filterGroup} role="group" aria-label="Filter notifications">
          <button
            type="button"
            className={`${styles.filterTab} ${filter === "all" ? styles.filterTabActive : ""}`}
            aria-pressed={filter === "all"}
            onClick={() => handleChangeFilter("all")}
          >
            All
          </button>
          <button
            type="button"
            className={`${styles.filterTab} ${filter === "unread" ? styles.filterTabActive : ""}`}
            aria-pressed={filter === "unread"}
            onClick={() => handleChangeFilter("unread")}
          >
            Unread ({unreadCount})
          </button>
        </div>
      </div>

      {actionError && (
        <div className={styles.actionError} role="alert">
          {actionError}
        </div>
      )}

      <section className={styles.card}>
        {loading ? (
          <div className={styles.stateBox} role="status" aria-live="polite">
            <span className={styles.spinner} aria-hidden="true" />
            <span>Loading your notifications...</span>
          </div>
        ) : error ? (
          <div className={styles.stateBox} role="alert">
            <h2 className={styles.stateTitle}>Unable to load notifications</h2>
            <p className={styles.stateCopy}>{error}</p>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => void loadNotifications(filter)}
            >
              Retry
            </button>
          </div>
        ) : notifications.length === 0 ? (
          <div className={styles.stateBox}>
            <h2 className={styles.stateTitle}>
              {filter === "unread"
                ? "No unread notifications"
                : "No notifications yet"}
            </h2>
            <p className={styles.stateCopy}>
              {filter === "unread"
                ? "You have read every notification in your inbox."
                : "When support replies, tests are published, results arrive, or payments update, they will appear here."}
            </p>
            {filter === "unread" && (
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => handleChangeFilter("all")}
              >
                Show all notifications
              </button>
            )}
          </div>
        ) : (
          <ul className={styles.list}>
            {notifications.map((item) => {
              const safeUrl = resolveNotificationActionUrl(item);
              const isBusy = Boolean(busyIds[item.id]);
              return (
                <li
                  key={item.id}
                  className={`${styles.row} ${!item.isRead ? styles.rowUnread : ""}`}
                >
                  <div className={styles.rowHeader}>
                    <div className={styles.rowMeta}>
                      {!item.isRead && (
                        <span className={styles.unreadDot} aria-label="Unread" />
                      )}
                      <span className={styles.categoryTag}>
                        {getNotificationCategoryLabel(item.category)}
                      </span>
                      <span className={styles.timestamp}>
                        {formatNotificationTimestamp(item.createdAt)}
                      </span>
                    </div>
                  </div>

                  <div className={styles.rowContent}>
                    {safeUrl ? (
                      <Link
                        href={safeUrl}
                        className={styles.rowTitleLink}
                        onClick={() => {
                          if (!item.isRead) {
                            void handleMarkRead(item.id);
                          }
                          dispatchOpenSupportTicket(safeUrl);
                          dispatchOpenResultAttempt(safeUrl);
                        }}
                      >
                        <h2 className={styles.rowTitle}>{item.title}</h2>
                        {item.body && <p className={styles.rowBody}>{item.body}</p>}
                      </Link>
                    ) : (
                      <>
                        <h2 className={styles.rowTitle}>{item.title}</h2>
                        {item.body && <p className={styles.rowBody}>{item.body}</p>}
                      </>
                    )}
                  </div>

                  <div className={styles.rowActions}>
                    {safeUrl && (
                      <Link
                        href={safeUrl}
                        className={styles.actionLink}
                        onClick={() => {
                          if (!item.isRead) {
                            void handleMarkRead(item.id);
                          }
                          dispatchOpenSupportTicket(safeUrl);
                          dispatchOpenResultAttempt(safeUrl);
                        }}
                      >
                        View details →
                      </Link>
                    )}
                    {!item.isRead && (
                      <button
                        type="button"
                        className={styles.markReadButton}
                        disabled={isBusy}
                        onClick={() => void handleMarkRead(item.id)}
                      >
                        {isBusy ? "Saving..." : "Mark as read"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
