export const COUPON_CODE_REGEX = /^[A-Z0-9]{4,20}$/;

export const RESERVED_COUPON_CODES = new Set([
  "FREE",
  "ADMIN",
  "SUPPORT",
  "REFUND",
  "TEST",
  "SYSTEM",
  "GOVT",
  "MOCKTEST",
  "PAYMENT",
]);

export type ReferralSettingsPublic = {
  referralsEnabled: boolean;
  rewardPoolPaise: number;
  maxDiscountPaise: number;
  maxRewardPaise: number;
  minPayableAmountPaise: number;
  maxActiveCouponsPerUser: number;
  firstPaidPurchaseOnly: boolean;
  excludeUpgrades: boolean;
  withdrawalsEnabled: boolean;
  kycHoldActive: boolean;
  rewardHoldDays: number | null;
  kycHoldReason: string;
  minWithdrawalPaise: number;
  updatedAt: string | null;
};

export type ReferralCouponRecord = {
  id: string;
  ownerUserId: string;
  code: string;
  discountPaise: number;
  rewardPaise: number;
  isActive: boolean;
  adminDisabled: boolean;
  disabledReason: string | null;
  redemptionsCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ReferralEligibilityStatus = {
  isEligible: boolean;
  hasActivePremium: boolean;
  hasQualifyingFirstPaidPurchase: boolean;
  activeCouponCount: number;
  maxActiveCoupons: number;
  reason: string | null;
};

export type WalletAccountSummary = {
  availableBalancePaise: number;
  reservedBalancePaise: number;
  pendingBalancePaise: number;
  lifetimeEarnedPaise: number;
  lifetimeReversedPaise: number;
  withdrawnTotalPaise: number;
  clawbackDeficitPaise: number;
  isFrozen: boolean;
  freezeReason: string | null;
  updatedAt: string | null;
};

export type StudentReferralHistoryItem = {
  attributionId: string;
  couponCode: string;
  planCode: string | null;
  planName: string | null;
  referredLabel: string;
  originalAmountPaise: number;
  discountPaise: number;
  finalAmountPaise: number;
  rewardPaise: number;
  netCreditedPaise: number;
  clawbackOffsetPaise: number;
  status: string;
  rewardStatus: string | null;
  availableAfter: string | null;
  availableAt: string | null;
  createdAt: string;
  appliedAt: string | null;
  reversedAt: string | null;
};

export type WalletTransactionItem = {
  id: string;
  entryType: string;
  direction: "credit" | "debit";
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
  stateLabel: string;
  isAdminReview: boolean;
  hasAccurateRunningBalance?: boolean;
  description: string | null;
  createdAt: string;
};

export type WithdrawalRequestItem = {
  id: string;
  amountPaise: number;
  status: string;
  paymentReference: string | null;
  holdReason: string | null;
  adminNotes: string | null;
  requestedAt: string;
  reviewedAt: string | null;
  settledAt: string | null;
  cancelledAt: string | null;
  updatedAt: string;
};

export type StudentWalletSnapshot = {
  schemaUnavailable: boolean;
  wallet: WalletAccountSummary;
  settings: ReferralSettingsPublic;
  eligibility: ReferralEligibilityStatus;
  coupons: ReferralCouponRecord[];
  stats: {
    totalReferrals: number;
    successfulReferrals: number;
    pendingReferrals: number;
    reversedReferrals: number;
    adminReviewReferrals: number;
  };
  referrals: StudentReferralHistoryItem[];
  pendingReferrals: StudentReferralHistoryItem[];
  transactions: WalletTransactionItem[];
  withdrawals: WithdrawalRequestItem[];
};

export type NavbarWalletSummary = {
  schemaUnavailable: boolean;
  availableBalancePaise: number;
  reservedBalancePaise: number;
  pendingBalancePaise: number;
  totalEarningsPaise: number;
  withdrawnTotalPaise: number;
  clawbackDeficitPaise: number;
  isFrozen: boolean;
  referralsEnabled: boolean;
  isEligible: boolean;
  hasActivePremium: boolean;
  eligibilityReason: string | null;
  activeCouponCode: string | null;
  withdrawalsEnabled: boolean;
  kycHoldActive: boolean;
};

export type SplitValidationResult =
  | {
      ok: true;
      discountPaise: number;
      rewardPaise: number;
      finalPayablePaise: number | null;
    }
  | {
      ok: false;
      error: string;
    };

export function normalizeCouponCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isValidCouponCodeFormat(code: string): boolean {
  return COUPON_CODE_REGEX.test(code.trim().toUpperCase());
}

export function isReservedCouponCode(code: string): boolean {
  return RESERVED_COUPON_CODES.has(code.trim().toUpperCase());
}

export function rupeesToPaise(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function formatPaise(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.trunc(paise) : 0;
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const rupees = abs / 100;
  const formatted =
    abs % 100 === 0
      ? rupees.toLocaleString("en-IN", { maximumFractionDigits: 0 })
      : rupees.toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  return `${sign}\u20b9${formatted}`;
}

/**
 * Validates referral coupon split math strictly using integer paise.
 */
export function validateReferralSplitPaise(params: {
  discountPaise: number;
  rewardPaise: number;
  rewardPoolPaise: number;
  maxDiscountPaise: number;
  maxRewardPaise: number;
  minPayableAmountPaise?: number;
  planPricePaise?: number | null;
}): SplitValidationResult {
  const {
    discountPaise,
    rewardPaise,
    rewardPoolPaise,
    maxDiscountPaise,
    maxRewardPaise,
    minPayableAmountPaise = 100,
    planPricePaise = null,
  } = params;

  if (!Number.isInteger(discountPaise) || !Number.isInteger(rewardPaise)) {
    return { ok: false, error: "Discount and reward amounts must be whole paise." };
  }

  if (discountPaise < 0 || rewardPaise < 0) {
    return { ok: false, error: "Discount and reward amounts cannot be negative." };
  }

  if (discountPaise + rewardPaise <= 0) {
    return {
      ok: false,
      error: "Assign at least part of the reward pool to friend discount or your reward.",
    };
  }

  if (discountPaise > maxDiscountPaise) {
    return {
      ok: false,
      error: `Friend discount cannot exceed ${formatPaise(maxDiscountPaise)}.`,
    };
  }

  if (rewardPaise > maxRewardPaise) {
    return {
      ok: false,
      error: `Referrer reward cannot exceed ${formatPaise(maxRewardPaise)}.`,
    };
  }

  if (discountPaise + rewardPaise > rewardPoolPaise) {
    return {
      ok: false,
      error: `Friend discount plus your reward cannot exceed the ${formatPaise(rewardPoolPaise)} reward pool.`,
    };
  }

  if (planPricePaise !== null) {
    if (!Number.isInteger(planPricePaise) || planPricePaise <= 0) {
      return { ok: false, error: "Plan price must be positive." };
    }
    const finalPayablePaise = planPricePaise - discountPaise;
    if (finalPayablePaise < minPayableAmountPaise || finalPayablePaise <= 0) {
      return {
        ok: false,
        error: `Payable amount cannot drop below ${formatPaise(minPayableAmountPaise)}.`,
      };
    }
    return { ok: true, discountPaise, rewardPaise, finalPayablePaise };
  }

  return { ok: true, discountPaise, rewardPaise, finalPayablePaise: null };
}

export const DEFAULT_REFERRAL_SETTINGS: ReferralSettingsPublic = {
  referralsEnabled: true,
  rewardPoolPaise: 10000,
  maxDiscountPaise: 10000,
  maxRewardPaise: 10000,
  minPayableAmountPaise: 100,
  maxActiveCouponsPerUser: 1,
  firstPaidPurchaseOnly: false,
  excludeUpgrades: true,
  withdrawalsEnabled: false,
  kycHoldActive: true,
  rewardHoldDays: null,
  kycHoldReason:
    "Withdrawals are temporarily unavailable while payout compliance holds remain active. Eligible wallet rewards remain safely recorded.",
  minWithdrawalPaise: 5000,
  updatedAt: null,
};

export const EMPTY_WALLET_ACCOUNT: WalletAccountSummary = {
  availableBalancePaise: 0,
  reservedBalancePaise: 0,
  pendingBalancePaise: 0,
  lifetimeEarnedPaise: 0,
  lifetimeReversedPaise: 0,
  withdrawnTotalPaise: 0,
  clawbackDeficitPaise: 0,
  isFrozen: false,
  freezeReason: null,
  updatedAt: null,
};

export type LocalSupabaseEnvInfo = {
  isLocalHost: boolean;
  projectRef: string | null;
  target: "dev" | "production" | "other";
};

export function getLocalSupabaseEnvInfo(
  supabaseUrl: string | undefined,
  hostname: string | undefined,
  env: Record<string, string | undefined> = process.env,
): LocalSupabaseEnvInfo {
  const cleanHost = (hostname ?? "").trim().toLowerCase();
  const isLocalHost =
    cleanHost === "localhost" ||
    cleanHost === "127.0.0.1" ||
    cleanHost === "::1";
  const match = (supabaseUrl ?? "")
    .trim()
    .match(/^https:\/\/([a-z0-9-]+)\.supabase\.co/i);
  const projectRef = match?.[1]?.toLowerCase() ?? null;
  const devRef = (env.SUPABASE_DEV_PROJECT_REF ?? "").trim().toLowerCase();
  const expectedProdRef = (env.SUPABASE_EXPECTED_PROJECT_REF ?? "").trim().toLowerCase();
  const target =
    devRef && projectRef === devRef
      ? "dev"
      : expectedProdRef && projectRef === expectedProdRef
        ? "production"
        : "other";
  return { isLocalHost, projectRef, target };
}
