"use client";

import Link from "@/components/MotionLink";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { MEMBERSHIP_UPDATED_EVENT } from "@/components/PremiumStatusProvider";
import { useOptionalHeaderSpringMorph } from "@/components/motion/HeaderControlSpringMorph";
import { prewarmHeaderRouteData } from "@/lib/header-route-cache";
import {
  formatNetworkErrorMessage,
  isAbortError,
  NETWORK_RECONNECTED_EVENT,
  resilientFetch,
} from "@/lib/network-resilience";
import {
  formatPaise,
  type NavbarWalletSummary,
  type StudentWalletSnapshot,
} from "@/lib/referrals/pricing";
import styles from "./WalletNavbarControl.module.css";

const NAVBAR_WALLET_CACHE_MS = 30_000;
const navbarWalletSummaryCache = new Map<
  string,
  { summary: NavbarWalletSummary; fetchedAt: number }
>();

export const WALLET_UPDATED_EVENT = "govt-mock-test:wallet-updated";

export type WalletUpdatedDetail = {
  userId?: string;
  summary?: NavbarWalletSummary;
};

export function toNavbarWalletSummary(
  snapshot: StudentWalletSnapshot,
): NavbarWalletSummary {
  const activeCoupon = snapshot.coupons.find(
    (c) => c.isActive && !c.adminDisabled,
  );
  return {
    schemaUnavailable: snapshot.schemaUnavailable,
    availableBalancePaise: snapshot.wallet.availableBalancePaise,
    reservedBalancePaise: snapshot.wallet.reservedBalancePaise,
    pendingBalancePaise: snapshot.wallet.pendingBalancePaise,
    totalEarningsPaise: snapshot.wallet.lifetimeEarnedPaise,
    withdrawnTotalPaise: snapshot.wallet.withdrawnTotalPaise,
    clawbackDeficitPaise: snapshot.wallet.clawbackDeficitPaise,
    isFrozen: snapshot.wallet.isFrozen,
    referralsEnabled: snapshot.settings.referralsEnabled,
    isEligible: snapshot.eligibility.isEligible,
    hasActivePremium: snapshot.eligibility.hasActivePremium,
    eligibilityReason: !snapshot.settings.referralsEnabled
      ? "Referral coupon creation is currently paused by an administrator."
      : snapshot.eligibility.reason,
    activeCouponCode: activeCoupon?.code ?? null,
    withdrawalsEnabled: snapshot.settings.withdrawalsEnabled,
    kycHoldActive: snapshot.settings.kycHoldActive,
  };
}

export function dispatchWalletUpdated(detail?: WalletUpdatedDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<WalletUpdatedDetail>(WALLET_UPDATED_EVENT, {
      detail,
    }),
  );
}

export default function WalletNavbarControl({
  userId,
}: {
  userId: string | null;
}) {
  const pathname = usePathname();
  const headerSpring = useOptionalHeaderSpringMorph();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(() =>
    Boolean(userId && !navbarWalletSummaryCache.get(userId)),
  );
  const [error, setError] = useState<string | null>(null);
  const [summaryState, setSummaryState] = useState<{
    ownerUserId: string;
    data: NavbarWalletSummary;
  } | null>(() => {
    if (!userId) return null;
    const cached = navbarWalletSummaryCache.get(userId);
    return cached ? { ownerUserId: userId, data: cached.summary } : null;
  });
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const lastFocusSyncAtRef = useRef(0);
  const panelId = useId();

  const summary =
    userId && summaryState && summaryState.ownerUserId === userId
      ? summaryState.data
      : null;

  const loadSummary = useCallback(async () => {
    if (!userId) return;
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    try {
      const res = await resilientFetch("/api/wallet?view=summary", {
        cache: "no-store",
        signal: controller.signal,
        timeoutMs: 12_000,
        retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2000 },
      });
      const json = (await res.json().catch(() => null)) as {
        walletSummary?: NavbarWalletSummary;
        error?: string;
      } | null;

      if (controller.signal.aborted) return;

      if (!res.ok || !json?.walletSummary) {
        if (res.status === 401) {
          navbarWalletSummaryCache.delete(userId);
          setSummaryState((prev) =>
            prev && prev.ownerUserId === userId ? null : prev,
          );
        }
        setError(json?.error ?? "Unable to load wallet balance right now.");
        return;
      }

      navbarWalletSummaryCache.set(userId, {
        summary: json.walletSummary,
        fetchedAt: Date.now(),
      });
      setSummaryState({
        ownerUserId: userId,
        data: json.walletSummary,
      });
      setError(null);
    } catch (fetchError) {
      if (controller.signal.aborted || isAbortError(fetchError)) return;
      setError(
        formatNetworkErrorMessage(
          fetchError,
          "Unable to load wallet balance right now.",
        ),
      );
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;

    const cached = navbarWalletSummaryCache.get(userId);
    const shouldFetchNow =
      !cached || Date.now() - cached.fetchedAt > NAVBAR_WALLET_CACHE_MS;

    const timerId = shouldFetchNow
      ? window.setTimeout(() => {
          setError(null);
          if (!cached) setLoading(true);
          void loadSummary();
        }, 0)
      : null;

    function handleWalletUpdated(event: Event) {
      if (!userId) return;
      const custom = event as CustomEvent<WalletUpdatedDetail | undefined>;
      const detail = custom.detail;
      if (
        detail?.summary &&
        (!detail.userId || detail.userId === userId)
      ) {
        navbarWalletSummaryCache.set(userId, {
          summary: detail.summary,
          fetchedAt: Date.now(),
        });
        setSummaryState({
          ownerUserId: userId,
          data: detail.summary,
        });
        setError(null);
        setLoading(false);
        return;
      }
      navbarWalletSummaryCache.delete(userId);
      void loadSummary();
    }

    function handleMembershipUpdated() {
      if (userId) navbarWalletSummaryCache.delete(userId);
      void loadSummary();
    }

    function handleFocusOrVisible() {
      if (typeof document !== "undefined" && document.hidden) return;
      const now = Date.now();
      if (now - lastFocusSyncAtRef.current < 5000) return;
      lastFocusSyncAtRef.current = now;
      void loadSummary();
    }

    function handleNetworkReconnected() {
      void loadSummary();
    }

    window.addEventListener(WALLET_UPDATED_EVENT, handleWalletUpdated);
    window.addEventListener(MEMBERSHIP_UPDATED_EVENT, handleMembershipUpdated);
    window.addEventListener(NETWORK_RECONNECTED_EVENT, handleNetworkReconnected);
    window.addEventListener("focus", handleFocusOrVisible);
    document.addEventListener("visibilitychange", handleFocusOrVisible);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      activeAbortRef.current?.abort();
      window.removeEventListener(WALLET_UPDATED_EVENT, handleWalletUpdated);
      window.removeEventListener(
        MEMBERSHIP_UPDATED_EVENT,
        handleMembershipUpdated,
      );
      window.removeEventListener(
        NETWORK_RECONNECTED_EVENT,
        handleNetworkReconnected,
      );
      window.removeEventListener("focus", handleFocusOrVisible);
      document.removeEventListener("visibilitychange", handleFocusOrVisible);
    };
  }, [loadSummary, userId, pathname]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;

    function handleOutsideClick(event: MouseEvent | PointerEvent) {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        window.requestAnimationFrame(() => buttonRef.current?.focus());
      }
    }

    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  function handleToggle() {
    setOpen((prev) => {
      const next = !prev;
      if (next) void loadSummary();
      return next;
    });
  }

  async function handleCopyCoupon(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const hasValidSummary =
    !error && summary !== null && !summary.schemaUnavailable;
  const available = hasValidSummary ? summary.availableBalancePaise : null;
  const totalEarned = hasValidSummary ? summary.totalEarningsPaise : null;

  const statusTone = error
    ? "warning"
    : loading && !summary
      ? "neutral"
      : summary?.isFrozen
        ? "danger"
        : summary?.schemaUnavailable || (summary && !summary.referralsEnabled)
          ? "warning"
          : summary?.isEligible
            ? "active"
            : "neutral";

  const statusLabel = error
    ? "Unavailable"
    : loading && !summary
      ? "Syncing"
      : summary?.isFrozen
        ? "Frozen"
        : summary?.schemaUnavailable
          ? "Setup Pending"
          : summary && !summary.referralsEnabled
            ? "Paused"
            : summary?.isEligible
              ? "Eligible"
              : "Not Eligible";

  if (!userId) {
    return (
      <div className={styles.wrapper}>
        <Link
          aria-label="Referral wallet"
          className={styles.walletButton}
          href="/wallet"
          prefetch={true}
          onClick={(event) => {
            if (
              event.button === 0 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              headerSpring?.openFromHeaderTrigger({
                kind: "wallet",
                anchorElement: event.currentTarget,
                targetHref: "/wallet",
              });
            }
          }}
          title="Earn Through Referrals"
        >
          <svg
            aria-hidden="true"
            className={styles.walletIcon}
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
            viewBox="0 0 24 24"
          >
            <path d="M19 7V5.5A2.5 2.5 0 0 0 16.5 3h-11A2.5 2.5 0 0 0 3 5.5v13A2.5 2.5 0 0 0 5.5 21H19a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2H5.5A2.5 2.5 0 0 1 3 4.5" />
            <path d="M17 14h.01" />
          </svg>
        </Link>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.wrapper} ref={containerRef}>
        <button
          ref={buttonRef}
          aria-controls={panelId}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label="Referral wallet"
          className={`${styles.walletButton} ${open ? styles.walletButtonOpen : ""}`}
          onClick={handleToggle}
          onPointerEnter={() => prewarmHeaderRouteData("wallet", userId)}
          onFocus={() => prewarmHeaderRouteData("wallet", userId)}
          title="My Wallet"
          type="button"
        >
          <svg
            aria-hidden="true"
            className={styles.walletIcon}
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
            viewBox="0 0 24 24"
          >
            <path d="M19 7V5.5A2.5 2.5 0 0 0 16.5 3h-11A2.5 2.5 0 0 0 3 5.5v13A2.5 2.5 0 0 0 5.5 21H19a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2H5.5A2.5 2.5 0 0 1 3 4.5" />
            <path d="M17 14h.01" />
          </svg>
          {available !== null && available > 0 && (
            <span className={styles.balancePill}>{formatPaise(available)}</span>
          )}
        </button>

        <AnimatePresence>
          {open && (
            <motion.section
              aria-label="Wallet summary"
              className={styles.dropdown}
              id={panelId}
              onClick={(event) => event.stopPropagation()}
              role="dialog"
              initial={{ opacity: 0, y: -8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.97 }}
              transition={{ type: "spring", stiffness: 440, damping: 32 }}
            >
              <header className={styles.header}>
                <div className={styles.headerIdentity}>
                  <span className={styles.headerIconBox} aria-hidden="true">
                    <svg
                      className={styles.headerIcon}
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="1.8"
                      viewBox="0 0 24 24"
                    >
                      <path d="M19 7V5.5A2.5 2.5 0 0 0 16.5 3h-11A2.5 2.5 0 0 0 3 5.5v13A2.5 2.5 0 0 0 5.5 21H19a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2H5.5A2.5 2.5 0 0 1 3 4.5" />
                      <path d="M17 14h.01" />
                    </svg>
                  </span>
                  <div>
                    <h2 className={styles.title}>My Wallet</h2>
                    <p className={styles.headerSubtitle}>Your referral earnings</p>
                  </div>
                </div>
                <span
                  className={`${styles.statusBadge} ${
                    statusTone === "active"
                      ? styles.statusBadgeActive
                      : statusTone === "danger"
                        ? styles.statusBadgeDanger
                        : statusTone === "warning"
                          ? styles.statusBadgeWarning
                          : styles.statusBadgeNeutral
                  }`}
                >
                  {statusLabel}
                </span>
              </header>

              <div className={styles.body}>
                {loading && !summary && !error ? (
                  <div className={styles.skeletonWrap} aria-busy="true" aria-label="Loading wallet summary">
                    <div className={styles.skeletonHero} />
                    <div className={styles.skeletonStats}>
                      <div className={styles.skeletonTile} />
                      <div className={styles.skeletonTile} />
                      <div className={styles.skeletonTile} />
                    </div>
                  </div>
                ) : error ? (
                  <div className={styles.stateCardError} role="alert">
                    <p className={styles.stateCardTitle}>Unable to load wallet balance</p>
                    <p className={styles.stateCardBody}>{error}</p>
                    <button
                      className={styles.retryBtn}
                      onClick={() => {
                        setLoading(true);
                        void loadSummary();
                      }}
                      type="button"
                    >
                      Retry
                    </button>
                  </div>
                ) : summary?.schemaUnavailable ? (
                  <div className={styles.eligibilityCard}>
                    <p className={styles.eligibilityTitle}>Referral Setup Pending</p>
                    <p className={styles.eligibilityBody}>
                      {summary.eligibilityReason ??
                        "Referral and wallet database setup is pending activation on this database environment."}
                    </p>
                  </div>
                ) : summary ? (
                  <>
                    <div className={styles.heroGrid}>
                      <div className={`${styles.heroCard} ${styles.heroIncomeCard}`}>
                        <div className={styles.heroTop}>
                          <span className={styles.heroLabel}>Total Income</span>
                        </div>
                        <motion.div
                          key={`income-${totalEarned ?? 0}`}
                          className={styles.heroValue}
                          initial={{ opacity: 0.6, y: 2 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.22 }}
                        >
                          {formatPaise(totalEarned ?? 0)}
                        </motion.div>
                      </div>

                      <div className={styles.heroCard}>
                        <div className={styles.heroTop}>
                          <span className={styles.heroLabel}>Available Balance</span>
                        </div>
                        <motion.div
                          key={available ?? 0}
                          className={styles.heroValue}
                          initial={{ opacity: 0.6, y: 2 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.22 }}
                        >
                          {formatPaise(available ?? 0)}
                        </motion.div>
                      </div>
                    </div>

                    <p className={styles.heroCaption}>
                      Eligible referral commissions are credited directly after successful payment verification.
                    </p>

                    <div className={styles.statsGrid}>
                      <div className={styles.statBox}>
                        <span className={styles.statLabel}>Reserved for Withdrawal</span>
                        <span className={styles.statValue}>
                          {formatPaise(summary.reservedBalancePaise)}
                        </span>
                      </div>
                      <div className={styles.statBox}>
                        <span className={styles.statLabel}>Withdrawn Amount</span>
                        <span className={styles.statValue}>
                          {formatPaise(summary.withdrawnTotalPaise)}
                        </span>
                      </div>
                    </div>

                    {summary.clawbackDeficitPaise > 0 && (
                      <p className={styles.holdNote}>
                        Outstanding adjustment balance:{" "}
                        <strong>{formatPaise(summary.clawbackDeficitPaise)}</strong>{" "}
                        (offset automatically from future eligible rewards).
                      </p>
                    )}

                    {summary.activeCouponCode && (
                      <div className={styles.couponBox}>
                        <div className={styles.couponMeta}>
                          <span className={styles.couponLabel}>Active Referral Code</span>
                          <span className={styles.couponCode}>{summary.activeCouponCode}</span>
                        </div>
                        <button
                          className={styles.copyBtn}
                          onClick={() => void handleCopyCoupon(summary.activeCouponCode!)}
                          type="button"
                        >
                          {copied ? "Copied!" : "Copy"}
                        </button>
                      </div>
                    )}

                    {!summary.isEligible && (
                      <div className={styles.eligibilityCard}>
                        <p className={styles.eligibilityTitle}>
                          {!summary.referralsEnabled
                            ? "Referral Program Paused"
                            : "Unlock Referral Earnings"}
                        </p>
                        <p className={styles.eligibilityBody}>
                          {summary.eligibilityReason ??
                            "Referral coupon creation is available only to students with an active, successfully purchased ₹349 Premium Plan."}
                        </p>
                        {summary.referralsEnabled && (
                          <Link
                            className={styles.exploreLink}
                            href="/subscription/checkout?plan=pro"
                            onClick={() => setOpen(false)}
                          >
                            Purchase ₹349 Premium Plan →
                          </Link>
                        )}
                      </div>
                    )}

                    <p className={styles.holdNote}>
                      {summary.withdrawalsEnabled && !summary.kycHoldActive
                        ? "Manage your coupons and withdrawal requests inside your wallet."
                        : "Withdrawals remain on payout compliance hold. Verified earnings stay safely recorded."}
                    </p>
                  </>
                ) : null}
              </div>

              <footer className={styles.footer}>
                <Link
                  className={styles.viewWalletLink}
                  href="/dashboard/wallet"
                  prefetch={true}
                  onPointerEnter={() => prewarmHeaderRouteData("wallet", userId)}
                  onClick={(event) => {
                    prewarmHeaderRouteData("wallet", userId);
                    setOpen(false);
                    if (
                      event.button === 0 &&
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      !event.altKey
                    ) {
                      headerSpring?.openFromHeaderTrigger({
                        kind: "wallet",
                        anchorElement: buttonRef.current,
                        targetHref: "/dashboard/wallet",
                      });
                    }
                  }}
                >
                  <span>View Wallet</span>
                  <svg
                    aria-hidden="true"
                    className={styles.viewWalletArrow}
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    viewBox="0 0 24 24"
                  >
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </Link>
              </footer>
            </motion.section>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
