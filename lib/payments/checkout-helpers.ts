import { normalizeCouponCode } from "@/lib/referrals/pricing";

export const PAID_PLAN_CODES = ["starter", "plus", "pro"] as const;

export type PaidPlanCode = (typeof PAID_PLAN_CODES)[number];

export type CheckoutResultState =
  | "idle"
  | "creating_order"
  | "razorpay_open"
  | "cancelled"
  | "failed"
  | "verifying"
  | "pending_activation"
  | "success"
  | "verification_error";

export type UpgradeQuoteSummary = {
  currentPlanCode?: string | null;
  currentPlanName: string;
  currentPlanPrice: number;
  verifiedPaidAmount?: number;
  remainingValidityDays: number | null;
  targetPlanCode?: string | null;
  targetPlanName: string;
  targetPrice: number;
  unusedValueCredit: number;
  amountDue: number;
  currency: string;
};

export type AppliedCheckoutCoupon = {
  couponCode: string;
  discountPaise: number;
  originalAmountPaise: number;
  finalAmountPaise: number;
};

export type CheckoutPriceSummary = {
  currency: string;
  originalMinorUnits: number;
  discountMinorUnits: number;
  unusedCreditMinorUnits: number;
  finalMinorUnits: number;
  couponsEnabled: boolean;
};

export function getPaidPlanRank(code: string | null | undefined): number {
  switch (code?.trim().toLowerCase()) {
    case "starter":
      return 1;
    case "plus":
      return 2;
    case "pro":
      return 3;
    default:
      return 0;
  }
}

export function isPurchasablePlanCode(
  code: string | null | undefined,
): code is PaidPlanCode {
  if (!code) return false;
  const normalized = code.trim().toLowerCase();
  return (PAID_PLAN_CODES as readonly string[]).includes(normalized);
}

export function isLegacyUpgradePlanCode(code: string | null | undefined): boolean {
  if (!code) return false;
  const normalized = code.trim().toLowerCase();
  return normalized === "monthly" || normalized === "yearly";
}

export function buildCheckoutHref(
  planCode: string,
  couponCode?: string | null,
): string {
  const params = new URLSearchParams();
  params.set("plan", planCode.trim().toLowerCase());
  const cleanCoupon = couponCode ? normalizeCouponCode(couponCode) : "";
  if (cleanCoupon) {
    params.set("coupon", cleanCoupon);
  }
  return `/subscription/checkout?${params.toString()}`;
}

export function getCurrencyFractionDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en", {
        style: "currency",
        currency: currency.trim().toUpperCase(),
      }).resolvedOptions().maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

export function toMinorUnitsInteger(
  amount: number,
  currency: string,
): number | null {
  if (!Number.isFinite(amount) || amount < 0) return null;
  const fractionDigits = getCurrencyFractionDigits(currency);
  const multiplier = 10 ** fractionDigits;
  const scaledAmount = amount * multiplier;
  const minorUnits = Math.round(scaledAmount);

  if (
    !Number.isSafeInteger(minorUnits) ||
    Math.abs(scaledAmount - minorUnits) >
      Number.EPSILON * Math.max(1, Math.abs(scaledAmount)) * 4
  ) {
    return null;
  }

  return minorUnits;
}

export function formatCurrencyMajorAmount(
  amount: number,
  currency: string,
): string {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency.trim().toUpperCase(),
      maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

export function formatMinorUnitAmount(
  minorUnits: number,
  currency: string,
): string {
  const safeMinor = Number.isSafeInteger(minorUnits) ? minorUnits : Math.round(minorUnits);
  const fractionDigits = getCurrencyFractionDigits(currency);
  const divisor = 10 ** fractionDigits;
  const isWholeUnit = safeMinor % divisor === 0;

  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency.trim().toUpperCase(),
      minimumFractionDigits: isWholeUnit ? 0 : fractionDigits,
      maximumFractionDigits: isWholeUnit ? 0 : fractionDigits,
    }).format(safeMinor / divisor);
  } catch {
    return `${(safeMinor / divisor).toFixed(fractionDigits)} ${currency}`;
  }
}

export type SubscriptionPlanSummary = {
  code: string;
  name: string;
  price: number;
  currency: string;
  durationDays: number | null;
  features: string[];
  targetAudience: string | null;
  displayOrder: number;
};

const planCopyInEnglish: Record<string, string> = {
  "1 pyq set": "1 Previous Year Question set",
  "1 exam ki test series": "Test series for 1 exam",
  "2-3 exams ki test series": "Test series for 2–3 exams",
  analysis: "Performance analysis",
  "ek exam wale students": "For candidates focused on one exam",
  "jinhe 2-3 exams dene hain": "For candidates preparing for 2–3 exams",
  "product try karne ke liye": "For exploring the platform",
  pyqs: "Previous Year Questions",
  "rank/percentile": "Rank and percentile",
  "saare exams": "All exams",
  "saari test series": "All test series",
  "serious aspirants aur multi-exam users":
    "For serious candidates preparing for multiple exams",
  "weak area report": "Weak area analysis",
};

const planBenefitsInEnglish: Record<string, string[]> = {
  starter: [
    "Preparation focused on 1 exam",
    "1 Device Login",
    "1 Mock Test Series",
    "General Mock Tests",
    "Previous Year Questions",
    "Most Expected Tests",
    "Performance Analysis",
    "Full Dashboard Access",
  ],
  plus: [
    "Preparation focused on 2 exams",
    "2 Device Logins",
    "2 Mock Test Series",
    "General Mock Tests",
    "Previous Year Questions",
    "Most Expected Tests",
    "Performance Analysis",
    "Full Dashboard Access",
  ],
  pro: [
    "Preparation for all available exams",
    "4 Device Logins",
    "Access to All Mock Test Series",
    "General Mock Tests",
    "Previous Year Questions (PYQs)",
    "Most Expected Tests",
    "Performance Analysis",
    "Full Dashboard Access",
    "Eligible Referral Coupon Creation",
    "Referral Earnings on qualifying verified purchases",
  ],
};

export function getPlanCopyInEnglish(value: string): string {
  return planCopyInEnglish[value.trim().toLocaleLowerCase("en")] ?? value;
}

export function getDisplayedPlanBenefits(plan: {
  code: string;
  features: string[];
}): string[] {
  return (
    planBenefitsInEnglish[plan.code.toLowerCase()] ??
    plan.features.map(getPlanCopyInEnglish)
  );
}

export function getPlanDurationLabel(durationDays: number | null): string {
  return durationDays
    ? `${durationDays} day${durationDays === 1 ? "" : "s"}`
    : "No fixed duration";
}

export function getPlanPeriodLabel(durationDays: number | null): string {
  return durationDays
    ? `for ${getPlanDurationLabel(durationDays)}`
    : "for the plan duration";
}

export function buildVerifiedPurchaseUpgradeQuote(params: {
  currentPlanCode: string | null | undefined;
  currentPlanName: string | null | undefined;
  currentPlanPrice: number | null | undefined;
  verifiedPaidAmount: number | null | undefined;
  targetPlanCode: string | null | undefined;
  targetPlanName: string | null | undefined;
  targetPrice: number | null | undefined;
  currency: string | null | undefined;
  remainingValidityDays: number | null;
}): UpgradeQuoteSummary | null {
  const currentCode = params.currentPlanCode?.trim().toLowerCase() ?? "";
  const targetCode = params.targetPlanCode?.trim().toLowerCase() ?? "";
  if (
    !["starter", "plus", "monthly", "yearly"].includes(currentCode) ||
    !["plus", "pro"].includes(targetCode)
  ) {
    return null;
  }

  const currentRank = getPaidPlanRank(currentCode);
  const targetRank = getPaidPlanRank(targetCode);
  if (currentRank > 0 && targetRank <= currentRank) {
    return null;
  }

  const currency = params.currency?.trim().toUpperCase() || "INR";
  const currentMinor =
    params.currentPlanPrice !== null && params.currentPlanPrice !== undefined
      ? toMinorUnitsInteger(Number(params.currentPlanPrice), currency)
      : null;
  const paidMinor =
    params.verifiedPaidAmount !== null && params.verifiedPaidAmount !== undefined
      ? toMinorUnitsInteger(Number(params.verifiedPaidAmount), currency)
      : null;
  const targetMinor =
    params.targetPrice !== null && params.targetPrice !== undefined
      ? toMinorUnitsInteger(Number(params.targetPrice), currency)
      : null;

  if (
    currentMinor === null ||
    currentMinor <= 0 ||
    paidMinor === null ||
    paidMinor <= 0 ||
    targetMinor === null ||
    targetMinor <= currentMinor
  ) {
    return null;
  }

  const fractionDigits = getCurrencyFractionDigits(currency);
  const divisor = 10 ** fractionDigits;
  const creditMinor = Math.min(currentMinor, paidMinor);
  const amountDueMinor = Math.max(0, targetMinor - creditMinor);
  if (amountDueMinor <= 0) {
    return null;
  }

  const verifiedPaidAmount = Number((creditMinor / divisor).toFixed(fractionDigits));
  const amountDue = Number((amountDueMinor / divisor).toFixed(fractionDigits));

  return {
    currentPlanCode: currentCode,
    currentPlanName: params.currentPlanName?.trim() || "Current Plan",
    currentPlanPrice: Number((currentMinor / divisor).toFixed(fractionDigits)),
    verifiedPaidAmount,
    remainingValidityDays: params.remainingValidityDays,
    targetPlanCode: targetCode,
    targetPlanName: params.targetPlanName?.trim() || "Pro",
    targetPrice: Number((targetMinor / divisor).toFixed(fractionDigits)),
    unusedValueCredit: verifiedPaidAmount,
    amountDue,
    currency,
  };
}

export function computeCheckoutPriceSummary(params: {
  planPrice: number;
  currency: string;
  upgradeSummary?: UpgradeQuoteSummary | null;
  appliedCoupon?: AppliedCheckoutCoupon | null;
}): CheckoutPriceSummary | null {
  const normalizedCurrency = params.currency.trim().toUpperCase();
  const originalMinorUnits = toMinorUnitsInteger(
    params.planPrice,
    normalizedCurrency,
  );
  if (originalMinorUnits === null || originalMinorUnits <= 0) {
    return null;
  }

  if (params.upgradeSummary) {
    const targetMinorUnits = toMinorUnitsInteger(
      params.upgradeSummary.targetPrice,
      params.upgradeSummary.currency,
    );
    const creditMinorUnits = toMinorUnitsInteger(
      params.upgradeSummary.unusedValueCredit,
      params.upgradeSummary.currency,
    );
    const amountDueMinorUnits = toMinorUnitsInteger(
      params.upgradeSummary.amountDue,
      params.upgradeSummary.currency,
    );

    if (
      targetMinorUnits !== null &&
      creditMinorUnits !== null &&
      amountDueMinorUnits !== null &&
      creditMinorUnits >= 0 &&
      amountDueMinorUnits >= 0
    ) {
      return {
        currency: params.upgradeSummary.currency.trim().toUpperCase(),
        originalMinorUnits: targetMinorUnits,
        discountMinorUnits: 0,
        unusedCreditMinorUnits: creditMinorUnits,
        finalMinorUnits: amountDueMinorUnits,
        couponsEnabled: false,
      };
    }
  }

  const validAppliedCoupon =
    params.appliedCoupon &&
    Number.isSafeInteger(params.appliedCoupon.discountPaise) &&
    params.appliedCoupon.discountPaise >= 0 &&
    params.appliedCoupon.discountPaise < originalMinorUnits &&
    Number.isSafeInteger(params.appliedCoupon.finalAmountPaise) &&
    params.appliedCoupon.finalAmountPaise ===
      originalMinorUnits - params.appliedCoupon.discountPaise
      ? params.appliedCoupon
      : null;

  const discountMinorUnits = validAppliedCoupon
    ? validAppliedCoupon.discountPaise
    : 0;
  const finalMinorUnits = validAppliedCoupon
    ? validAppliedCoupon.finalAmountPaise
    : originalMinorUnits;

  return {
    currency: normalizedCurrency,
    originalMinorUnits,
    discountMinorUnits,
    unusedCreditMinorUnits: 0,
    finalMinorUnits,
    couponsEnabled: true,
  };
}
