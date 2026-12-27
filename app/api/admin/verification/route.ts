import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

type PaymentOrderRow = {
  id: string;
  user_id: string;
  subscription_id: string | null;
  plan_id: string | null;
  provider: string | null;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  amount: number | string | null;
  currency: string | null;
  status: string;
  created_at: string | null;
  updated_at: string | null;
  paid_at: string | null;
  metadata: unknown;
};

type SubscriptionRow = {
  id: string;
  user_id: string;
  plan_id: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type PlanRow = {
  id: string;
  code: string;
  name: string;
};

type EntitlementRow = {
  id: string;
  user_id: string;
  entitlement_type: string;
  status: string;
  starts_at: string | null;
  expires_at: string | null;
  created_at: string | null;
  updated_at: string | null;
};

const responseHeaders = { "Cache-Control": "private, no-store" };

function getStatus(value: string) {
  return value.trim().toLowerCase();
}

function getRowDate(row: { updated_at: string | null; created_at: string | null }) {
  return Date.parse(row.updated_at ?? "") || Date.parse(row.created_at ?? "") || 0;
}

export async function GET() {
  const authorization = await requireAdminPermission("verification.manage");
  if (!authorization.authorized) {
    return NextResponse.json(
      { error: authorization.error },
      { status: authorization.status, headers: responseHeaders },
    );
  }

  try {
    const { data: paymentOrdersData, error: paymentOrdersError } =
      await supabaseAdmin
        .from("payment_orders")
        .select(
          "id, user_id, subscription_id, plan_id, provider, provider_order_id, provider_payment_id, amount, currency, status, created_at, updated_at, paid_at, metadata",
        )
        .order("created_at", { ascending: false })
        .limit(100);

    if (paymentOrdersError) {
      console.error("Failed to load admin payment verification data.");
      return NextResponse.json(
        { error: "Unable to load verification data." },
        { status: 500, headers: responseHeaders },
      );
    }

    const paymentOrders = (paymentOrdersData ?? []) as PaymentOrderRow[];
    const subscriptionIds = [
      ...new Set(
        paymentOrders
          .map((order) => order.subscription_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const userIds = [...new Set(paymentOrders.map((order) => order.user_id))];

    const [
      { data: subscriptionsData, error: subscriptionsError },
      { data: entitlementsData, error: entitlementsError },
    ] = await Promise.all([
      subscriptionIds.length
        ? supabaseAdmin
            .from("subscriptions")
            .select(
              "id, user_id, plan_id, status, start_date, end_date, created_at, updated_at",
            )
            .in("id", subscriptionIds)
        : Promise.resolve({ data: [], error: null }),
      userIds.length
        ? supabaseAdmin
            .from("user_entitlements")
            .select(
              "id, user_id, entitlement_type, status, starts_at, expires_at, created_at, updated_at",
            )
            .in("user_id", userIds)
            .order("created_at", { ascending: false })
            .limit(500)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (subscriptionsError || entitlementsError) {
      console.error("Failed to load linked subscription verification data.");
      return NextResponse.json(
        { error: "Unable to load verification data." },
        { status: 500, headers: responseHeaders },
      );
    }

    const subscriptions = (subscriptionsData ?? []) as SubscriptionRow[];
    const entitlements = (entitlementsData ?? []) as EntitlementRow[];
    const planIds = [
      ...new Set(
        [
          ...paymentOrders.map((order) => order.plan_id),
          ...subscriptions.map((subscription) => subscription.plan_id),
        ].filter((id): id is string => Boolean(id)),
      ),
    ];
    const { data: plansData, error: plansError } = planIds.length
      ? await supabaseAdmin
          .from("plans")
          .select("id, code, name")
          .in("id", planIds)
      : { data: [], error: null };

    if (plansError) {
      console.error("Failed to load subscription plan verification data.");
      return NextResponse.json(
        { error: "Unable to load verification data." },
        { status: 500, headers: responseHeaders },
      );
    }

    const plans = (plansData ?? []) as PlanRow[];
    const subscriptionById = new Map(
      subscriptions.map((subscription) => [subscription.id, subscription]),
    );
    const planById = new Map(plans.map((plan) => [plan.id, plan]));

    const verification = paymentOrders.map((order) => {
      const isTipOrder = typeof order.metadata === "object" && order.metadata !== null &&
        !Array.isArray(order.metadata) && "purpose" in order.metadata &&
        order.metadata.purpose === "tip";
      if (isTipOrder) {
        return {
          payment_order_id: order.id,
          payment_status: order.status,
          subscription_id: null,
          subscription_status: null,
          entitlement_status: null,
          result: "Not applicable",
          details: "Tip payment does not create a Premium subscription.",
        };
      }
      const subscription = order.subscription_id
        ? subscriptionById.get(order.subscription_id) ?? null
        : null;
      const premiumEntitlements = entitlements
        .filter(
          (entitlement) =>
            entitlement.user_id === order.user_id &&
            getStatus(entitlement.entitlement_type) === "premium",
        )
        .sort((left, right) => getRowDate(right) - getRowDate(left));
      const activePremiumEntitlement = premiumEntitlements.find(
        (entitlement) => getStatus(entitlement.status) === "active",
      );
      const premiumEntitlement =
        activePremiumEntitlement ?? premiumEntitlements[0] ?? null;
      const issues: string[] = [];

      if (!subscription) {
        issues.push("Linked subscription not found");
      } else {
        if (subscription.user_id !== order.user_id) {
          issues.push("Payment and subscription users do not match");
        }
        if (
          order.plan_id &&
          subscription.plan_id !== order.plan_id
        ) {
          issues.push("Payment and subscription plans do not match");
        }

        const subscriptionStatus = getStatus(subscription.status);
        const hasActivePremiumEntitlement = Boolean(activePremiumEntitlement);
        const paymentStatus = getStatus(order.status);

        if (
          subscriptionStatus === "active" &&
          !hasActivePremiumEntitlement
        ) {
          issues.push("Active subscription has no active Premium entitlement");
        } else if (
          subscriptionStatus !== "active" &&
          hasActivePremiumEntitlement
        ) {
          issues.push("Non-active subscription has an active Premium entitlement");
        }
        if (
          ["paid", "succeeded", "successful", "verified", "completed"].includes(
            paymentStatus,
          ) &&
          subscriptionStatus === "pending"
        ) {
          issues.push("Verified payment is linked to a pending subscription");
        }
        if (
          ["failed", "refunded", "cancelled", "canceled"].includes(
            paymentStatus,
          ) &&
          subscriptionStatus === "active"
        ) {
          issues.push("Unsuccessful payment is linked to an active subscription");
        }
      }

      return {
        payment_order_id: order.id,
        payment_status: order.status,
        subscription_id: order.subscription_id,
        subscription_status: subscription?.status ?? null,
        entitlement_status: premiumEntitlement?.status ?? null,
        result: issues.length ? "Needs review" : "Consistent",
        details: issues.length
          ? issues.join("; ")
          : "Payment, subscription, and entitlement links are consistent.",
      };
    });

    const paymentOrderSummaries = paymentOrders.map((order) => ({
      id: order.id,
      user_id: order.user_id,
      subscription_id: order.subscription_id,
      plan_code: order.plan_id ? planById.get(order.plan_id)?.code ?? null : null,
      plan_name: order.plan_id ? planById.get(order.plan_id)?.name ?? null : null,
      provider: order.provider,
      provider_order_id: order.provider_order_id,
      provider_payment_id: order.provider_payment_id,
      amount: order.amount,
      currency: order.currency,
      status: order.status,
      created_at: order.created_at,
      updated_at: order.updated_at,
      paid_at: order.paid_at,
    }));

    return NextResponse.json(
      {
        paymentOrders: paymentOrderSummaries,
        subscriptions: subscriptions.map((subscription) => ({
          id: subscription.id,
          user_id: subscription.user_id,
          plan_code: planById.get(subscription.plan_id)?.code ?? null,
          plan_name: planById.get(subscription.plan_id)?.name ?? null,
          status: subscription.status,
          start_date: subscription.start_date,
          end_date: subscription.end_date,
        })),
        entitlements: entitlements.map((entitlement) => ({
          id: entitlement.id,
          user_id: entitlement.user_id,
          entitlement_type: entitlement.entitlement_type,
          status: entitlement.status,
          starts_at: entitlement.starts_at,
          expires_at: entitlement.expires_at,
        })),
        verification,
      },
      { headers: responseHeaders },
    );
  } catch (verificationError) {
    console.error("Unexpected error loading admin verification data:", verificationError);
    return NextResponse.json(
      { error: "Unable to load verification data." },
      { status: 500, headers: responseHeaders },
    );
  }
}
