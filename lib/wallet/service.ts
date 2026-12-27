import "server-only";

import {
  emitWithdrawalCancelledNotification,
  emitWithdrawalRequestedNotification,
} from "@/lib/notifications";
import {
  EMPTY_WALLET_ACCOUNT,
  formatPaise,
  type NavbarWalletSummary,
  type StudentReferralHistoryItem,
  type StudentWalletSnapshot,
  type WalletAccountSummary,
  type WalletTransactionItem,
  type WithdrawalRequestItem,
} from "@/lib/referrals/pricing";
import {
  getReferralSettingsPublic,
  getUserReferrerEligibility,
  isReferralSchemaUnavailableError,
  mapCouponRow,
  mapReferralRpcError,
} from "@/lib/referrals/service";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isRecord, isUuid } from "@/lib/support";

function mapWalletAccount(
  row: Record<string, unknown> | null | undefined,
): WalletAccountSummary {
  if (!row) return { ...EMPTY_WALLET_ACCOUNT };
  return {
    availableBalancePaise: Number(row.available_balance_paise ?? 0),
    reservedBalancePaise: Number(row.reserved_balance_paise ?? 0),
    pendingBalancePaise: Number(row.pending_balance_paise ?? 0),
    lifetimeEarnedPaise: Number(row.lifetime_earned_paise ?? 0),
    lifetimeReversedPaise: Number(row.lifetime_reversed_paise ?? 0),
    withdrawnTotalPaise: Number(row.withdrawn_total_paise ?? 0),
    clawbackDeficitPaise: Number(row.clawback_deficit_paise ?? 0),
    isFrozen: row.is_frozen === true,
    freezeReason: typeof row.freeze_reason === "string" ? row.freeze_reason : null,
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

function sanitizeLedgerReason(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.toLowerCase();
  if (normalized === "payment_refunded" || normalized === "razorpay_refund") {
    return "Refund reversal adjustment";
  }
  if (normalized === "student_cancelled" || normalized === "cancelled_by_student") {
    return "Withdrawal cancelled — reserved amount released to available balance";
  }
  if (normalized === "rejected_by_admin") {
    return "Withdrawal rejected — reserved amount released to available balance";
  }
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function isLedgerInt(value: unknown): value is number {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return Number.isSafeInteger(Number(value.trim()));
  }
  return false;
}

export function maskStudentLabel(name: string | null | undefined, userId: string): string {
  const clean = typeof name === "string" ? name.trim() : "";
  if (clean.length >= 2) {
    const first = clean.charAt(0);
    const last = clean.charAt(clean.length - 1);
    return `${first}***${last}`;
  }
  const shortId = userId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase();
  return `Student #${shortId || "USER"}`;
}

export class WalletServiceUnavailableError extends Error {
  constructor(message = "Unable to load wallet balance.") {
    super(message);
    this.name = "WalletServiceUnavailableError";
  }
}

export function buildNavbarWalletSummary(params: {
  wallet: WalletAccountSummary;
  settings: Awaited<ReturnType<typeof getReferralSettingsPublic>>["settings"];
  eligibility: Awaited<ReturnType<typeof getUserReferrerEligibility>>["eligibility"];
  activeCouponCode: string | null;
  schemaUnavailable: boolean;
}): NavbarWalletSummary {
  const { wallet, settings, eligibility, activeCouponCode, schemaUnavailable } = params;
  return {
    schemaUnavailable,
    availableBalancePaise: wallet.availableBalancePaise,
    reservedBalancePaise: wallet.reservedBalancePaise,
    pendingBalancePaise: wallet.pendingBalancePaise,
    totalEarningsPaise: wallet.lifetimeEarnedPaise,
    withdrawnTotalPaise: wallet.withdrawnTotalPaise,
    clawbackDeficitPaise: wallet.clawbackDeficitPaise,
    isFrozen: wallet.isFrozen,
    referralsEnabled: settings.referralsEnabled,
    isEligible: schemaUnavailable ? false : eligibility.isEligible,
    hasActivePremium: eligibility.hasActivePremium,
    eligibilityReason: schemaUnavailable
      ? eligibility.reason ??
        "Referral and wallet database setup is pending activation on this database environment."
      : !settings.referralsEnabled
        ? "Referral coupon creation is currently paused by an administrator."
        : eligibility.reason,
    activeCouponCode: schemaUnavailable ? null : activeCouponCode,
    withdrawalsEnabled: settings.withdrawalsEnabled,
    kycHoldActive: settings.kycHoldActive,
  };
}

async function loadAuthoritativeWalletCore(userId: string) {
  const [
    { settings, schemaUnavailable: settingsUnavailable },
    { eligibility, schemaUnavailable: eligibilityUnavailable },
    walletRes,
    couponsRes,
  ] = await Promise.all([
    getReferralSettingsPublic(),
    getUserReferrerEligibility(userId),
    supabaseAdmin
      .from("wallet_accounts")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle(),
    supabaseAdmin
      .from("referral_coupons")
      .select("*")
      .eq("owner_user_id", userId)
      .order("created_at", { ascending: false }),
  ]);

  if (
    settingsUnavailable ||
    eligibilityUnavailable ||
    isReferralSchemaUnavailableError(walletRes.error) ||
    isReferralSchemaUnavailableError(couponsRes.error)
  ) {
    return {
      schemaUnavailable: true as const,
      settings,
      eligibility: {
        ...eligibility,
        isEligible: false,
        reason:
          eligibility.reason ??
          "Referral and wallet database setup is pending activation on this database environment.",
      },
      wallet: { ...EMPTY_WALLET_ACCOUNT },
      couponRows: [] as ReturnType<typeof mapCouponRow>[],
      activeCouponCode: null,
    };
  }

  if (walletRes.error || couponsRes.error) {
    throw new WalletServiceUnavailableError("Unable to load wallet balance.");
  }

  const wallet = mapWalletAccount((walletRes.data as Record<string, unknown> | null) ?? null);
  const couponRows = Array.isArray(couponsRes.data)
    ? couponsRes.data.filter(isRecord).map(mapCouponRow)
    : [];
  const activeCoupon = couponRows.find((row) => row.isActive && !row.adminDisabled);

  return {
    schemaUnavailable: false as const,
    settings,
    eligibility,
    wallet,
    couponRows,
    activeCouponCode: activeCoupon?.code ?? null,
  };
}

export async function getNavbarWalletSummary(
  userId: string,
): Promise<NavbarWalletSummary> {
  if (!isUuid(userId)) {
    const { settings } = await getReferralSettingsPublic();
    return buildNavbarWalletSummary({
      wallet: { ...EMPTY_WALLET_ACCOUNT },
      settings,
      eligibility: {
        isEligible: false,
        hasActivePremium: false,
        hasQualifyingFirstPaidPurchase: false,
        activeCouponCount: 0,
        maxActiveCoupons: 1,
        reason: "Unable to verify student account.",
      },
      activeCouponCode: null,
      schemaUnavailable: true,
    });
  }

  const core = await loadAuthoritativeWalletCore(userId);
  return buildNavbarWalletSummary({
    wallet: core.wallet,
    settings: core.settings,
    eligibility: core.eligibility,
    activeCouponCode: core.activeCouponCode,
    schemaUnavailable: core.schemaUnavailable,
  });
}

export async function getStudentWalletSnapshot(
  userId: string,
): Promise<StudentWalletSnapshot> {
  if (!isUuid(userId)) {
    const { settings } = await getReferralSettingsPublic();
    return {
      schemaUnavailable: true,
      wallet: { ...EMPTY_WALLET_ACCOUNT },
      settings,
      eligibility: {
        isEligible: false,
        hasActivePremium: false,
        hasQualifyingFirstPaidPurchase: false,
        activeCouponCount: 0,
        maxActiveCoupons: 1,
        reason: "Unable to verify student account.",
      },
      coupons: [],
      stats: {
        totalReferrals: 0,
        successfulReferrals: 0,
        pendingReferrals: 0,
        reversedReferrals: 0,
        adminReviewReferrals: 0,
      },
      referrals: [],
      pendingReferrals: [],
      transactions: [],
      withdrawals: [],
    };
  }

  const core = await loadAuthoritativeWalletCore(userId);

  if (core.schemaUnavailable) {
    return {
      schemaUnavailable: true,
      wallet: core.wallet,
      settings: core.settings,
      eligibility: core.eligibility,
      coupons: [],
      stats: {
        totalReferrals: 0,
        successfulReferrals: 0,
        pendingReferrals: 0,
        reversedReferrals: 0,
        adminReviewReferrals: 0,
      },
      referrals: [],
      pendingReferrals: [],
      transactions: [],
      withdrawals: [],
    };
  }

  const [attributionsRes, rewardsRes, txRes, withdrawalsRes] =
    await Promise.all([
      supabaseAdmin
        .from("referral_attributions")
        .select(
          "id, coupon_id, referred_user_id, plan_id, original_amount_paise, discount_paise, final_amount_paise, reward_paise, status, created_at, applied_at, reversed_at",
        )
        .eq("referrer_user_id", userId)
        .order("created_at", { ascending: false })
        .limit(200),
      supabaseAdmin
        .from("referral_rewards")
        .select(
          "id, attribution_id, gross_reward_paise, clawback_offset_paise, net_credited_paise, status, available_after, available_at",
        )
        .eq("referrer_user_id", userId)
        .order("created_at", { ascending: false })
        .limit(200),
      supabaseAdmin
        .from("wallet_transactions")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(200),
      supabaseAdmin
        .from("withdrawal_requests")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);

  const anyMissing =
    isReferralSchemaUnavailableError(attributionsRes.error) ||
    isReferralSchemaUnavailableError(rewardsRes.error) ||
    isReferralSchemaUnavailableError(txRes.error) ||
    isReferralSchemaUnavailableError(withdrawalsRes.error);

  if (anyMissing) {
    return {
      schemaUnavailable: true,
      wallet: { ...EMPTY_WALLET_ACCOUNT },
      settings: core.settings,
      eligibility: core.eligibility,
      coupons: [],
      stats: {
        totalReferrals: 0,
        successfulReferrals: 0,
        pendingReferrals: 0,
        reversedReferrals: 0,
        adminReviewReferrals: 0,
      },
      referrals: [],
      pendingReferrals: [],
      transactions: [],
      withdrawals: [],
    };
  }

  const { settings, eligibility, couponRows } = core;
  const couponMap = new Map(couponRows.map((c) => [c.id, c.code]));

  const attrRows = Array.isArray(attributionsRes.data) ? attributionsRes.data : [];
  const rewardRows = Array.isArray(rewardsRes.data) ? rewardsRes.data : [];
  const rewardByAttrId = new Map<
    string,
    {
      rewardId: string | null;
      netCreditedPaise: number;
      clawbackOffsetPaise: number;
      rewardStatus: string;
      availableAfter: string | null;
      availableAt: string | null;
    }
  >();
  const rewardStatusById = new Map<string, string>();
  for (const r of rewardRows) {
    const rewardStatus = typeof r.status === "string" ? r.status : "pending";
    if (typeof r.id === "string") {
      rewardStatusById.set(r.id, rewardStatus);
    }
    if (typeof r.attribution_id === "string") {
      rewardByAttrId.set(r.attribution_id, {
        rewardId: typeof r.id === "string" ? r.id : null,
        netCreditedPaise: Number(r.net_credited_paise ?? 0),
        clawbackOffsetPaise: Number(r.clawback_offset_paise ?? 0),
        rewardStatus,
        availableAfter: typeof r.available_after === "string" ? r.available_after : null,
        availableAt: typeof r.available_at === "string" ? r.available_at : null,
      });
    }
  }

  const planIds = Array.from(
    new Set(attrRows.map((row) => row.plan_id).filter((id): id is string => typeof id === "string")),
  );
  const referredUserIds = Array.from(
    new Set(
      attrRows
        .map((row) => row.referred_user_id)
        .filter((id): id is string => typeof id === "string"),
    ),
  );

  const [plansRes, profilesRes] = await Promise.all([
    planIds.length > 0
      ? supabaseAdmin.from("plans").select("id, code, name").in("id", planIds)
      : Promise.resolve({ data: [], error: null }),
    referredUserIds.length > 0
      ? supabaseAdmin.from("profiles").select("id, full_name").in("id", referredUserIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const planMap = new Map<string, { code: string; name: string }>();
  for (const plan of Array.isArray(plansRes.data) ? plansRes.data : []) {
    if (typeof plan.id === "string") {
      planMap.set(plan.id, {
        code: typeof plan.code === "string" ? plan.code : "",
        name: typeof plan.name === "string" ? plan.name : "Premium",
      });
    }
  }

  const profileMap = new Map<string, string | null>();
  for (const prof of Array.isArray(profilesRes.data) ? profilesRes.data : []) {
    if (typeof prof.id === "string") {
      profileMap.set(prof.id, typeof prof.full_name === "string" ? prof.full_name : null);
    }
  }

  const allReferrals: StudentReferralHistoryItem[] = attrRows.map((row) => {
    const planInfo = typeof row.plan_id === "string" ? planMap.get(row.plan_id) : undefined;
    const rewardInfo =
      typeof row.id === "string" ? rewardByAttrId.get(row.id) : undefined;
    const referredUid = String(row.referred_user_id ?? "");
    return {
      attributionId: String(row.id ?? ""),
      couponCode: couponMap.get(String(row.coupon_id ?? "")) ?? "COUPON",
      planCode: planInfo?.code ?? null,
      planName: planInfo?.name ?? null,
      referredLabel: maskStudentLabel(profileMap.get(referredUid), referredUid),
      originalAmountPaise: Number(row.original_amount_paise ?? 0),
      discountPaise: Number(row.discount_paise ?? 0),
      finalAmountPaise: Number(row.final_amount_paise ?? 0),
      rewardPaise: Number(row.reward_paise ?? 0),
      netCreditedPaise: rewardInfo?.netCreditedPaise ?? Number(row.reward_paise ?? 0),
      clawbackOffsetPaise: rewardInfo?.clawbackOffsetPaise ?? 0,
      status: String(row.status ?? "reserved"),
      rewardStatus: rewardInfo?.rewardStatus ?? null,
      availableAfter: rewardInfo?.availableAfter ?? null,
      availableAt: rewardInfo?.availableAt ?? null,
      createdAt: typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
      appliedAt: typeof row.applied_at === "string" ? row.applied_at : null,
      reversedAt: typeof row.reversed_at === "string" ? row.reversed_at : null,
    };
  });

  const pendingReferrals = allReferrals.filter(
    (r) => r.rewardStatus === "pending" || r.status === "reserved",
  );
  const wallet: WalletAccountSummary = {
    ...core.wallet,
  };

  const successfulReferrals = allReferrals.filter((r) => r.status === "applied").length;
  const reversedReferrals = allReferrals.filter((r) => r.status === "reversed").length;
  const adminReviewReferrals = allReferrals.filter(
    (r) => r.status === "admin_review" || r.rewardStatus === "admin_review",
  ).length;

  const transactions: WalletTransactionItem[] = (
    Array.isArray(txRes.data) ? txRes.data : []
  ).map((tx) => {
    const meta = isRecord(tx.metadata) ? tx.metadata : {};
    const entryType = String(tx.entry_type ?? "");
    const amountPaise = Number(tx.amount_paise ?? 0);
    const deficitDeltaPaise = Number(tx.deficit_delta_paise ?? 0);
    const pendingDeltaPaise = Number(tx.pending_delta_paise ?? 0);
    const reservedDeltaPaise = Number(tx.reserved_delta_paise ?? 0);
    const referenceId = typeof tx.reference_id === "string" ? tx.reference_id : null;
    const linkedRewardStatus = referenceId ? rewardStatusById.get(referenceId) : undefined;
    const isAdminReview =
      linkedRewardStatus === "admin_review" || entryType === "admin_adjustment";

    const isPendingCredit =
      entryType === "reward_credit" &&
      (pendingDeltaPaise > 0 || meta.state === "pending");

    const stateLabel = isAdminReview
      ? "Admin Review"
      : isPendingCredit
        ? "Reward Pending"
        : entryType === "reward_release" || entryType === "reward_credit"
          ? "Reward Available"
          : entryType === "reward_reversal"
            ? "Reward Reversed"
            : entryType === "withdrawal_hold"
              ? "Withdrawal Reserved"
              : entryType === "withdrawal_release"
                ? "Withdrawal Released"
                : entryType === "withdrawal_paid"
                  ? "Withdrawal Paid"
                  : entryType.replace(/_/g, " ");

    const safeReason = sanitizeLedgerReason(meta.reason);
    const hasAccurateRunningBalance =
      isLedgerInt(tx.balance_after_paise) &&
      isLedgerInt(tx.deficit_after_paise);

    const rawDesc =
      safeReason ??
      (isAdminReview
        ? "Under administrative review"
        : isPendingCredit
          ? "Verified reward in pending review hold"
          : entryType === "reward_release"
            ? deficitDeltaPaise < 0
              ? "Released to wallet after clawback deficit offset"
              : "Released to available balance"
            : entryType === "withdrawal_hold"
              ? "Reserved for pending withdrawal request"
              : entryType === "withdrawal_release"
                ? "Released back to available balance"
                : entryType === "withdrawal_paid"
                  ? typeof meta.payment_reference === "string"
                    ? `Settled payout (Ref: ${meta.payment_reference})`
                    : "Withdrawal settled & paid"
                  : typeof meta.coupon_code === "string"
                    ? `Coupon ${meta.coupon_code}`
                    : entryType === "reward_credit"
                      ? "Referral reward settlement"
                      : entryType === "reward_reversal"
                        ? meta.was_pending === true
                          ? "Pending reward cancelled on refund"
                          : "Refund reversal adjustment"
                        : entryType.replace(/_/g, " "));

    return {
      id: String(tx.id ?? ""),
      entryType,
      direction: tx.direction === "debit" ? "debit" : "credit",
      amountPaise,
      deficitDeltaPaise,
      pendingDeltaPaise,
      reservedDeltaPaise,
      balanceAfterPaise: hasAccurateRunningBalance
        ? Number(tx.balance_after_paise)
        : 0,
      pendingBalanceAfterPaise: Number(tx.pending_balance_after_paise ?? 0),
      reservedBalanceAfterPaise: Number(tx.reserved_balance_after_paise ?? 0),
      deficitAfterPaise: hasAccurateRunningBalance
        ? Number(tx.deficit_after_paise)
        : 0,
      referenceType: String(tx.reference_type ?? ""),
      referenceId,
      stateLabel,
      isAdminReview,
      hasAccurateRunningBalance,
      description: rawDesc,
      createdAt: typeof tx.created_at === "string" ? tx.created_at : new Date().toISOString(),
    };
  });

  const withdrawals: WithdrawalRequestItem[] = (
    Array.isArray(withdrawalsRes.data) ? withdrawalsRes.data : []
  ).map((w) => ({
    id: String(w.id ?? ""),
    amountPaise: Number(w.amount_paise ?? 0),
    status: String(w.status ?? "hold_kyc_pending"),
    paymentReference: typeof w.payment_reference === "string" ? w.payment_reference : null,
    holdReason: typeof w.hold_reason === "string" ? w.hold_reason : null,
    adminNotes: typeof w.admin_notes === "string" ? w.admin_notes : null,
    requestedAt: typeof w.created_at === "string" ? w.created_at : new Date().toISOString(),
    reviewedAt: typeof w.reviewed_at === "string" ? w.reviewed_at : null,
    settledAt: typeof w.settled_at === "string" ? w.settled_at : null,
    cancelledAt: typeof w.cancelled_at === "string" ? w.cancelled_at : null,
    updatedAt: typeof w.updated_at === "string" ? w.updated_at : new Date().toISOString(),
  }));

  return {
    schemaUnavailable: false,
    wallet,
    settings,
    eligibility,
    coupons: couponRows,
    stats: {
      totalReferrals: allReferrals.filter((r) => r.status !== "released").length,
      successfulReferrals,
      pendingReferrals: pendingReferrals.length,
      reversedReferrals,
      adminReviewReferrals,
    },
    referrals: allReferrals,
    pendingReferrals,
    transactions,
    withdrawals,
  };
}

/**
 * Compliance-gated wrapper for student withdrawal request preparation & reservation.
 * Rejects immediately with 403 while `withdrawalsEnabled = false` or `kycHoldActive = true`.
 */
export async function createStudentWithdrawalRequest(params: {
  userId: string;
  amountPaise: number;
}) {
  if (!isUuid(params.userId)) {
    return { ok: false as const, status: 400 as const, error: "Invalid user ID." };
  }
  if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
    return {
      ok: false as const,
      status: 400 as const,
      error: "Provide a valid positive withdrawal amount in whole paise.",
    };
  }

  const { settings, schemaUnavailable } = await getReferralSettingsPublic();
  if (schemaUnavailable) {
    return {
      ok: false as const,
      status: 503 as const,
      error: "Wallet database setup is pending activation.",
    };
  }

  if (!settings.withdrawalsEnabled || settings.kycHoldActive) {
    return {
      ok: false as const,
      status: 403 as const,
      error: settings.kycHoldReason,
    };
  }

  if (params.amountPaise < settings.minWithdrawalPaise) {
    return {
      ok: false as const,
      status: 400 as const,
      error: `Minimum withdrawal amount is ${formatPaise(settings.minWithdrawalPaise)}.`,
    };
  }

  const { data, error } = await supabaseAdmin.rpc(
    "create_withdrawal_request_with_reservation",
    {
      p_user_id: params.userId,
      p_amount_paise: params.amountPaise,
    },
  );

  const row = Array.isArray(data) ? data[0] : data;
  if (error || !isRecord(row)) {
    const mapped = mapReferralRpcError(
      error,
      "Unable to prepare withdrawal request.",
    );
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  const withdrawalId = String(row.id ?? "");
  const amountPaise = Number(row.amount_paise ?? params.amountPaise);
  if (withdrawalId && amountPaise > 0) {
    await emitWithdrawalRequestedNotification({
      userId: params.userId,
      withdrawalId,
      amountPaise,
    });
  }

  return {
    ok: true as const,
    withdrawal: {
      id: withdrawalId,
      amountPaise,
      status: String(row.status ?? "requested"),
      paymentReference:
        typeof row.payment_reference === "string" ? row.payment_reference : null,
      holdReason: typeof row.hold_reason === "string" ? row.hold_reason : null,
      adminNotes: typeof row.admin_notes === "string" ? row.admin_notes : null,
      requestedAt:
        typeof row.created_at === "string"
          ? row.created_at
          : new Date().toISOString(),
      reviewedAt: typeof row.reviewed_at === "string" ? row.reviewed_at : null,
      settledAt: typeof row.settled_at === "string" ? row.settled_at : null,
      cancelledAt: typeof row.cancelled_at === "string" ? row.cancelled_at : null,
      updatedAt:
        typeof row.updated_at === "string"
          ? row.updated_at
          : new Date().toISOString(),
    } satisfies WithdrawalRequestItem,
  };
}

/**
 * Compliance-gated wrapper to cancel an owner's non-settled withdrawal request
 * and release reserved balance back into available balance.
 */
export async function cancelStudentWithdrawalRequest(params: {
  userId: string;
  withdrawalId: string;
  reason?: string;
}) {
  if (!isUuid(params.userId) || !isUuid(params.withdrawalId)) {
    return { ok: false as const, status: 400 as const, error: "Invalid withdrawal ID." };
  }

  const { settings, schemaUnavailable } = await getReferralSettingsPublic();
  if (schemaUnavailable) {
    return {
      ok: false as const,
      status: 503 as const,
      error: "Wallet database setup is pending activation.",
    };
  }

  if (!settings.withdrawalsEnabled || settings.kycHoldActive) {
    return {
      ok: false as const,
      status: 403 as const,
      error: settings.kycHoldReason,
    };
  }

  const { data, error } = await supabaseAdmin.rpc(
    "cancel_own_withdrawal_request",
    {
      p_user_id: params.userId,
      p_withdrawal_id: params.withdrawalId,
      p_reason: params.reason ?? null,
    },
  );

  const row = Array.isArray(data) ? data[0] : data;
  if (error || !isRecord(row)) {
    const mapped = mapReferralRpcError(
      error,
      "Unable to cancel withdrawal request.",
    );
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  const cancelledId = String(row.id ?? "");
  const cancelledAmountPaise = Number(row.amount_paise ?? 0);
  if (cancelledId && cancelledAmountPaise > 0) {
    await emitWithdrawalCancelledNotification({
      userId: params.userId,
      withdrawalId: cancelledId,
      amountPaise: cancelledAmountPaise,
    });
  }

  return {
    ok: true as const,
    withdrawal: {
      id: cancelledId,
      amountPaise: cancelledAmountPaise,
      status: String(row.status ?? "cancelled"),
      paymentReference:
        typeof row.payment_reference === "string" ? row.payment_reference : null,
      holdReason: typeof row.hold_reason === "string" ? row.hold_reason : null,
      adminNotes: typeof row.admin_notes === "string" ? row.admin_notes : null,
      requestedAt:
        typeof row.created_at === "string"
          ? row.created_at
          : new Date().toISOString(),
      reviewedAt: typeof row.reviewed_at === "string" ? row.reviewed_at : null,
      settledAt: typeof row.settled_at === "string" ? row.settled_at : null,
      cancelledAt: typeof row.cancelled_at === "string" ? row.cancelled_at : null,
      updatedAt:
        typeof row.updated_at === "string"
          ? row.updated_at
          : new Date().toISOString(),
    } satisfies WithdrawalRequestItem,
  };
}
