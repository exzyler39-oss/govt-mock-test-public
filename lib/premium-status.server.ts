import "server-only";

import {
  getPremiumMembershipExpiry,
  isActivePremiumEntitlement,
  isPremiumMembershipActive,
  START_CLOCK_SKEW_TOLERANCE_MS,
  type PremiumMembershipStatusResponse,
} from "@/lib/premium-status";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerNowMs } from "@/lib/supabase/clock";

export async function getAuthoritativePremiumMembership(
  userId: string,
): Promise<PremiumMembershipStatusResponse> {
  const [entitlementsResult, subscriptionsResult, entitlementRpcResult] =
    await Promise.all([
      supabaseAdmin
        .from("user_entitlements")
        .select("entitlement_type, status, starts_at, expires_at")
        .eq("user_id", userId),
      supabaseAdmin
        .from("subscriptions")
        .select("id, plan_id, status, start_date, end_date, created_at, updated_at")
        .eq("user_id", userId),
      typeof (supabaseAdmin as { rpc?: unknown }).rpc === "function"
        ? Promise.resolve(
            supabaseAdmin.rpc("has_active_premium_entitlement", {
              p_user_id: userId,
            }),
          ).catch(() => ({ data: null, error: null }))
        : Promise.resolve({ data: null, error: null }),
    ]);

  if (entitlementsResult.error || subscriptionsResult.error) {
    throw new Error("Failed to verify Premium membership records.");
  }

  const entitlements = entitlementsResult.data ?? [];
  const subscriptionRows = subscriptionsResult.data ?? [];
  const planIds = [...new Set(subscriptionRows.map((row) => row.plan_id))];

  let planById = new Map<
    string,
    {
      code: string;
      name: string;
      price: number;
      currency: string;
      durationDays: number | null;
    }
  >();

  if (planIds.length > 0) {
    const { data: plans, error: plansError } = await supabaseAdmin
      .from("plans")
      .select("id, code, name, price, currency, duration_days")
      .in("id", planIds);

    if (plansError) {
      throw new Error("Failed to verify Premium subscription plans.");
    }

    planById = new Map(
      (plans ?? []).map((plan) => {
        const parsedPrice = Number(plan.price);
        const parsedDuration =
          typeof plan.duration_days === "number" &&
          Number.isSafeInteger(plan.duration_days) &&
          plan.duration_days > 0
            ? plan.duration_days
            : null;
        return [
          String(plan.id),
          {
            code: plan.code,
            name: plan.name,
            price: Number.isFinite(parsedPrice) ? parsedPrice : 0,
            currency: plan.currency,
            durationDays: parsedDuration,
          },
        ];
      }),
    );
  }

  const subscriptions = subscriptionRows.map((subscription) => ({
    ...subscription,
    plan_code: planById.get(String(subscription.plan_id))?.code ?? null,
    plan_name: planById.get(String(subscription.plan_id))?.name ?? null,
    plan_price: planById.get(String(subscription.plan_id))?.price ?? null,
    plan_currency: planById.get(String(subscription.plan_id))?.currency ?? null,
    plan_duration_days:
      planById.get(String(subscription.plan_id))?.durationDays ?? null,
  }));

  const now = getSupabaseServerNowMs();
  // Match both Postgres `has_active_premium_entitlement` (used by `can_user_access_test`)
  // and subscription/entitlement rows so test access and UI never disagree due to clock skew.
  const hasRpcEntitlement =
    !entitlementRpcResult?.error && entitlementRpcResult?.data === true;
  const isPremium =
    hasRpcEntitlement || isPremiumMembershipActive(entitlements, subscriptions, now);

  const orderedSubscriptions = subscriptions.slice().sort((left, right) => {
    const date = (value: string | null) => Date.parse(value ?? "") || 0;
    return (
      date(right.updated_at) - date(left.updated_at) ||
      date(right.created_at) - date(left.created_at) ||
      date(right.start_date) - date(left.start_date)
    );
  });

  const selectedSubscription =
    orderedSubscriptions.find((subscription) => {
      const startsAt = subscription.start_date
        ? Date.parse(subscription.start_date)
        : 0;
      const endsAt = subscription.end_date
        ? Date.parse(subscription.end_date)
        : null;
      return (
        subscription.plan_code !== null &&
        ["monthly", "yearly", "starter", "plus", "pro"].includes(
          subscription.plan_code.toLowerCase(),
        ) &&
        subscription.status.toLowerCase() === "active" &&
        startsAt <= now + START_CLOCK_SKEW_TOLERANCE_MS &&
        (endsAt === null || endsAt > now)
      );
    }) ??
    orderedSubscriptions.find(
      (subscription) =>
        subscription.plan_code !== null &&
        ["monthly", "yearly", "starter", "plus", "pro"].includes(
          subscription.plan_code.toLowerCase(),
        ),
    ) ??
    null;

  const activeEntitlement =
    entitlements
      .filter((entitlement) => isActivePremiumEntitlement(entitlement, now))
      .sort((left, right) => {
        const date = (value: string | null) => Date.parse(value ?? "") || 0;
        return date(right.starts_at) - date(left.starts_at);
      })[0] ?? null;

  return isPremium
    ? {
        authenticated: true,
        userId,
        status: "active",
        isPremium: true,
        expiresAt: getPremiumMembershipExpiry(entitlements, subscriptions, now),
        planName: selectedSubscription?.plan_name ?? null,
        planCode: selectedSubscription?.plan_code ?? null,
        startsAt:
          selectedSubscription?.start_date ?? activeEntitlement?.starts_at ?? null,
        subscriptionStatus: selectedSubscription?.status ?? null,
        subscriptionId: selectedSubscription?.id ?? null,
        planPrice: selectedSubscription?.plan_price ?? null,
        currency: selectedSubscription?.plan_currency ?? null,
        durationDays: selectedSubscription?.plan_duration_days ?? null,
      }
    : {
        authenticated: true,
        userId,
        status: "inactive",
        isPremium: false,
        expiresAt: null,
        planName: selectedSubscription?.plan_name ?? null,
        planCode: selectedSubscription?.plan_code ?? null,
        startsAt: selectedSubscription?.start_date ?? null,
        subscriptionStatus: selectedSubscription?.status ?? null,
        subscriptionId: selectedSubscription?.id ?? null,
        planPrice: selectedSubscription?.plan_price ?? null,
        currency: selectedSubscription?.plan_currency ?? null,
        durationDays: selectedSubscription?.plan_duration_days ?? null,
      };
}
