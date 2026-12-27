import "server-only";

import {
  emitReferralCouponAdminDisabledNotification,
  emitWithdrawalReviewedNotification,
  emitWithdrawalSettledNotification,
} from "@/lib/notifications";
import {
  DEFAULT_REFERRAL_SETTINGS,
  rupeesToPaise,
  type ReferralSettingsPublic,
} from "@/lib/referrals/pricing";
import {
  getReferralSettingsPublic,
  isReferralSchemaUnavailableError,
  mapReferralRpcError,
  mapReferralSettingsRow,
} from "@/lib/referrals/service";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isRecord, isUuid } from "@/lib/support";

export type AdminReferralCouponRow = {
  id: string;
  ownerUserId: string;
  ownerName: string | null;
  ownerEmail: string | null;
  code: string;
  discountPaise: number;
  rewardPaise: number;
  isActive: boolean;
  adminDisabled: boolean;
  disableReason: string | null;
  redemptionsCount: number;
  createdAt: string;
  updatedAt: string;
};

export type AdminReferralTransactionRow = {
  id: string;
  paymentOrderId: string;
  couponCode: string;
  referrerUserId: string;
  referrerLabel: string;
  referredUserId: string;
  referredLabel: string;
  originalAmountPaise: number;
  discountPaise: number;
  finalAmountPaise: number;
  rewardPaise: number;
  netCreditedPaise: number | null;
  clawbackOffsetPaise: number | null;
  status: string;
  rewardStatus: string | null;
  reversalReason: string | null;
  availableAfter: string | null;
  availableAt: string | null;
  createdAt: string;
  appliedAt: string | null;
  reversedAt: string | null;
};

export type AdminWalletAccountRow = {
  userId: string;
  userLabel: string;
  userEmail: string | null;
  availableBalancePaise: number;
  reservedBalancePaise: number;
  pendingBalancePaise: number;
  lifetimeEarnedPaise: number;
  lifetimeReversedPaise: number;
  withdrawnTotalPaise: number;
  clawbackDeficitPaise: number;
  isFrozen: boolean;
  freezeReason: string | null;
  updatedAt: string;
};

export type AdminWalletLedgerRow = {
  id: string;
  userId: string;
  userLabel: string;
  entryType: string;
  direction: string;
  amountPaise: number;
  deficitDeltaPaise: number;
  pendingDeltaPaise: number;
  reservedDeltaPaise: number;
  balanceAfterPaise: number;
  pendingBalanceAfterPaise: number;
  reservedBalanceAfterPaise: number;
  deficitAfterPaise: number;
  referenceType: string;
  referenceId: string | null;
  idempotencyKey: string;
  createdAt: string;
};

export type AdminWithdrawalRow = {
  id: string;
  userId: string;
  userLabel: string;
  userEmail: string | null;
  amountPaise: number;
  status: string;
  paymentReference: string | null;
  holdReason: string | null;
  adminNotes: string | null;
  walletAvailablePaise: number;
  walletReservedPaise: number;
  walletPendingPaise: number;
  walletEarnedPaise: number;
  reviewedAt: string | null;
  settledAt: string | null;
  createdAt: string;
};

export type AdminCustomerPaymentRow = {
  id: string;
  userId: string;
  userLabel: string;
  userEmail: string | null;
  purpose: "subscription" | "tip";
  planCode: string | null;
  planName: string | null;
  provider: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  originalAmountPaise: number;
  discountPaise: number;
  finalAmountPaise: number;
  currency: string;
  status: string;
  couponCode: string | null;
  paidAt: string | null;
  createdAt: string;
};

export type AdminFinancialReportSummary = {
  grossOrderRevenuePaise: number;
  paidOrdersCount: number;
  refundedOrdersCount: number;
  tipOrdersCount: number;
  tipRevenuePaise: number;
  couponDiscountsPaise: number;
  netSubscriptionReceiptsPaise: number;
  grossCommissionsPaise: number;
  pendingCommissionLiabilityPaise: number;
  availableCommissionLiabilityPaise: number;
  reservedWithdrawalLiabilityPaise: number;
  totalWithdrawnPaise: number;
  reversedCommissionsPaise: number;
  outstandingClawbackDeficitPaise: number;
};

export type AdminReferralAuditRow = {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  adminLabel: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type AdminSuspiciousFlag = {
  kind: "admin_review" | "clawback_deficit" | "frozen_wallet";
  title: string;
  detail: string;
  referenceId: string;
};

export type AdminReferralsDashboardData = {
  schemaUnavailable: boolean;
  overview: {
    totalReferrals: number;
    successfulReferrals: number;
    pendingReferrals: number;
    reversedReferrals: number;
    adminReviewReferrals: number;
    pendingRewardsPaise: number;
    settledRewardsPaise: number;
    totalDiscountsPaise: number;
    totalRewardLiabilityPaise: number;
    totalReservedWithdrawalLiabilityPaise: number;
    totalWithdrawnPaise: number;
    totalClawbackDeficitPaise: number;
    grossCustomerRevenuePaise: number;
    paidCustomerOrdersCount: number;
  };
  financialReport: AdminFinancialReportSummary;
  settings: ReferralSettingsPublic;
  customerPayments: AdminCustomerPaymentRow[];
  coupons: AdminReferralCouponRow[];
  transactions: AdminReferralTransactionRow[];
  wallets: AdminWalletAccountRow[];
  ledgerEntries: AdminWalletLedgerRow[];
  withdrawals: AdminWithdrawalRow[];
  suspiciousFlags: AdminSuspiciousFlag[];
  auditLogs: AdminReferralAuditRow[];
};

const EMPTY_OVERVIEW = {
  totalReferrals: 0,
  successfulReferrals: 0,
  pendingReferrals: 0,
  reversedReferrals: 0,
  adminReviewReferrals: 0,
  pendingRewardsPaise: 0,
  settledRewardsPaise: 0,
  totalDiscountsPaise: 0,
  totalRewardLiabilityPaise: 0,
  totalReservedWithdrawalLiabilityPaise: 0,
  totalWithdrawnPaise: 0,
  totalClawbackDeficitPaise: 0,
  grossCustomerRevenuePaise: 0,
  paidCustomerOrdersCount: 0,
};

const EMPTY_FINANCIAL_REPORT: AdminFinancialReportSummary = {
  grossOrderRevenuePaise: 0,
  paidOrdersCount: 0,
  refundedOrdersCount: 0,
  tipOrdersCount: 0,
  tipRevenuePaise: 0,
  couponDiscountsPaise: 0,
  netSubscriptionReceiptsPaise: 0,
  grossCommissionsPaise: 0,
  pendingCommissionLiabilityPaise: 0,
  availableCommissionLiabilityPaise: 0,
  reservedWithdrawalLiabilityPaise: 0,
  totalWithdrawnPaise: 0,
  reversedCommissionsPaise: 0,
  outstandingClawbackDeficitPaise: 0,
};

async function loadAuthEmailsByUserIds(
  userIds: string[],
): Promise<Map<string, string | null>> {
  const emailById = new Map<string, string | null>();
  if (userIds.length === 0) return emailById;

  const needed = new Set(userIds);
  const authAdmin = (
    supabaseAdmin as unknown as {
      auth?: {
        admin?: {
          listUsers?: (params: { page: number; perPage: number }) => Promise<{
            data?: { users?: Array<{ id?: string; email?: string | null }> } | null;
            error?: unknown;
          }>;
          getUserById?: (uid: string) => Promise<{
            data?: { user?: { id?: string; email?: string | null } | null } | null;
            error?: unknown;
          }>;
        };
      };
    }
  ).auth?.admin;

  if (typeof authAdmin?.listUsers === "function") {
    const perPage = 200;
    const maxPages = 5;
    for (let page = 1; page <= maxPages && needed.size > 0; page += 1) {
      try {
        const { data, error } = await authAdmin.listUsers({ page, perPage });
        if (error || !Array.isArray(data?.users)) break;

        for (const authUser of data.users) {
          if (typeof authUser.id === "string" && needed.has(authUser.id)) {
            emailById.set(
              authUser.id,
              typeof authUser.email === "string" && authUser.email.trim()
                ? authUser.email.trim()
                : null,
            );
            needed.delete(authUser.id);
          }
        }

        if (data.users.length < perPage) break;
      } catch {
        break;
      }
    }
  }

  if (needed.size > 0 && needed.size <= 25 && typeof authAdmin?.getUserById === "function") {
    await Promise.all(
      Array.from(needed).map(async (uid) => {
        try {
          const { data, error } = await authAdmin.getUserById!(uid);
          if (error || !data?.user) return;
          if (typeof data.user.email === "string" && data.user.email.trim()) {
            emailById.set(uid, data.user.email.trim());
          }
        } catch {
          // Missing or deleted auth user safely yields null email.
        }
      }),
    );
  }

  return emailById;
}

export async function getAdminReferralsDashboardData(
  searchQuery = "",
): Promise<AdminReferralsDashboardData> {
  const cleanSearch = searchQuery.trim().toLowerCase();

  const [
    settingsRes,
    couponsRes,
    attributionsRes,
    rewardsRes,
    walletsRes,
    ledgerRes,
    withdrawalsRes,
    auditRes,
    paymentOrdersRes,
    plansRes,
  ] = await Promise.all([
    supabaseAdmin
      .from("referral_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle(),
    supabaseAdmin
      .from("referral_coupons")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200),
    supabaseAdmin
      .from("referral_attributions")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(250),
    supabaseAdmin
      .from("referral_rewards")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(250),
    supabaseAdmin
      .from("wallet_accounts")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(200),
    supabaseAdmin
      .from("wallet_transactions")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200),
    supabaseAdmin
      .from("withdrawal_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100),
    supabaseAdmin
      .from("admin_audit_logs")
      .select("id, admin_user_id, action, target_type, target_id, metadata, created_at")
      .in("action", [
        "referral_settings.updated",
        "referral_reward_hold_policy.updated",
        "referral_coupon.disabled",
        "referral_coupon.enabled",
        "referral_coupon.admin_disabled",
        "referral_coupon.admin_enabled",
        "wallet.frozen",
        "wallet.unfrozen",
        "withdrawal.reviewed",
        "withdrawal.settled",
        "withdrawal.cancelled",
      ])
      .order("created_at", { ascending: false })
      .limit(50),
    supabaseAdmin
      .from("payment_orders")
      .select(
        "id, user_id, plan_id, provider, provider_order_id, provider_payment_id, amount, currency, status, metadata, paid_at, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(120),
    supabaseAdmin.from("plans").select("id, code, name"),
  ]);

  const schemaUnavailable =
    isReferralSchemaUnavailableError(settingsRes.error) ||
    isReferralSchemaUnavailableError(couponsRes.error) ||
    isReferralSchemaUnavailableError(attributionsRes.error) ||
    isReferralSchemaUnavailableError(rewardsRes.error) ||
    isReferralSchemaUnavailableError(walletsRes.error) ||
    isReferralSchemaUnavailableError(ledgerRes.error) ||
    isReferralSchemaUnavailableError(withdrawalsRes.error);

  if (schemaUnavailable) {
    return {
      schemaUnavailable: true,
      overview: { ...EMPTY_OVERVIEW },
      financialReport: { ...EMPTY_FINANCIAL_REPORT },
      settings: { ...DEFAULT_REFERRAL_SETTINGS },
      customerPayments: [],
      coupons: [],
      transactions: [],
      wallets: [],
      ledgerEntries: [],
      withdrawals: [],
      suspiciousFlags: [],
      auditLogs: [],
    };
  }

  const settings = mapReferralSettingsRow(
    (settingsRes.data as Record<string, unknown> | null) ?? null,
  );
  const couponRows = Array.isArray(couponsRes.data) ? couponsRes.data : [];
  const attrRows = Array.isArray(attributionsRes.data) ? attributionsRes.data : [];
  const rewardRows = Array.isArray(rewardsRes.data) ? rewardsRes.data : [];
  const walletRows = Array.isArray(walletsRes.data) ? walletsRes.data : [];
  const ledgerRows = Array.isArray(ledgerRes.data) ? ledgerRes.data : [];
  const withdrawalRows = Array.isArray(withdrawalsRes.data) ? withdrawalsRes.data : [];
  const auditRows = Array.isArray(auditRes.data) ? auditRes.data : [];
  const paymentOrderRows = Array.isArray(paymentOrdersRes.data)
    ? paymentOrdersRes.data
    : [];
  const planRows = Array.isArray(plansRes.data) ? plansRes.data : [];

  const userIds = new Set<string>();
  for (const c of couponRows) if (typeof c.owner_user_id === "string") userIds.add(c.owner_user_id);
  for (const a of attrRows) {
    if (typeof a.referrer_user_id === "string") userIds.add(a.referrer_user_id);
    if (typeof a.referred_user_id === "string") userIds.add(a.referred_user_id);
  }
  for (const w of walletRows) if (typeof w.user_id === "string") userIds.add(w.user_id);
  for (const l of ledgerRows) if (typeof l.user_id === "string") userIds.add(l.user_id);
  for (const wr of withdrawalRows) if (typeof wr.user_id === "string") userIds.add(wr.user_id);
  for (const au of auditRows) if (typeof au.admin_user_id === "string") userIds.add(au.admin_user_id);
  for (const po of paymentOrderRows) if (typeof po.user_id === "string") userIds.add(po.user_id);

  const profileMap = new Map<string, { fullName: string | null; email: string | null }>();
  const uniqueIds = Array.from(userIds).filter(isUuid);
  if (uniqueIds.length > 0) {
    const { data: profiles } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, username")
      .in("id", uniqueIds.slice(0, 500));

    for (const prof of Array.isArray(profiles) ? profiles : []) {
      if (typeof prof.id === "string") {
        const displayName =
          typeof prof.full_name === "string" && prof.full_name.trim()
            ? prof.full_name.trim()
            : typeof prof.username === "string" && prof.username.trim()
              ? prof.username.trim()
              : null;
        profileMap.set(prof.id, {
          fullName: displayName,
          email: null,
        });
      }
    }

    const emailByUserId = await loadAuthEmailsByUserIds(uniqueIds);
    for (const [uid, email] of emailByUserId.entries()) {
      const existing = profileMap.get(uid);
      if (existing) {
        existing.email = email;
      } else {
        profileMap.set(uid, { fullName: null, email });
      }
    }
  }

  const labelFor = (uid: string) => {
    const p = profileMap.get(uid);
    return p?.fullName || p?.email || uid.slice(0, 8);
  };

  const couponCodeById = new Map<string, string>();
  for (const c of couponRows) {
    if (typeof c.id === "string" && typeof c.code === "string") {
      couponCodeById.set(c.id, c.code);
    }
  }

  const rewardByAttrId = new Map<string, Record<string, unknown>>();
  for (const r of rewardRows) {
    if (typeof r.attribution_id === "string") {
      rewardByAttrId.set(r.attribution_id, r as Record<string, unknown>);
    }
  }

  const allCoupons: AdminReferralCouponRow[] = couponRows.map((c) => {
    const ownerUid = String(c.owner_user_id ?? "");
    const prof = profileMap.get(ownerUid);
    return {
      id: String(c.id ?? ""),
      ownerUserId: ownerUid,
      ownerName: prof?.fullName ?? null,
      ownerEmail: prof?.email ?? null,
      code: String(c.code ?? ""),
      discountPaise: Number(c.discount_paise ?? 0),
      rewardPaise: Number(c.reward_paise ?? 0),
      isActive: c.is_active === true,
      adminDisabled: c.admin_disabled === true,
      disableReason: typeof c.disable_reason === "string" ? c.disable_reason : null,
      redemptionsCount: Number(c.redemptions_count ?? 0),
      createdAt: typeof c.created_at === "string" ? c.created_at : new Date().toISOString(),
      updatedAt: typeof c.updated_at === "string" ? c.updated_at : new Date().toISOString(),
    };
  });

  const filteredCoupons = cleanSearch
    ? allCoupons.filter(
        (c) =>
          c.code.toLowerCase().includes(cleanSearch) ||
          (c.ownerName?.toLowerCase().includes(cleanSearch) ?? false) ||
          (c.ownerEmail?.toLowerCase().includes(cleanSearch) ?? false),
      )
    : allCoupons;

  const transactions: AdminReferralTransactionRow[] = attrRows.map((a) => {
    const attrId = String(a.id ?? "");
    const reward = rewardByAttrId.get(attrId);
    const referrerUid = String(a.referrer_user_id ?? "");
    const referredUid = String(a.referred_user_id ?? "");
    return {
      id: attrId,
      paymentOrderId: String(a.payment_order_id ?? ""),
      couponCode: couponCodeById.get(String(a.coupon_id ?? "")) ?? "COUPON",
      referrerUserId: referrerUid,
      referrerLabel: labelFor(referrerUid),
      referredUserId: referredUid,
      referredLabel: labelFor(referredUid),
      originalAmountPaise: Number(a.original_amount_paise ?? 0),
      discountPaise: Number(a.discount_paise ?? 0),
      finalAmountPaise: Number(a.final_amount_paise ?? 0),
      rewardPaise: Number(a.reward_paise ?? 0),
      netCreditedPaise: reward ? Number(reward.net_credited_paise ?? 0) : null,
      clawbackOffsetPaise: reward ? Number(reward.clawback_offset_paise ?? 0) : null,
      status: String(a.status ?? "reserved"),
      rewardStatus: reward && typeof reward.status === "string" ? reward.status : null,
      reversalReason:
        reward && typeof reward.reversal_reason === "string" ? reward.reversal_reason : null,
      availableAfter:
        reward && typeof reward.available_after === "string" ? reward.available_after : null,
      availableAt:
        reward && typeof reward.available_at === "string" ? reward.available_at : null,
      createdAt: typeof a.created_at === "string" ? a.created_at : new Date().toISOString(),
      appliedAt: typeof a.applied_at === "string" ? a.applied_at : null,
      reversedAt: typeof a.reversed_at === "string" ? a.reversed_at : null,
    };
  });

  const wallets: AdminWalletAccountRow[] = walletRows.map((w) => {
    const uid = String(w.user_id ?? "");
    const prof = profileMap.get(uid);
    return {
      userId: uid,
      userLabel: labelFor(uid),
      userEmail: prof?.email ?? null,
      availableBalancePaise: Number(w.available_balance_paise ?? 0),
      reservedBalancePaise: Number(w.reserved_balance_paise ?? 0),
      pendingBalancePaise: Number(w.pending_balance_paise ?? 0),
      lifetimeEarnedPaise: Number(w.lifetime_earned_paise ?? 0),
      lifetimeReversedPaise: Number(w.lifetime_reversed_paise ?? 0),
      withdrawnTotalPaise: Number(w.withdrawn_total_paise ?? 0),
      clawbackDeficitPaise: Number(w.clawback_deficit_paise ?? 0),
      isFrozen: w.is_frozen === true,
      freezeReason: typeof w.freeze_reason === "string" ? w.freeze_reason : null,
      updatedAt: typeof w.updated_at === "string" ? w.updated_at : new Date().toISOString(),
    };
  });

  const walletByUserId = new Map(wallets.map((w) => [w.userId, w]));

  const ledgerEntries: AdminWalletLedgerRow[] = ledgerRows.map((l) => {
    const uid = String(l.user_id ?? "");
    return {
      id: String(l.id ?? ""),
      userId: uid,
      userLabel: labelFor(uid),
      entryType: String(l.entry_type ?? ""),
      direction: String(l.direction ?? "credit"),
      amountPaise: Number(l.amount_paise ?? 0),
      deficitDeltaPaise: Number(l.deficit_delta_paise ?? 0),
      pendingDeltaPaise: Number(l.pending_delta_paise ?? 0),
      reservedDeltaPaise: Number(l.reserved_delta_paise ?? 0),
      balanceAfterPaise: Number(l.balance_after_paise ?? 0),
      pendingBalanceAfterPaise: Number(l.pending_balance_after_paise ?? 0),
      reservedBalanceAfterPaise: Number(l.reserved_balance_after_paise ?? 0),
      deficitAfterPaise: Number(l.deficit_after_paise ?? 0),
      referenceType: String(l.reference_type ?? ""),
      referenceId: typeof l.reference_id === "string" ? l.reference_id : null,
      idempotencyKey: String(l.idempotency_key ?? ""),
      createdAt: typeof l.created_at === "string" ? l.created_at : new Date().toISOString(),
    };
  });

  const withdrawals: AdminWithdrawalRow[] = withdrawalRows.map((wr) => {
    const uid = String(wr.user_id ?? "");
    const prof = profileMap.get(uid);
    const walletInfo = walletByUserId.get(uid);
    return {
      id: String(wr.id ?? ""),
      userId: uid,
      userLabel: labelFor(uid),
      userEmail: prof?.email ?? null,
      amountPaise: Number(wr.amount_paise ?? 0),
      status: String(wr.status ?? "hold_kyc_pending"),
      paymentReference: typeof wr.payment_reference === "string" ? wr.payment_reference : null,
      holdReason: typeof wr.hold_reason === "string" ? wr.hold_reason : null,
      adminNotes: typeof wr.admin_notes === "string" ? wr.admin_notes : null,
      walletAvailablePaise: walletInfo?.availableBalancePaise ?? 0,
      walletReservedPaise: walletInfo?.reservedBalancePaise ?? 0,
      walletPendingPaise: walletInfo?.pendingBalancePaise ?? 0,
      walletEarnedPaise: walletInfo?.lifetimeEarnedPaise ?? 0,
      reviewedAt: typeof wr.reviewed_at === "string" ? wr.reviewed_at : null,
      settledAt: typeof wr.settled_at === "string" ? wr.settled_at : null,
      createdAt: typeof wr.created_at === "string" ? wr.created_at : new Date().toISOString(),
    };
  });

  const planById = new Map<string, { code: string; name: string }>();
  for (const plan of planRows) {
    if (typeof plan.id === "string") {
      planById.set(plan.id, {
        code: typeof plan.code === "string" ? plan.code : "",
        name: typeof plan.name === "string" ? plan.name : "Plan",
      });
    }
  }

  const attrByOrderId = new Map<string, AdminReferralTransactionRow>();
  for (const tx of transactions) {
    if (tx.paymentOrderId) attrByOrderId.set(tx.paymentOrderId, tx);
  }

  const customerPayments: AdminCustomerPaymentRow[] = paymentOrderRows.map((po) => {
    const orderId = String(po.id ?? "");
    const uid = String(po.user_id ?? "");
    const prof = profileMap.get(uid);
    const meta = isRecord(po.metadata) ? po.metadata : {};
    const purpose = meta.purpose === "tip" ? "tip" : "subscription";
    const planInfo = typeof po.plan_id === "string" ? planById.get(po.plan_id) : undefined;
    const linkedAttr = attrByOrderId.get(orderId);
    const amountNum =
      typeof po.amount === "number"
        ? po.amount
        : typeof po.amount === "string"
          ? Number(po.amount)
          : 0;
    const finalFromMeta =
      typeof meta.final_amount_paise === "number"
        ? meta.final_amount_paise
        : rupeesToPaise(Number.isFinite(amountNum) ? amountNum : 0);
    const discountPaise =
      typeof meta.discount_paise === "number"
        ? meta.discount_paise
        : linkedAttr?.discountPaise ?? 0;
    const originalFromMeta =
      typeof meta.original_amount_paise === "number"
        ? meta.original_amount_paise
        : finalFromMeta + discountPaise;
    const referralMeta = isRecord(meta.referral) ? meta.referral : null;
    const couponCode =
      linkedAttr?.couponCode ??
      (typeof referralMeta?.coupon_code === "string" ? referralMeta.coupon_code : null);

    return {
      id: orderId,
      userId: uid,
      userLabel: labelFor(uid),
      userEmail: prof?.email ?? null,
      purpose,
      planCode:
        planInfo?.code ??
        (typeof meta.plan_code === "string" ? meta.plan_code : null),
      planName: planInfo?.name ?? null,
      provider: typeof po.provider === "string" ? po.provider : "razorpay",
      providerOrderId: typeof po.provider_order_id === "string" ? po.provider_order_id : null,
      providerPaymentId: typeof po.provider_payment_id === "string" ? po.provider_payment_id : null,
      originalAmountPaise: originalFromMeta,
      discountPaise,
      finalAmountPaise: finalFromMeta,
      currency: typeof po.currency === "string" ? po.currency : "INR",
      status: String(po.status ?? "pending"),
      couponCode,
      paidAt: typeof po.paid_at === "string" ? po.paid_at : null,
      createdAt: typeof po.created_at === "string" ? po.created_at : new Date().toISOString(),
    };
  });

  const auditLogs: AdminReferralAuditRow[] = auditRows.map((au) => {
    const adminUid = typeof au.admin_user_id === "string" ? au.admin_user_id : "";
    return {
      id: String(au.id ?? ""),
      action: String(au.action ?? ""),
      targetType: typeof au.target_type === "string" ? au.target_type : null,
      targetId: typeof au.target_id === "string" ? au.target_id : null,
      adminLabel: adminUid ? labelFor(adminUid) : "System",
      metadata: isRecord(au.metadata) ? au.metadata : {},
      createdAt: typeof au.created_at === "string" ? au.created_at : new Date().toISOString(),
    };
  });

  const suspiciousFlags: AdminSuspiciousFlag[] = [];
  for (const tx of transactions) {
    if (tx.status === "admin_review" || tx.rewardStatus === "admin_review") {
      suspiciousFlags.push({
        kind: "admin_review",
        title: `Order flagged for review (${tx.couponCode})`,
        detail: `${tx.referredLabel} -> ${tx.referrerLabel} (${tx.reversalReason ?? "manual review required"})`,
        referenceId: tx.paymentOrderId,
      });
    }
  }
  for (const w of wallets) {
    if (w.isFrozen) {
      suspiciousFlags.push({
        kind: "frozen_wallet",
        title: `Frozen wallet: ${w.userLabel}`,
        detail: w.freezeReason || "Frozen by administrator",
        referenceId: w.userId,
      });
    }
    if (w.clawbackDeficitPaise > 0) {
      suspiciousFlags.push({
        kind: "clawback_deficit",
        title: `Outstanding clawback deficit: ${w.userLabel}`,
        detail: `Deficit balance ${w.clawbackDeficitPaise} paise after reversed reward(s).`,
        referenceId: w.userId,
      });
    }
  }

  const nonReleased = transactions.filter((t) => t.status !== "released");
  const successful = transactions.filter((t) => t.status === "applied");
  const pending = transactions.filter((t) => t.status === "reserved");
  const reversed = transactions.filter((t) => t.status === "reversed");
  const adminReview = transactions.filter((t) => t.status === "admin_review");

  const paidCustomerOrders = customerPayments.filter(
    (p) => p.status.trim().toLowerCase() === "paid",
  );
  const refundedCustomerOrders = customerPayments.filter(
    (p) => p.status.trim().toLowerCase() === "refunded",
  );
  const paidTipOrders = paidCustomerOrders.filter((p) => p.purpose === "tip");
  const paidSubOrders = paidCustomerOrders.filter((p) => p.purpose !== "tip");

  const pendingRewardsPaise = rewardRows
    .filter((r) => r.status === "pending")
    .reduce((sum, item) => sum + Number(item.gross_reward_paise ?? 0), 0);
  const settledRewardsPaise = rewardRows
    .filter((r) => r.status === "credited")
    .reduce((sum, item) => sum + Number(item.gross_reward_paise ?? 0), 0);
  const totalDiscountsPaise = successful.reduce((sum, item) => sum + item.discountPaise, 0);
  const totalAvailableLiabilityPaise = wallets.reduce(
    (sum, item) => sum + item.availableBalancePaise,
    0,
  );
  const totalPendingLiabilityPaise = wallets.reduce(
    (sum, item) => sum + item.pendingBalancePaise,
    0,
  );
  const totalReservedLiabilityPaise = wallets.reduce(
    (sum, item) => sum + item.reservedBalancePaise,
    0,
  );
  const totalWithdrawnPaise = wallets.reduce(
    (sum, item) => sum + item.withdrawnTotalPaise,
    0,
  );
  const totalClawbackDeficitPaise = wallets.reduce(
    (sum, item) => sum + item.clawbackDeficitPaise,
    0,
  );
  const reversedCommissionsPaise = wallets.reduce(
    (sum, item) => sum + item.lifetimeReversedPaise,
    0,
  );
  const grossCustomerRevenuePaise = paidCustomerOrders.reduce(
    (sum, item) => sum + item.finalAmountPaise,
    0,
  );
  const tipRevenuePaise = paidTipOrders.reduce(
    (sum, item) => sum + item.finalAmountPaise,
    0,
  );
  const netSubscriptionReceiptsPaise = paidSubOrders.reduce(
    (sum, item) => sum + item.finalAmountPaise,
    0,
  );

  const overview = {
    totalReferrals: nonReleased.length,
    successfulReferrals: successful.length,
    pendingReferrals: pending.length,
    reversedReferrals: reversed.length,
    adminReviewReferrals: adminReview.length,
    pendingRewardsPaise,
    settledRewardsPaise,
    totalDiscountsPaise,
    totalRewardLiabilityPaise:
      totalAvailableLiabilityPaise + totalPendingLiabilityPaise + totalReservedLiabilityPaise,
    totalReservedWithdrawalLiabilityPaise: totalReservedLiabilityPaise,
    totalWithdrawnPaise,
    totalClawbackDeficitPaise,
    grossCustomerRevenuePaise,
    paidCustomerOrdersCount: paidCustomerOrders.length,
  };

  const financialReport: AdminFinancialReportSummary = {
    grossOrderRevenuePaise: grossCustomerRevenuePaise,
    paidOrdersCount: paidCustomerOrders.length,
    refundedOrdersCount: refundedCustomerOrders.length,
    tipOrdersCount: paidTipOrders.length,
    tipRevenuePaise,
    couponDiscountsPaise: totalDiscountsPaise,
    netSubscriptionReceiptsPaise,
    grossCommissionsPaise: wallets.reduce((sum, w) => sum + w.lifetimeEarnedPaise, 0),
    pendingCommissionLiabilityPaise: totalPendingLiabilityPaise,
    availableCommissionLiabilityPaise: totalAvailableLiabilityPaise,
    reservedWithdrawalLiabilityPaise: totalReservedLiabilityPaise,
    totalWithdrawnPaise,
    reversedCommissionsPaise,
    outstandingClawbackDeficitPaise: totalClawbackDeficitPaise,
  };

  return {
    schemaUnavailable: false,
    overview,
    financialReport,
    settings,
    customerPayments,
    coupons: filteredCoupons,
    transactions,
    wallets,
    ledgerEntries,
    withdrawals,
    suspiciousFlags,
    auditLogs,
  };
}

export async function updateAdminReferralSettings(params: {
  actorId: string;
  referralsEnabled?: boolean;
  rewardPoolPaise?: number;
  maxDiscountPaise?: number;
  maxRewardPaise?: number;
  minPayableAmountPaise?: number;
  maxActiveCouponsPerUser?: number;
  firstPaidPurchaseOnly?: boolean;
  excludeUpgrades?: boolean;
  minWithdrawalPaise?: number;
  kycHoldReason?: string;
}) {
  const { settings: current, schemaUnavailable } =
    await getReferralSettingsPublic();
  if (schemaUnavailable) {
    return {
      ok: false as const,
      status: 503 as const,
      error: "Referral and wallet database setup is pending activation.",
    };
  }

  const { data, error } = await supabaseAdmin.rpc("admin_update_referral_settings", {
    p_actor_id: params.actorId,
    p_referrals_enabled:
      typeof params.referralsEnabled === "boolean"
        ? params.referralsEnabled
        : current.referralsEnabled,
    p_reward_pool_paise:
      typeof params.rewardPoolPaise === "number"
        ? params.rewardPoolPaise
        : current.rewardPoolPaise,
    p_max_discount_paise:
      typeof params.maxDiscountPaise === "number"
        ? params.maxDiscountPaise
        : current.maxDiscountPaise,
    p_max_reward_paise:
      typeof params.maxRewardPaise === "number"
        ? params.maxRewardPaise
        : current.maxRewardPaise,
    p_min_payable_paise:
      typeof params.minPayableAmountPaise === "number"
        ? params.minPayableAmountPaise
        : current.minPayableAmountPaise,
    p_max_active_coupons_per_user:
      typeof params.maxActiveCouponsPerUser === "number"
        ? params.maxActiveCouponsPerUser
        : current.maxActiveCouponsPerUser,
    // Unlimited repeat referral coupon usage is enabled across eligible purchases & renewals.
    p_first_paid_purchase_only: false,
    p_exclude_upgrades:
      typeof params.excludeUpgrades === "boolean"
        ? params.excludeUpgrades
        : current.excludeUpgrades,
    // Payout activation requires dedicated compliance & regulatory release; keep locked.
    p_withdrawals_enabled: false,
    p_kyc_hold_active: true,
    p_kyc_hold_reason:
      typeof params.kycHoldReason === "string" && params.kycHoldReason.trim()
        ? params.kycHoldReason.trim()
        : current.kycHoldReason,
    p_min_withdrawal_paise:
      typeof params.minWithdrawalPaise === "number"
        ? params.minWithdrawalPaise
        : current.minWithdrawalPaise,
  });

  if (error || !isRecord(data)) {
    const mapped = mapReferralRpcError(error, "Unable to update referral settings.");
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  return { ok: true as const, settings: mapReferralSettingsRow(data) };
}

export async function updateAdminReferralRewardHoldDays(params: {
  actorId: string;
  rewardHoldDays: number | null;
}) {
  if (
    params.rewardHoldDays !== null &&
    (!Number.isInteger(params.rewardHoldDays) ||
      params.rewardHoldDays < 1 ||
      params.rewardHoldDays > 90)
  ) {
    return {
      ok: false as const,
      status: 400 as const,
      error: "Reward hold period must be between 1 and 90 days, or NULL for indefinite pending hold.",
    };
  }

  const { data, error } = await supabaseAdmin.rpc(
    "admin_update_referral_reward_hold_days",
    {
      p_actor_id: params.actorId,
      p_reward_hold_days: params.rewardHoldDays,
    },
  );

  if (error) {
    const mapped = mapReferralRpcError(
      error,
      "Unable to update reward hold period.",
    );
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  const normalized =
    typeof data === "number" && Number.isInteger(data) ? data : null;
  return { ok: true as const, rewardHoldDays: normalized };
}

export async function toggleAdminReferralCoupon(params: {
  actorId: string;
  couponId: string;
  disable: boolean;
  reason?: string;
}) {
  if (!isUuid(params.couponId)) {
    return { ok: false as const, status: 400 as const, error: "Invalid coupon ID." };
  }

  const { data, error } = await supabaseAdmin.rpc("admin_toggle_referral_coupon", {
    p_actor_id: params.actorId,
    p_coupon_id: params.couponId,
    p_admin_disabled: params.disable,
    p_reason: params.reason ?? null,
  });

  if (error || !isRecord(data)) {
    const mapped = mapReferralRpcError(error, "Unable to update coupon status.");
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  if (
    params.disable &&
    typeof data.owner_user_id === "string" &&
    typeof data.code === "string"
  ) {
    await emitReferralCouponAdminDisabledNotification({
      ownerUserId: data.owner_user_id,
      couponId: String(data.id ?? params.couponId),
      code: data.code,
      reason: params.reason ?? null,
      eventNonce: typeof data.updated_at === "string" ? data.updated_at : undefined,
    });
  }

  return { ok: true as const, coupon: data };
}

export async function toggleAdminWalletFreeze(params: {
  actorId: string;
  userId: string;
  isFrozen: boolean;
  reason?: string;
}) {
  if (!isUuid(params.userId)) {
    return { ok: false as const, status: 400 as const, error: "Invalid user ID." };
  }

  const { data, error } = await supabaseAdmin.rpc("admin_toggle_wallet_freeze", {
    p_actor_id: params.actorId,
    p_user_id: params.userId,
    p_is_frozen: params.isFrozen,
    p_reason: params.reason ?? null,
  });

  if (error || !isRecord(data)) {
    const mapped = mapReferralRpcError(error, "Unable to update wallet status.");
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  return { ok: true as const, wallet: data };
}

export async function reviewAdminWithdrawalRequest(params: {
  actorId: string;
  withdrawalId: string;
  targetStatus: string;
  reviewNote?: string;
}) {
  if (!isUuid(params.withdrawalId)) {
    return { ok: false as const, status: 400 as const, error: "Invalid withdrawal ID." };
  }

  const { data, error } = await supabaseAdmin.rpc("admin_review_withdrawal_request", {
    p_actor_id: params.actorId,
    p_withdrawal_id: params.withdrawalId,
    p_target_status: params.targetStatus,
    p_review_note: params.reviewNote ?? null,
  });

  if (error || !isRecord(data)) {
    const mapped = mapReferralRpcError(
      error,
      "Unable to review withdrawal request.",
    );
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  const reviewedUserId =
    typeof data.user_id === "string" ? data.user_id : null;
  const reviewedAmountPaise = Number(data.amount_paise ?? 0);
  const reviewedStatus =
    typeof data.status === "string" ? data.status : params.targetStatus;
  if (reviewedUserId && reviewedAmountPaise > 0) {
    await emitWithdrawalReviewedNotification({
      userId: reviewedUserId,
      withdrawalId: String(data.id ?? params.withdrawalId),
      amountPaise: reviewedAmountPaise,
      status: reviewedStatus,
      reviewNote: params.reviewNote ?? null,
    });
  }

  return { ok: true as const, withdrawal: data };
}

/**
 * Compliance-gated wrapper for verified manual withdrawal settlement (`Mark as Paid & Settle`).
 * Always rejects with 403 while `withdrawalsEnabled = false` or `kycHoldActive = true`.
 */
export async function settleAdminWithdrawalRequest(params: {
  actorId: string;
  withdrawalId: string;
  paymentReference: string;
  reviewNote?: string;
}) {
  if (!isUuid(params.withdrawalId)) {
    return { ok: false as const, status: 400 as const, error: "Invalid withdrawal ID." };
  }
  const cleanRef = params.paymentReference.trim();
  if (cleanRef.length < 6 || cleanRef.length > 120) {
    return {
      ok: false as const,
      status: 400 as const,
      error: "Provide a valid external payment reference (6 to 120 characters).",
    };
  }

  const { settings, schemaUnavailable } = await getReferralSettingsPublic();
  if (schemaUnavailable) {
    return {
      ok: false as const,
      status: 503 as const,
      error: "Withdrawal settlement database setup is pending activation.",
    };
  }

  if (!settings.withdrawalsEnabled || settings.kycHoldActive) {
    return {
      ok: false as const,
      status: 403 as const,
      error:
        "Real-money payouts and settlement actions remain disabled until compliance approval.",
    };
  }

  const { data, error } = await supabaseAdmin.rpc("admin_settle_withdrawal_request", {
    p_actor_id: params.actorId,
    p_withdrawal_id: params.withdrawalId,
    p_payment_reference: cleanRef,
    p_review_note: params.reviewNote ?? null,
  });

  if (error || !isRecord(data)) {
    const mapped = mapReferralRpcError(
      error,
      "Unable to settle withdrawal request.",
    );
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  const settledUserId =
    typeof data.user_id === "string" ? data.user_id : null;
  const settledAmountPaise = Number(data.amount_paise ?? 0);
  if (settledUserId && settledAmountPaise > 0) {
    await emitWithdrawalSettledNotification({
      userId: settledUserId,
      withdrawalId: String(data.id ?? params.withdrawalId),
      amountPaise: settledAmountPaise,
      paymentReference: cleanRef,
    });
  }

  return { ok: true as const, withdrawal: data };
}
