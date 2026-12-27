import "server-only";

import { NextResponse } from "next/server";
import {
  buildVerifiedPurchaseUpgradeQuote,
  type UpgradeQuoteSummary,
} from "@/lib/payments/checkout-helpers";
import { getRazorpayTestConfig } from "@/lib/payments/razorpay";
import {
  isValidCouponCodeFormat,
  normalizeCouponCode,
} from "@/lib/referrals/pricing";
import {
  isReferralSchemaUnavailableError,
  mapReferralRpcError,
} from "@/lib/referrals/service";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerNowMs } from "@/lib/supabase/clock";
import { createClient } from "@/lib/supabase/server";
import { START_CLOCK_SKEW_TOLERANCE_MS } from "@/lib/premium-status";

type PlanRow = {
  id: string;
  code: string;
  name: string;
  price: number;
  currency: string;
  duration_days: number | null;
  features: unknown;
  target_audience: string | null;
  display_order: number;
};

type SubscriptionRow = {
  id: string;
  plan_id: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type SubscriptionPlanDetails = {
  id: string;
  code: string;
  name: string;
  price: number;
  currency: string;
  duration_days: number | null;
  features: unknown;
  target_audience: string | null;
  display_order: number;
};

type PurchasePlanRow = {
  id: string;
  code: string;
  name: string;
  price: number;
  currency: string;
};

type PurchaseOrderRow = {
  id: string;
  user_id: string;
  plan_id: string;
  subscription_id: string;
  provider_order_id: string | null;
  amount: number | string;
  currency: string;
  status: string;
};

type PurchaseResult = {
  paymentOrderId: string;
  subscriptionId: string;
  amount: number;
  currency: string;
};

type UpgradePurchaseResult = PurchaseResult & {
  unusedValueCredit: number;
};

type RazorpayOrderSummary = {
  id: string;
  receipt?: string;
  status: string;
  amount: number | string;
  currency: string;
};

const responseHeaders = { "Cache-Control": "private, no-store" };

function getSubscriptionStatus(status: string) {
  switch (status.trim().toLowerCase()) {
    case "pending":
      return "pending";
    case "active":
      return "active";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "expired":
      return "expired";
    default:
      return "unknown";
  }
}

function getSubscriptionAccessStatus(
  subscription: SubscriptionRow,
  now: number,
) {
  const status = getSubscriptionStatus(subscription.status);
  if (status !== "active") return status;

  const startsAt = subscription.start_date
    ? Date.parse(subscription.start_date)
    : 0;
  const endsAt = subscription.end_date
    ? Date.parse(subscription.end_date)
    : null;
  return (
    (Number.isFinite(startsAt) && startsAt > now + START_CLOCK_SKEW_TOLERANCE_MS) ||
    (endsAt !== null && Number.isFinite(endsAt) && endsAt <= now)
  )
    ? "expired"
    : status;
}

function getSubscriptionDate(subscription: SubscriptionRow) {
  return (
    Date.parse(subscription.updated_at ?? "") ||
    Date.parse(subscription.created_at ?? "") ||
    Date.parse(subscription.start_date ?? "") ||
    0
  );
}

function getAmountInMinorUnits(price: number, currency: string) {
  if (!Number.isFinite(price) || price <= 0) return null;

  try {
    const fractionDigits = new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
    const multiplier = 10 ** fractionDigits;
    const scaledAmount = price * multiplier;
    const amount = Math.round(scaledAmount);

    if (
      !Number.isSafeInteger(amount) ||
      Math.abs(scaledAmount - amount) >
        Number.EPSILON * Math.max(1, Math.abs(scaledAmount)) * 4
    ) {
      return null;
    }

    return amount;
  } catch {
    return null;
  }
}

function getRPCNumericValue(
  row: Record<string, unknown>,
  keys: string[],
) {
  for (const key of keys) {
    const value = row[key];
    if (
      (typeof value === "number" || typeof value === "string") &&
      String(value).trim() !== "" &&
      Number.isFinite(Number(value))
    ) {
      return Number(value);
    }
  }
  return null;
}

function getRPCRow(data: unknown) {
  const result = Array.isArray(data) ? data[0] : data;
  return typeof result === "object" && result !== null
    ? (result as Record<string, unknown>)
    : null;
}

function getPurchaseResult(data: unknown): PurchaseResult | null {
  const row = getRPCRow(data);
  if (!row) return null;
  const paymentOrderId = row.order_id ?? row.payment_order_id;
  const subscriptionId = row.subscription_id;
  const amount = getRPCNumericValue(row, [
    "amount",
    "amount_due",
    "amount_due_now",
    "amount_to_pay",
    "amount_payable",
  ]);
  const currency = row.currency;
  if (
    typeof paymentOrderId !== "string" ||
    !paymentOrderId ||
    typeof subscriptionId !== "string" ||
    !subscriptionId ||
    amount === null ||
    typeof currency !== "string" ||
    !currency.trim()
  ) {
    return null;
  }

  return {
    paymentOrderId,
    subscriptionId,
    amount,
    currency,
  };
}

function getUpgradePurchaseResult(data: unknown): UpgradePurchaseResult | null {
  const row = getRPCRow(data);
  const purchase = getPurchaseResult(data);
  if (!row || !purchase) return null;
  const unusedValueCredit = getRPCNumericValue(row, [
    "unused_value_credit",
    "unused_value_credit_amount",
    "credit_amount",
    "remaining_value_credit",
    "prorated_credit",
  ]);
  if (unusedValueCredit === null || unusedValueCredit < 0) return null;
  return { ...purchase, unusedValueCredit };
}

function getPaidPlanRank(code: string) {
  switch (code.toLowerCase()) {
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

function getRemainingValidityDays(endDate: string | null, now: number) {
  if (!endDate) return null;
  const endTime = Date.parse(endDate);
  if (!Number.isFinite(endTime)) return null;
  return Math.max(0, Math.ceil((endTime - now) / (24 * 60 * 60 * 1000)));
}

async function findProviderOrderByReceipt(
  razorpay: ReturnType<typeof getRazorpayTestConfig>["client"],
  receipt: string,
) {
  const { items } = await razorpay.orders.all({ receipt, count: 100 });
  const matchingOrders = items.filter((order) => order.receipt === receipt);
  if (matchingOrders.length > 1) {
    throw new Error("Multiple provider orders use the same internal receipt.");
  }
  return matchingOrders[0] ?? null;
}

function isReusableProviderOrder(
  order: RazorpayOrderSummary,
  paymentOrder: PurchaseOrderRow,
  amount: number,
  currency: string,
) {
  return (
    order.id === paymentOrder.provider_order_id ||
    paymentOrder.provider_order_id === null
  ) &&
    order.receipt === paymentOrder.id &&
    order.status === "created" &&
    Number(order.amount) === amount &&
    order.currency.toUpperCase() === currency;
}

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError && authError.name !== "AuthSessionMissingError") {
    console.error("Failed to authenticate subscription request.");
    return NextResponse.json(
      { error: "Unable to load subscription information." },
      { status: 500, headers: responseHeaders },
    );
  }

  const { data: plans, error: plansError } = await supabase
    .from("plans")
    .select(
      "id, code, name, price, currency, duration_days, features, target_audience, display_order",
    )
    .eq("is_active", true);

  if (plansError) {
    console.error("Failed to load active subscription plans:", plansError);
    return NextResponse.json(
      { error: "Unable to load subscription plans." },
      { status: 500, headers: responseHeaders },
    );
  }

  const activePlans = ((plans ?? []) as PlanRow[]).sort(
    (left, right) => left.display_order - right.display_order,
  );
  let subscription: {
    id: string;
    planCode: string | null;
    status: string;
    planName: string | null;
    startDate: string | null;
    endDate: string | null;
    price: number | null;
    currency: string | null;
    durationDays: number | null;
    features: string[];
    targetAudience: string | null;
  } | null = null;
  let upgradeOption: UpgradeQuoteSummary | null = null;

  if (user) {
    const { data: subscriptions, error: subscriptionsError } = await supabase
      .from("subscriptions")
      .select("id, plan_id, status, start_date, end_date, created_at, updated_at")
      .eq("user_id", user.id);

    if (subscriptionsError) {
      console.error(
        "Failed to load the authenticated user's subscription:",
        subscriptionsError,
      );
      return NextResponse.json(
        { error: "Unable to load subscription information." },
        { status: 500, headers: responseHeaders },
      );
    }

    const userSubscriptions = (subscriptions ?? []) as SubscriptionRow[];
    const now = getSupabaseServerNowMs();
    const activeSubscription = userSubscriptions
      .filter((item) => getSubscriptionAccessStatus(item, now) === "active")
      .sort((left, right) => getSubscriptionDate(right) - getSubscriptionDate(left))[0];
    const latestSubscription =
      activeSubscription ??
      userSubscriptions.sort(
        (left, right) => getSubscriptionDate(right) - getSubscriptionDate(left),
      )[0];

    if (latestSubscription) {
      let plan = activePlans.find(
        (item) => item.id === latestSubscription.plan_id,
      ) as SubscriptionPlanDetails | undefined;
      if (!plan) {
        const { data: historicalPlan, error: historicalPlanError } =
          await supabaseAdmin
            .from("plans")
            .select(
              "id, code, name, price, currency, duration_days, features, target_audience, display_order",
            )
            .eq("id", latestSubscription.plan_id)
            .maybeSingle();
        if (historicalPlanError) {
          console.error("Failed to load the user's historical subscription plan.");
          return NextResponse.json(
            { error: "Unable to load subscription information." },
            { status: 500, headers: responseHeaders },
          );
        }
        plan = historicalPlan as SubscriptionPlanDetails | undefined;
      }

      const resolvedStatus = getSubscriptionAccessStatus(latestSubscription, now);
      subscription = {
        id: latestSubscription.id,
        planCode: plan?.code ?? null,
        status: resolvedStatus,
        planName: plan?.name ?? null,
        startDate: latestSubscription.start_date,
        endDate: latestSubscription.end_date,
        price: plan ? Number(plan.price) : null,
        currency: plan?.currency ?? null,
        durationDays: plan?.duration_days ?? null,
        features: Array.isArray(plan?.features)
          ? plan.features.filter(
              (feature): feature is string => typeof feature === "string",
            )
          : [],
        targetAudience: plan?.target_audience ?? null,
      };

      const proPlan = activePlans.find(
        (item) => item.code.trim().toLowerCase() === "pro",
      );
      const currentCode = plan?.code?.trim().toLowerCase() ?? "";
      if (
        resolvedStatus === "active" &&
        proPlan &&
        plan &&
        ["starter", "plus", "monthly", "yearly"].includes(currentCode)
      ) {
        const paidOrdersBaseQuery = supabaseAdmin
          .from("payment_orders")
          .select("id, amount, status, metadata, paid_at, created_at")
          .eq("user_id", user.id)
          .eq("subscription_id", latestSubscription.id)
          .eq("plan_id", latestSubscription.plan_id)
          .eq("status", "paid");

        const paidOrdersResult =
          typeof (paidOrdersBaseQuery as { order?: unknown }).order === "function"
            ? await paidOrdersBaseQuery
                .order("paid_at", { ascending: false, nullsFirst: false })
                .limit(5)
            : await paidOrdersBaseQuery.maybeSingle();

        if (!paidOrdersResult.error && paidOrdersResult.data) {
          const orderCandidates = Array.isArray(paidOrdersResult.data)
            ? paidOrdersResult.data
            : [paidOrdersResult.data];
          const qualifyingOrder = orderCandidates.find((row) => {
            if (!row || typeof row !== "object") return false;
            const rec = row as {
              amount?: number | string | null;
              status?: string | null;
              metadata?: unknown;
            };
            const meta =
              rec.metadata && typeof rec.metadata === "object"
                ? (rec.metadata as Record<string, unknown>)
                : {};
            const amountNum = Number(rec.amount ?? 0);
            return (
              String(rec.status ?? "").toLowerCase() === "paid" &&
              meta.purpose !== "tip" &&
              Number.isFinite(amountNum) &&
              amountNum > 0
            );
          }) as { amount?: number | string | null } | undefined;

          if (qualifyingOrder) {
            upgradeOption = buildVerifiedPurchaseUpgradeQuote({
              currentPlanCode: plan.code,
              currentPlanName: plan.name,
              currentPlanPrice: Number(plan.price),
              verifiedPaidAmount: Number(qualifyingOrder.amount),
              targetPlanCode: proPlan.code,
              targetPlanName: proPlan.name,
              targetPrice: Number(proPlan.price),
              currency: proPlan.currency,
              remainingValidityDays: getRemainingValidityDays(
                latestSubscription.end_date,
                now,
              ),
            });
          }
        }
      }
    }
  }

  return NextResponse.json({
    authenticated: Boolean(user),
    plans: activePlans.map((plan) => ({
      code: plan.code,
      name: plan.name,
      price: plan.price,
      currency: plan.currency,
      durationDays: plan.duration_days,
      features: Array.isArray(plan.features)
        ? plan.features.filter(
            (feature): feature is string => typeof feature === "string",
          )
        : [],
      targetAudience: plan.target_audience,
      displayOrder: plan.display_order,
    })),
    subscription,
    upgradeOption,
  }, { headers: responseHeaders });
}

export async function POST(request: Request) {
  let authenticatedUserId: string | null = null;

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError && authError.name !== "AuthSessionMissingError") {
      console.error("Failed to authenticate subscription purchase request.");
      return NextResponse.json(
        { error: "Unable to authenticate request." },
        { status: 500, headers: responseHeaders },
      );
    }

    if (!user) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401, headers: responseHeaders },
      );
    }
    authenticatedUserId = user.id;
  } catch (authError) {
    console.error("Unexpected error authenticating subscription purchase:", authError);
    return NextResponse.json(
      { error: "Unable to authenticate request." },
      { status: 500, headers: responseHeaders },
    );
  }

  if (!authenticatedUserId) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: responseHeaders },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "A valid plan code is required." },
      { status: 400, headers: responseHeaders },
    );
  }

  const bodyRecord =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  const isUpgradeRequest = bodyRecord?.purchaseType === "upgrade";
  const bodyKeys = bodyRecord ? Object.keys(bodyRecord) : [];
  const hasAllowedNewKeys =
    bodyKeys.length >= 1 &&
    bodyKeys.every((key) => key === "planCode" || key === "couponCode");
  const hasAllowedUpgradeKeys =
    bodyKeys.length === 2 &&
    bodyKeys.every((key) => key === "planCode" || key === "purchaseType");

  if (
    !bodyRecord ||
    typeof bodyRecord.planCode !== "string" ||
    (bodyRecord.couponCode !== undefined &&
      bodyRecord.couponCode !== null &&
      typeof bodyRecord.couponCode !== "string") ||
    (isUpgradeRequest ? !hasAllowedUpgradeKeys : !hasAllowedNewKeys)
  ) {
    return NextResponse.json(
      {
        error:
          isUpgradeRequest && bodyRecord?.couponCode !== undefined
            ? "Referral coupons cannot be applied to subscription upgrades."
            : "Only a valid plan code and optional coupon code may be provided.",
      },
      { status: 400, headers: responseHeaders },
    );
  }

  const rawCouponCode =
    typeof bodyRecord.couponCode === "string"
      ? normalizeCouponCode(bodyRecord.couponCode)
      : "";
  const cleanCouponCode = rawCouponCode ? rawCouponCode : null;
  if (cleanCouponCode && !isValidCouponCodeFormat(cleanCouponCode)) {
    return NextResponse.json(
      { error: "Coupon code must be 4 to 20 uppercase letters or numbers." },
      { status: 400, headers: responseHeaders },
    );
  }

  const normalizedPlanCode = bodyRecord.planCode.trim().toLowerCase();
  if (!normalizedPlanCode) {
    return NextResponse.json(
      { error: "A valid plan code is required." },
      { status: 400, headers: responseHeaders },
    );
  }
  if (normalizedPlanCode === "free") {
    return NextResponse.json(
      { error: "The Free plan cannot be purchased." },
      { status: 400, headers: responseHeaders },
    );
  }
  if (!["starter", "plus", "pro"].includes(normalizedPlanCode)) {
    return NextResponse.json(
      { error: "Only active Starter, Plus, and Pro plans can be purchased." },
      { status: 400, headers: responseHeaders },
    );
  }

  try {
    const { data: planData, error: planError } = await supabaseAdmin
      .from("plans")
      .select("id, code, name, price, currency")
      .eq("code", normalizedPlanCode)
      .eq("is_active", true)
      .maybeSingle();

    if (planError) {
      console.error("Failed to validate subscription purchase plan:", planError);
      return NextResponse.json(
        { error: "Unable to start a purchase." },
        { status: 500, headers: responseHeaders },
      );
    }

    const plan = planData as PurchasePlanRow | null;
    if (!plan || plan.code !== normalizedPlanCode) {
      return NextResponse.json(
        { error: "The selected plan is unavailable." },
        { status: 400, headers: responseHeaders },
      );
    }

    if (typeof plan.price !== "number" || plan.price <= 0) {
      return NextResponse.json(
        { error: "Pricing is not configured for this plan." },
        { status: 400, headers: responseHeaders },
      );
    }

    const currency = plan.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      return NextResponse.json(
        { error: "Plan pricing is not configured correctly." },
        { status: 500, headers: responseHeaders },
      );
    }
    if (getAmountInMinorUnits(plan.price, currency) === null) {
      return NextResponse.json(
        { error: "Pricing is not configured for this plan." },
        { status: 400, headers: responseHeaders },
      );
    }

    let razorpayConfig: ReturnType<typeof getRazorpayTestConfig>;
    try {
      razorpayConfig = getRazorpayTestConfig();
    } catch (configurationError) {
      console.error("Razorpay Test Mode configuration is unavailable.");
      return NextResponse.json(
        {
          error:
            configurationError instanceof Error &&
            configurationError.message.includes("Razorpay Test Mode")
              ? configurationError.message
              : "Razorpay Test Mode is not configured.",
        },
        { status: 503, headers: responseHeaders },
      );
    }

    let purchaseData: unknown;
    let unusedValueCredit: number | null = null;
    let currentPlanName: string | null = null;
    let currentPlanPrice: number | null = null;
    let remainingValidityDays: number | null = null;
    let referralSummary: {
      couponCode: string;
      originalAmountPaise: number;
      discountPaise: number;
      finalAmountPaise: number;
      attributionId: string | null;
    } | null = null;
    if (isUpgradeRequest) {
      if (cleanCouponCode) {
        return NextResponse.json(
          { error: "Referral coupons cannot be applied to subscription upgrades." },
          { status: 400, headers: responseHeaders },
        );
      }
      const { data: subscriptions, error: subscriptionsError } =
        await supabaseAdmin
          .from("subscriptions")
          .select("id, plan_id, status, start_date, end_date, created_at, updated_at")
          .eq("user_id", authenticatedUserId);

      if (subscriptionsError) {
        console.error("Failed to resolve the authenticated user's current subscription.");
        return NextResponse.json(
          { error: "Unable to verify the current subscription." },
          { status: 500, headers: responseHeaders },
        );
      }

      const now = getSupabaseServerNowMs();
      const currentSubscription = (subscriptions ?? [])
        .filter((subscription) => {
          const startsAt = subscription.start_date
            ? Date.parse(subscription.start_date)
            : 0;
          const endsAt = subscription.end_date
            ? Date.parse(subscription.end_date)
            : null;
          return (
            subscription.status.toLowerCase() === "active" &&
            startsAt <= now + START_CLOCK_SKEW_TOLERANCE_MS &&
            (endsAt === null || endsAt > now)
          );
        })
        .sort(
          (left, right) =>
            getSubscriptionDate(right as SubscriptionRow) -
            getSubscriptionDate(left as SubscriptionRow),
        )[0];

      if (!currentSubscription) {
        return NextResponse.json(
          { error: "An active subscription is required to upgrade." },
          { status: 409, headers: responseHeaders },
        );
      }

      const { data: currentPlanData, error: currentPlanError } =
        await supabaseAdmin
          .from("plans")
            .select("id, code, name, price")
          .eq("id", currentSubscription.plan_id)
          .maybeSingle();
      if (currentPlanError || !currentPlanData) {
        console.error("Failed to load the authenticated user's current plan.");
        return NextResponse.json(
          { error: "Unable to verify the current subscription plan." },
          { status: 500, headers: responseHeaders },
        );
      }

      const currentPlan = currentPlanData as {
        id: string;
        code: string;
        name: string;
        price: number;
      };
      const currentPlanRank = getPaidPlanRank(currentPlan.code);
      const isLegacyPaidPlan = ["monthly", "yearly"].includes(
        currentPlan.code.toLowerCase(),
      );
      if (
        (currentPlanRank > 0 &&
          getPaidPlanRank(normalizedPlanCode) <= currentPlanRank) ||
        (currentPlanRank === 0 && !isLegacyPaidPlan)
      ) {
        return NextResponse.json(
          { error: "This subscription cannot be upgraded to the selected plan." },
          { status: 409, headers: responseHeaders },
        );
      }

      const { data, error: upgradeError } = await supabaseAdmin.rpc(
        "create_subscription_upgrade_purchase",
        {
          p_user_id: authenticatedUserId,
          p_current_subscription_id: currentSubscription.id,
          p_target_plan_id: plan.id,
          p_provider: "razorpay",
        },
      );
      if (upgradeError) {
        console.error("Failed to create a subscription upgrade purchase.");
        const lowerMsg = String(upgradeError.message ?? "").toLowerCase();
        return NextResponse.json(
          {
            error: lowerMsg.includes("verified paid subscription order")
              ? "Only active, verified paid Starter or Plus subscriptions can be upgraded."
              : lowerMsg.includes("not eligible for upgrade")
                ? "Your current subscription is not eligible for an upgrade."
                : "Unable to prepare this subscription upgrade.",
          },
          { status: 409, headers: responseHeaders },
        );
      }
      purchaseData = data;
      currentPlanName = currentPlan.name;
      currentPlanPrice = Number(currentPlan.price);
      remainingValidityDays = getRemainingValidityDays(
        currentSubscription.end_date,
        now,
      );
      if (!Number.isFinite(currentPlanPrice) || currentPlanPrice < 0) {
        console.error("Current subscription plan has invalid historical pricing.");
        return NextResponse.json(
          { error: "Unable to verify the current subscription plan price." },
          { status: 500, headers: responseHeaders },
        );
      }
      const upgradePurchase = getUpgradePurchaseResult(data);
      if (!upgradePurchase) {
        console.error("Subscription upgrade RPC returned an incomplete quote.");
        return NextResponse.json(
          { error: "The upgrade quote returned by the server was incomplete." },
          { status: 500, headers: responseHeaders },
        );
      }
      unusedValueCredit = upgradePurchase.unusedValueCredit;
    } else {
      const { data: referralPurchaseData, error: referralPurchaseError } =
        await supabaseAdmin.rpc("create_subscription_purchase_with_referral", {
          p_user_id: authenticatedUserId,
          p_plan_id: plan.id,
          p_provider: "razorpay",
          p_coupon_code: cleanCouponCode,
        });

      if (referralPurchaseError) {
        if (
          isReferralSchemaUnavailableError(referralPurchaseError) &&
          !cleanCouponCode
        ) {
          const { data, error: purchaseError } = await supabaseAdmin.rpc(
            "create_subscription_purchase",
            {
              p_user_id: authenticatedUserId,
              p_plan_id: plan.id,
              p_provider: "razorpay",
            },
          );

          if (purchaseError) {
            if (
              purchaseError.message === "a payment for this plan is already recorded"
            ) {
              return NextResponse.json(
                { error: "A payment for this plan is already being processed." },
                { status: 409, headers: responseHeaders },
              );
            }
            console.error(
              "Failed to create pending subscription purchase:",
              purchaseError,
            );
            return NextResponse.json(
              { error: "Unable to start this purchase." },
              { status: 500, headers: responseHeaders },
            );
          }
          purchaseData = data;
        } else if (
          referralPurchaseError.message ===
          "a payment for this plan is already recorded"
        ) {
          return NextResponse.json(
            { error: "A payment for this plan is already being processed." },
            { status: 409, headers: responseHeaders },
          );
        } else {
          const mapped = mapReferralRpcError(
            referralPurchaseError,
            "Unable to start this purchase.",
          );
          if (mapped.status === 500) {
            console.error(
              "Failed to create pending subscription purchase:",
              referralPurchaseError,
            );
          }
          return NextResponse.json(
            { error: mapped.error },
            { status: mapped.status, headers: responseHeaders },
          );
        }
      } else {
        purchaseData = referralPurchaseData;
        const row = getRPCRow(referralPurchaseData);
        if (cleanCouponCode && row) {
          const originalPaise = Number(row.original_amount_paise ?? 0);
          const discountPaise = Number(row.discount_paise ?? 0);
          const finalPaise = Number(row.final_amount_paise ?? 0);
          const attributionId =
            typeof row.attribution_id === "string" ? row.attribution_id : null;
          if (attributionId || discountPaise > 0) {
            referralSummary = {
              couponCode: cleanCouponCode,
              originalAmountPaise: originalPaise,
              discountPaise,
              finalAmountPaise: finalPaise,
              attributionId,
            };
          }
        }
      }
    }

    const purchase = isUpgradeRequest
      ? getUpgradePurchaseResult(purchaseData)
      : getPurchaseResult(purchaseData);
    if (!purchase) {
      console.error("Subscription purchase RPC returned an unexpected result.");
      return NextResponse.json(
        {
          error: isUpgradeRequest
            ? "The upgrade quote returned by the server was incomplete."
            : "Unable to start this purchase.",
        },
        { status: 500, headers: responseHeaders },
      );
    }

    const purchaseCurrency = purchase.currency.trim().toUpperCase();
    const amount = getAmountInMinorUnits(purchase.amount, purchaseCurrency);
    if (
      !/^[A-Z]{3}$/.test(purchaseCurrency) ||
      amount === null ||
      amount <= 0
    ) {
      console.error("Subscription purchase RPC returned invalid trusted pricing.");
      return NextResponse.json(
        { error: "Unable to start this purchase." },
        { status: 500, headers: responseHeaders },
      );
    }
    if (
      isUpgradeRequest &&
      (purchaseCurrency !== plan.currency.trim().toUpperCase() ||
        unusedValueCredit === null ||
        unusedValueCredit > plan.price)
    ) {
      console.error("Subscription upgrade RPC returned invalid credit or currency.");
      return NextResponse.json(
        { error: "The upgrade quote returned by the server was invalid." },
        { status: 500, headers: responseHeaders },
      );
    }

    const { data: paymentOrderData, error: paymentOrderError } =
      await supabaseAdmin
        .from("payment_orders")
        .select(
          "id, user_id, plan_id, subscription_id, provider_order_id, amount, currency, status",
        )
        .eq("id", purchase.paymentOrderId)
        .eq("user_id", authenticatedUserId)
        .eq("plan_id", plan.id)
        .eq("subscription_id", purchase.subscriptionId)
        .eq("provider", "razorpay")
        .maybeSingle();

    if (paymentOrderError || !paymentOrderData) {
      console.error("Failed to load pending payment order for checkout.");
      return NextResponse.json(
        { error: "Unable to start this purchase." },
        { status: 500, headers: responseHeaders },
      );
    }

    const paymentOrder = paymentOrderData as PurchaseOrderRow;
    if (
      !["pending", "created"].includes(paymentOrder.status.toLowerCase()) ||
      getAmountInMinorUnits(Number(paymentOrder.amount), purchaseCurrency) !== amount ||
      paymentOrder.currency.trim().toUpperCase() !== purchaseCurrency
    ) {
      return NextResponse.json(
        { error: "This purchase is no longer available. Please try again later." },
        { status: 409, headers: responseHeaders },
      );
    }

    let providerOrder: RazorpayOrderSummary | null = null;
    try {
      if (paymentOrder.provider_order_id) {
        providerOrder = await razorpayConfig.client.orders.fetch(
          paymentOrder.provider_order_id,
        );
      } else {
        providerOrder = await findProviderOrderByReceipt(
          razorpayConfig.client,
          paymentOrder.id,
        );
        if (!providerOrder) {
          try {
            providerOrder = await razorpayConfig.client.orders.create({
              amount,
              currency: purchaseCurrency,
              receipt: paymentOrder.id,
              notes: {
                payment_order_id: paymentOrder.id,
                subscription_id: purchase.subscriptionId,
                plan_code: plan.code,
                ...(isUpgradeRequest
                  ? { purchase_type: "subscription_upgrade" }
                  : {}),
                ...(referralSummary
                  ? {
                      coupon_code: referralSummary.couponCode,
                      referral_discount_paise: String(referralSummary.discountPaise),
                    }
                  : {}),
              },
            });
          } catch {
            providerOrder = await findProviderOrderByReceipt(
              razorpayConfig.client,
              paymentOrder.id,
            );
            if (!providerOrder) throw new Error("Razorpay order creation failed.");
          }
        }
      }
    } catch {
      console.error("Failed to retrieve or create Razorpay Test Mode order.");
      return NextResponse.json(
        {
          error:
            "Unable to prepare the payment order. Please retry shortly.",
        },
        { status: 500, headers: responseHeaders },
      );
    }

    if (
      !providerOrder ||
      !providerOrder.id ||
      !isReusableProviderOrder(
        providerOrder,
        paymentOrder,
        amount,
        purchaseCurrency,
      )
    ) {
      return NextResponse.json(
        { error: "This payment order cannot be reused. Please contact support." },
        { status: 409, headers: responseHeaders },
      );
    }

    if (!paymentOrder.provider_order_id) {
      const { data: updatedOrder, error: updateError } = await supabaseAdmin
        .from("payment_orders")
        .update({ provider_order_id: providerOrder.id })
        .eq("id", paymentOrder.id)
        .eq("user_id", authenticatedUserId)
        .eq("provider", "razorpay")
        .in("status", ["pending", "created"])
        .is("provider_order_id", null)
        .select("id")
        .maybeSingle();

      if (updateError) {
        console.error("Failed to attach Razorpay order to pending payment order.");
        return NextResponse.json(
          { error: "Unable to complete payment setup. Please retry shortly." },
          { status: 500, headers: responseHeaders },
        );
      }

      if (!updatedOrder) {
        const { data: currentOrder, error: reloadError } = await supabaseAdmin
          .from("payment_orders")
          .select("provider_order_id, status")
          .eq("id", paymentOrder.id)
          .eq("user_id", authenticatedUserId)
          .eq("provider", "razorpay")
          .maybeSingle();

        if (
          reloadError ||
          !currentOrder ||
          !["pending", "created"].includes(currentOrder.status.toLowerCase()) ||
          !currentOrder.provider_order_id
        ) {
          console.error("Payment order changed before the Razorpay order could be attached.");
          return NextResponse.json(
            { error: "Unable to complete payment setup. Please retry shortly." },
            { status: 409, headers: responseHeaders },
          );
        }

        if (currentOrder.provider_order_id !== providerOrder.id) {
          try {
            providerOrder = await razorpayConfig.client.orders.fetch(
              currentOrder.provider_order_id,
            );
          } catch {
            console.error("Failed to load the concurrently attached Razorpay order.");
            return NextResponse.json(
              { error: "Unable to complete payment setup. Please retry shortly." },
              { status: 503, headers: responseHeaders },
            );
          }

          paymentOrder.provider_order_id = currentOrder.provider_order_id;
          if (!providerOrder) {
            return NextResponse.json(
              { error: "Unable to complete payment setup. Please retry shortly." },
              { status: 503, headers: responseHeaders },
            );
          }
          if (
            !isReusableProviderOrder(
              providerOrder,
              paymentOrder,
              amount,
              purchaseCurrency,
            )
          ) {
            return NextResponse.json(
              { error: "This payment order cannot be reused. Please contact support." },
              { status: 409, headers: responseHeaders },
            );
          }
        }
      }
    }

    if (!providerOrder) {
      console.error("Razorpay order was not available after setup.");
      return NextResponse.json(
        { error: "Unable to prepare the payment order. Please retry shortly." },
        { status: 500, headers: responseHeaders },
      );
    }

    return NextResponse.json(
      {
        orderId: providerOrder.id,
        amount,
        currency: purchaseCurrency,
        keyId: razorpayConfig.keyId,
        paymentOrderId: purchase.paymentOrderId,
        subscriptionId: purchase.subscriptionId,
        planCode: plan.code,
        orderStatus: "pending",
        ...(referralSummary
          ? {
              referralSummary: {
                couponCode: referralSummary.couponCode,
                originalAmountPaise: referralSummary.originalAmountPaise,
                discountPaise: referralSummary.discountPaise,
                finalAmountPaise: referralSummary.finalAmountPaise,
              },
            }
          : {}),
        ...(isUpgradeRequest
          ? {
              upgradeSummary: {
                currentPlanCode:
                  currentPlanName?.trim().toLowerCase() === "starter"
                    ? "starter"
                    : currentPlanName?.trim().toLowerCase() === "plus"
                      ? "plus"
                      : null,
                currentPlanName,
                currentPlanPrice,
                verifiedPaidAmount: unusedValueCredit,
                remainingValidityDays,
                targetPlanCode: normalizedPlanCode,
                targetPlanName: plan.name,
                targetPrice: plan.price,
                unusedValueCredit,
                amountDue: purchase.amount,
                currency: purchaseCurrency,
              },
            }
          : {}),
      },
      { headers: responseHeaders },
    );
  } catch (purchaseCreationError) {
    console.error("Unexpected error creating subscription purchase:", purchaseCreationError);
    return NextResponse.json(
      { error: "Unable to start a purchase." },
      { status: 500, headers: responseHeaders },
    );
  }
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError && authError.name !== "AuthSessionMissingError") {
    console.error("Failed to authenticate subscription cancellation request.");
    return NextResponse.json(
      { error: "Unable to authenticate request." },
      { status: 500, headers: responseHeaders },
    );
  }

  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: responseHeaders },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "A valid subscription ID is required." },
      { status: 400, headers: responseHeaders },
    );
  }

  const subscriptionId =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>).subscriptionId
      : null;
  if (
    typeof subscriptionId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      subscriptionId,
    )
  ) {
    return NextResponse.json(
      { error: "A valid subscription ID is required." },
      { status: 400, headers: responseHeaders },
    );
  }

  try {
    const { data, error } = await supabaseAdmin.rpc(
      "cancel_subscription_for_user",
      {
        p_subscription_id: subscriptionId,
        p_user_id: user.id,
      },
    );

    if (error) {
      const message = error.message.toLowerCase();
      if (
        message.includes("subscription not found") ||
        message.includes("subscription does not belong to user")
      ) {
        return NextResponse.json(
          { error: "Subscription not found." },
          { status: 404, headers: responseHeaders },
        );
      }
      if (message.includes("only active subscriptions can be cancelled")) {
        return NextResponse.json(
          {
            error: "This subscription cannot be cancelled in its current state.",
          },
          { status: 409, headers: responseHeaders },
        );
      }
      if (message.includes("subscription and user are required")) {
        return NextResponse.json(
          { error: "A valid subscription ID is required." },
          { status: 400, headers: responseHeaders },
        );
      }

      console.error("Failed to cancel subscription:", error);
      return NextResponse.json(
        { error: "Unable to cancel subscription." },
        { status: 500, headers: responseHeaders },
      );
    }

    if (
      !Array.isArray(data) ||
      data.length !== 1 ||
      typeof data[0].subscription_id !== "string" ||
      data[0].subscription_id.toLowerCase() !== subscriptionId.toLowerCase() ||
      data[0].status !== "cancelled"
    ) {
      console.error(
        "Subscription cancellation RPC returned an unexpected result.",
      );
      return NextResponse.json(
        { error: "Unable to cancel subscription." },
        { status: 500, headers: responseHeaders },
      );
    }

    return NextResponse.json(
      { subscriptionId, status: "cancelled" },
      { headers: responseHeaders },
    );
  } catch (rpcError) {
    console.error("Unexpected error while cancelling subscription:", rpcError);
    return NextResponse.json(
      { error: "Unable to cancel subscription." },
      { status: 500, headers: responseHeaders },
    );
  }
}
