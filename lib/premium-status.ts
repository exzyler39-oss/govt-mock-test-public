export type PremiumEntitlementRecord = {
  entitlement_type: string;
  status: string;
  starts_at: string | null;
  expires_at: string | null;
};

export type PremiumSubscriptionRecord = {
  plan_code: string | null;
  status: string;
  start_date: string | null;
  end_date: string | null;
};

export type PremiumMembershipStatusResponse =
  | {
      authenticated?: boolean;
      userId?: string | null;
      status: "active";
      isPremium: true;
      expiresAt: string | null;
      planName: string | null;
      planCode: string | null;
      startsAt: string | null;
      subscriptionStatus: string | null;
      subscriptionId: string | null;
      planPrice: number | null;
      currency: string | null;
      durationDays: number | null;
    }
  | {
      authenticated?: boolean;
      userId?: string | null;
      status: "inactive";
      isPremium: false;
      expiresAt: null;
      planName: string | null;
      planCode: string | null;
      startsAt: string | null;
      subscriptionStatus: string | null;
      subscriptionId: string | null;
      planPrice: number | null;
      currency: string | null;
      durationDays: number | null;
    };

const PREMIUM_PLAN_CODES = new Set([
  "monthly",
  "yearly",
  "starter",
  "plus",
  "pro",
]);

export function isPremiumMembershipStatusResponse(
  value: unknown,
): value is PremiumMembershipStatusResponse {
  if (typeof value !== "object" || value === null) return false;
  const response = value as Record<string, unknown>;
  const hasMembershipDetails =
    (response.authenticated === undefined ||
      typeof response.authenticated === "boolean") &&
    (response.userId === undefined ||
      response.userId === null ||
      typeof response.userId === "string") &&
    (response.planName === null || typeof response.planName === "string") &&
    (response.planCode === null || typeof response.planCode === "string") &&
    (response.startsAt === null ||
      (typeof response.startsAt === "string" &&
        Number.isFinite(Date.parse(response.startsAt)))) &&
    (response.subscriptionStatus === null ||
      typeof response.subscriptionStatus === "string") &&
    (response.subscriptionId === null ||
      typeof response.subscriptionId === "string") &&
    (response.planPrice === null ||
      (typeof response.planPrice === "number" &&
        Number.isFinite(response.planPrice))) &&
    (response.currency === null || typeof response.currency === "string") &&
    (response.durationDays === null ||
      (typeof response.durationDays === "number" &&
        Number.isSafeInteger(response.durationDays) &&
        response.durationDays > 0));
  if (!hasMembershipDetails) return false;
  if (response.status === "inactive") {
    return response.isPremium === false && response.expiresAt === null;
  }
  return (
    response.status === "active" &&
    response.isPremium === true &&
    (response.expiresAt === null ||
      (typeof response.expiresAt === "string" &&
        Number.isFinite(Date.parse(response.expiresAt))))
  );
}

// Tolerate HTTP Date whole-second truncation vs microsecond Postgres timestamptz on immediate activation.
export const START_CLOCK_SKEW_TOLERANCE_MS = 5_000;

export function isActivePremiumEntitlement(
  entitlement: PremiumEntitlementRecord,
  now: number,
) {
  const startsAt = entitlement.starts_at ? Date.parse(entitlement.starts_at) : 0;
  const expiresAt = entitlement.expires_at
    ? Date.parse(entitlement.expires_at)
    : null;
  return (
    entitlement.entitlement_type.toLowerCase() === "premium" &&
    entitlement.status.toLowerCase() === "active" &&
    startsAt <= now + START_CLOCK_SKEW_TOLERANCE_MS &&
    (expiresAt === null || expiresAt > now)
  );
}

export function isPremiumMembershipActive(
  entitlements: PremiumEntitlementRecord[],
  subscriptions: PremiumSubscriptionRecord[],
  now: number,
) {
  const hasPremiumEntitlement = entitlements.some((entitlement) =>
    isActivePremiumEntitlement(entitlement, now),
  );
  const hasActiveSubscription = subscriptions.some((subscription) => {
    const startsAt = subscription.start_date
      ? Date.parse(subscription.start_date)
      : 0;
    const endsAt = subscription.end_date
      ? Date.parse(subscription.end_date)
      : null;
    return (
      subscription.plan_code !== null &&
      PREMIUM_PLAN_CODES.has(subscription.plan_code.toLowerCase()) &&
      subscription.status.toLowerCase() === "active" &&
      startsAt <= now + START_CLOCK_SKEW_TOLERANCE_MS &&
      (endsAt === null || endsAt > now)
    );
  });
  return hasPremiumEntitlement || hasActiveSubscription;
}

export function getPremiumMembershipExpiry(
  entitlements: PremiumEntitlementRecord[],
  subscriptions: PremiumSubscriptionRecord[],
  now: number,
) {
  const expiryDates = [
    ...entitlements
      .filter((entitlement) => isActivePremiumEntitlement(entitlement, now))
      .map((entitlement) =>
        entitlement.expires_at ? Date.parse(entitlement.expires_at) : null,
      ),
    ...subscriptions
      .filter((subscription) => {
        const startsAt = subscription.start_date
          ? Date.parse(subscription.start_date)
          : 0;
        const endsAt = subscription.end_date
          ? Date.parse(subscription.end_date)
          : null;
        return (
          subscription.plan_code !== null &&
          PREMIUM_PLAN_CODES.has(subscription.plan_code.toLowerCase()) &&
          subscription.status.toLowerCase() === "active" &&
          startsAt <= now + START_CLOCK_SKEW_TOLERANCE_MS &&
          (endsAt === null || endsAt > now)
        );
      })
      .map((subscription) =>
        subscription.end_date ? Date.parse(subscription.end_date) : null,
      ),
  ];

  if (expiryDates.includes(null)) return null;
  const finiteDates = expiryDates.filter(
    (date): date is number => date !== null && Number.isFinite(date),
  );
  return finiteDates.length
    ? new Date(Math.max(...finiteDates)).toISOString()
    : null;
}
