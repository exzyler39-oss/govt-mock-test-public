import "server-only";

import {
  isActivePremiumEntitlement,
  isPremiumMembershipActive,
} from "@/lib/premium-status";
import {
  DEFAULT_REFERRAL_SETTINGS,
  isReservedCouponCode,
  isValidCouponCodeFormat,
  normalizeCouponCode,
  type ReferralCouponRecord,
  type ReferralEligibilityStatus,
  type ReferralSettingsPublic,
} from "@/lib/referrals/pricing";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isRecord, isUuid } from "@/lib/support";

export type DbErrorLike = {
  code?: string | null;
  message?: string | null;
};

const SCHEMA_UNAVAILABLE_CODES = new Set([
  "PGRST202",
  "PGRST204",
  "PGRST205",
  "42703",
  "42883",
  "42P01",
]);

export function isReferralSchemaUnavailableError(
  error: DbErrorLike | null | undefined,
): boolean {
  return Boolean(error?.code && SCHEMA_UNAVAILABLE_CODES.has(error.code));
}

export function mapReferralRpcError(
  error: DbErrorLike | null | undefined,
  fallback = "Unable to process referral request.",
): { status: 400 | 403 | 409 | 500 | 503; error: string } {
  if (isReferralSchemaUnavailableError(error)) {
    return {
      status: 503,
      error: "Referral and wallet database setup is pending activation.",
    };
  }

  const msg = (error?.message ?? "").toLowerCase();
  if (error?.code === "23505" || msg.includes("already exists")) {
    if (
      msg.includes("withdrawal_requests_payment_ref_uidx") ||
      msg.includes("payment_reference")
    ) {
      return {
        status: 409,
        error: "This external payment reference has already been used for another settlement.",
      };
    }
    return {
      status: 409,
      error: "This referral coupon code is already taken. Choose another code.",
    };
  }
  if (
    msg.includes("permission") ||
    msg.includes("super_admin") ||
    msg.includes("pro premium subscription is required")
  ) {
    return { status: 403, error: sanitizePublicRpcMessage(error?.message) || "You do not have permission for this action." };
  }
  if (
    msg.includes("finalized") ||
    msg.includes("already finalized")
  ) {
    return {
      status: 409,
      error: sanitizePublicRpcMessage(error?.message) || "This request has already been finalized.",
    };
  }
  if (
    msg.includes("invalid") ||
    msg.includes("inactive") ||
    msg.includes("disabled") ||
    msg.includes("eligible") ||
    msg.includes("self-referral") ||
    msg.includes("first-ever") ||
    msg.includes("first paid") ||
    msg.includes("active premium") ||
    msg.includes("holds an active") ||
    msg.includes("reserved keyword") ||
    msg.includes("alphanumeric") ||
    msg.includes("coupon split") ||
    msg.includes("coupon owner") ||
    msg.includes("below the minimum") ||
    msg.includes("not an upgradeable") ||
    msg.includes("exceed") ||
    msg.includes("minimum") ||
    msg.includes("insufficient") ||
    msg.includes("frozen") ||
    msg.includes("payment reference") ||
    msg.includes("already") ||
    msg.includes("active referral coupon") ||
    msg.includes("not found") ||
    msg.includes("cannot") ||
    msg.includes("required") ||
    msg.includes("withdraw") ||
    msg.includes("compliance hold") ||
    msg.includes("kyc") ||
    msg.includes("reward hold") ||
    msg.includes("between 1 and 90")
  ) {
    return {
      status: 400,
      error: sanitizePublicRpcMessage(error?.message) || fallback,
    };
  }

  return { status: 500, error: fallback };
}

function sanitizeComplianceHoldText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (
    /pending\s+kyc\s+and\s+regulatory\s+payout\s+compliance\s+activation/i.test(
      trimmed,
    )
  ) {
    return "Withdrawals are temporarily unavailable while payout compliance holds remain active. Eligible wallet rewards remain safely recorded.";
  }
  return trimmed
    .replace(/\bcompliance(?:\s+hold)?\s+or\s+kyc\s+hold\b/gi, "payout compliance hold")
    .replace(/\bkyc\s+and\s+compliance\s+payout\s+hold\b/gi, "payout compliance hold")
    .replace(/\bkyc\s+and\s+regulatory\s+compliance\b/gi, "payout compliance")
    .replace(/\bkyc\s+hold\b/gi, "payout compliance hold");
}

function sanitizePublicRpcMessage(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "";
  const cleaned = sanitizeComplianceHoldText(raw);
  if (!cleaned || cleaned.length > 220) return "";
  if (/relation|column|schema|postgres|function\s+public\./i.test(cleaned)) {
    return "";
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function mapReferralSettingsRow(
  row: Record<string, unknown> | null | undefined,
): ReferralSettingsPublic {
  if (!row) return { ...DEFAULT_REFERRAL_SETTINGS };
  return {
    referralsEnabled: row.referrals_enabled === true,
    rewardPoolPaise: Number(row.reward_pool_paise ?? DEFAULT_REFERRAL_SETTINGS.rewardPoolPaise),
    maxDiscountPaise: Number(row.max_discount_paise ?? DEFAULT_REFERRAL_SETTINGS.maxDiscountPaise),
    maxRewardPaise: Number(row.max_reward_paise ?? DEFAULT_REFERRAL_SETTINGS.maxRewardPaise),
    minPayableAmountPaise: Number(
      row.min_payable_paise ?? DEFAULT_REFERRAL_SETTINGS.minPayableAmountPaise,
    ),
    maxActiveCouponsPerUser: Number(
      row.max_active_coupons_per_user ?? DEFAULT_REFERRAL_SETTINGS.maxActiveCouponsPerUser,
    ),
    firstPaidPurchaseOnly: row.first_paid_purchase_only === true,
    excludeUpgrades: row.exclude_upgrades !== false,
    withdrawalsEnabled: row.withdrawals_enabled === true,
    kycHoldActive: row.kyc_hold_active !== false,
    rewardHoldDays:
      typeof row.reward_hold_days === "number" &&
      Number.isInteger(row.reward_hold_days)
        ? row.reward_hold_days
        : null,
    kycHoldReason:
      typeof row.kyc_hold_reason === "string" && row.kyc_hold_reason.trim()
        ? sanitizeComplianceHoldText(row.kyc_hold_reason)
        : DEFAULT_REFERRAL_SETTINGS.kycHoldReason,
    minWithdrawalPaise: Number(
      row.min_withdrawal_paise ?? DEFAULT_REFERRAL_SETTINGS.minWithdrawalPaise,
    ),
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

export function mapCouponRow(row: Record<string, unknown>): ReferralCouponRecord {
  return {
    id: String(row.id ?? ""),
    ownerUserId: String(row.owner_user_id ?? ""),
    code: String(row.code ?? ""),
    discountPaise: Number(row.discount_paise ?? 0),
    rewardPaise: Number(row.reward_paise ?? 0),
    isActive: row.is_active === true,
    adminDisabled: row.admin_disabled === true,
    disabledReason: typeof row.disable_reason === "string" ? row.disable_reason : null,
    redemptionsCount: Number(row.redemptions_count ?? 0),
    createdAt: typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : new Date().toISOString(),
  };
}

export async function getReferralSettingsPublic(): Promise<{
  settings: ReferralSettingsPublic;
  schemaUnavailable: boolean;
}> {
  const { data, error } = await supabaseAdmin
    .from("referral_settings")
    .select(
      "referrals_enabled, reward_pool_paise, max_discount_paise, max_reward_paise, min_payable_paise, max_active_coupons_per_user, first_paid_purchase_only, exclude_upgrades, withdrawals_enabled, kyc_hold_active, reward_hold_days, kyc_hold_reason, min_withdrawal_paise, updated_at",
    )
    .eq("id", 1)
    .maybeSingle();

  if (error) {
    if (isReferralSchemaUnavailableError(error)) {
      return { settings: { ...DEFAULT_REFERRAL_SETTINGS }, schemaUnavailable: true };
    }
    console.error("[referrals] failed to load referral settings.", {
      code: error.code ?? "unknown",
    });
    return { settings: { ...DEFAULT_REFERRAL_SETTINGS }, schemaUnavailable: false };
  }

  return {
    settings: mapReferralSettingsRow((data as Record<string, unknown> | null) ?? null),
    schemaUnavailable: false,
  };
}

export const ELIGIBLE_REFERRER_PLAN_CODES = new Set(["pro"]);
const OTHER_PAID_PLAN_CODES = new Set([
  "starter",
  "plus",
  "monthly",
  "yearly",
]);

export async function getUserReferrerEligibility(
  userId: string,
): Promise<{
  eligibility: ReferralEligibilityStatus;
  schemaUnavailable: boolean;
}> {
  if (!isUuid(userId)) {
    return {
      schemaUnavailable: false,
      eligibility: {
        isEligible: false,
        hasActivePremium: false,
        hasQualifyingFirstPaidPurchase: false,
        activeCouponCount: 0,
        maxActiveCoupons: 1,
        reason: "Valid signed-in user required.",
      },
    };
  }

  const [eligibleRpc, entitlementRes, subscriptionRes, paidOrderRes, couponCountRes] =
    await Promise.all([
      supabaseAdmin.rpc("is_user_eligible_premium_referrer", { p_user_id: userId }),
      supabaseAdmin
        .from("user_entitlements")
        .select("entitlement_type, status, starts_at, expires_at")
        .eq("user_id", userId),
      supabaseAdmin
        .from("subscriptions")
        .select("id, plan_id, status, start_date, end_date")
        .eq("user_id", userId),
      supabaseAdmin
        .from("payment_orders")
        .select("id, subscription_id, plan_id, amount, status, metadata")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(100),
      supabaseAdmin
        .from("referral_coupons")
        .select("id, is_active, admin_disabled")
        .eq("owner_user_id", userId),
    ]);

  const schemaUnavailable =
    isReferralSchemaUnavailableError(eligibleRpc.error) ||
    isReferralSchemaUnavailableError(couponCountRes.error);

  const entitlements = Array.isArray(entitlementRes.data) ? entitlementRes.data : [];
  const subscriptions = Array.isArray(subscriptionRes.data) ? subscriptionRes.data : [];
  const planIds = Array.from(
    new Set(
      subscriptions
        .map((sub) => sub.plan_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  );

  let planById = new Map<string, { code: string; price: number | null }>();
  let plansQueryFailed = false;
  if (planIds.length > 0) {
    const { data: planRows, error: planError } = await supabaseAdmin
      .from("plans")
      .select("id, code, price")
      .in("id", planIds);
    if (planError) {
      plansQueryFailed = true;
    } else if (Array.isArray(planRows)) {
      planById = new Map(
        planRows
          .filter((p) => typeof p.id === "string" && typeof p.code === "string")
          .map((p) => [
            String(p.id),
            {
              code: String(p.code).toLowerCase(),
              price:
                p.price !== undefined && p.price !== null && Number.isFinite(Number(p.price))
                  ? Number(p.price)
                  : null,
            },
          ]),
      );
    }
  }

  const now = Date.now();
  const normalizedEntitlements = entitlements.map((e) => ({
    entitlement_type: String(e.entitlement_type ?? ""),
    status: String(e.status ?? ""),
    starts_at: typeof e.starts_at === "string" ? e.starts_at : null,
    expires_at: typeof e.expires_at === "string" ? e.expires_at : null,
  }));
  const normalizedSubscriptions = subscriptions.map((s) => {
    const planMeta =
      typeof s.plan_id === "string" ? (planById.get(s.plan_id) ?? null) : null;
    return {
      id: typeof s.id === "string" ? s.id : "",
      plan_id: typeof s.plan_id === "string" ? s.plan_id : null,
      plan_code: planMeta?.code ?? null,
      plan_price: planMeta?.price ?? null,
      status: String(s.status ?? ""),
      start_date: typeof s.start_date === "string" ? s.start_date : null,
      end_date: typeof s.end_date === "string" ? s.end_date : null,
    };
  });

  const hasActiveEntitlement = normalizedEntitlements.some((ent) =>
    isActivePremiumEntitlement(ent, now),
  );
  const activeProSubscriptions = normalizedSubscriptions.filter((sub) => {
    const startsAt = sub.start_date ? Date.parse(sub.start_date) : 0;
    const endsAt = sub.end_date ? Date.parse(sub.end_date) : null;
    return (
      sub.plan_code !== null &&
      ELIGIBLE_REFERRER_PLAN_CODES.has(sub.plan_code.toLowerCase()) &&
      (sub.plan_price === null || sub.plan_price > 0) &&
      sub.status.toLowerCase() === "active" &&
      startsAt <= now &&
      (endsAt === null || endsAt > now)
    );
  });
  const hasActivePaidPlanSubscription = activeProSubscriptions.length > 0;
  const hasOtherActivePaidPlan = normalizedSubscriptions.some((sub) => {
    const startsAt = sub.start_date ? Date.parse(sub.start_date) : 0;
    const endsAt = sub.end_date ? Date.parse(sub.end_date) : null;
    return (
      sub.plan_code !== null &&
      OTHER_PAID_PLAN_CODES.has(sub.plan_code.toLowerCase()) &&
      sub.status.toLowerCase() === "active" &&
      startsAt <= now &&
      (endsAt === null || endsAt > now)
    );
  });

  // Matches GET /api/profile/membership UI badge definition so diagnostics can explain mismatches cleanly.
  const hasActivePremium = isPremiumMembershipActive(
    normalizedEntitlements,
    normalizedSubscriptions,
    now,
  );

  const activeProIds = new Set(
    activeProSubscriptions.map((sub) => sub.id).filter(Boolean),
  );
  const activeProPlanIds = new Set(
    activeProSubscriptions
      .map((sub) => sub.plan_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );

  const paidOrders = Array.isArray(paidOrderRes.data) ? paidOrderRes.data : [];
  const hasQualifyingPaidOrder = paidOrders.some((order) => {
    if (String(order.status ?? "").toLowerCase() !== "paid") return false;
    const meta = isRecord(order.metadata) ? order.metadata : {};
    if (meta.purpose === "tip") return false;
    if (
      order.amount !== undefined &&
      order.amount !== null &&
      Number(order.amount) <= 0
    ) {
      return false;
    }
    const orderSubId =
      typeof order.subscription_id === "string" ? order.subscription_id : null;
    const orderPlanId =
      typeof order.plan_id === "string" ? order.plan_id : null;
    if (orderSubId && !activeProIds.has(orderSubId)) return false;
    if (orderPlanId && !activeProPlanIds.has(orderPlanId)) return false;
    return true;
  });

  const coupons = Array.isArray(couponCountRes.data) ? couponCountRes.data : [];
  const activeCouponCount = coupons.filter(
    (c) => c.is_active === true && c.admin_disabled !== true,
  ).length;

  const verificationError = Boolean(
    entitlementRes.error ||
      subscriptionRes.error ||
      paidOrderRes.error ||
      plansQueryFailed ||
      (!schemaUnavailable && eligibleRpc.error != null),
  );

  const isEligible =
    !schemaUnavailable &&
    !verificationError &&
    eligibleRpc.data === true &&
    hasActivePaidPlanSubscription &&
    hasActiveEntitlement &&
    hasQualifyingPaidOrder;

  let reason: string | null = null;
  if (!isEligible) {
    if (schemaUnavailable) {
      reason =
        "Referral and wallet database setup is pending activation on this database environment.";
    } else if (verificationError) {
      reason =
        "Unable to verify referral eligibility against the database right now. Please try again.";
    } else if (!hasActivePaidPlanSubscription && hasOtherActivePaidPlan) {
      reason =
        "Referral coupon creation is available only to students with an active, successfully purchased ₹349 Premium Plan.";
    } else if (!hasActivePremium) {
      reason =
        "Referral coupon creation is available only to students with an active, successfully purchased ₹349 Premium Plan.";
    } else if (!hasActivePaidPlanSubscription && hasActiveEntitlement) {
      reason =
        "Your Premium badge comes from an entitlement grant, but referral coupon creation requires an active, successfully purchased ₹349 Premium Plan.";
    } else if (hasActivePaidPlanSubscription && !hasActiveEntitlement) {
      reason =
        "Your subscription is active, but your Premium entitlement record is not yet synced. Try refreshing after payment verification.";
    } else if (!hasQualifyingPaidOrder) {
      reason =
        "Your Premium status is active, but no verified paid ₹349 subscription order was found (unpaid orders, tips, and non-paid grants do not unlock referral coupons).";
    } else {
      reason =
        "Your subscription record does not currently satisfy server eligibility for the ₹349 Premium Plan.";
    }
  }

  return {
    schemaUnavailable,
    eligibility: {
      isEligible,
      hasActivePremium,
      hasQualifyingFirstPaidPurchase: hasQualifyingPaidOrder,
      activeCouponCount,
      maxActiveCoupons: 1,
      reason,
    },
  };
}

export async function requireEligibleProReferrer(userId: string): Promise<
  | { ok: true; eligibility: ReferralEligibilityStatus }
  | { ok: false; status: 403 | 503; error: string }
> {
  const eligibilityRes = await getUserReferrerEligibility(userId);
  if (eligibilityRes.schemaUnavailable) {
    return {
      ok: false,
      status: 503,
      error: "Referral and wallet database setup is pending activation.",
    };
  }
  if (!eligibilityRes.eligibility.isEligible) {
    return {
      ok: false,
      status: 403,
      error:
        eligibilityRes.eligibility.reason ??
        "Referral coupon creation is available only to students with an active, successfully purchased ₹349 Premium Plan.",
    };
  }
  return { ok: true, eligibility: eligibilityRes.eligibility };
}

export async function createUserReferralCoupon(params: {
  userId: string;
  code: string;
  discountPaise: number;
  rewardPaise: number;
}) {
  const eligibilityGate = await requireEligibleProReferrer(params.userId);
  if (!eligibilityGate.ok) {
    return {
      ok: false as const,
      status: eligibilityGate.status,
      error: eligibilityGate.error,
    };
  }

  const cleanCode = normalizeCouponCode(params.code);
  if (!isValidCouponCodeFormat(cleanCode)) {
    return {
      ok: false as const,
      status: 400 as const,
      error: "Coupon code must be 4 to 20 uppercase letters or numbers.",
    };
  }
  if (isReservedCouponCode(cleanCode)) {
    return {
      ok: false as const,
      status: 400 as const,
      error: "This coupon code uses a reserved keyword. Choose another code.",
    };
  }

  const { data, error } = await supabaseAdmin.rpc("create_referral_coupon", {
    p_user_id: params.userId,
    p_code: cleanCode,
    p_discount_paise: params.discountPaise,
    p_reward_paise: params.rewardPaise,
  });

  const row = Array.isArray(data) ? data[0] : data;
  if (error || !isRecord(row) || typeof row.id !== "string" || !row.id) {
    console.error("[referrals] create_referral_coupon failed.", {
      code: error?.code ?? "empty_result",
      message: error?.message ?? "RPC returned no coupon row",
    });
    const mapped = mapReferralRpcError(error, "Unable to create referral coupon.");
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  return { ok: true as const, coupon: mapCouponRow(row) };
}

export async function updateUserReferralCoupon(params: {
  userId: string;
  couponId: string;
  isActive?: boolean;
  discountPaise?: number;
  rewardPaise?: number;
}) {
  if (!isUuid(params.couponId)) {
    return { ok: false as const, status: 400 as const, error: "Invalid coupon identifier." };
  }

  const eligibilityGate = await requireEligibleProReferrer(params.userId);
  if (!eligibilityGate.ok) {
    return {
      ok: false as const,
      status: eligibilityGate.status,
      error: eligibilityGate.error,
    };
  }

  const { data, error } = await supabaseAdmin.rpc("update_own_referral_coupon", {
    p_user_id: params.userId,
    p_coupon_id: params.couponId,
    p_is_active: typeof params.isActive === "boolean" ? params.isActive : null,
    p_discount_paise: typeof params.discountPaise === "number" ? params.discountPaise : null,
    p_reward_paise: typeof params.rewardPaise === "number" ? params.rewardPaise : null,
  });

  const row = Array.isArray(data) ? data[0] : data;
  if (error || !isRecord(row) || typeof row.id !== "string" || !row.id) {
    console.error("[referrals] update_own_referral_coupon failed.", {
      code: error?.code ?? "empty_result",
      message: error?.message ?? "RPC returned no coupon row",
    });
    const mapped = mapReferralRpcError(error, "Unable to update referral coupon.");
    return { ok: false as const, status: mapped.status, error: mapped.error };
  }

  return { ok: true as const, coupon: mapCouponRow(row) };
}

export type CheckoutCouponValidationResult =
  | {
      ok: true;
      valid: true;
      couponId: string;
      code: string;
      planId: string;
      planCode: string;
      originalAmountPaise: number;
      discountPaise: number;
      rewardPaise: number;
      finalAmountPaise: number;
      currency: string;
      referrerUserId: string;
    }
  | {
      ok: true;
      valid: false;
      reason: string;
    }
  | {
      ok: false;
      status: 400 | 500 | 503;
      error: string;
    };

export async function validateReferralCouponForCheckout(params: {
  userId: string;
  planCode: string;
  couponCode: string;
}): Promise<CheckoutCouponValidationResult> {
  const cleanCode = normalizeCouponCode(params.couponCode);
  if (!isValidCouponCodeFormat(cleanCode)) {
    return {
      ok: true,
      valid: false,
      reason: "Coupon code must be 4 to 20 alphanumeric characters.",
    };
  }

  const { data: planRow, error: planError } = await supabaseAdmin
    .from("plans")
    .select("id, code, is_active")
    .eq("code", params.planCode)
    .eq("is_active", true)
    .maybeSingle();

  if (planError || !planRow?.id) {
    return { ok: false, status: 400, error: "Selected subscription plan was not found." };
  }

  const { data, error } = await supabaseAdmin.rpc("validate_referral_coupon_for_checkout", {
    p_user_id: params.userId,
    p_plan_id: planRow.id,
    p_coupon_code: cleanCode,
    p_purchase_type: "purchase",
  });

  if (error) {
    const mapped = mapReferralRpcError(error, "Unable to validate referral coupon.");
    return {
      ok: false,
      status: mapped.status === 503 ? 503 : mapped.status === 500 ? 500 : 400,
      error: mapped.error,
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!isRecord(row)) {
    return { ok: true, valid: false, reason: "Coupon validation unavailable." };
  }

  if (row.valid !== true) {
    return {
      ok: true,
      valid: false,
      reason:
        typeof row.error_message === "string" && row.error_message
          ? row.error_message
          : "Referral coupon cannot be applied.",
    };
  }

  const originalAmountPaise = Number(row.original_amount_paise);
  const discountPaise = Number(row.discount_paise);
  const rewardPaise = Number(row.reward_paise);
  const finalAmountPaise = Number(row.final_amount_paise);

  if (
    !Number.isSafeInteger(originalAmountPaise) ||
    !Number.isSafeInteger(discountPaise) ||
    !Number.isSafeInteger(rewardPaise) ||
    !Number.isSafeInteger(finalAmountPaise)
  ) {
    return {
      ok: false,
      status: 500,
      error: "Coupon pricing returned by server was incomplete.",
    };
  }

  return {
    ok: true,
    valid: true,
    couponId: String(row.coupon_id),
    code: typeof row.code === "string" && row.code ? row.code : cleanCode,
    planId: planRow.id,
    planCode: params.planCode,
    originalAmountPaise,
    discountPaise,
    rewardPaise,
    finalAmountPaise,
    currency:
      typeof row.currency === "string" && row.currency ? row.currency : "INR",
    referrerUserId: String(row.referrer_user_id),
  };
}

export type RewardSettlementOutcome = {
  settled: boolean;
  rewardId: string | null;
  referrerUserId: string | null;
  grossRewardPaise: number;
  clawbackOffsetPaise: number;
  netCreditedPaise: number;
};

export async function settleReferralRewardForPaidOrder(
  paymentOrderId: string,
): Promise<RewardSettlementOutcome | null> {
  if (!isUuid(paymentOrderId)) return null;

  const { data, error } = await supabaseAdmin.rpc("credit_referral_reward_for_paid_order", {
    p_payment_order_id: paymentOrderId,
  });

  if (error) {
    if (isReferralSchemaUnavailableError(error)) return null;
    throw new Error("Referral reward settlement failed.");
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!isRecord(row)) return null;

  return {
    settled: row.settled === true,
    rewardId: typeof row.reward_id === "string" ? row.reward_id : null,
    referrerUserId: typeof row.referrer_user_id === "string" ? row.referrer_user_id : null,
    grossRewardPaise: Number(row.gross_reward_paise ?? 0),
    clawbackOffsetPaise: Number(row.clawback_offset_paise ?? 0),
    netCreditedPaise: Number(row.net_credited_paise ?? 0),
  };
}

export async function releaseReferralAttributionForOrder(
  paymentOrderId: string,
): Promise<boolean> {
  if (!isUuid(paymentOrderId)) return false;

  const { data, error } = await supabaseAdmin.rpc("release_referral_attribution_for_order", {
    p_payment_order_id: paymentOrderId,
  });

  if (error) {
    if (isReferralSchemaUnavailableError(error)) return false;
    console.error("[referrals] failed to release attribution.", {
      orderId: paymentOrderId,
      code: error.code ?? "unknown",
    });
    return false;
  }

  return data === true;
}

export type RefundProcessOutcome = {
  orderRefunded: boolean;
  rewardReversed: boolean;
  referrerUserId: string | null;
  recoveredPaise: number;
  deficitAddedPaise: number;
};

export async function processRefundedSubscriptionOrder(
  paymentOrderId: string,
  reason = "razorpay_refund",
): Promise<RefundProcessOutcome | null> {
  if (!isUuid(paymentOrderId)) return null;

  const { data, error } = await supabaseAdmin.rpc("process_refunded_subscription_order", {
    p_payment_order_id: paymentOrderId,
    p_reason: reason,
  });

  if (error) {
    if (isReferralSchemaUnavailableError(error)) return null;
    throw new Error("Subscription refund reversal failed.");
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!isRecord(row)) return null;

  return {
    orderRefunded: row.order_refunded === true,
    rewardReversed: row.reward_reversed === true,
    referrerUserId: typeof row.referrer_user_id === "string" ? row.referrer_user_id : null,
    recoveredPaise: Number(row.recovered_paise ?? 0),
    deficitAddedPaise: Number(row.deficit_added_paise ?? 0),
  };
}

export async function flagReferralOrderForAdminReview(
  paymentOrderId: string,
  reason: string,
): Promise<{
  flagged: boolean;
  attributionId: string | null;
  rewardId: string | null;
} | null> {
  if (!isUuid(paymentOrderId)) return null;

  const { data, error } = await supabaseAdmin.rpc("flag_referral_order_for_admin_review", {
    p_payment_order_id: paymentOrderId,
    p_reason: reason,
  });

  if (error) {
    if (isReferralSchemaUnavailableError(error)) return null;
    console.error("[referrals] failed to flag order for admin review.", {
      orderId: paymentOrderId,
      code: error.code ?? "unknown",
    });
    return null;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!isRecord(row)) return null;

  return {
    flagged: row.flagged === true,
    attributionId: typeof row.attribution_id === "string" ? row.attribution_id : null,
    rewardId: typeof row.reward_id === "string" ? row.reward_id : null,
  };
}
