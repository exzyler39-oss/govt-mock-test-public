"use client";

import Link from "@/components/MotionLink";
import { AnimatePresence, motion } from "framer-motion";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { NotificationItem } from "@/lib/notifications";
import {
  getNetworkProfile,
  NETWORK_RECONNECTED_EVENT,
} from "@/lib/network-resilience";
import { popoverMotionProps } from "@/lib/spatial-motion";
import { useOptionalHeaderSpringMorph } from "@/components/motion/HeaderControlSpringMorph";
import { prewarmHeaderRouteData } from "@/lib/header-route-cache";
import {
  applyNotificationMarkAllReadState,
  applyNotificationMarkReadState,
  dispatchNotificationsUpdated,
  dispatchOpenResultAttempt,
  dispatchOpenSupportTicket,
  fetchNotificationsClient,
  formatNotificationBadgeCount,
  formatNotificationTimestamp,
  getNotificationCategoryLabel,
  markNotificationsReadClient,
  NOTIFICATIONS_UPDATED_EVENT,
  resolveNotificationActionUrl,
} from "@/lib/notifications-client";
import styles from "./NotificationBell.module.css";

const DROPDOWN_LIMIT = 8;

export default function NotificationBell({ userId }: { userId: string }) {
  const pathname = usePathname() ?? "/";
  const headerSpring = useOptionalHeaderSpringMorph();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const lastSilentFetchRef = useRef(0);
  const nextPollAllowedAtRef = useRef(0);
  const consecutiveErrorCountRef = useRef(0);
  const activeFetchAbortRef = useRef<AbortController | null>(null);

  const [openPathname, setOpenPathname] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [markingAll, setMarkingAll] = useState(false);

  const open = openPathname === pathname;

  const applyFetchResult = useCallback(
    (
      result: Awaited<ReturnType<typeof fetchNotificationsClient>>,
      aborted = false,
    ) => {
      if (aborted) return;
      if (!result.ok) {
        if (result.status !== 0) {
          consecutiveErrorCountRef.current += 1;
          const backoffMs = Math.min(
            120_000,
            30_000 * Math.pow(2, consecutiveErrorCountRef.current - 1),
          );
          nextPollAllowedAtRef.current = Date.now() + backoffMs;
          setError(result.error);
        }
        setLoading(false);
        return;
      }

      consecutiveErrorCountRef.current = 0;
      nextPollAllowedAtRef.current = 0;
      lastSilentFetchRef.current = Date.now();
      setNotifications(result.notifications);
      setUnreadCount(result.unreadCount);
      setError(null);
      setLoading(false);
    },
    [],
  );

  const loadNotifications = useCallback(
    async (signal?: AbortSignal, preserveExisting = false) => {
      if (!preserveExisting) setLoading(true);
      setError(null);
      const result = await fetchNotificationsClient({
        limit: DROPDOWN_LIMIT,
        signal,
      });
      applyFetchResult(result, Boolean(signal?.aborted));
    },
    [applyFetchResult],
  );

  const refreshSilently = useCallback(
    (force = false) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const now = Date.now();
      const profile = getNetworkProfile();
      const minIntervalMs = profile.isSlowConnection ? 60_000 : 12_000;
      if (!force) {
        if (now < nextPollAllowedAtRef.current) return;
        if (now - lastSilentFetchRef.current < minIntervalMs) return;
      }
      lastSilentFetchRef.current = now;
      activeFetchAbortRef.current?.abort();
      const controller = new AbortController();
      activeFetchAbortRef.current = controller;
      void fetchNotificationsClient({
        limit: DROPDOWN_LIMIT,
        signal: controller.signal,
      }).then((result) => applyFetchResult(result, controller.signal.aborted));
    },
    [applyFetchResult],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchNotificationsClient({
      limit: DROPDOWN_LIMIT,
      signal: controller.signal,
    }).then((result) => applyFetchResult(result, controller.signal.aborted));
    return () => {
      controller.abort();
      activeFetchAbortRef.current?.abort();
    };
  }, [userId, applyFetchResult]);

  useEffect(() => {
    function handleFocus() {
      refreshSilently();
    }
    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        refreshSilently();
      }
    }
    function handleReconnected() {
      consecutiveErrorCountRef.current = 0;
      nextPollAllowedAtRef.current = 0;
      refreshSilently(true);
    }
    const pollIntervalMs = getNetworkProfile().isSlowConnection ? 90_000 : 30_000;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshSilently();
      }
    }, pollIntervalMs);

    window.addEventListener("focus", handleFocus);
    window.addEventListener(NETWORK_RECONNECTED_EVENT, handleReconnected);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener(NETWORK_RECONNECTED_EVENT, handleReconnected);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refreshSilently]);

  useEffect(() => {
    function handleExternalUpdate(event: Event) {
      const detail = (
        event as CustomEvent<{ unreadCount?: number; source?: string }>
      ).detail;
      if (detail?.source === "bell") return;
      void fetchNotificationsClient({ limit: DROPDOWN_LIMIT }).then((result) =>
        applyFetchResult(result, false),
      );
    }
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, handleExternalUpdate);
    return () => {
      window.removeEventListener(
        NOTIFICATIONS_UPDATED_EVENT,
        handleExternalUpdate,
      );
    };
  }, [applyFetchResult]);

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
      void loadNotifications(undefined, notifications.length > 0);
    }
  }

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

    const updated = applyNotificationMarkReadState(
      { notifications, unreadCount },
      notificationId,
      res.unreadCount,
    );
    setNotifications(updated.notifications);
    setUnreadCount(updated.unreadCount);
    dispatchNotificationsUpdated(updated.unreadCount, "bell");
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

    const updated = applyNotificationMarkAllReadState({
      notifications,
      unreadCount,
    });
    setNotifications(updated.notifications);
    setUnreadCount(res.unreadCount);
    dispatchNotificationsUpdated(res.unreadCount, "bell");
  }

  const badgeText = formatNotificationBadgeCount(unreadCount);

  return (
    <div ref={containerRef} className={styles.wrapper}>
      <button
        ref={triggerRef}
        type="button"
        className={`${styles.bellButton} ${open ? styles.bellButtonOpen : ""}`}
        aria-label={
          unreadCount > 0
            ? `Notifications, ${unreadCount} unread`
            : "Notifications"
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls="site-notifications-dropdown"
        onClick={handleToggle}
      >
        <svg
          aria-hidden="true"
          className={styles.bellIcon}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6.8 9a5.2 5.2 0 1 1 10.4 0c0 5.4 2.2 7 2.2 7H4.6s2.2-1.6 2.2-7" />
          <path d="M10.3 20a1.9 1.9 0 0 0 3.4 0" />
        </svg>
        {badgeText && (
          <span className={styles.badge} aria-hidden="true">
            {badgeText}
          </span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id="site-notifications-dropdown"
            className={styles.dropdown}
            role="dialog"
            aria-label="Recent notifications"
            {...popoverMotionProps}
          >
          <div className={styles.dropdownHeader}>
            <div className={styles.dropdownTitleGroup}>
              <span className={styles.dropdownTitle}>Notifications</span>
              {unreadCount > 0 && (
                <span className={styles.unreadPill}>{unreadCount} unread</span>
              )}
            </div>
            <button
              type="button"
              className={styles.markAllButton}
              disabled={unreadCount === 0 || markingAll || loading}
              onClick={() => void handleMarkAllRead()}
            >
              {markingAll ? "Marking..." : "Mark all read"}
            </button>
          </div>

          {actionError && (
            <div className={styles.actionError} role="alert">
              {actionError}
            </div>
          )}

          <div className={styles.dropdownBody}>
            {loading ? (
              <div className={styles.stateBox} role="status" aria-live="polite">
                <span className={styles.spinner} aria-hidden="true" />
                <span>Loading notifications...</span>
              </div>
            ) : error ? (
              <div className={styles.stateBox} role="alert">
                <p className={styles.stateTitle}>Unable to load updates</p>
                <p className={styles.stateCopy}>{error}</p>
                <button
                  type="button"
                  className={styles.retryButton}
                  onClick={() => void loadNotifications()}
                >
                  Try again
                </button>
              </div>
            ) : notifications.length === 0 ? (
              <div className={styles.stateBox}>
                <p className={styles.stateTitle}>You&apos;re all caught up</p>
                <p className={styles.stateCopy}>
                  Support replies, test launches, results, and payment updates
                  will show up here.
                </p>
              </div>
            ) : (
              <ul className={styles.list}>
                {notifications.map((item) => {
                  const safeActionUrl = resolveNotificationActionUrl(item);
                  const isBusy = Boolean(busyIds[item.id]);
                  return (
                    <li
                      key={item.id}
                      className={`${styles.item} ${!item.isRead ? styles.itemUnread : ""}`}
                    >
                      <div className={styles.itemMeta}>
                        <span className={styles.categoryTag}>
                          {getNotificationCategoryLabel(item.category)}
                        </span>
                        <span className={styles.timestamp}>
                          {formatNotificationTimestamp(item.createdAt)}
                        </span>
                      </div>
                      <div className={styles.itemContent}>
                        {safeActionUrl ? (
                          <Link
                            href={safeActionUrl}
                            className={styles.itemLink}
                            onClick={() => {
                              if (!item.isRead) {
                                void handleMarkRead(item.id);
                              }
                              dispatchOpenSupportTicket(safeActionUrl);
                              dispatchOpenResultAttempt(safeActionUrl);
                              setOpenPathname(null);
                            }}
                          >
                            <div className={styles.itemTitleRow}>
                              {!item.isRead && (
                                <span
                                  className={styles.unreadDot}
                                  aria-label="Unread"
                                />
                              )}
                              <p className={styles.itemTitle}>{item.title}</p>
                            </div>
                            {item.body && (
                              <p className={styles.itemBody}>{item.body}</p>
                            )}
                          </Link>
                        ) : (
                          <>
                            <div className={styles.itemTitleRow}>
                              {!item.isRead && (
                                <span
                                  className={styles.unreadDot}
                                  aria-label="Unread"
                                />
                              )}
                              <p className={styles.itemTitle}>{item.title}</p>
                            </div>
                            {item.body && (
                              <p className={styles.itemBody}>{item.body}</p>
                            )}
                          </>
                        )}
                      </div>
                      <div className={styles.itemActions}>
                        {safeActionUrl && (
                          <Link
                            href={safeActionUrl}
                            className={styles.openLink}
                            onClick={() => {
                              if (!item.isRead) {
                                void handleMarkRead(item.id);
                              }
                              dispatchOpenSupportTicket(safeActionUrl);
                              dispatchOpenResultAttempt(safeActionUrl);
                              setOpenPathname(null);
                            }}
                          >
                            Open →
                          </Link>
                        )}
                        {!item.isRead && (
                          <button
                            type="button"
                            className={styles.markReadButton}
                            disabled={isBusy}
                            onClick={() => void handleMarkRead(item.id)}
                          >
                            {isBusy ? "Saving..." : "Mark read"}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className={styles.dropdownFooter}>
            <Link
              href="/notifications"
              prefetch={true}
              className={styles.viewAllLink}
              onPointerEnter={() =>
                prewarmHeaderRouteData("notifications", userId)
              }
              onClick={(event) => {
                prewarmHeaderRouteData("notifications", userId);
                setOpenPathname(null);
                if (
                  event.button === 0 &&
                  !event.metaKey &&
                  !event.ctrlKey &&
                  !event.shiftKey &&
                  !event.altKey
                ) {
                  headerSpring?.openFromHeaderTrigger({
                    kind: "notifications",
                    anchorElement: triggerRef.current,
                    targetHref: "/notifications",
                  });
                }
              }}
            >
              View all notifications →
            </Link>
          </div>
        </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
