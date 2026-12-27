"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { cardInteractionSpring } from "@/lib/spatial-motion";
import {
  AdminBadge,
  AdminButton,
  AdminCard,
  AdminDialog,
  AdminEmptyState,
  AdminErrorState,
  AdminInput,
  AdminLoadingState,
  AdminNotice,
  AdminPageHeader,
  AdminStatCard,
  AdminTable,
  type AdminTableColumn,
} from "@/components/admin/AdminUI";
import styles from "@/components/admin/AdminReferrals.module.css";
import type {
  AdminCustomerPaymentRow,
  AdminReferralAuditRow,
  AdminReferralCouponRow,
  AdminReferralsDashboardData,
  AdminReferralTransactionRow,
  AdminWalletAccountRow,
  AdminWalletLedgerRow,
  AdminWithdrawalRow,
} from "@/lib/referrals/admin-service";
import { formatPaise, rupeesToPaise } from "@/lib/referrals/pricing";

type AdminReferralResponse = AdminReferralsDashboardData & {
  permissions: {
    canManageReferrals: boolean;
    canManageSettings: boolean;
    canManagePayments?: boolean;
  };
};

type ActiveTab =
  | "overview"
  | "customerPayments"
  | "coupons"
  | "commissions"
  | "withdrawals"
  | "settlement"
  | "history"
  | "reports"
  | "settings"
  | "audit";

type ConfirmModalState =
  | {
      kind: "coupon";
      coupon: AdminReferralCouponRow;
      disable: boolean;
    }
  | {
      kind: "wallet";
      wallet: AdminWalletAccountRow;
      freeze: boolean;
    }
  | {
      kind: "withdrawal";
      withdrawal: AdminWithdrawalRow;
      targetStatus: "under_review" | "approved" | "rejected";
    }
  | {
      kind: "settle";
      withdrawal: AdminWithdrawalRow;
    }
  | {
      kind: "rewardHold";
      nextRewardHoldDays: number | null;
      currentRewardHoldDays: number | null;
    }
  | null;

function formatDateTime(iso: string | null) {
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

function formatWithdrawalStatusLabel(status: string): string {
  if (status.toLowerCase() === "hold_kyc_pending") {
    return "Compliance Hold";
  }
  return status.replace(/_/g, " ");
}

function statusTone(
  status: string,
): "success" | "warning" | "danger" | "info" | "neutral" {
  switch (status.toLowerCase()) {
    case "applied":
    case "credited":
    case "approved":
    case "paid":
      return "success";
    case "pending":
    case "reserved":
    case "under_review":
    case "hold_kyc_pending":
    case "requested":
      return "warning";
    case "reversed":
    case "admin_review":
    case "rejected":
      return "danger";
    default:
      return "neutral";
  }
}

export default function AdminReferralsClient() {
  const [data, setData] = useState<AdminReferralResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{
    tone: "success" | "danger" | "info" | "warning";
    text: string;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  // Settings form state (rupees in inputs, converted to integer paise on save)
  const [referralsEnabled, setReferralsEnabled] = useState(true);
  const [rewardPoolRupees, setRewardPoolRupees] = useState("100");
  const [maxDiscountRupees, setMaxDiscountRupees] = useState("100");
  const [maxRewardRupees, setMaxRewardRupees] = useState("100");
  const [minPayableRupees, setMinPayableRupees] = useState("1");
  const [maxActiveCoupons, setMaxActiveCoupons] = useState("1");
  const [excludeUpgrades, setExcludeUpgrades] = useState(true);
  const [minWithdrawalRupees, setMinWithdrawalRupees] = useState("50");
  const [kycHoldReason, setKycHoldReason] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  // Super Admin reward hold policy state (NULL = indefinite pending, or 1-90 days)
  const [holdMode, setHoldMode] = useState<"indefinite" | "days">("indefinite");
  const [holdDaysInput, setHoldDaysInput] = useState("7");

  // Confirm modal state
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>(null);
  const [modalReason, setModalReason] = useState("");
  const [settlementRefInput, setSettlementRefInput] = useState("");
  const [modalBusy, setModalBusy] = useState(false);

  const loadData = useCallback(async (search = appliedSearch, showLoader = true) => {
    if (showLoader) setLoading(true);
    setError("");
    try {
      const qs = search ? `?search=${encodeURIComponent(search)}` : "";
      const res = await fetch(`/api/admin/referrals${qs}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        setError(
          typeof json.error === "string"
            ? json.error
            : "Unable to load referrals management data.",
        );
        return;
      }
      const typed = json as AdminReferralResponse;
      setData(typed);
      setReferralsEnabled(typed.settings.referralsEnabled);
      setRewardPoolRupees(String(typed.settings.rewardPoolPaise / 100));
      setMaxDiscountRupees(String(typed.settings.maxDiscountPaise / 100));
      setMaxRewardRupees(String(typed.settings.maxRewardPaise / 100));
      setMinPayableRupees(String(typed.settings.minPayableAmountPaise / 100));
      setMaxActiveCoupons(String(typed.settings.maxActiveCouponsPerUser));
      setExcludeUpgrades(typed.settings.excludeUpgrades);
      setMinWithdrawalRupees(String(typed.settings.minWithdrawalPaise / 100));
      setKycHoldReason(typed.settings.kycHoldReason);
      setHoldMode(typed.settings.rewardHoldDays === null ? "indefinite" : "days");
      setHoldDaysInput(
        typed.settings.rewardHoldDays === null
          ? "7"
          : String(typed.settings.rewardHoldDays),
      );
    } catch {
      setError("Network error while loading admin referrals console.");
    } finally {
      setLoading(false);
    }
  }, [appliedSearch]);

  useEffect(() => {
    let cancelled = false;
    const qs = appliedSearch ? `?search=${encodeURIComponent(appliedSearch)}` : "";
    fetch(`/api/admin/referrals${qs}`, { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, json: await res.json() }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok) {
          setError(
            typeof json.error === "string"
              ? json.error
              : "Unable to load referrals management data.",
          );
          return;
        }
        const typed = json as AdminReferralResponse;
        setData(typed);
        setReferralsEnabled(typed.settings.referralsEnabled);
        setRewardPoolRupees(String(typed.settings.rewardPoolPaise / 100));
        setMaxDiscountRupees(String(typed.settings.maxDiscountPaise / 100));
        setMaxRewardRupees(String(typed.settings.maxRewardPaise / 100));
        setMinPayableRupees(String(typed.settings.minPayableAmountPaise / 100));
        setMaxActiveCoupons(String(typed.settings.maxActiveCouponsPerUser));
        setExcludeUpgrades(typed.settings.excludeUpgrades);
        setMinWithdrawalRupees(String(typed.settings.minWithdrawalPaise / 100));
        setKycHoldReason(typed.settings.kycHoldReason);
        setHoldMode(
          typed.settings.rewardHoldDays === null ? "indefinite" : "days",
        );
        setHoldDaysInput(
          typed.settings.rewardHoldDays === null
            ? "7"
            : String(typed.settings.rewardHoldDays),
        );
        setError("");
      })
      .catch(() => {
        if (!cancelled) {
          setError("Network error while loading admin referrals console.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [appliedSearch]);

  async function handleSaveSettings(event: FormEvent) {
    event.preventDefault();
    if (!data?.permissions.canManageSettings) return;
    setNotice(null);

    const parsedFields = [
      rewardPoolRupees,
      maxDiscountRupees,
      maxRewardRupees,
      minPayableRupees,
      maxActiveCoupons,
      minWithdrawalRupees,
    ].map((raw) => (raw.trim() === "" ? NaN : Number(raw)));

    if (parsedFields.some((val) => !Number.isFinite(val) || val < 0)) {
      setNotice({
        tone: "danger",
        text: "All numeric policy fields must contain valid non-negative numbers.",
      });
      return;
    }

    setSavingSettings(true);
    try {
      const res = await fetch("/api/admin/referrals/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referralsEnabled,
          rewardPoolPaise: rupeesToPaise(parsedFields[0]!),
          maxDiscountPaise: rupeesToPaise(parsedFields[1]!),
          maxRewardPaise: rupeesToPaise(parsedFields[2]!),
          minPayableAmountPaise: rupeesToPaise(parsedFields[3]!),
          maxActiveCouponsPerUser: Math.max(1, Math.trunc(parsedFields[4]!)),
          firstPaidPurchaseOnly: false,
          excludeUpgrades,
          minWithdrawalPaise: rupeesToPaise(parsedFields[5]!),
          kycHoldReason,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({
          tone: "danger",
          text:
            typeof json.error === "string"
              ? json.error
              : "Failed to update referral settings.",
        });
        return;
      }
      setNotice({
        tone: "success",
        text: "Referral policy settings updated and recorded in admin audit logs.",
      });
      await loadData();
    } catch {
      setNotice({ tone: "danger", text: "Unable to save referral settings." });
    } finally {
      setSavingSettings(false);
    }
  }

  function handleRequestHoldPolicyConfirmation(event: FormEvent) {
    event.preventDefault();
    if (!data?.permissions.canManageSettings) return;
    setNotice(null);

    let nextRewardHoldDays: number | null = null;
    if (holdMode === "days") {
      const parsed = Number(holdDaysInput.trim());
      if (
        !holdDaysInput.trim() ||
        !Number.isInteger(parsed) ||
        parsed < 1 ||
        parsed > 90
      ) {
        setNotice({
          tone: "danger",
          text: "Reward hold period must be a whole number between 1 and 90 days, or select Indefinite Pending (NULL).",
        });
        return;
      }
      nextRewardHoldDays = parsed;
    }

    setModalReason("");
    setSettlementRefInput("");
    setConfirmModal({
      kind: "rewardHold",
      currentRewardHoldDays: data.settings.rewardHoldDays,
      nextRewardHoldDays,
    });
  }

  function handleExportFinancialCsv() {
    if (!data || typeof window === "undefined") return;
    const rows = [
      ["Metric", "Value (INR Paise)", "Formatted"],
      ["Gross Customer Revenue", String(data.financialReport.grossOrderRevenuePaise), formatPaise(data.financialReport.grossOrderRevenuePaise)],
      ["Paid Orders Count", String(data.financialReport.paidOrdersCount), String(data.financialReport.paidOrdersCount)],
      ["Refunded Orders Count", String(data.financialReport.refundedOrdersCount), String(data.financialReport.refundedOrdersCount)],
      ["Tip Revenue", String(data.financialReport.tipRevenuePaise), formatPaise(data.financialReport.tipRevenuePaise)],
      ["Coupon Discounts", String(data.financialReport.couponDiscountsPaise), formatPaise(data.financialReport.couponDiscountsPaise)],
      ["Net Subscription Receipts", String(data.financialReport.netSubscriptionReceiptsPaise), formatPaise(data.financialReport.netSubscriptionReceiptsPaise)],
      ["Gross Commissions Earned", String(data.financialReport.grossCommissionsPaise), formatPaise(data.financialReport.grossCommissionsPaise)],
      ["Pending Commission Liability", String(data.financialReport.pendingCommissionLiabilityPaise), formatPaise(data.financialReport.pendingCommissionLiabilityPaise)],
      ["Available Commission Liability", String(data.financialReport.availableCommissionLiabilityPaise), formatPaise(data.financialReport.availableCommissionLiabilityPaise)],
      ["Reserved Withdrawal Liability", String(data.financialReport.reservedWithdrawalLiabilityPaise), formatPaise(data.financialReport.reservedWithdrawalLiabilityPaise)],
      ["Total Settled / Withdrawn", String(data.financialReport.totalWithdrawnPaise), formatPaise(data.financialReport.totalWithdrawnPaise)],
      ["Reversed Commissions", String(data.financialReport.reversedCommissionsPaise), formatPaise(data.financialReport.reversedCommissionsPaise)],
      ["Outstanding Clawback Deficit", String(data.financialReport.outstandingClawbackDeficitPaise), formatPaise(data.financialReport.outstandingClawbackDeficitPaise)],
    ];
    const csv = rows
      .map((line) => line.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `payments-commissions-report-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async function handleConfirmModalAction() {
    if (!confirmModal) return;
    setModalBusy(true);
    setNotice(null);
    try {
      let url = "";
      let method: "PATCH" | "POST" = "PATCH";
      let body: Record<string, unknown> = {};
      if (confirmModal.kind === "coupon") {
        url = `/api/admin/referrals/coupons/${confirmModal.coupon.id}`;
        body = { adminDisabled: confirmModal.disable, reason: modalReason.trim() || null };
      } else if (confirmModal.kind === "wallet") {
        url = `/api/admin/referrals/wallets/${confirmModal.wallet.userId}`;
        body = { isFrozen: confirmModal.freeze, reason: modalReason.trim() || null };
      } else if (confirmModal.kind === "rewardHold") {
        url = "/api/admin/referrals/reward-hold";
        body = { rewardHoldDays: confirmModal.nextRewardHoldDays };
      } else if (confirmModal.kind === "settle") {
        url = `/api/admin/referrals/withdrawals/${confirmModal.withdrawal.id}/settle`;
        method = "POST";
        body = {
          paymentReference: settlementRefInput.trim(),
          reviewNote: modalReason.trim() || null,
        };
      } else {
        url = `/api/admin/referrals/withdrawals/${confirmModal.withdrawal.id}`;
        body = {
          status: confirmModal.targetStatus,
          reviewNote: modalReason.trim() || null,
        };
      }

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice({
          tone: "danger",
          text:
            typeof json.error === "string" ? json.error : "Administrative action failed.",
        });
        return;
      }

      setNotice({
        tone: "success",
        text: "Action completed and recorded in the audit log.",
      });
      setConfirmModal(null);
      setModalReason("");
      setSettlementRefInput("");
      await loadData();
    } catch {
      setNotice({ tone: "danger", text: "Request failed while applying action." });
    } finally {
      setModalBusy(false);
    }
  }

  const canManageReferrals = data?.permissions.canManageReferrals ?? false;
  const canManageSettings = data?.permissions.canManageSettings ?? false;
  const canManagePayments = data?.permissions.canManagePayments ?? canManageReferrals;
  const payoutsLocked =
    !(data?.settings.withdrawalsEnabled ?? false) ||
    (data?.settings.kycHoldActive ?? true);

  const couponColumns: AdminTableColumn<AdminReferralCouponRow>[] = [
    {
      key: "code",
      label: "Code",
      render: (row) => <span className={styles.mono}>{row.code}</span>,
    },
    {
      key: "owner",
      label: "Owner",
      render: (row) => (
        <div>
          <span>{row.ownerName || "Student"}</span>
          {row.ownerEmail && <span className={styles.subtext}>{row.ownerEmail}</span>}
        </div>
      ),
    },
    {
      key: "split",
      label: "Split (Discount / Reward)",
      render: (row) =>
        `${formatPaise(row.discountPaise)} / ${formatPaise(row.rewardPaise)}`,
    },
    {
      key: "redemptions",
      label: "Redemptions",
      render: (row) => String(row.redemptionsCount),
    },
    {
      key: "status",
      label: "Status",
      render: (row) =>
        row.adminDisabled ? (
          <AdminBadge tone="danger">Admin Disabled</AdminBadge>
        ) : row.isActive ? (
          <AdminBadge tone="success">Active</AdminBadge>
        ) : (
          <AdminBadge tone="neutral">Paused</AdminBadge>
        ),
    },
    {
      key: "actions",
      label: "Actions",
      render: (row) =>
        canManageReferrals ? (
          <AdminButton
            onClick={() => {
              setModalReason("");
              setConfirmModal({
                kind: "coupon",
                coupon: row,
                disable: !row.adminDisabled,
              });
            }}
            variant={row.adminDisabled ? "secondary" : "danger"}
          >
            {row.adminDisabled ? "Re-enable" : "Disable"}
          </AdminButton>
        ) : (
          "—"
        ),
    },
  ];

  const repeatPurchaseSeqByAttrId = new Map<
    string,
    { index: number; total: number }
  >();
  if (data?.transactions) {
    const byBuyer = new Map<string, AdminReferralTransactionRow[]>();
    const chronological = [...data.transactions]
      .filter((tx) => tx.status !== "released")
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    for (const tx of chronological) {
      const list = byBuyer.get(tx.referredUserId) ?? [];
      list.push(tx);
      byBuyer.set(tx.referredUserId, list);
    }
    for (const list of byBuyer.values()) {
      list.forEach((tx, idx) => {
        repeatPurchaseSeqByAttrId.set(tx.id, {
          index: idx + 1,
          total: list.length,
        });
      });
    }
  }

  const totalCouponRedemptions =
    data?.coupons.reduce((sum, c) => sum + c.redemptionsCount, 0) ?? 0;
  const repeatPurchaseCount = Array.from(repeatPurchaseSeqByAttrId.values()).filter(
    (meta) => meta.index > 1,
  ).length;

  const txColumns: AdminTableColumn<AdminReferralTransactionRow>[] = [
    {
      key: "coupon",
      label: "Coupon",
      render: (row) => <span className={styles.mono}>{row.couponCode}</span>,
    },
    {
      key: "referrer",
      label: "Referrer",
      render: (row) => row.referrerLabel,
    },
    {
      key: "buyer",
      label: "Buyer",
      render: (row) => {
        const seq = repeatPurchaseSeqByAttrId.get(row.id);
        return (
          <div>
            <span>{row.referredLabel}</span>
            {seq && seq.total > 1 && (
              <span className={styles.subtext}>
                Purchase #{seq.index} of {seq.total} (Repeat)
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "amounts",
      label: "Paid / Discount / Reward",
      render: (row) =>
        `${formatPaise(row.finalAmountPaise)} / -${formatPaise(row.discountPaise)} / +${formatPaise(row.rewardPaise)}`,
    },
    {
      key: "status",
      label: "Attribution / Reward",
      render: (row) => {
        const displayStatus = row.rewardStatus
          ? row.rewardStatus === "pending"
            ? "reward pending"
            : row.rewardStatus === "credited"
              ? "reward available"
              : row.rewardStatus === "admin_review"
                ? "admin review"
                : "reward " + row.rewardStatus
          : row.status;
        return (
          <AdminBadge tone={statusTone(row.rewardStatus ?? row.status)}>
            {displayStatus}
          </AdminBadge>
        );
      },
    },
    {
      key: "date",
      label: "Created",
      render: (row) => formatDateTime(row.createdAt),
    },
  ];

  const customerPaymentColumns: AdminTableColumn<AdminCustomerPaymentRow>[] = [
    {
      key: "student",
      label: "Student",
      render: (row) => (
        <div>
          <span>{row.userLabel}</span>
          {row.userEmail && <span className={styles.subtext}>{row.userEmail}</span>}
        </div>
      ),
    },
    {
      key: "item",
      label: "Plan / Purpose",
      render: (row) =>
        row.purpose === "tip"
          ? "Optional Tip"
          : row.planName || row.planCode || "Subscription",
    },
    {
      key: "coupon",
      label: "Referral Coupon",
      render: (row) =>
        row.couponCode ? (
          <span className={styles.mono}>{row.couponCode}</span>
        ) : (
          "—"
        ),
    },
    {
      key: "amounts",
      label: "Final / Original (Discount)",
      render: (row) =>
        row.discountPaise > 0
          ? `${formatPaise(row.finalAmountPaise)} / ${formatPaise(row.originalAmountPaise)} (-${formatPaise(row.discountPaise)})`
          : formatPaise(row.finalAmountPaise),
    },
    {
      key: "provider",
      label: "Provider Ref",
      render: (row) => (
        <span className={styles.mono}>
          {row.providerPaymentId || row.providerOrderId || row.provider}
        </span>
      ),
    },
    {
      key: "status",
      label: "Status",
      render: (row) => (
        <AdminBadge
          tone={
            row.status.toLowerCase() === "paid"
              ? "success"
              : row.status.toLowerCase() === "refunded" ||
                  row.status.toLowerCase() === "failed"
                ? "danger"
                : "warning"
          }
        >
          {row.status}
        </AdminBadge>
      ),
    },
    {
      key: "date",
      label: "Date",
      render: (row) => formatDateTime(row.paidAt ?? row.createdAt),
    },
  ];

  const walletColumns: AdminTableColumn<AdminWalletAccountRow>[] = [
    {
      key: "user",
      label: "Student",
      render: (row) => (
        <div>
          <span>{row.userLabel}</span>
          {row.userEmail && <span className={styles.subtext}>{row.userEmail}</span>}
        </div>
      ),
    },
    {
      key: "available",
      label: "Avail / Reserved / Pending",
      render: (row) =>
        `${formatPaise(row.availableBalancePaise)} / ${formatPaise(row.reservedBalancePaise)} / ${formatPaise(row.pendingBalancePaise)}`,
    },
    {
      key: "earned",
      label: "Earned / Withdrawn / Reversed",
      render: (row) =>
        `${formatPaise(row.lifetimeEarnedPaise)} / ${formatPaise(row.withdrawnTotalPaise)} / ${formatPaise(row.lifetimeReversedPaise)}`,
    },
    {
      key: "deficit",
      label: "Clawback Deficit",
      render: (row) =>
        row.clawbackDeficitPaise > 0 ? (
          <AdminBadge tone="danger">{formatPaise(row.clawbackDeficitPaise)}</AdminBadge>
        ) : (
          "₹0"
        ),
    },
    {
      key: "freeze",
      label: "State",
      render: (row) =>
        row.isFrozen ? (
          <AdminBadge tone="danger">Frozen</AdminBadge>
        ) : (
          <AdminBadge tone="success">Active</AdminBadge>
        ),
    },
    {
      key: "actions",
      label: "Control",
      render: (row) =>
        canManageReferrals ? (
          <AdminButton
            onClick={() => {
              setModalReason("");
              setConfirmModal({
                kind: "wallet",
                wallet: row,
                freeze: !row.isFrozen,
              });
            }}
            variant={row.isFrozen ? "secondary" : "danger"}
          >
            {row.isFrozen ? "Unfreeze" : "Freeze"}
          </AdminButton>
        ) : (
          "—"
        ),
    },
  ];

  const ledgerColumns: AdminTableColumn<AdminWalletLedgerRow>[] = [
    {
      key: "user",
      label: "Student",
      render: (row) => row.userLabel,
    },
    {
      key: "type",
      label: "Entry Type",
      render: (row) => `${row.entryType} (${row.direction})`,
    },
    {
      key: "amount",
      label: "Avail Δ / Reserved Δ / Pending Δ / Deficit Δ",
      render: (row) => {
        const fmtDelta = (val: number) =>
          val === 0 ? "₹0" : `${val > 0 ? "+" : "-"}${formatPaise(Math.abs(val))}`;
        const availSigned =
          row.amountPaise === 0
            ? 0
            : row.direction === "debit"
              ? -row.amountPaise
              : row.amountPaise;
        return `${fmtDelta(availSigned)} / ${fmtDelta(row.reservedDeltaPaise)} / ${fmtDelta(row.pendingDeltaPaise)} / ${fmtDelta(row.deficitDeltaPaise)}`;
      },
    },
    {
      key: "after",
      label: "After (Avail / Res / Pend / Def)",
      render: (row) =>
        `${formatPaise(row.balanceAfterPaise)} / ${formatPaise(row.reservedBalanceAfterPaise)} / ${formatPaise(row.pendingBalanceAfterPaise)} / ${formatPaise(row.deficitAfterPaise)}`,
    },
    {
      key: "date",
      label: "Timestamp",
      render: (row) => formatDateTime(row.createdAt),
    },
  ];

  const withdrawalColumns: AdminTableColumn<AdminWithdrawalRow>[] = [
    {
      key: "user",
      label: "Student",
      render: (row) => (
        <div>
          <span>{row.userLabel}</span>
          {row.userEmail && <span className={styles.subtext}>{row.userEmail}</span>}
        </div>
      ),
    },
    {
      key: "balances",
      label: "Earned / Avail / Reserved / Pend",
      render: (row) =>
        `${formatPaise(row.walletEarnedPaise)} / ${formatPaise(row.walletAvailablePaise)} / ${formatPaise(row.walletReservedPaise)} / ${formatPaise(row.walletPendingPaise)}`,
    },
    {
      key: "amount",
      label: "Requested",
      render: (row) => <strong>{formatPaise(row.amountPaise)}</strong>,
    },
    {
      key: "status",
      label: "Status",
      render: (row) => (
        <AdminBadge tone={statusTone(row.status)}>
          {formatWithdrawalStatusLabel(row.status)}
        </AdminBadge>
      ),
    },
    {
      key: "requestedAt",
      label: "Requested Date",
      render: (row) => formatDateTime(row.createdAt),
    },
    {
      key: "hold",
      label: "Compliance Hold / Notes",
      render: (row) => row.adminNotes || row.holdReason || "Compliance hold active",
    },
    {
      key: "actions",
      label: "Administrative Review",
      render: (row) =>
        canManageReferrals &&
        !["paid", "rejected", "cancelled"].includes(row.status.toLowerCase()) ? (
          <div className={styles.inlineActions}>
            <AdminButton
              onClick={() => {
                setModalReason("");
                setConfirmModal({
                  kind: "withdrawal",
                  withdrawal: row,
                  targetStatus: "under_review",
                });
              }}
            >
              Review
            </AdminButton>
            <AdminButton
              onClick={() => {
                setModalReason("");
                setConfirmModal({
                  kind: "withdrawal",
                  withdrawal: row,
                  targetStatus: "approved",
                });
              }}
            >
              Approve (Hold)
            </AdminButton>
            <AdminButton
              onClick={() => {
                setModalReason("");
                setConfirmModal({
                  kind: "withdrawal",
                  withdrawal: row,
                  targetStatus: "rejected",
                });
              }}
              variant="danger"
            >
              Reject
            </AdminButton>
          </div>
        ) : (
          "—"
        ),
    },
  ];

  const settlementColumns: AdminTableColumn<AdminWithdrawalRow>[] = [
    {
      key: "user",
      label: "Student",
      render: (row) => (
        <div>
          <span>{row.userLabel}</span>
          {row.userEmail && <span className={styles.subtext}>{row.userEmail}</span>}
        </div>
      ),
    },
    {
      key: "amount",
      label: "Amount",
      render: (row) => <strong>{formatPaise(row.amountPaise)}</strong>,
    },
    {
      key: "balances",
      label: "Available / Reserved",
      render: (row) =>
        `${formatPaise(row.walletAvailablePaise)} / ${formatPaise(row.walletReservedPaise)}`,
    },
    {
      key: "status",
      label: "Status",
      render: (row) => (
        <AdminBadge tone={statusTone(row.status)}>
          {formatWithdrawalStatusLabel(row.status)}
        </AdminBadge>
      ),
    },
    {
      key: "ref",
      label: "Payment Reference",
      render: (row) =>
        row.paymentReference ? (
          <span className={styles.mono}>{row.paymentReference}</span>
        ) : (
          "—"
        ),
    },
    {
      key: "settle",
      label: "Manual Settlement",
      render: (row) => {
        const finalized = ["paid", "rejected", "cancelled"].includes(
          row.status.toLowerCase(),
        );
        if (finalized) {
          return row.settledAt ? `Settled ${formatDateTime(row.settledAt)}` : "Finalized";
        }
        return (
          <AdminButton
            disabled={payoutsLocked || !canManagePayments || !canManageReferrals}
            onClick={() => {
              setModalReason("");
              setSettlementRefInput("");
              setConfirmModal({ kind: "settle", withdrawal: row });
            }}
            title={
              payoutsLocked
                ? "Disabled while payout compliance hold is active"
                : "Verify external payment reference and settle once"
            }
            variant="primary"
          >
            Mark as Paid &amp; Settle
          </AdminButton>
        );
      },
    },
  ];

  const auditColumns: AdminTableColumn<AdminReferralAuditRow>[] = [
    {
      key: "action",
      label: "Action",
      render: (row) => <span className={styles.mono}>{row.action}</span>,
    },
    {
      key: "admin",
      label: "Administrator",
      render: (row) => row.adminLabel,
    },
    {
      key: "target",
      label: "Target",
      render: (row) =>
        `${row.targetType ?? "record"} ${row.targetId ? row.targetId.slice(0, 8) : ""}`,
    },
    {
      key: "date",
      label: "Recorded At",
      render: (row) => formatDateTime(row.createdAt),
    },
  ];

  return (
    <main className={styles.page}>
      <AdminPageHeader
        eyebrow="Payments, commissions & wallet governance"
        title="Payments & Commissions"
        description="Monitor customer orders, referral coupons, commission releases, withdrawal queues, compliance-locked settlements, and financial reconciliation."
        actions={
          <AdminBadge tone="warning">
            Payouts Locked (Compliance Hold)
          </AdminBadge>
        }
      />

      {notice && <AdminNotice tone={notice.tone}>{notice.text}</AdminNotice>}

      {loading && (
        <AdminLoadingState
          title="Loading referral governance workspace"
          detail="Fetching coupon metrics, immutable wallet ledgers, and compliance status."
        />
      )}

      {!loading && error && (
        <AdminErrorState detail={error} title="Unable to load referrals console" />
      )}

      {!loading && !error && data && (
        <>
          {data.schemaUnavailable && (
            <AdminNotice tone="warning">
              Referral and wallet database migration (`20261209000000_referral_and_wallet_foundation.sql`) is prepared and awaiting approved database activation. Displaying safe fallback view.
            </AdminNotice>
          )}

          <div className={styles.tabs} role="tablist" aria-label="Payments and commissions sections">
            {(
              [
                ["overview", "Payment Overview"],
                ["customerPayments", `Customer Payments (${data.customerPayments.length})`],
                ["coupons", `Referral Coupons (${data.coupons.length})`],
                ["commissions", "Commission Management"],
                ["withdrawals", `Withdrawal Requests (${data.withdrawals.length})`],
                ["settlement", "Payment Settlement"],
                ["history", "Payment History"],
                ["reports", "Financial Reports"],
                ["settings", "Policy Settings"],
                ["audit", "Audit Trail"],
              ] as const
            ).map(([key, label]) => (
              <button
                aria-selected={activeTab === key}
                className={`${styles.tabButton} ${activeTab === key ? styles.tabButtonActive : ""}`}
                key={key}
                onClick={() => setActiveTab(key)}
                role="tab"
                type="button"
              >
                {activeTab === key && (
                  <motion.span
                    aria-hidden="true"
                    className={styles.tabActivePill}
                    layoutId="admin-referrals-active-tab"
                    transition={cardInteractionSpring}
                  />
                )}
                <span className={styles.tabLabel}>{label}</span>
              </button>
            ))}
          </div>

          {activeTab === "overview" && (
            <>
              <section className={styles.metricsGrid} aria-label="Payments and referral metrics">
                <AdminStatCard
                  label="Gross customer payments"
                  value={formatPaise(data.overview.grossCustomerRevenuePaise)}
                  hint={`${data.overview.paidCustomerOrdersCount} verified paid orders`}
                />
                <AdminStatCard
                  label="Total referrals"
                  value={data.overview.totalReferrals}
                  hint={`${data.overview.pendingReferrals} awaiting payment`}
                />
                <AdminStatCard
                  label="Successful referrals"
                  value={data.overview.successfulReferrals}
                  hint={`${data.overview.reversedReferrals} reversed`}
                />
                <AdminStatCard
                  label="Pending commission"
                  value={formatPaise(data.overview.pendingRewardsPaise)}
                  hint={
                    data.settings.rewardHoldDays === null
                      ? "Verified rewards · Hold: Indefinite (NULL)"
                      : `Verified rewards · Hold: ${data.settings.rewardHoldDays} day(s)`
                  }
                />
                <AdminStatCard
                  label="Available / released commissions"
                  value={formatPaise(data.overview.settledRewardsPaise)}
                  hint={`Total withdrawn: ${formatPaise(data.overview.totalWithdrawnPaise)}`}
                />
                <AdminStatCard
                  label="Total buyer discounts"
                  value={formatPaise(data.overview.totalDiscountsPaise)}
                  hint="Verified coupon savings"
                />
                <AdminStatCard
                  label="Wallet liability (Avail + Pend + Res)"
                  value={formatPaise(data.overview.totalRewardLiabilityPaise)}
                  hint={`Reserved payouts: ${formatPaise(data.overview.totalReservedWithdrawalLiabilityPaise)} · Deficits: ${formatPaise(data.overview.totalClawbackDeficitPaise)}`}
                />
              </section>

              <AdminCard
                title="Suspicious & Manual Review Queue"
                description="Orders flagged for partial refund/late payment, frozen wallets, or open clawback deficits."
              >
                {data.suspiciousFlags.length === 0 ? (
                  <AdminEmptyState
                    title="No flagged referral anomalies"
                    detail="Partial refunds, late payments on cancelled orders, and clawback deficits appear here."
                  />
                ) : (
                  <div className={styles.flagList}>
                    {data.suspiciousFlags.map((flag, idx) => (
                      <div className={styles.flagItem} key={`${flag.referenceId}-${idx}`}>
                        <div>
                          <strong>{flag.title}</strong>
                          <span className={styles.subtext}>{flag.detail}</span>
                        </div>
                        <AdminBadge tone="warning">
                          {flag.kind.replace(/_/g, " ")}
                        </AdminBadge>
                      </div>
                    ))}
                  </div>
                )}
              </AdminCard>
            </>
          )}

          {activeTab === "customerPayments" && (
            <AdminCard
              title="Customer Payments"
              description="Server-verified payment orders (subscriptions and optional tips) with coupon discount attribution."
              actions={
                <Link className={styles.tabButton} href="/admin/verification">
                  Open Deep Entitlement Audit →
                </Link>
              }
            >
              <AdminTable
                columns={customerPaymentColumns}
                rows={data.customerPayments}
                rowKey={(row) => row.id}
              />
            </AdminCard>
          )}

          {activeTab === "coupons" && (
            <AdminCard
              title="Referral Coupons"
              description="Inspect custom student coupon splits, redemptions, and administrative disable state."
            >
              <div className={styles.toolbar}>
                <form
                  className={styles.searchForm}
                  onSubmit={(e) => {
                    e.preventDefault();
                    setAppliedSearch(searchInput.trim());
                  }}
                >
                  <AdminInput
                    aria-label="Search coupons by code or student"
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search code, owner name, or email"
                    value={searchInput}
                  />
                  <AdminButton type="submit" variant="primary">
                    Search
                  </AdminButton>
                  {appliedSearch && (
                    <AdminButton
                      onClick={() => {
                        setSearchInput("");
                        setAppliedSearch("");
                      }}
                    >
                      Clear
                    </AdminButton>
                  )}
                </form>
              </div>
              <AdminTable
                columns={couponColumns}
                rows={data.coupons}
                rowKey={(row) => row.id}
              />
            </AdminCard>
          )}

          {activeTab === "commissions" && (
            <>
              <AdminCard
                title="Commission Attributions & Reversals"
                description="Buyer discounts, repeat purchases, pending vs available commission release state, and order-specific refund reversals."
              >
                <div style={{ marginBottom: 14 }}>
                  <AdminNotice tone="info">
                    Total coupon redemptions: <strong>{totalCouponRedemptions}</strong> · Purchase commissions generated:{" "}
                    <strong>{data.overview.successfulReferrals}</strong> (Repeat purchases:{" "}
                    <strong>{repeatPurchaseCount}</strong>) · Reversed:{" "}
                    <strong>{data.overview.reversedReferrals}</strong>
                  </AdminNotice>
                </div>
                <AdminTable
                  columns={txColumns}
                  rows={data.transactions}
                  rowKey={(row) => row.id}
                />
              </AdminCard>

              <AdminCard
                title="Student Wallet Accounts"
                description="Inspect available, reserved, pending, and withdrawn balances plus clawback deficits and freeze controls."
              >
                <AdminTable
                  columns={walletColumns}
                  rows={data.wallets}
                  rowKey={(row) => row.userId}
                />
              </AdminCard>
            </>
          )}

          {activeTab === "withdrawals" && (
            <AdminCard
              title="Withdrawal Requests"
              description="Inspect student commission totals, balances, requested withdrawal amounts, and administrative review state."
            >
              <AdminNotice tone="info">
                Payouts Enabled: <strong>{data.settings.withdrawalsEnabled ? "Yes" : "No (Locked)"}</strong> · Compliance Hold Active: <strong>{data.settings.kycHoldActive ? "Yes" : "No"}</strong> · Zero payout destinations are collected while compliance hold is active.
              </AdminNotice>
              <div style={{ marginTop: 14 }}>
                <AdminTable
                  columns={withdrawalColumns}
                  rows={data.withdrawals}
                  rowKey={(row) => row.id}
                />
              </div>
            </AdminCard>
          )}

          {activeTab === "settlement" && (
            <AdminCard
              title="Payment Settlement"
              description="Staged manual settlement workflow (`Mark as Paid & Settle`) enforcing external reference recording, single-debit accounting, idempotency, and payout compliance lock."
            >
              <AdminNotice tone="warning">
                <strong>Compliance Lock Active:</strong> Real-money payouts and settlement execution remain disabled until payout compliance clearance is approved. `Mark as Paid & Settle` requires `payments.manage` + `referrals.manage`, an external verified payment reference, and unlocked compliance settings.
              </AdminNotice>
              <div style={{ marginTop: 14 }}>
                <AdminTable
                  columns={settlementColumns}
                  rows={data.withdrawals}
                  rowKey={(row) => row.id}
                />
              </div>
            </AdminCard>
          )}

          {activeTab === "history" && (
            <>
              <AdminCard
                title="Settled Payout History"
                description="Completed withdrawal payouts with recorded payment references and settlement timestamps."
              >
                <AdminTable
                  columns={settlementColumns.filter((col) => col.key !== "settle")}
                  rows={data.withdrawals.filter((w) => w.status.toLowerCase() === "paid")}
                  rowKey={(row) => row.id}
                />
              </AdminCard>

              <AdminCard
                title="Immutable Wallet Financial Ledger"
                description="Append-only ledger of commissions, releases, reservation holds, settled payouts, and clawback adjustments."
              >
                <AdminTable
                  columns={ledgerColumns}
                  rows={data.ledgerEntries}
                  rowKey={(row) => row.id}
                />
              </AdminCard>
            </>
          )}

          {activeTab === "reports" && (
            <AdminCard
              title="Financial Reconciliation Report"
              description="Server-derived integer-paise summary across customer receipts, discounts, commissions, wallet liabilities, and settled payouts."
              actions={
                <AdminButton onClick={handleExportFinancialCsv} variant="secondary">
                  Export Summary CSV
                </AdminButton>
              }
            >
              <section className={styles.metricsGrid} aria-label="Financial report totals">
                <AdminStatCard
                  label="Gross Customer Revenue"
                  value={formatPaise(data.financialReport.grossOrderRevenuePaise)}
                  hint={`${data.financialReport.paidOrdersCount} paid / ${data.financialReport.refundedOrdersCount} refunded`}
                />
                <AdminStatCard
                  label="Net Subscription Receipts"
                  value={formatPaise(data.financialReport.netSubscriptionReceiptsPaise)}
                  hint={`Tips: ${formatPaise(data.financialReport.tipRevenuePaise)} (${data.financialReport.tipOrdersCount} orders)`}
                />
                <AdminStatCard
                  label="Gross Commissions"
                  value={formatPaise(data.financialReport.grossCommissionsPaise)}
                  hint={`Pending: ${formatPaise(data.financialReport.pendingCommissionLiabilityPaise)}`}
                />
                <AdminStatCard
                  label="Available / Reserved Payout Liability"
                  value={`${formatPaise(data.financialReport.availableCommissionLiabilityPaise)} / ${formatPaise(data.financialReport.reservedWithdrawalLiabilityPaise)}`}
                  hint={`Withdrawn: ${formatPaise(data.financialReport.totalWithdrawnPaise)}`}
                />
                <AdminStatCard
                  label="Reversed Commissions"
                  value={formatPaise(data.financialReport.reversedCommissionsPaise)}
                  hint={`Clawback deficit due: ${formatPaise(data.financialReport.outstandingClawbackDeficitPaise)}`}
                />
              </section>
            </AdminCard>
          )}

          {activeTab === "settings" && (
            <>
              <AdminCard
                title="Reward Release & Review Hold Policy"
                description="Controlled exclusively by Super Admin. Determines when verified referral rewards transition from Pending to Available balance."
              >
                {!canManageSettings && (
                  <AdminNotice tone="warning">
                    Read-only view: only a Super Admin (`settings.manage`) can configure the reward review hold period. Admins and Moderators cannot modify release policy.
                  </AdminNotice>
                )}

                <div className={styles.page}>
                  <AdminNotice tone="info">
                    Current Hold Setting:{" "}
                    <strong>
                      {data.settings.rewardHoldDays === null
                        ? "Keep Pending Indefinitely (NULL)"
                        : `${data.settings.rewardHoldDays} day${data.settings.rewardHoldDays === 1 ? "" : "s"} before automatic release`}
                    </strong>
                    . Scheduled release checks run every 15 minutes and take no action while set to NULL.
                  </AdminNotice>

                  <form
                    className={styles.page}
                    onSubmit={handleRequestHoldPolicyConfirmation}
                  >
                    <div className={styles.formGrid}>
                      <label className={styles.checkboxRow}>
                        <input
                          checked={holdMode === "indefinite"}
                          disabled={!canManageSettings || modalBusy}
                          name="rewardHoldMode"
                          onChange={() => setHoldMode("indefinite")}
                          type="radio"
                        />
                        <span>Keep rewards Pending indefinitely (NULL)</span>
                      </label>

                      <label className={styles.checkboxRow}>
                        <input
                          checked={holdMode === "days"}
                          disabled={!canManageSettings || modalBusy}
                          name="rewardHoldMode"
                          onChange={() => setHoldMode("days")}
                          type="radio"
                        />
                        <span>Auto-release after configured review period (1–90 days)</span>
                      </label>
                    </div>

                    {holdMode === "days" && (
                      <label className={styles.field}>
                        <span className={styles.fieldLabel}>
                          Review Hold Period (Days, 1–90)
                        </span>
                        <AdminInput
                          disabled={!canManageSettings || modalBusy}
                          max="90"
                          min="1"
                          onChange={(e) => setHoldDaysInput(e.target.value)}
                          step="1"
                          type="number"
                          value={holdDaysInput}
                        />
                      </label>
                    )}

                    <span className={styles.fieldHint}>
                      Changing the review period resets the maturity clock for all existing pending rewards from the time of update. You will be asked to confirm before saving.
                    </span>

                    {canManageSettings && (
                      <div className={styles.inlineActions}>
                        <AdminButton
                          disabled={modalBusy}
                          type="submit"
                          variant="primary"
                        >
                          Update Reward Hold Policy
                        </AdminButton>
                      </div>
                    )}
                  </form>
                </div>
              </AdminCard>

              <AdminCard
                title="Global Referral Policy & Compliance Settings"
                description="Controlled exclusively by Super Admin. All limits are enforced atomically on the server in paise."
              >
              {!canManageSettings && (
                <AdminNotice tone="warning">
                  Read-only view: only a Super Admin (`settings.manage`) can modify global referral limits and compliance settings.
                </AdminNotice>
              )}
              <form className={styles.page} onSubmit={handleSaveSettings}>
                <div className={styles.formGrid}>
                  <label className={styles.checkboxRow}>
                    <input
                      checked={referralsEnabled}
                      disabled={!canManageSettings || savingSettings}
                      onChange={(e) => setReferralsEnabled(e.target.checked)}
                      type="checkbox"
                    />
                    <span>Enable referral coupon program</span>
                  </label>

                  <div className={styles.checkboxRow}>
                    <span>
                      <strong>Unlimited repeat coupon usage enabled:</strong> Students may reuse eligible referral coupons across unlimited purchases and renewals.
                    </span>
                  </div>

                  <label className={styles.checkboxRow}>
                    <input
                      checked={excludeUpgrades}
                      disabled={!canManageSettings || savingSettings}
                      onChange={(e) => setExcludeUpgrades(e.target.checked)}
                      type="checkbox"
                    />
                    <span>Exclude subscription upgrades</span>
                  </label>
                </div>

                <div className={styles.formGrid}>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Reward Pool (₹)</span>
                    <AdminInput
                      disabled={!canManageSettings || savingSettings}
                      min="0"
                      onChange={(e) => setRewardPoolRupees(e.target.value)}
                      step="1"
                      type="number"
                      value={rewardPoolRupees}
                    />
                  </label>

                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Max Friend Discount (₹)</span>
                    <AdminInput
                      disabled={!canManageSettings || savingSettings}
                      min="0"
                      onChange={(e) => setMaxDiscountRupees(e.target.value)}
                      step="1"
                      type="number"
                      value={maxDiscountRupees}
                    />
                  </label>

                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Max Referrer Reward (₹)</span>
                    <AdminInput
                      disabled={!canManageSettings || savingSettings}
                      min="0"
                      onChange={(e) => setMaxRewardRupees(e.target.value)}
                      step="1"
                      type="number"
                      value={maxRewardRupees}
                    />
                  </label>

                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Minimum Payable Order Amount (₹)</span>
                    <AdminInput
                      disabled={!canManageSettings || savingSettings}
                      min="1"
                      onChange={(e) => setMinPayableRupees(e.target.value)}
                      step="1"
                      type="number"
                      value={minPayableRupees}
                    />
                  </label>

                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Max Active Coupons / User</span>
                    <AdminInput
                      disabled={!canManageSettings || savingSettings}
                      min="1"
                      onChange={(e) => setMaxActiveCoupons(e.target.value)}
                      step="1"
                      type="number"
                      value={maxActiveCoupons}
                    />
                  </label>

                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Minimum Withdrawal Threshold (₹)</span>
                    <AdminInput
                      disabled={!canManageSettings || savingSettings}
                      min="1"
                      onChange={(e) => setMinWithdrawalRupees(e.target.value)}
                      step="1"
                      type="number"
                      value={minWithdrawalRupees}
                    />
                  </label>
                </div>

                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Payout Compliance Hold Message</span>
                  <AdminInput
                    disabled={!canManageSettings || savingSettings}
                    maxLength={480}
                    onChange={(e) => setKycHoldReason(e.target.value)}
                    value={kycHoldReason}
                  />
                  <span className={styles.fieldHint}>
                    Withdrawals remain permanently disabled (`withdrawals_enabled = false`) until separate payout compliance sign-off.
                  </span>
                </label>

                {canManageSettings && (
                  <div className={styles.inlineActions}>
                    <AdminButton
                      disabled={savingSettings}
                      type="submit"
                      variant="primary"
                    >
                      {savingSettings ? "Saving..." : "Save Referral Policy"}
                    </AdminButton>
                  </div>
                )}
              </form>
            </AdminCard>
            </>
          )}

          {activeTab === "audit" && (
            <AdminCard
              title="Referral & Wallet Audit History"
              description="Immutable administrative governance log entries."
            >
              <AdminTable
                columns={auditColumns}
                rows={data.auditLogs}
                rowKey={(row) => row.id}
              />
            </AdminCard>
          )}
        </>
      )}

      <AdminDialog
        open={confirmModal !== null}
        title={
          confirmModal?.kind === "coupon"
            ? confirmModal.disable
              ? `Disable coupon ${confirmModal.coupon.code}?`
              : `Re-enable coupon ${confirmModal.coupon.code}?`
            : confirmModal?.kind === "wallet"
              ? confirmModal.freeze
                ? `Freeze wallet for ${confirmModal.wallet.userLabel}?`
                : `Unfreeze wallet for ${confirmModal.wallet.userLabel}?`
              : confirmModal?.kind === "settle"
                ? `Mark as Paid & Settle (${formatPaise(confirmModal.withdrawal.amountPaise)})`
                : confirmModal?.kind === "withdrawal"
                  ? `Set withdrawal status to ${confirmModal.targetStatus.replace(/_/g, " ")}?`
                  : confirmModal?.kind === "rewardHold"
                    ? "Confirm reward review hold policy change?"
                    : "Confirm action"
        }
        onClose={() => {
          if (!modalBusy) setConfirmModal(null);
        }}
        actions={
          <>
            <AdminButton disabled={modalBusy} onClick={() => setConfirmModal(null)}>
              Cancel
            </AdminButton>
            <AdminButton
              disabled={
                modalBusy ||
                (confirmModal?.kind === "settle" &&
                  (payoutsLocked || settlementRefInput.trim().length < 6))
              }
              onClick={() => void handleConfirmModalAction()}
              variant={
                (confirmModal?.kind === "coupon" && confirmModal.disable) ||
                (confirmModal?.kind === "wallet" && confirmModal.freeze) ||
                (confirmModal?.kind === "withdrawal" &&
                  confirmModal.targetStatus === "rejected")
                  ? "danger"
                  : "primary"
              }
            >
              {modalBusy
                ? "Applying..."
                : confirmModal?.kind === "settle"
                  ? "Mark as Paid & Settle"
                  : "Confirm"}
            </AdminButton>
          </>
        }
      >
        {confirmModal?.kind === "rewardHold" ? (
          <div className={styles.page}>
            <p className={styles.subtext}>
              Current setting:{" "}
              <strong>
                {confirmModal.currentRewardHoldDays === null
                  ? "Indefinite Pending (NULL)"
                  : `${confirmModal.currentRewardHoldDays} day(s)`}
              </strong>
              {" -> "}New setting:{" "}
              <strong>
                {confirmModal.nextRewardHoldDays === null
                  ? "Indefinite Pending (NULL)"
                  : `${confirmModal.nextRewardHoldDays} day(s)`}
              </strong>
              .
            </p>
            <AdminNotice tone="warning">
              Changing the review period resets the maturity clock (`available_after`) for all currently pending rewards from now and records this update in `admin_audit_logs`.
            </AdminNotice>
          </div>
        ) : confirmModal?.kind === "settle" ? (
          <div className={styles.page}>
            <p className={styles.subtext}>
              Student: <strong>{confirmModal.withdrawal.userLabel}</strong> · Amount:{" "}
              <strong>{formatPaise(confirmModal.withdrawal.amountPaise)}</strong>
            </p>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>
                Verified External Payment Reference (6–120 chars)
              </span>
              <AdminInput
                disabled={modalBusy || payoutsLocked}
                maxLength={120}
                onChange={(e) => setSettlementRefInput(e.target.value)}
                placeholder="Enter verified settlement reference"
                value={settlementRefInput}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Settlement Note (optional)</span>
              <AdminInput
                disabled={modalBusy || payoutsLocked}
                maxLength={300}
                onChange={(e) => setModalReason(e.target.value)}
                placeholder="Record administrative note for audit trail"
                value={modalReason}
              />
            </label>
          </div>
        ) : (
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Reason / Audit Note (optional)</span>
            <AdminInput
              disabled={modalBusy}
              maxLength={300}
              onChange={(e) => setModalReason(e.target.value)}
              placeholder="Record administrative reason for audit trail"
              value={modalReason}
            />
          </label>
        )}
      </AdminDialog>
    </main>
  );
}
