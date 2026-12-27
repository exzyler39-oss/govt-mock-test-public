"use client";

import Link from "@/components/MotionLink";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  modalBackdropMotionProps,
  modalPanelMotionProps,
} from "@/lib/spatial-motion";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useNavigationProfile } from "@/components/NavigationProfileProvider";
import {
  getCachedWalletSnapshot,
  setCachedWalletSnapshot,
} from "@/lib/header-route-cache";
import {
  formatNetworkErrorMessage,
  isAbortError,
  NETWORK_RECONNECTED_EVENT,
  resilientFetch,
} from "@/lib/network-resilience";
import {
  dispatchWalletUpdated,
  toNavbarWalletSummary,
} from "@/components/wallet/WalletNavbarControl";
import ReferralProgramShowcase from "@/components/wallet/ReferralProgramShowcase";
import {
  formatPaise,
  isReservedCouponCode,
  isValidCouponCodeFormat,
  normalizeCouponCode,
  rupeesToPaise,
  type ReferralCouponRecord,
  type StudentReferralHistoryItem,
  type StudentWalletSnapshot,
  type WalletTransactionItem,
  validateReferralSplitPaise,
} from "@/lib/referrals/pricing";
import { calculateWithdrawalPreview } from "@/lib/wallet/accounting";
import styles from "./WalletDashboard.module.css";

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for restricted clipboard environments
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function formatDate(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type ReferralFilter = "all" | "pending" | "available" | "reversed" | "admin_review";
type LedgerFilter = "all" | "credits" | "debits" | "reversals";

function InfoTip({ label, text }: { label: string; text: string }) {
  return (
    <span className={styles.infoTipWrap}>
      <button
        aria-label={label}
        className={styles.infoTipBtn}
        title={text}
        type="button"
      >
        <svg
          aria-hidden="true"
          className={styles.infoTipIcon}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          viewBox="0 0 24 24"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 16v-4" />
          <path d="M12 8h.01" />
        </svg>
      </button>
      <span className={styles.infoTipBubble} role="tooltip">
        {text}
      </span>
    </span>
  );
}

function WalletEmblem({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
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
  );
}

function TxIcon({
  kind,
}: {
  kind: "credit" | "pending" | "debit" | "reversal" | "hold";
}) {
  if (kind === "credit") {
    return (
      <span className={`${styles.txIconBox} ${styles.txIconCredit}`} aria-hidden="true">
        <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.1" viewBox="0 0 24 24">
          <path d="M7 17 17 7" />
          <path d="M7 7h10v10" />
        </svg>
      </span>
    );
  }
  if (kind === "pending") {
    return (
      <span className={`${styles.txIconBox} ${styles.txIconPending}`} aria-hidden="true">
        <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      </span>
    );
  }
  if (kind === "reversal") {
    return (
      <span className={`${styles.txIconBox} ${styles.txIconDebit}`} aria-hidden="true">
        <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
      </span>
    );
  }
  if (kind === "hold") {
    return (
      <span className={`${styles.txIconBox} ${styles.txIconHold}`} aria-hidden="true">
        <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
          <rect height="11" rx="2" width="18" x="3" y="11" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
      </span>
    );
  }
  return (
    <span className={`${styles.txIconBox} ${styles.txIconDebit}`} aria-hidden="true">
      <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.1" viewBox="0 0 24 24">
        <path d="M17 7 7 17" />
        <path d="M17 17H7V7" />
      </svg>
    </span>
  );
}

function getReferralPresentation(ref: StudentReferralHistoryItem) {
  const isAdminReview =
    ref.rewardStatus === "admin_review" || ref.status === "admin_review";
  const isReversed =
    ref.rewardStatus === "reversed" || ref.status === "reversed";
  const isPendingHold = ref.rewardStatus === "pending";
  const isAvailable = ref.rewardStatus === "credited";
  const isAwaitingPayment = ref.status === "reserved" && !ref.rewardStatus;
  const isReleasedCheckout = ref.status === "released";

  const filterBucket: Exclude<ReferralFilter, "all"> = isAdminReview
    ? "admin_review"
    : isReversed
      ? "reversed"
      : isAvailable
        ? "available"
        : "pending";

  const commissionStatus = isAdminReview
    ? "Under Review"
    : isReversed
      ? "Reversed"
      : isPendingHold
        ? "Processing"
        : isAvailable
          ? "Available"
          : isAwaitingPayment
            ? "Awaiting Payment"
            : isReleasedCheckout
              ? "Expired / Released"
              : ref.status.replace(/_/g, " ");

  const purchaseStatus = isAdminReview
    ? "Flagged for Review"
    : isReversed
      ? "Refunded / Reversed"
      : ref.status === "applied"
        ? "Paid Purchase"
        : isAwaitingPayment
          ? "Awaiting Payment"
          : isReleasedCheckout
            ? "Checkout Released"
            : ref.status.replace(/_/g, " ");

  return {
    isAdminReview,
    isReversed,
    isPendingHold,
    isAvailable,
    isAwaitingPayment,
    filterBucket,
    commissionStatus,
    purchaseStatus,
  };
}

function getTransactionPresentation(tx: WalletTransactionItem) {
  const isPendingCredit =
    tx.entryType === "reward_credit" &&
    tx.amountPaise === 0 &&
    tx.pendingDeltaPaise > 0;
  const isPendingReversal =
    tx.entryType === "reward_reversal" &&
    tx.pendingDeltaPaise < 0 &&
    tx.amountPaise === 0;
  const isOffsetOnlyRelease =
    (tx.entryType === "reward_release" || tx.entryType === "reward_credit") &&
    tx.amountPaise === 0 &&
    tx.deficitDeltaPaise < 0;
  const isReservedHold = tx.entryType === "withdrawal_hold";
  const isWithdrawalRelease = tx.entryType === "withdrawal_release";
  const isWithdrawalPaid = tx.entryType === "withdrawal_paid";

  const typeLabel =
    isPendingCredit || tx.entryType === "reward_credit"
      ? "Referral Commission"
      : tx.entryType === "reward_release"
        ? "Commission Released"
        : tx.entryType === "reward_reversal"
          ? "Commission Adjustment"
          : isReservedHold
            ? "Withdrawal Reserved"
            : isWithdrawalRelease
              ? "Withdrawal Released"
              : isWithdrawalPaid
                ? "Withdrawal Settled"
                : tx.entryType === "admin_adjustment"
                  ? "Account Adjustment"
                  : tx.entryType.replace(/_/g, " ");

  const subLabel = isPendingCredit
    ? "Coupon purchase commission"
    : tx.entryType === "reward_credit"
      ? "Verified coupon purchase commission"
      : tx.entryType === "reward_release"
        ? "Moved to Available Balance"
        : isReservedHold
          ? "Held for withdrawal request"
          : isWithdrawalRelease
            ? "Returned to Available Balance"
            : isWithdrawalPaid
              ? "Settled withdrawal payout"
              : tx.description ?? "Wallet activity";

  const amountDisplay = isPendingCredit
    ? `+${formatPaise(tx.pendingDeltaPaise)}`
    : isPendingReversal
      ? `-${formatPaise(Math.abs(tx.pendingDeltaPaise))}`
      : isReservedHold
        ? `-${formatPaise(tx.amountPaise)}`
        : isWithdrawalRelease
          ? `+${formatPaise(tx.amountPaise)}`
          : isWithdrawalPaid
            ? `-${formatPaise(Math.abs(tx.reservedDeltaPaise || tx.amountPaise))}`
            : isOffsetOnlyRelease
              ? `${formatPaise(0)}`
              : `${tx.direction === "debit" ? "-" : "+"}${formatPaise(tx.amountPaise)}`;

  const adjustmentNote =
    tx.deficitDeltaPaise > 0
      ? `+${formatPaise(tx.deficitDeltaPaise)} adjustment balance`
      : tx.deficitDeltaPaise < 0
        ? `${formatPaise(Math.abs(tx.deficitDeltaPaise))} adjustment cleared`
        : tx.reservedDeltaPaise > 0
          ? `${formatPaise(tx.reservedDeltaPaise)} reserved`
          : tx.reservedDeltaPaise < 0
            ? `${formatPaise(Math.abs(tx.reservedDeltaPaise))} reservation released`
            : tx.direction === "credit"
              ? "Credited to Available Balance"
              : "Wallet ledger entry";

  const isReversal =
    tx.entryType === "reward_reversal" || tx.deficitDeltaPaise !== 0;
  const isCredit = tx.direction === "credit";
  const isDebit = tx.direction === "debit";

  const iconKind: "credit" | "pending" | "debit" | "reversal" | "hold" = isReversal
    ? "reversal"
    : isReservedHold
      ? "hold"
      : isDebit
        ? "debit"
        : "credit";

  return {
    typeLabel,
    subLabel,
    amountDisplay,
    adjustmentNote,
    isReversal,
    isCredit,
    isDebit,
    iconKind,
  };
}

function getWithdrawalStatusMeta(status: string) {
  switch (status) {
    case "hold_kyc_pending":
      return { label: "Compliance Hold", tone: "pending" as const };
    case "requested":
      return { label: "Requested (Reserved)", tone: "pending" as const };
    case "under_review":
      return { label: "Under Review", tone: "pending" as const };
    case "approved":
      return { label: "Approved (Payout Hold)", tone: "active" as const };
    case "processing":
      return { label: "Processing", tone: "pending" as const };
    case "paid":
      return { label: "Paid & Settled", tone: "active" as const };
    case "rejected":
      return { label: "Rejected (Released)", tone: "disabled" as const };
    case "cancelled":
      return { label: "Cancelled (Released)", tone: "paused" as const };
    default:
      return { label: status.replace(/_/g, " "), tone: "paused" as const };
  }
}

function FragmentRow(props: {
  referral: StudentReferralHistoryItem;
  meta: ReturnType<typeof getReferralPresentation>;
  badgeClass: string;
  isRowExpanded: boolean;
  onToggle: () => void;
  purchaseOrderSequence?: { index: number; total: number } | null;
}) {
  const {
    referral,
    meta,
    badgeClass,
    isRowExpanded,
    onToggle,
    purchaseOrderSequence,
  } = props;
  const rewardAmount = meta.isAvailable
    ? referral.netCreditedPaise
    : referral.rewardPaise;

  return (
    <>
      <tr>
        <td data-label="Referred Purchase">
          <strong>{referral.referredLabel}</strong>
          <span className={styles.txSubText}>
            {referral.planName ?? referral.planCode ?? "Premium"} ·{" "}
            {meta.purchaseStatus}
            {purchaseOrderSequence && purchaseOrderSequence.total > 1
              ? ` · Purchase #${purchaseOrderSequence.index}`
              : ""}
          </span>
        </td>
        <td data-label="Coupon">
          <span className={styles.codePill}>{referral.couponCode}</span>
        </td>
        <td data-label="Buyer Discount">{formatPaise(referral.discountPaise)}</td>
        <td data-label="Your Commission">
          <strong>{formatPaise(rewardAmount)}</strong>
          {meta.isAvailable && referral.clawbackOffsetPaise > 0 && (
            <span className={styles.txSubText}>
              {formatPaise(referral.clawbackOffsetPaise)} offset adjustment
            </span>
          )}
        </td>
        <td data-label="Commission Status">
          <span className={badgeClass}>{meta.commissionStatus}</span>
        </td>
        <td data-label="Date">
          {formatDate(
            referral.reversedAt ??
              referral.availableAt ??
              referral.appliedAt ??
              referral.createdAt,
          )}
        </td>
        <td data-label="Details">
          <button
            aria-expanded={isRowExpanded}
            className={styles.detailToggleBtn}
            onClick={onToggle}
            type="button"
          >
            {isRowExpanded ? "Hide" : "View"}
          </button>
        </td>
      </tr>
      {isRowExpanded && (
        <tr className={styles.detailPanelRow}>
          <td colSpan={7}>
            <div className={styles.detailGrid}>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Plan Price</span>
                <span className={styles.detailValue}>
                  {referral.originalAmountPaise > 0
                    ? formatPaise(referral.originalAmountPaise)
                    : "—"}
                </span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Buyer Discount</span>
                <span className={styles.detailValue}>
                  {formatPaise(referral.discountPaise)}
                </span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Buyer Paid</span>
                <span className={styles.detailValue}>
                  {referral.finalAmountPaise > 0
                    ? formatPaise(referral.finalAmountPaise)
                    : "—"}
                </span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Gross Commission</span>
                <span className={styles.detailValue}>
                  {formatPaise(referral.rewardPaise)}
                </span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Purchase Status</span>
                <span className={styles.detailValue}>{meta.purchaseStatus}</span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Checkout Started</span>
                <span className={styles.detailValue}>
                  {formatDate(referral.createdAt)}
                </span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>Payment Verified</span>
                <span className={styles.detailValue}>
                  {formatDate(referral.appliedAt)}
                </span>
              </div>
              <div className={styles.detailCell}>
                <span className={styles.detailLabel}>
                  {referral.reversedAt ? "Adjusted Date" : "Commission Released"}
                </span>
                <span className={styles.detailValue}>
                  {referral.reversedAt
                    ? formatDate(referral.reversedAt)
                    : referral.availableAt
                      ? formatDate(referral.availableAt)
                      : referral.availableAfter
                        ? `After ${formatDate(referral.availableAfter)}`
                        : "Credited after verification"}
                </span>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export default function WalletDashboardClient() {
  const { user, authLoading } = useNavigationProfile();
  const [snapshotState, setSnapshotState] = useState<{
    ownerUserId: string;
    data: StudentWalletSnapshot;
  } | null>(() => {
    const cached = user?.id ? getCachedWalletSnapshot(user.id) : null;
    return cached && user?.id ? { ownerUserId: user.id, data: cached } : null;
  });
  const snapshot =
    snapshotState && user?.id && snapshotState.ownerUserId === user.id
      ? snapshotState.data
      : null;
  const [loading, setLoading] = useState(
    () => !(user?.id && getCachedWalletSnapshot(user.id) !== null),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [couponFeedback, setCouponFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const [newCode, setNewCode] = useState("");
  const [newDiscountPaise, setNewDiscountPaise] = useState(5000);
  const [creating, setCreating] = useState(false);

  const [editingCouponId, setEditingCouponId] = useState<string | null>(null);
  const [editDiscountPaise, setEditDiscountPaise] = useState(5000);
  const [updatingCouponId, setUpdatingCouponId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [confirmPauseCoupon, setConfirmPauseCoupon] =
    useState<ReferralCouponRecord | null>(null);
  const [withdrawPreviewRupees, setWithdrawPreviewRupees] = useState("");
  const [withdrawalBusy, setWithdrawalBusy] = useState(false);
  const [cancellingWithdrawalId, setCancellingWithdrawalId] = useState<string | null>(
    null,
  );
  const [withdrawalFeedback, setWithdrawalFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const [referralHistoryOpen, setReferralHistoryOpen] = useState(false);
  const [referralStatusFilter, setReferralStatusFilter] =
    useState<ReferralFilter>("all");
  const [expandedReferralId, setExpandedReferralId] = useState<string | null>(
    null,
  );
  const [txHistoryOpen, setTxHistoryOpen] = useState(false);
  const [txFilter, setTxFilter] = useState<LedgerFilter>("all");

  const applySnapshot = useCallback(
    (nextSnapshot: StudentWalletSnapshot, ownerUserId?: string) => {
      const targetOwnerId = ownerUserId ?? user?.id;
      if (targetOwnerId) {
        setCachedWalletSnapshot(targetOwnerId, nextSnapshot);
        setSnapshotState({ ownerUserId: targetOwnerId, data: nextSnapshot });
      }
      const pool = nextSnapshot.settings.rewardPoolPaise;
      const defaultDiscount = Math.min(
        Math.floor(pool / 2),
        nextSnapshot.settings.maxDiscountPaise,
      );
      setNewDiscountPaise(defaultDiscount);
      setError(null);
      setSessionExpired(false);
      dispatchWalletUpdated({
        userId: targetOwnerId,
        summary: toNavbarWalletSummary(nextSnapshot),
      });
    },
    [user],
  );

  const updateCurrentUserSnapshot = useCallback(
    (updater: (prev: StudentWalletSnapshot) => StudentWalletSnapshot) => {
      if (!user?.id) return;
      const currentOwnerId = user.id;
      setSnapshotState((prev) => {
        if (!prev || prev.ownerUserId !== currentOwnerId) return prev;
        return {
          ownerUserId: currentOwnerId,
          data: updater(prev.data),
        };
      });
    },
    [user],
  );

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSessionExpired(false);
    try {
      const res = await resilientFetch("/api/wallet", {
        cache: "no-store",
        timeoutMs: 12_000,
        retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
      });
      if (res.status === 401) {
        setSessionExpired(true);
        setError("Your session has expired. Sign in to continue viewing your wallet.");
        return;
      }
      const json = (await res.json().catch(() => null)) as {
        snapshot?: StudentWalletSnapshot;
        error?: string;
      } | null;
      if (!res.ok || !json?.snapshot) {
        setError(json?.error ?? "Unable to load wallet details right now.");
        return;
      }
      applySnapshot(json.snapshot, user?.id);
    } catch (loadError) {
      setError(
        formatNetworkErrorMessage(
          loadError,
          "Network error while loading wallet details. Please try again.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [applySnapshot, user]);

  const refreshSnapshotSilent =
    useCallback(async (): Promise<StudentWalletSnapshot | null> => {
      try {
        const res = await resilientFetch("/api/wallet", {
          cache: "no-store",
          timeoutMs: 12_000,
          retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2000 },
        });
        if (res.status === 401) {
          setSessionExpired(true);
          return null;
        }
        const json = (await res.json().catch(() => null)) as {
          snapshot?: StudentWalletSnapshot;
          error?: string;
        } | null;
        if (!res.ok || !json?.snapshot) {
          return null;
        }
        applySnapshot(json.snapshot, user?.id);
        return json.snapshot;
      } catch {
        return null;
      }
    }, [applySnapshot, user]);

  async function handleManualRefresh() {
    if (refreshing || loading) return;
    setRefreshing(true);
    const updated = await refreshSnapshotSilent();
    setRefreshing(false);
    if (!updated && !snapshot) {
      setError("Unable to refresh wallet details right now.");
    }
  }

  useEffect(() => {
    if (authLoading || !user) return;
    const controller = new AbortController();
    let cancelled = false;
    resilientFetch("/api/wallet", {
      cache: "no-store",
      signal: controller.signal,
      timeoutMs: 12_000,
      retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
    })
      .then(async (res) => ({
        status: res.status,
        ok: res.ok,
        json: (await res.json().catch(() => ({}))) as {
          snapshot?: StudentWalletSnapshot;
          error?: string;
        },
      }))
      .then(({ status, ok, json }) => {
        if (cancelled) return;
        if (status === 401) {
          setSessionExpired(true);
          setError("Your session has expired. Sign in to view your Referral Wallet.");
          return;
        }
        if (!ok || !json.snapshot) {
          setError(json.error ?? "Unable to load wallet details right now.");
          return;
        }
        applySnapshot(json.snapshot, user.id);
      })
      .catch((loadError) => {
        if (!cancelled && !isAbortError(loadError)) {
          setError(
            formatNetworkErrorMessage(
              loadError,
              "Network error while loading wallet details. Please try again.",
            ),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [authLoading, user, applySnapshot]);

  useEffect(() => {
    if (authLoading || !user) return;
    const handleReconnected = () => {
      if (error && !snapshot) {
        void loadSnapshot();
      }
    };
    window.addEventListener(NETWORK_RECONNECTED_EVENT, handleReconnected);
    return () => {
      window.removeEventListener(NETWORK_RECONNECTED_EVENT, handleReconnected);
    };
  }, [authLoading, error, loadSnapshot, snapshot, user]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!confirmPauseCoupon) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !updatingCouponId) {
        setConfirmPauseCoupon(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [confirmPauseCoupon, updatingCouponId]);

  const settings = snapshot?.settings;
  const poolPaise = settings?.rewardPoolPaise ?? 10000;
  const maxDiscountAllowed = Math.min(
    poolPaise,
    settings?.maxDiscountPaise ?? poolPaise,
  );
  const derivedRewardPaise = Math.max(
    0,
    Math.min(poolPaise - newDiscountPaise, settings?.maxRewardPaise ?? poolPaise),
  );

  async function handleCreateCoupon(event: FormEvent) {
    event.preventDefault();
    if (!snapshot || creating) return;
    setCouponFeedback(null);

    if (snapshot.schemaUnavailable) {
      setCouponFeedback({
        kind: "error",
        text: "Referral & Wallet database setup is pending activation on this database environment.",
      });
      return;
    }

    const normalized = normalizeCouponCode(newCode);
    if (!isValidCouponCodeFormat(normalized)) {
      setCouponFeedback({
        kind: "error",
        text: "Coupon code must be 4 to 20 uppercase letters or numbers.",
      });
      return;
    }

    if (isReservedCouponCode(normalized)) {
      setCouponFeedback({
        kind: "error",
        text: "Reserved keywords (such as TEST, FREE, ADMIN, SUPPORT) cannot be used as coupon codes. Choose another code.",
      });
      return;
    }

    const splitCheck = validateReferralSplitPaise({
      discountPaise: newDiscountPaise,
      rewardPaise: derivedRewardPaise,
      rewardPoolPaise: settings?.rewardPoolPaise ?? 10000,
      maxDiscountPaise: settings?.maxDiscountPaise ?? 10000,
      maxRewardPaise: settings?.maxRewardPaise ?? 10000,
    });
    if (!splitCheck.ok) {
      setCouponFeedback({ kind: "error", text: splitCheck.error });
      return;
    }

    setCreating(true);
    try {
      const res = await resilientFetch("/api/referrals/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 15_000,
        retry: false,
        body: JSON.stringify({
          code: normalized,
          discountPaise: splitCheck.discountPaise,
          rewardPaise: splitCheck.rewardPaise,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        coupon?: ReferralCouponRecord;
        error?: string;
      } | null;

      if (!res.ok) {
        setCouponFeedback({
          kind: "error",
          text:
            json?.error?.trim() ||
            `Unable to create referral coupon (HTTP ${res.status}).`,
        });
        return;
      }

      const createdCoupon = json?.coupon;
      if (
        !createdCoupon ||
        typeof createdCoupon.id !== "string" ||
        typeof createdCoupon.code !== "string"
      ) {
        const refreshed = await refreshSnapshotSilent();
        const matched = refreshed?.coupons.find((c) => c.code === normalized);
        if (!matched) {
          setCouponFeedback({
            kind: "error",
            text: "The server did not return the created coupon record. Please refresh and try again.",
          });
          return;
        }
        setNewCode("");
        setCouponFeedback({
          kind: "success",
          text: `Referral coupon ${matched.code} created and ready to share.`,
        });
        dispatchWalletUpdated();
        return;
      }

      updateCurrentUserSnapshot((prev) => {
        const remaining = prev.coupons.filter((c) => c.id !== createdCoupon.id);
        const nextCoupons = [createdCoupon, ...remaining];
        const activeCouponCount = nextCoupons.filter(
          (c) => c.isActive && !c.adminDisabled,
        ).length;
        return {
          ...prev,
          coupons: nextCoupons,
          eligibility: {
            ...prev.eligibility,
            activeCouponCount,
          },
        };
      });
      setNewCode("");
      setCouponFeedback({
        kind: "success",
        text: `Referral coupon ${createdCoupon.code} created and ready to share.`,
      });
      dispatchWalletUpdated();
      await refreshSnapshotSilent();
    } catch (err) {
      setCouponFeedback({
        kind: "error",
        text:
          err instanceof Error && err.message
            ? err.message
            : "Network error while creating referral coupon. Please try again.",
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleCouponActive(
    coupon: ReferralCouponRecord,
    nextActive: boolean,
  ) {
    setUpdatingCouponId(coupon.id);
    setCouponFeedback(null);
    try {
      const res = await fetch(`/api/referrals/coupons/${coupon.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: nextActive }),
      });
      const json = (await res.json().catch(() => null)) as {
        coupon?: ReferralCouponRecord;
        error?: string;
      } | null;
      if (!res.ok) {
        setCouponFeedback({
          kind: "error",
          text:
            json?.error?.trim() ||
            `Unable to update coupon state (HTTP ${res.status}).`,
        });
        return;
      }
      if (json?.coupon) {
        const updatedCoupon = json.coupon;
        updateCurrentUserSnapshot((prev) => {
          const nextCoupons = prev.coupons.map((c) =>
            c.id === updatedCoupon.id ? updatedCoupon : c,
          );
          return {
            ...prev,
            coupons: nextCoupons,
            eligibility: {
              ...prev.eligibility,
              activeCouponCount: nextCoupons.filter(
                (c) => c.isActive && !c.adminDisabled,
              ).length,
            },
          };
        });
      }
      setCouponFeedback({
        kind: "success",
        text: `Coupon ${coupon.code} ${nextActive ? "reactivated" : "paused"}.`,
      });
      setConfirmPauseCoupon(null);
      dispatchWalletUpdated();
      await refreshSnapshotSilent();
    } catch (err) {
      setCouponFeedback({
        kind: "error",
        text:
          err instanceof Error && err.message
            ? err.message
            : "Network error while updating coupon state.",
      });
    } finally {
      setUpdatingCouponId(null);
    }
  }

  async function handleSaveCouponSplit(coupon: ReferralCouponRecord) {
    if (!settings) return;
    const nextReward = Math.max(
      0,
      Math.min(poolPaise - editDiscountPaise, settings.maxRewardPaise),
    );
    const check = validateReferralSplitPaise({
      discountPaise: editDiscountPaise,
      rewardPaise: nextReward,
      rewardPoolPaise: settings.rewardPoolPaise,
      maxDiscountPaise: settings.maxDiscountPaise,
      maxRewardPaise: settings.maxRewardPaise,
    });
    if (!check.ok) {
      setCouponFeedback({ kind: "error", text: check.error });
      return;
    }

    setUpdatingCouponId(coupon.id);
    setCouponFeedback(null);
    try {
      const res = await fetch(`/api/referrals/coupons/${coupon.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          discountPaise: check.discountPaise,
          rewardPaise: check.rewardPaise,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        coupon?: ReferralCouponRecord;
        error?: string;
      } | null;
      if (!res.ok) {
        setCouponFeedback({
          kind: "error",
          text:
            json?.error?.trim() ||
            `Unable to update coupon split (HTTP ${res.status}).`,
        });
        return;
      }
      if (json?.coupon) {
        const updatedCoupon = json.coupon;
        updateCurrentUserSnapshot((prev) => ({
          ...prev,
          coupons: prev.coupons.map((c) =>
            c.id === updatedCoupon.id ? updatedCoupon : c,
          ),
        }));
      }
      setEditingCouponId(null);
      setCouponFeedback({
        kind: "success",
        text: `Updated reward split for ${coupon.code}.`,
      });
      dispatchWalletUpdated();
      await refreshSnapshotSilent();
    } catch (err) {
      setCouponFeedback({
        kind: "error",
        text:
          err instanceof Error && err.message
            ? err.message
            : "Network error while updating coupon split.",
      });
    } finally {
      setUpdatingCouponId(null);
    }
  }

  async function handleCopyFeaturedCode(coupon: ReferralCouponRecord) {
    const copied = await copyTextToClipboard(coupon.code);
    if (!copied) {
      setCopiedCodeId(null);
      return;
    }
    setCopiedCodeId(coupon.id);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedCodeId(null);
    }, 1800);
  }

  async function handleCopyShareText(coupon: ReferralCouponRecord) {
    const shareUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}/subscription?coupon=${coupon.code}`
        : `/subscription?coupon=${coupon.code}`;
    const text = `Use my referral code ${coupon.code} on Govt Mock Test to get ${formatPaise(coupon.discountPaise)} off your Premium plan: ${shareUrl}`;
    const copied = await copyTextToClipboard(text);
    if (!copied) {
      setCopiedId(null);
      return;
    }
    setCopiedId(coupon.id);
    window.setTimeout(() => setCopiedId(null), 1800);
  }

  async function handleSubmitWithdrawalRequest(requestedPaise: number) {
    if (!snapshot || withdrawalBusy) return;
    setWithdrawalFeedback(null);

    if (!snapshot.settings.withdrawalsEnabled || snapshot.settings.kycHoldActive) {
      setWithdrawalFeedback({
        kind: "error",
        text: snapshot.settings.kycHoldReason,
      });
      return;
    }

    const preview = calculateWithdrawalPreview({
      wallet: snapshot.wallet,
      policy: snapshot.settings,
      requestedAmountPaise: requestedPaise,
    });
    if (!preview.ok) {
      setWithdrawalFeedback({ kind: "error", text: preview.error });
      return;
    }

    setWithdrawalBusy(true);
    try {
      const res = await fetch("/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request_withdrawal",
          amountPaise: requestedPaise,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        setWithdrawalFeedback({
          kind: "error",
          text: json?.error ?? "Unable to prepare withdrawal request.",
        });
        return;
      }
      setWithdrawPreviewRupees("");
      setWithdrawalFeedback({
        kind: "success",
        text: `Withdrawal request for ${formatPaise(requestedPaise)} recorded and reserved from available balance.`,
      });
      dispatchWalletUpdated();
      await refreshSnapshotSilent();
    } catch {
      setWithdrawalFeedback({
        kind: "error",
        text: "Network error while preparing withdrawal request.",
      });
    } finally {
      setWithdrawalBusy(false);
    }
  }

  async function handleCancelWithdrawal(withdrawalId: string) {
    if (!snapshot || cancellingWithdrawalId) return;
    setWithdrawalFeedback(null);
    setCancellingWithdrawalId(withdrawalId);
    try {
      const res = await fetch("/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "cancel_withdrawal",
          withdrawalId,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        setWithdrawalFeedback({
          kind: "error",
          text: json?.error ?? "Unable to cancel withdrawal request.",
        });
        return;
      }
      setWithdrawalFeedback({
        kind: "success",
        text: "Withdrawal request cancelled and reserved balance released back to available balance.",
      });
      dispatchWalletUpdated();
      await refreshSnapshotSilent();
    } catch {
      setWithdrawalFeedback({
        kind: "error",
        text: "Network error while cancelling withdrawal request.",
      });
    } finally {
      setCancellingWithdrawalId(null);
    }
  }

  if (!authLoading && !user) {
    return (
      <MotionConfig reducedMotion="user">
        <main className={styles.page}>
          <header className={styles.header}>
            <div className={styles.headerLeft}>
              <div className={styles.titleRow}>
                <span className={styles.headerWalletBadge} aria-hidden="true">
                  <WalletEmblem className={styles.headerWalletIcon} />
                </span>
                <div>
                  <p className={styles.eyebrow}>Referrals &amp; Rewards</p>
                  <h1 className={styles.title}>Referral Wallet</h1>
                </div>
              </div>
              <p className={styles.subtitle}>
                Share your referral coupon with others and earn commission directly to your Available Balance on eligible verified purchases.
              </p>
            </div>
            <div className={styles.headerActions}>
              <div className={styles.headerNavGroup}>
                <Link className={styles.backLink} href="/">
                  ← Back to Home
                </Link>
              </div>
            </div>
          </header>

          <ReferralProgramShowcase mode="visitor" />
        </main>
      </MotionConfig>
    );
  }

  const ownedCoupons = snapshot
    ? snapshot.coupons.filter(
        (coupon) => !user?.id || coupon.ownerUserId === user.id,
      )
    : [];
  const featuredCoupon =
    !loading && !error && !snapshot?.schemaUnavailable && ownedCoupons.length > 0
      ? ownedCoupons.find((coupon) => coupon.isActive && !coupon.adminDisabled) ??
        ownedCoupons[0]
      : null;
  const activeCouponCount = ownedCoupons.filter(
    (coupon) => coupon.isActive && !coupon.adminDisabled,
  ).length;

  return (
    <MotionConfig reducedMotion="user">
      <main className={styles.page}>
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <div className={styles.titleRow}>
              <span className={styles.headerWalletBadge} aria-hidden="true">
                <WalletEmblem className={styles.headerWalletIcon} />
              </span>
              <div>
                <p className={styles.eyebrow}>Referrals &amp; Ledger</p>
                <h1 className={styles.title}>Referral Wallet</h1>
              </div>
            </div>
            <p className={styles.subtitle}>
              Eligible referral commissions are credited directly to your Available Balance after successful payment verification.
            </p>
          </div>

          <div className={styles.headerActions}>
            {featuredCoupon && (
              <section
                aria-label="Your referral code"
                className={`${styles.featuredCouponCard} ${
                  featuredCoupon.adminDisabled || !featuredCoupon.isActive
                    ? styles.featuredCouponCardInactive
                    : ""
                }`}
                data-testid="featured-referral-code-card"
              >
                <div className={styles.featuredCouponHeader}>
                  <span className={styles.featuredCouponLabel}>YOUR REFERRAL CODE</span>
                  {featuredCoupon.adminDisabled ? (
                    <span className={styles.badgeDisabled}>Disabled by Admin</span>
                  ) : featuredCoupon.isActive ? (
                    <span className={styles.badgeActive}>Active</span>
                  ) : (
                    <span className={styles.badgePaused}>Paused</span>
                  )}
                </div>

                <div className={styles.featuredCouponRow}>
                  <strong className={styles.featuredCouponCode}>
                    {featuredCoupon.code}
                  </strong>
                  <button
                    className={styles.copyCodeBtn}
                    onClick={() => void handleCopyFeaturedCode(featuredCoupon)}
                    type="button"
                  >
                    {copiedCodeId === featuredCoupon.id ? "Copied!" : "Copy Code"}
                  </button>
                </div>

                <p className={styles.featuredCouponHint}>
                  {featuredCoupon.adminDisabled
                    ? featuredCoupon.disabledReason ??
                      "Disabled by an administrator — unavailable at checkout."
                    : !featuredCoupon.isActive
                      ? "Paused — reactivate below before sharing."
                      : `Friends save ${formatPaise(featuredCoupon.discountPaise)} · You earn ${formatPaise(featuredCoupon.rewardPaise)}`}
                </p>
              </section>
            )}

            <div className={styles.headerNavGroup}>
              <button
                aria-label="Refresh wallet"
                className={styles.refreshBtn}
                disabled={loading || refreshing}
                onClick={() => void handleManualRefresh()}
                title="Refresh wallet balance"
                type="button"
              >
                <svg
                  aria-hidden="true"
                  className={`${styles.refreshIcon} ${refreshing ? styles.refreshIconSpin : ""}`}
                  fill="none"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                  <path d="M21 3v5h-5" />
                </svg>
                <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
              </button>

              <Link className={styles.backLink} href="/dashboard">
                ← Back to Dashboard
              </Link>
            </div>
          </div>
        </header>

        {loading && (
          <div aria-busy="true" aria-label="Loading referral wallet" className={styles.skeletonLayout}>
            <div className={styles.heroBalanceGrid}>
              <div className={styles.skeletonBalanceHero} />
              <div className={styles.skeletonBalanceHero} />
            </div>
            <div className={styles.kpiGrid}>
              <div className={styles.skeletonCard} />
              <div className={styles.skeletonCard} />
            </div>
            <div className={styles.twoCol}>
              <div className={styles.skeletonPanel} />
              <div className={styles.skeletonPanel} />
            </div>
          </div>
        )}

        {!loading && error && (
          <div className={styles.errorStateCard} role="alert">
            <div className={styles.errorStateContent}>
              <h2 className={styles.cardTitle}>
                {sessionExpired ? "Session expired" : "Unable to load wallet"}
              </h2>
              <p className={styles.cardDesc}>{error}</p>
            </div>
            <div className={styles.actionRow}>
              {sessionExpired ? (
                <Link className={styles.primaryBtn} href="/login">
                  Sign in again
                </Link>
              ) : (
                <button
                  className={styles.secondaryBtn}
                  onClick={() => void loadSnapshot()}
                  type="button"
                >
                  Retry
                </button>
              )}
            </div>
          </div>
        )}

        {!loading && !error && snapshot && (
          <>
            {snapshot.schemaUnavailable && (
              <div className={styles.bannerWarning}>
                Referral &amp; Wallet database setup is awaiting activation. Balances and coupon creation will become available automatically once database setup completes.
              </div>
            )}

            {snapshot.wallet.isFrozen && (
              <div className={styles.bannerError}>
                Your wallet is currently frozen by an administrator
                {snapshot.wallet.freezeReason
                  ? `: ${snapshot.wallet.freezeReason}`
                  : "."}
              </div>
            )}

            <div className={styles.bannerInfo}>
              <strong>Payouts Disabled:</strong> {snapshot.settings.kycHoldReason}
            </div>

            <motion.section
              aria-label="Wallet balances overview"
              className={styles.balanceOverview}
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24 }}
            >
              <div className={styles.heroBalanceGrid}>
                <article className={`${styles.heroBalanceCard} ${styles.heroIncomeCard}`}>
                  <div className={styles.heroBalanceHeader}>
                    <div className={styles.kpiTitleRow}>
                      <span className={styles.heroBalanceLabel}>Total Income</span>
                      <InfoTip
                        label="About Total Income"
                        text="Your complete lifetime referral commission earnings across verified purchases."
                      />
                    </div>
                    <span className={styles.badgeActive}>Lifetime Earnings</span>
                  </div>

                  <div className={styles.heroBalanceRow}>
                    <strong className={styles.heroBalanceValue}>
                      {formatPaise(snapshot.wallet.lifetimeEarnedPaise)}
                    </strong>
                  </div>

                  <p className={styles.heroBalanceHint}>
                    Complete lifetime referral commission earnings credited from verified referral purchases.
                  </p>
                </article>

                <article className={styles.heroBalanceCard}>
                  <div className={styles.heroBalanceHeader}>
                    <div className={styles.kpiTitleRow}>
                      <span className={styles.heroBalanceLabel}>Available Balance</span>
                      <InfoTip
                        label="About Available Balance"
                        text="Eligible referral commissions are credited directly here immediately after successful payment verification."
                      />
                    </div>
                    <span
                      className={
                        snapshot.wallet.isFrozen
                          ? styles.badgeDisabled
                          : snapshot.settings.withdrawalsEnabled && !snapshot.settings.kycHoldActive
                            ? styles.badgeActive
                            : styles.badgePending
                      }
                    >
                      {snapshot.wallet.isFrozen
                        ? "Wallet Frozen"
                        : snapshot.settings.withdrawalsEnabled && !snapshot.settings.kycHoldActive
                          ? "Eligible"
                          : "Payouts Held"}
                    </span>
                  </div>

                  <div className={styles.heroBalanceRow}>
                    <strong className={styles.heroBalanceValue}>
                      {formatPaise(snapshot.wallet.availableBalancePaise)}
                    </strong>
                  </div>

                  <p className={styles.heroBalanceHint}>
                    {snapshot.wallet.clawbackDeficitPaise > 0
                      ? `Eligible referral commissions are credited directly after successful payment verification. Open adjustment balance: ${formatPaise(snapshot.wallet.clawbackDeficitPaise)}.`
                      : "Eligible referral commissions are credited directly after successful payment verification."}
                  </p>
                </article>
              </div>

              <div className={styles.kpiGrid}>
                <article className={styles.kpiCard}>
                  <div className={styles.kpiTitleRow}>
                    <span className={styles.kpiLabel}>Reserved for Withdrawal</span>
                    <InfoTip
                      label="About Reserved for Withdrawal"
                      text="Amount already reserved for an open withdrawal request."
                    />
                  </div>
                  <strong className={styles.kpiValue}>
                    {formatPaise(snapshot.wallet.reservedBalancePaise)}
                  </strong>
                  <span className={styles.kpiHint}>
                    Amount already reserved for a withdrawal request.
                  </span>
                </article>

                <article className={styles.kpiCard}>
                  <div className={styles.kpiTitleRow}>
                    <span className={styles.kpiLabel}>Withdrawn Amount</span>
                    <InfoTip
                      label="About Withdrawn Amount"
                      text="Amount recorded as settled in your wallet history."
                    />
                  </div>
                  <strong className={styles.kpiValue}>
                    {formatPaise(snapshot.wallet.withdrawnTotalPaise)}
                  </strong>
                  <span className={styles.kpiHint}>
                    Amount recorded as settled in wallet history.
                  </span>
                </article>
              </div>
            </motion.section>

            {!snapshot.schemaUnavailable && !snapshot.eligibility.isEligible && (
              <ReferralProgramShowcase
                eligibilityReason={snapshot.eligibility.reason}
                mode="free_user"
                referralsEnabled={snapshot.settings.referralsEnabled}
              />
            )}

            <motion.div
              className={styles.twoCol}
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.04 }}
            >
              <section className={styles.card}>
                <div className={styles.cardHeader}>
                  <div>
                    <h2 className={styles.cardTitle}>Referral Coupon Management</h2>
                    <p className={styles.cardDesc}>
                      Configure how the {formatPaise(poolPaise)} reward pool splits between your friend&apos;s discount and your wallet reward.
                    </p>
                  </div>
                </div>

                {couponFeedback && (
                  <div
                    className={
                      couponFeedback.kind === "success"
                        ? styles.bannerSuccess
                        : styles.bannerError
                    }
                    role={couponFeedback.kind === "error" ? "alert" : "status"}
                    aria-live="polite"
                  >
                    {couponFeedback.text}
                  </div>
                )}

                {snapshot.schemaUnavailable && (
                  <div className={styles.bannerWarning} role="status">
                    Coupon creation is unavailable while referral database setup is pending activation on this environment.
                  </div>
                )}

                {!snapshot.eligibility.isEligible && (
                  <div className={styles.eligibilityPrompt}>
                    <strong>
                      {snapshot.schemaUnavailable
                        ? "Referral Database Setup Pending"
                        : !snapshot.settings.referralsEnabled
                          ? "Referral Program Paused"
                          : "₹349 Pro Plan Required"}
                    </strong>
                    <p className={styles.cardDesc}>
                      {snapshot.eligibility.reason ??
                        "Referral coupon creation is available only to students with an active, successfully purchased ₹349 Premium Plan."}
                    </p>
                  </div>
                )}

                {!snapshot.schemaUnavailable &&
                  snapshot.eligibility.isEligible &&
                  ownedCoupons.filter((c) => !c.adminDisabled).length === 0 && (
                    <form className={styles.formGrid} onSubmit={handleCreateCoupon}>
                      <label className={styles.field}>
                        <span className={styles.label}>Custom Coupon Code (4–20 alphanumeric)</span>
                        <input
                          className={styles.input}
                          disabled={
                            creating ||
                            snapshot.schemaUnavailable ||
                            !snapshot.settings.referralsEnabled
                          }
                          maxLength={20}
                          onChange={(e) => setNewCode(normalizeCouponCode(e.target.value))}
                          placeholder="e.g. STUDY50"
                          required
                          value={newCode}
                        />
                      </label>

                      <label className={styles.field}>
                        <span className={styles.label}>
                          Discount vs. Reward Split (Total Pool: {formatPaise(poolPaise)})
                        </span>
                        <input
                          aria-label="Friend discount slider"
                          className={styles.slider}
                          disabled={creating || snapshot.schemaUnavailable}
                          max={maxDiscountAllowed}
                          min={0}
                          onChange={(e) => setNewDiscountPaise(Number(e.target.value))}
                          step={100}
                          type="range"
                          value={newDiscountPaise}
                        />
                      </label>

                      <div className={styles.previewBox}>
                        <span>
                          Friend discount: <strong>{formatPaise(newDiscountPaise)}</strong>
                        </span>
                        <span>
                          Your reward: <strong>{formatPaise(derivedRewardPaise)}</strong>
                        </span>
                      </div>

                      <div>
                        <button
                          className={styles.primaryBtn}
                          disabled={
                            creating ||
                            snapshot.schemaUnavailable ||
                            !snapshot.settings.referralsEnabled ||
                            poolPaise <= 0
                          }
                          type="submit"
                        >
                          {creating ? "Creating..." : "Create Referral Coupon"}
                        </button>
                      </div>
                    </form>
                  )}

                {ownedCoupons.length === 0 ? (
                  <div className={styles.emptyCard}>
                    <h3 className={styles.emptyTitle}>No referral coupons created yet</h3>
                    <p className={styles.emptyText}>
                      Create your custom coupon above to share savings with friends and earn commission rewards.
                    </p>
                  </div>
                ) : (
                  ownedCoupons.map((coupon) => {
                    const isEditing = editingCouponId === coupon.id;
                    const busy = updatingCouponId === coupon.id;
                    const editReward = Math.max(
                      0,
                      Math.min(poolPaise - editDiscountPaise, settings?.maxRewardPaise ?? poolPaise),
                    );

                    return (
                      <article className={styles.couponCard} key={coupon.id}>
                        <div className={styles.couponTop}>
                          <span className={styles.codePill}>{coupon.code}</span>
                          {coupon.adminDisabled ? (
                            <span className={styles.badgeDisabled}>Disabled by Admin</span>
                          ) : coupon.isActive ? (
                            <span className={styles.badgeActive}>Active</span>
                          ) : (
                            <span className={styles.badgePaused}>Paused</span>
                          )}
                        </div>

                        <div className={styles.previewBox}>
                          <span>
                            Friend discount: <strong>{formatPaise(coupon.discountPaise)}</strong>
                          </span>
                          <span>
                            Your reward: <strong>{formatPaise(coupon.rewardPaise)}</strong>
                          </span>
                          <span>
                            Redemptions: <strong>{coupon.redemptionsCount}</strong>
                          </span>
                        </div>

                        {coupon.adminDisabled && coupon.disabledReason && (
                          <p className={styles.emptyText}>
                            Admin note: {coupon.disabledReason}
                          </p>
                        )}

                        {isEditing && !coupon.adminDisabled && (
                          <div className={styles.formGrid}>
                            <label className={styles.field}>
                              <span className={styles.label}>
                                Adjust Split (Pool: {formatPaise(poolPaise)})
                              </span>
                              <input
                                className={styles.slider}
                                max={maxDiscountAllowed}
                                min={0}
                                onChange={(e) => setEditDiscountPaise(Number(e.target.value))}
                                step={100}
                                type="range"
                                value={editDiscountPaise}
                              />
                            </label>
                            <div className={styles.previewBox}>
                              <span>
                                New friend discount: <strong>{formatPaise(editDiscountPaise)}</strong>
                              </span>
                              <span>
                                New your reward: <strong>{formatPaise(editReward)}</strong>
                              </span>
                            </div>
                            <div className={styles.actionRow}>
                              <button
                                className={styles.primaryBtn}
                                disabled={busy}
                                onClick={() => void handleSaveCouponSplit(coupon)}
                                type="button"
                              >
                                {busy ? "Saving..." : "Save Split"}
                              </button>
                              <button
                                className={styles.secondaryBtn}
                                disabled={busy}
                                onClick={() => setEditingCouponId(null)}
                                type="button"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}

                        {!isEditing && (
                          <div className={styles.actionRow}>
                            <button
                              className={styles.secondaryBtn}
                              disabled={coupon.adminDisabled || !coupon.isActive}
                              onClick={() => void handleCopyShareText(coupon)}
                              type="button"
                            >
                              {copiedId === coupon.id ? "Share link copied!" : "Copy Share Link"}
                            </button>

                            {!coupon.adminDisabled && (
                              <>
                                <button
                                  className={styles.secondaryBtn}
                                  disabled={busy || !snapshot.eligibility.isEligible}
                                  onClick={() => {
                                    setEditDiscountPaise(coupon.discountPaise);
                                    setEditingCouponId(coupon.id);
                                  }}
                                  type="button"
                                >
                                  Adjust Split
                                </button>

                                {coupon.isActive ? (
                                  <button
                                    className={styles.dangerBtn}
                                    disabled={busy || !snapshot.eligibility.isEligible}
                                    onClick={() => setConfirmPauseCoupon(coupon)}
                                    type="button"
                                  >
                                    Pause Coupon
                                  </button>
                                ) : (
                                  <button
                                    className={styles.primaryBtn}
                                    disabled={busy || !snapshot.eligibility.isEligible}
                                    onClick={() => void handleToggleCouponActive(coupon, true)}
                                    type="button"
                                  >
                                    {busy ? "Updating..." : "Reactivate Coupon"}
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </section>

              <section className={styles.card}>
                <div className={styles.cardHeader}>
                  <div>
                    <h2 className={styles.cardTitle}>Referral Statistics</h2>
                    <p className={styles.cardDesc}>
                      Counts update automatically when referred subscription payments are verified.
                    </p>
                  </div>
                </div>

                <div className={styles.miniStats}>
                  <div className={styles.miniBox}>
                    <span className={styles.kpiLabel}>Total Referrals</span>
                    <strong className={styles.miniValue}>
                      {snapshot.stats.totalReferrals}
                    </strong>
                  </div>
                  <div className={styles.miniBox}>
                    <span className={styles.kpiLabel}>Successful</span>
                    <strong className={styles.miniValue}>
                      {snapshot.stats.successfulReferrals}
                    </strong>
                  </div>
                  <div className={styles.miniBox}>
                    <span className={styles.kpiLabel}>In Checkout</span>
                    <strong className={styles.miniValue}>
                      {snapshot.stats.pendingReferrals}
                    </strong>
                  </div>
                  <div className={styles.miniBox}>
                    <span className={styles.kpiLabel}>Active Coupons</span>
                    <strong className={styles.miniValue}>
                      {activeCouponCount}
                    </strong>
                  </div>
                </div>

                <div className={styles.emptyCard}>
                  <h3 className={styles.emptyTitle}>Direct Commission Settlement</h3>
                  <p className={styles.emptyText}>
                    Every eligible referral purchase credits directly to your Available Balance as soon as payment is verified. Unpaid checkouts do not generate commissions.
                  </p>
                </div>
              </section>
            </motion.div>

            <motion.section
              className={styles.card}
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.08 }}
            >
              <button
                aria-controls="referral-history-panel"
                aria-expanded={referralHistoryOpen}
                className={styles.accordionTrigger}
                onClick={() => setReferralHistoryOpen((prev) => !prev)}
                type="button"
              >
                <div>
                  <h2 className={styles.cardTitle}>Referral History</h2>
                  <p className={styles.cardDesc}>
                    Click to inspect coupon redemptions, referred purchases, buyer savings, and commission statuses.
                  </p>
                </div>
                <div className={styles.accordionMeta}>
                  <span className={styles.countPill}>
                    {snapshot.referrals.length}{" "}
                    {snapshot.referrals.length === 1 ? "referral" : "referrals"}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`${styles.chevron} ${referralHistoryOpen ? styles.chevronOpen : ""}`}
                  >
                    ▾
                  </span>
                </div>
              </button>

              {referralHistoryOpen && (
                <div className={styles.accordionBody} id="referral-history-panel">
                  {snapshot.referrals.length === 0 ? (
                    <div className={styles.emptyCard}>
                      <h3 className={styles.emptyTitle}>No referral activity recorded yet</h3>
                      <p className={styles.emptyText}>
                        Once a friend applies your active referral coupon during an eligible Premium purchase or renewal, the coupon code, buyer savings, purchase status, commission status, and verification dates will appear here.
                      </p>
                    </div>
                  ) : (
                    (() => {
                      const referralCounts = {
                        all: snapshot.referrals.length,
                        pending: 0,
                        available: 0,
                        reversed: 0,
                        admin_review: 0,
                      };
                      for (const r of snapshot.referrals) {
                        referralCounts[getReferralPresentation(r).filterBucket] += 1;
                      }
                      const sequenceByAttrId = new Map<
                        string,
                        { index: number; total: number }
                      >();
                      const byBuyer = new Map<string, StudentReferralHistoryItem[]>();
                      const chronological = [...snapshot.referrals].sort(
                        (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
                      );
                      for (const item of chronological) {
                        if (item.status === "released") continue;
                        const bucket = byBuyer.get(item.referredLabel) ?? [];
                        bucket.push(item);
                        byBuyer.set(item.referredLabel, bucket);
                      }
                      for (const list of byBuyer.values()) {
                        list.forEach((item, idx) => {
                          sequenceByAttrId.set(item.attributionId, {
                            index: idx + 1,
                            total: list.length,
                          });
                        });
                      }
                      const filteredReferrals =
                        referralStatusFilter === "all"
                          ? snapshot.referrals
                          : snapshot.referrals.filter(
                              (r) =>
                                getReferralPresentation(r).filterBucket ===
                                referralStatusFilter,
                            );

                      return (
                        <>
                          <div
                            aria-label="Filter referral history by commission status"
                            className={styles.filterBar}
                            role="group"
                          >
                            {(
                              [
                                ["all", "All"],
                                ["available", "Available"],
                                ["pending", "In Checkout"],
                                ["reversed", "Reversed"],
                                ["admin_review", "Under Review"],
                              ] as const
                            ).map(([key, label]) => (
                              <button
                                aria-pressed={referralStatusFilter === key}
                                className={`${styles.filterBtn} ${
                                  referralStatusFilter === key
                                    ? styles.filterBtnActive
                                    : ""
                                }`}
                                key={key}
                                onClick={() => setReferralStatusFilter(key)}
                                type="button"
                              >
                                {label} ({referralCounts[key]})
                              </button>
                            ))}
                          </div>

                          {filteredReferrals.length === 0 ? (
                            <div className={styles.emptyCard}>
                              <p className={styles.emptyText}>
                                No referrals match the selected status filter.
                              </p>
                              <div>
                                <button
                                  className={styles.secondaryBtn}
                                  onClick={() => setReferralStatusFilter("all")}
                                  type="button"
                                >
                                  Show all referrals
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className={styles.tableWrap}>
                              <table className={styles.table}>
                                <thead>
                                  <tr>
                                    <th>Referred Purchase</th>
                                    <th>Coupon</th>
                                    <th>Buyer Discount</th>
                                    <th>Your Commission</th>
                                    <th>Commission Status</th>
                                    <th>Date</th>
                                    <th>Details</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {filteredReferrals.map((ref) => {
                                    const meta = getReferralPresentation(ref);
                                    const isRowExpanded =
                                      expandedReferralId === ref.attributionId;
                                    const badgeClass =
                                      meta.isAdminReview || meta.isReversed
                                        ? styles.badgeDisabled
                                        : meta.isPendingHold ||
                                            meta.isAwaitingPayment
                                          ? styles.badgePending
                                          : meta.isAvailable
                                            ? styles.badgeActive
                                            : styles.badgePaused;

                                    return (
                                      <FragmentRow
                                        key={ref.attributionId}
                                        badgeClass={badgeClass}
                                        isRowExpanded={isRowExpanded}
                                        meta={meta}
                                        purchaseOrderSequence={
                                          sequenceByAttrId.get(ref.attributionId) ?? null
                                        }
                                        onToggle={() =>
                                          setExpandedReferralId((prev) =>
                                            prev === ref.attributionId
                                              ? null
                                              : ref.attributionId,
                                          )
                                        }
                                        referral={ref}
                                      />
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </>
                      );
                    })()
                  )}
                </div>
              )}
            </motion.section>

            <motion.section
              className={styles.card}
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.12 }}
            >
              <button
                aria-controls="wallet-transactions-panel"
                aria-expanded={txHistoryOpen}
                className={styles.accordionTrigger}
                onClick={() => setTxHistoryOpen((prev) => !prev)}
                type="button"
              >
                <div>
                  <h2 className={styles.cardTitle}>Wallet Transaction History</h2>
                  <p className={styles.cardDesc}>
                    Chronological record of referral commissions, eligibility releases, and withdrawal entries.
                  </p>
                </div>
                <div className={styles.accordionMeta}>
                  <span className={styles.countPill}>
                    {snapshot.transactions.length}{" "}
                    {snapshot.transactions.length === 1 ? "entry" : "entries"}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`${styles.chevron} ${txHistoryOpen ? styles.chevronOpen : ""}`}
                  >
                    ▾
                  </span>
                </div>
              </button>

              {txHistoryOpen && (
                <div className={styles.accordionBody} id="wallet-transactions-panel">
                  {snapshot.transactions.length === 0 ? (
                    <div className={styles.emptyCard}>
                      <div className={styles.emptyIconWrap} aria-hidden="true">
                        <WalletEmblem className={styles.emptyWalletIcon} />
                      </div>
                      <h3 className={styles.emptyTitle}>No wallet transactions yet</h3>
                      <p className={styles.emptyText}>
                        Verified referral commissions, commission releases, and withdrawal entries will appear here automatically in chronological order.
                      </p>
                    </div>
                  ) : (
                    (() => {
                      const txCounts = {
                        all: snapshot.transactions.length,
                        credits: 0,
                        debits: 0,
                        reversals: 0,
                      };
                      for (const t of snapshot.transactions) {
                        const p = getTransactionPresentation(t);
                        if (p.isCredit) txCounts.credits += 1;
                        if (p.isDebit) txCounts.debits += 1;
                        if (p.isReversal) txCounts.reversals += 1;
                      }
                      const filteredTransactions = snapshot.transactions.filter(
                        (t) => {
                          if (txFilter === "all") return true;
                          const p = getTransactionPresentation(t);
                          if (txFilter === "credits") return p.isCredit;
                          if (txFilter === "debits") return p.isDebit;
                          return p.isReversal;
                        },
                      );

                      return (
                        <>
                          <div
                            aria-label="Filter wallet ledger transactions"
                            className={styles.filterBar}
                            role="group"
                          >
                            {(
                              [
                                ["all", "All"],
                                ["credits", "Credits"],
                                ["debits", "Debits"],
                                ["reversals", "Reversals"],
                              ] as const
                            ).map(([key, label]) => (
                              <button
                                aria-pressed={txFilter === key}
                                className={`${styles.filterBtn} ${
                                  txFilter === key ? styles.filterBtnActive : ""
                                }`}
                                key={key}
                                onClick={() => setTxFilter(key)}
                                type="button"
                              >
                                {label} ({txCounts[key]})
                              </button>
                            ))}
                          </div>

                          {filteredTransactions.length === 0 ? (
                            <div className={styles.emptyCard}>
                              <p className={styles.emptyText}>
                                No transactions match the &ldquo;{txFilter}&rdquo; filter.
                              </p>
                              <div>
                                <button
                                  className={styles.secondaryBtn}
                                  onClick={() => setTxFilter("all")}
                                  type="button"
                                >
                                  Reset filter
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className={styles.tableWrap}>
                              <table className={styles.table}>
                                <thead>
                                  <tr>
                                    <th>Transaction</th>
                                    <th>Amount</th>
                                    <th>Status</th>
                                    <th>Balance</th>
                                    <th>Date &amp; Time</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {filteredTransactions.map((tx) => {
                                    const pres = getTransactionPresentation(tx);
                                    const isProcessingCredit =
                                      tx.entryType === "reward_credit" &&
                                      tx.amountPaise === 0;
                                    const displayStateLabel = isProcessingCredit
                                      ? "Processing"
                                      : tx.stateLabel;
                                    const stateBadgeClass =
                                      tx.isAdminReview ||
                                      tx.stateLabel === "Admin Review" ||
                                      tx.stateLabel === "Reward Reversed" ||
                                      tx.entryType === "reward_reversal"
                                        ? styles.badgeDisabled
                                        : tx.stateLabel === "Reward Available" ||
                                            isProcessingCredit ||
                                            tx.entryType === "withdrawal_paid"
                                          ? styles.badgeActive
                                          : styles.badgePaused;

                                    const amountToneClass =
                                      pres.isDebit || pres.isReversal
                                        ? styles.txAmountDebit
                                        : styles.txAmountCredit;

                                    return (
                                      <tr key={tx.id}>
                                        <td data-label="Transaction">
                                          <div className={styles.txLead}>
                                            <TxIcon kind={pres.iconKind} />
                                            <div>
                                              <strong>{pres.typeLabel}</strong>
                                              <span className={styles.txSubText}>
                                                {pres.subLabel}
                                              </span>
                                            </div>
                                          </div>
                                        </td>
                                        <td data-label="Amount">
                                          <strong className={amountToneClass}>
                                            {pres.amountDisplay}
                                          </strong>
                                          <span className={styles.txSubText}>
                                            {pres.adjustmentNote}
                                          </span>
                                        </td>
                                        <td data-label="Status">
                                          <span className={stateBadgeClass}>
                                            {displayStateLabel}
                                          </span>
                                        </td>
                                        <td data-label="Balance">
                                          {tx.hasAccurateRunningBalance === false ? (
                                            <span className={styles.txSubText}>—</span>
                                          ) : (
                                            <>
                                              <span className={styles.txBalanceMain}>
                                                Avail: {formatPaise(tx.balanceAfterPaise)}
                                              </span>
                                              {(tx.reservedBalanceAfterPaise > 0 ||
                                                tx.deficitAfterPaise > 0) && (
                                                <span className={styles.txSubText}>
                                                  {[
                                                    tx.reservedBalanceAfterPaise > 0
                                                      ? `Reserved: ${formatPaise(tx.reservedBalanceAfterPaise)}`
                                                      : null,
                                                    tx.deficitAfterPaise > 0
                                                      ? `Adjustment: ${formatPaise(tx.deficitAfterPaise)}`
                                                      : null,
                                                  ]
                                                    .filter(Boolean)
                                                    .join(" · ")}
                                                </span>
                                              )}
                                            </>
                                          )}
                                        </td>
                                        <td data-label="Date & Time">{formatDate(tx.createdAt)}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </>
                      );
                    })()
                  )}
                </div>
              )}
            </motion.section>

            <motion.section
              className={styles.card}
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.16 }}
            >
              <div className={styles.cardHeader}>
                <div>
                  <h2 className={styles.cardTitle}>Withdrawals &amp; Accounting Preview</h2>
                  <p className={styles.cardDesc}>
                    Minimum withdrawal: {formatPaise(snapshot.settings.minWithdrawalPaise)}. Authoritative balance accounting with server-enforced compliance locks.
                  </p>
                </div>
                {(!snapshot.settings.withdrawalsEnabled ||
                  snapshot.settings.kycHoldActive) && (
                  <button className={styles.secondaryBtn} disabled type="button">
                    Payouts Disabled (Compliance Hold)
                  </button>
                )}
              </div>

              {(!snapshot.settings.withdrawalsEnabled ||
                snapshot.settings.kycHoldActive) && (
                <div className={styles.complianceLockBox} role="status">
                  <h3 className={styles.complianceLockTitle}>
                    Withdrawals Temporarily Unavailable (Payout Compliance Lock)
                  </h3>
                  <span>{snapshot.settings.kycHoldReason}</span>
                </div>
              )}

              <div className={styles.accountingBar} aria-label="Authoritative balance summary">
                <div className={styles.accountingMetric}>
                  <span className={styles.accountingLabel}>Total Income</span>
                  <strong className={styles.accountingValue}>
                    {formatPaise(snapshot.wallet.lifetimeEarnedPaise)}
                  </strong>
                </div>
                <div className={styles.accountingMetric}>
                  <span className={styles.accountingLabel}>Available</span>
                  <strong className={styles.accountingValue}>
                    {formatPaise(snapshot.wallet.availableBalancePaise)}
                  </strong>
                </div>
                <div className={styles.accountingMetric}>
                  <span className={styles.accountingLabel}>Reserved</span>
                  <strong className={styles.accountingValue}>
                    {formatPaise(snapshot.wallet.reservedBalancePaise)}
                  </strong>
                </div>
                <div className={styles.accountingMetric}>
                  <span className={styles.accountingLabel}>Withdrawn</span>
                  <strong className={styles.accountingValue}>
                    {formatPaise(snapshot.wallet.withdrawnTotalPaise)}
                  </strong>
                </div>
              </div>

              {withdrawalFeedback && (
                <div
                  aria-live="polite"
                  className={
                    withdrawalFeedback.kind === "success"
                      ? styles.bannerSuccess
                      : styles.bannerError
                  }
                  role={withdrawalFeedback.kind === "error" ? "alert" : "status"}
                >
                  {withdrawalFeedback.text}
                </div>
              )}

              {(() => {
                const complianceLocked =
                  !snapshot.settings.withdrawalsEnabled ||
                  snapshot.settings.kycHoldActive;
                const parsedRupees = withdrawPreviewRupees.trim()
                  ? Number(withdrawPreviewRupees)
                  : NaN;
                const requestedPaise =
                  Number.isFinite(parsedRupees) && parsedRupees > 0
                    ? rupeesToPaise(parsedRupees)
                    : 0;
                const preview =
                  requestedPaise > 0
                    ? calculateWithdrawalPreview({
                        wallet: snapshot.wallet,
                        policy: snapshot.settings,
                        requestedAmountPaise: requestedPaise,
                      })
                    : null;
                const hasWithdrawalActivity =
                  snapshot.withdrawals.length > 0 ||
                  snapshot.wallet.reservedBalancePaise > 0 ||
                  snapshot.wallet.withdrawnTotalPaise > 0;

                return (
                  <div className={styles.formGrid}>
                    <div className={styles.splitRow}>
                      <label className={styles.field}>
                        <span className={styles.label}>
                          Prepare Amount Check (Min {formatPaise(snapshot.settings.minWithdrawalPaise)})
                        </span>
                        <input
                          aria-label="Withdrawal preparation amount in rupees"
                          className={styles.input}
                          min={1}
                          onChange={(e) => setWithdrawPreviewRupees(e.target.value)}
                          placeholder={`e.g. ${Math.max(1, Math.trunc(snapshot.settings.minWithdrawalPaise / 100))}`}
                          step="1"
                          type="number"
                          value={withdrawPreviewRupees}
                        />
                      </label>
                      <div className={styles.field}>
                        <span className={styles.label}>Submission Status</span>
                        {complianceLocked ? (
                          <button
                            className={styles.secondaryBtn}
                            disabled
                            title={snapshot.settings.kycHoldReason}
                            type="button"
                          >
                            Request Submission Locked (Compliance Hold)
                          </button>
                        ) : (
                          <button
                            className={styles.primaryBtn}
                            disabled={
                              withdrawalBusy || !preview || !preview.ok
                            }
                            onClick={() =>
                              void handleSubmitWithdrawalRequest(requestedPaise)
                            }
                            type="button"
                          >
                            {withdrawalBusy
                              ? "Reserving..."
                              : "Submit Withdrawal Request"}
                          </button>
                        )}
                      </div>
                    </div>

                    {(preview?.ok || hasWithdrawalActivity) && (
                      <div className={styles.accountingFlowCard}>
                        <div className={styles.accountingFlowTitle}>
                          {preview?.ok
                            ? "Live Reservation Preview"
                            : "Live Withdrawal Accounting"}
                        </div>
                        <div className={styles.previewBox}>
                          {preview?.ok ? (
                            <>
                              <span>
                                Current available:{" "}
                                <strong>
                                  {formatPaise(snapshot.wallet.availableBalancePaise)}
                                </strong>
                              </span>
                              <span>
                                Reserved on request:{" "}
                                <strong>{formatPaise(preview.requestedAmountPaise)}</strong>
                              </span>
                              <span>
                                Remaining available:{" "}
                                <strong>
                                  {formatPaise(preview.remainingWithdrawablePaise)}
                                </strong>
                              </span>
                              <span>
                                Reserved total after request:{" "}
                                <strong>
                                  {formatPaise(preview.reservedAfterRequestPaise)}
                                </strong>
                              </span>
                              <span>
                                Withdrawn after settlement:{" "}
                                <strong>
                                  {formatPaise(preview.afterSettlementWithdrawnPaise)}
                                </strong>
                              </span>
                            </>
                          ) : (
                            <>
                              <span>
                                Available:{" "}
                                <strong>
                                  {formatPaise(snapshot.wallet.availableBalancePaise)}
                                </strong>
                              </span>
                              <span>
                                Reserved:{" "}
                                <strong>
                                  {formatPaise(snapshot.wallet.reservedBalancePaise)}
                                </strong>
                              </span>
                              <span>
                                Settled Withdrawn:{" "}
                                <strong>
                                  {formatPaise(snapshot.wallet.withdrawnTotalPaise)}
                                </strong>
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    )}

                    {preview && !preview.ok && (
                      <div className={styles.bannerWarning} role="status">
                        {preview.error}
                      </div>
                    )}
                  </div>
                );
              })()}

              {snapshot.withdrawals.length > 0 && (
                <div>
                  <h3 className={styles.label} style={{ marginBottom: 10 }}>
                    Withdrawal History
                  </h3>
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Amount</th>
                          <th>Status</th>
                          <th>Payment Ref</th>
                          <th>Review Notes</th>
                          <th>Requested</th>
                          <th>Updated</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {snapshot.withdrawals.map((w) => {
                          const statusMeta = getWithdrawalStatusMeta(w.status);
                          const badgeClass =
                            statusMeta.tone === "active"
                              ? styles.badgeActive
                              : statusMeta.tone === "pending"
                                ? styles.badgePending
                                : statusMeta.tone === "disabled"
                                  ? styles.badgeDisabled
                                  : styles.badgePaused;
                          const canStudentCancel =
                            snapshot.settings.withdrawalsEnabled &&
                            !snapshot.settings.kycHoldActive &&
                            (w.status === "requested" ||
                              w.status === "under_review" ||
                              w.status === "approved" ||
                              w.status === "hold_kyc_pending");

                          return (
                            <tr key={w.id}>
                              <td data-label="Amount">
                                <strong>{formatPaise(w.amountPaise)}</strong>
                              </td>
                              <td data-label="Status">
                                <span className={badgeClass}>{statusMeta.label}</span>
                              </td>
                              <td data-label="Payment Ref">{w.paymentReference ?? "—"}</td>
                              <td data-label="Review Notes">
                                {w.adminNotes ?? w.holdReason ?? "Compliance hold"}
                              </td>
                              <td data-label="Requested">{formatDate(w.requestedAt)}</td>
                              <td data-label="Updated">
                                {formatDate(w.settledAt ?? w.cancelledAt ?? w.reviewedAt)}
                              </td>
                              <td data-label="Action">
                                {canStudentCancel ? (
                                  <button
                                    className={styles.dangerBtn}
                                    disabled={cancellingWithdrawalId === w.id}
                                    onClick={() => void handleCancelWithdrawal(w.id)}
                                    type="button"
                                  >
                                    {cancellingWithdrawalId === w.id
                                      ? "Cancelling..."
                                      : "Cancel Request"}
                                  </button>
                                ) : (
                                  <span className={styles.txSubText}>
                                    {w.status === "paid" ||
                                    w.status === "rejected" ||
                                    w.status === "cancelled"
                                      ? "Finalized"
                                      : "Locked"}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </motion.section>
          </>
        )}

        <AnimatePresence initial={false}>
          {confirmPauseCoupon && (
            <motion.div
              className={styles.confirmOverlay}
              role="dialog"
              aria-modal="true"
              aria-labelledby="pause-coupon-dialog-title"
              onClick={(event) => {
                if (
                  event.target === event.currentTarget &&
                  updatingCouponId !== confirmPauseCoupon.id
                ) {
                  setConfirmPauseCoupon(null);
                }
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Escape" &&
                  updatingCouponId !== confirmPauseCoupon.id
                ) {
                  setConfirmPauseCoupon(null);
                }
              }}
              {...modalBackdropMotionProps}
            >
              <motion.div className={styles.confirmBox} {...modalPanelMotionProps}>
                <h2 className={styles.cardTitle} id="pause-coupon-dialog-title">
                  Pause coupon {confirmPauseCoupon.code}?
                </h2>
                <p className={styles.cardDesc}>
                  Friends will not be able to apply {confirmPauseCoupon.code} at checkout while paused. Existing completed referral rewards are unaffected.
                </p>
                <div className={styles.actionRow}>
                  <button
                    className={styles.secondaryBtn}
                    disabled={updatingCouponId === confirmPauseCoupon.id}
                    onClick={() => setConfirmPauseCoupon(null)}
                    type="button"
                  >
                    Cancel
                  </button>
                  <button
                    className={styles.dangerBtn}
                    disabled={updatingCouponId === confirmPauseCoupon.id}
                    onClick={() =>
                      void handleToggleCouponActive(confirmPauseCoupon, false)
                    }
                    type="button"
                  >
                    {updatingCouponId === confirmPauseCoupon.id
                      ? "Pausing..."
                      : "Pause Coupon"}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </MotionConfig>
  );
}
