import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import {
  buildCheckoutHref,
  computeCheckoutPriceSummary,
  formatMinorUnitAmount,
  getDisplayedPlanBenefits,
  getPaidPlanRank,
  isLegacyUpgradePlanCode,
  isPurchasablePlanCode,
  toMinorUnitsInteger,
} from "@/lib/payments/checkout-helpers";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORDER_ID = "22222222-2222-4222-8222-222222222222";
const SUB_ID = "33333333-3333-4333-8333-333333333333";

const TEST_PLANS = [
  {
    id: "44444444-4444-4444-8444-444444444401",
    code: "starter",
    name: "Starter",
    price: 199,
    currency: "INR",
    duration_days: 30,
    features: ["1 mock test series"],
    target_audience: "ek exam wale students",
    display_order: 1,
  },
  {
    id: "44444444-4444-4444-8444-444444444402",
    code: "plus",
    name: "Plus",
    price: 379,
    currency: "INR",
    duration_days: 90,
    features: ["2-3 exams ki test series"],
    target_audience: "jinhe 2-3 exams dene hain",
    display_order: 2,
  },
  {
    id: "44444444-4444-4444-8444-444444444403",
    code: "pro",
    name: "Pro",
    price: 599,
    currency: "INR",
    duration_days: 365,
    features: ["saari test series"],
    target_audience: "serious aspirants aur multi-exam users",
    display_order: 3,
  },
];

let mockPaymentStatus: "captured" | "authorized" | "failed" = "captured";
let mockActivationShouldFail = false;
let mockSignatureValid = true;
let lastCreatedRazorpayAmount: number | null = null;
let mockOrderRecord = {
  id: ORDER_ID,
  user_id: USER_ID,
  plan_id: TEST_PLANS[1].id,
  subscription_id: SUB_ID,
  provider: "razorpay",
  provider_order_id: null as string | null,
  provider_payment_id: null as string | null,
  amount: 379,
  currency: "INR",
  status: "pending",
  metadata: { plan_code: "plus" },
};

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

function resetMocks(planCode: "starter" | "plus" | "pro" = "plus") {
  const plan = TEST_PLANS.find((p) => p.code === planCode)!;
  mockPaymentStatus = "captured";
  mockActivationShouldFail = false;
  mockSignatureValid = true;
  lastCreatedRazorpayAmount = null;
  mockOrderRecord = {
    id: ORDER_ID,
    user_id: USER_ID,
    plan_id: plan.id,
    subscription_id: SUB_ID,
    provider: "razorpay",
    provider_order_id: null,
    provider_payment_id: null,
    amount: plan.price,
    currency: "INR",
    status: "pending",
    metadata: { plan_code: plan.code },
  };
}

mock.module("@/lib/supabase/server", {
  namedExports: {
    createClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: USER_ID } },
          error: null,
        }),
      },
      from: (table: string) => {
        if (table === "plans") {
          return {
            select: () => ({
              eq: () => Promise.resolve({ data: TEST_PLANS, error: null }),
            }),
          };
        }
        if (table === "subscriptions") {
          return {
            select: () => ({
              eq: () => Promise.resolve({ data: [], error: null }),
            }),
          };
        }
        return { select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) };
      },
    }),
  },
});

mock.module("@/lib/payments/razorpay", {
  namedExports: {
    getRazorpayTestConfig: () => ({
      keyId: "rzp_test_checkout",
      verifyCheckoutSignature: () => mockSignatureValid,
      client: {
        orders: {
          all: async () => ({ items: [] }),
          create: async (opts: { amount: number; currency: string; receipt: string }) => {
            lastCreatedRazorpayAmount = opts.amount;
            return {
              id: "order_rzp_checkout_1",
              amount: opts.amount,
              currency: opts.currency,
              receipt: opts.receipt,
              status: "created",
            };
          },
          fetch: async (id: string) => ({
            id,
            amount: mockOrderRecord.amount * 100,
            currency: "INR",
            status: mockOrderRecord.status === "paid" ? "paid" : "created",
          }),
        },
        payments: {
          fetch: async (paymentId: string) => ({
            id: paymentId,
            order_id: mockOrderRecord.provider_order_id ?? "order_rzp_checkout_1",
            status: mockPaymentStatus,
            captured: mockPaymentStatus === "captured",
            amount: mockOrderRecord.amount * 100,
            currency: "INR",
            created_at: 1700000000,
          }),
        },
      },
    }),
  },
});

mock.module("@/lib/payments/payment-order-state", {
  namedExports: {
    transitionPaymentOrderStatus: async (
      orderId: string,
      targetStatus: string,
      providerPaymentId: string | null = null,
    ) => {
      assert.equal(orderId, ORDER_ID);
      mockOrderRecord.status = targetStatus;
      if (providerPaymentId) {
        mockOrderRecord.provider_payment_id = providerPaymentId;
      }
      return {
        order_id: ORDER_ID,
        status: targetStatus,
        provider_payment_id: providerPaymentId,
      };
    },
  },
});

mock.module("@/lib/payments/subscription-activation", {
  namedExports: {
    activateSubscriptionForPaidOrder: async (orderId: string) => {
      if (mockActivationShouldFail) {
        throw new Error("DB activation momentarily unavailable");
      }
      return {
        order_id: orderId,
        subscription_id: SUB_ID,
        payment_status: "paid",
        subscription_status: "active",
      };
    },
  },
});

mock.module("@/lib/notifications", {
  namedExports: {
    emitReferralPendingNotification: async () => ({ created: false }),
    emitPaymentStatusNotification: async () => ({ created: true }),
    emitReferralAvailableNotification: async () => ({ created: false }),
    emitAdminReferralNotification: async () => ({ created: false }),
    emitReferralReversedNotification: async () => ({ created: false }),
  },
});

mock.module("@/lib/referrals/settlement-side-effects", {
  namedExports: {
    handleLateOrAnomalousOrderPayment: async () => {},
    settlePaidOrderReferralSideEffects: async () => {},
  },
});

mock.module("@/lib/supabase/admin", {
  namedExports: {
    supabaseAdmin: {
      rpc: async (fnName: string, params: Record<string, unknown>) => {
        if (fnName === "create_subscription_purchase_with_referral") {
          assert.equal(params.p_coupon_code, null);
          const plan =
            TEST_PLANS.find((p) => p.id === params.p_plan_id) ?? TEST_PLANS[1];
          mockOrderRecord.plan_id = plan.id;
          mockOrderRecord.amount = plan.price;
          return {
            data: [
              {
                order_id: ORDER_ID,
                subscription_id: SUB_ID,
                amount: plan.price,
                currency: "INR",
                attribution_id: null,
                original_amount_paise: plan.price * 100,
                discount_paise: 0,
                final_amount_paise: plan.price * 100,
              },
            ],
            error: null,
          };
        }
        return { data: null, error: null };
      },
      from: (table: string) => {
        const filters: Record<string, unknown> = {};
        const builder = {
          select: () => builder,
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return builder;
          },
          in: () => builder,
          is: () => builder,
          update: (patch: Record<string, unknown>) => {
            if (table === "payment_orders" && typeof patch.provider_order_id === "string") {
              mockOrderRecord.provider_order_id = patch.provider_order_id;
            }
            return builder;
          },
          maybeSingle: async () => {
            if (table === "plans") {
              const plan = TEST_PLANS.find(
                (p) => p.code === filters.code || p.id === filters.id,
              );
              return { data: plan ?? null, error: null };
            }
            if (table === "payment_orders") {
              return { data: mockOrderRecord, error: null };
            }
            return { data: null, error: null };
          },
        };
        return builder;
      },
    },
  },
});

test("Checkout pricing helpers validate Starter/Plus/Pro tiers, legacy plans, integer minor units, and coupon discount math", () => {
  assert.equal(isPurchasablePlanCode("starter"), true);
  assert.equal(isPurchasablePlanCode("PLUS"), true);
  assert.equal(isPurchasablePlanCode("pro"), true);
  assert.equal(isPurchasablePlanCode("free"), false);
  assert.equal(isPurchasablePlanCode("monthly"), false);
  assert.equal(isLegacyUpgradePlanCode("monthly"), true);
  assert.equal(isLegacyUpgradePlanCode("YEARLY"), true);
  assert.equal(getPaidPlanRank("starter"), 1);
  assert.equal(getPaidPlanRank("plus"), 2);
  assert.equal(getPaidPlanRank("pro"), 3);
  assert.equal(buildCheckoutHref("Pro"), "/subscription/checkout?plan=pro");
  assert.equal(
    buildCheckoutHref("plus", " arjun50 "),
    "/subscription/checkout?plan=plus&coupon=ARJUN50",
  );
  assert.equal(toMinorUnitsInteger(379, "INR"), 37900);
  assert.equal(formatMinorUnitAmount(37900, "INR"), "₹379");

  const plusSummary = computeCheckoutPriceSummary({
    planPrice: 379,
    currency: "INR",
  });
  assert.deepEqual(plusSummary, {
    currency: "INR",
    originalMinorUnits: 37900,
    discountMinorUnits: 0,
    unusedCreditMinorUnits: 0,
    finalMinorUnits: 37900,
    couponsEnabled: true,
  });

  const discountedPlusSummary = computeCheckoutPriceSummary({
    planPrice: 379,
    currency: "INR",
    appliedCoupon: {
      couponCode: "ARJUN50",
      originalAmountPaise: 37900,
      discountPaise: 5000,
      finalAmountPaise: 32900,
    },
  });
  assert.deepEqual(discountedPlusSummary, {
    currency: "INR",
    originalMinorUnits: 37900,
    discountMinorUnits: 5000,
    unusedCreditMinorUnits: 0,
    finalMinorUnits: 32900,
    couponsEnabled: true,
  });

  const upgradeSummary = computeCheckoutPriceSummary({
    planPrice: 599,
    currency: "INR",
    upgradeSummary: {
      currentPlanName: "Plus",
      currentPlanPrice: 379,
      remainingValidityDays: 45,
      targetPlanName: "Pro",
      targetPrice: 599,
      unusedValueCredit: 189,
      amountDue: 410,
      currency: "INR",
    },
  });
  assert.deepEqual(upgradeSummary, {
    currency: "INR",
    originalMinorUnits: 59900,
    discountMinorUnits: 0,
    unusedCreditMinorUnits: 18900,
    finalMinorUnits: 41000,
    couponsEnabled: false,
  });

  assert.equal(
    getDisplayedPlanBenefits({ code: "starter", features: [] }).includes("1 Device Login"),
    true,
  );
});

test("Server order creation uses authoritative plan prices (Starter/Plus/Pro), idempotent verification, pending activation, and tip isolation", async () => {
  const subRoute = await import("@/app/api/subscription/route");
  const verifyRoute = await import("@/app/api/subscription/verify/route");

  for (const plan of TEST_PLANS) {
    resetMocks(plan.code as "starter" | "plus" | "pro");
    const orderRes = await subRoute.POST(
      new Request("http://localhost/api/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planCode: plan.code }),
      }),
    );
    assert.equal(orderRes.status, 200);
    const orderJson = (await orderRes.json()) as {
      orderId: string;
      amount: number;
      planCode: string;
      orderStatus: string;
    };
    assert.equal(orderJson.amount, plan.price * 100);
    assert.equal(lastCreatedRazorpayAmount, plan.price * 100);
    assert.equal(orderJson.planCode, plan.code);
    assert.equal(orderJson.orderStatus, "pending");

    // Verify payment & duplicate verification idempotency
    const verifyReq = () =>
      verifyRoute.POST(
        new Request("http://localhost/api/subscription/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            razorpay_order_id: orderJson.orderId,
            razorpay_payment_id: "pay_checkout_1",
            razorpay_signature: "b".repeat(64),
          }),
        }),
      );

    const firstVerify = await verifyReq();
    assert.equal(firstVerify.status, 200);
    const firstJson = (await firstVerify.json()) as {
      verified: boolean;
      status: string;
      activated?: boolean;
    };
    assert.equal(firstJson.verified, true);
    assert.equal(firstJson.status, "paid");
    assert.equal(firstJson.activated, true);

    const duplicateVerify = await verifyReq();
    assert.equal(duplicateVerify.status, 200);
    const dupJson = (await duplicateVerify.json()) as {
      verified: boolean;
      status: string;
      activated?: boolean;
    };
    assert.equal(dupJson.verified, true);
    assert.equal(dupJson.status, "paid");
    assert.equal(dupJson.activated, true);
  }

  // Client price manipulation rejected
  const tamperedPriceRes = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "plus", amount: 1 }),
    }),
  );
  assert.equal(tamperedPriceRes.status, 400);

  // Authorized payment pending capture returns structured pending metadata (never marks verified)
  resetMocks("plus");
  mockOrderRecord.provider_order_id = "order_rzp_checkout_1";
  mockPaymentStatus = "authorized";
  const authorizedVerify = await verifyRoute.POST(
    new Request("http://localhost/api/subscription/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        razorpay_order_id: "order_rzp_checkout_1",
        razorpay_payment_id: "pay_auth_1",
        razorpay_signature: "c".repeat(64),
      }),
    }),
  );
  assert.equal(authorizedVerify.status, 409);
  const authJson = (await authorizedVerify.json()) as {
    pending?: boolean;
    paymentStatus?: string;
  };
  assert.equal(authJson.pending, true);
  assert.equal(authJson.paymentStatus, "authorized");

  // Pending DB activation returns 503 with pendingActivation flag
  mockPaymentStatus = "captured";
  mockActivationShouldFail = true;
  const pendingActRes = await verifyRoute.POST(
    new Request("http://localhost/api/subscription/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        razorpay_order_id: "order_rzp_checkout_1",
        razorpay_payment_id: "pay_auth_1",
        razorpay_signature: "c".repeat(64),
      }),
    }),
  );
  assert.equal(pendingActRes.status, 503);
  const pendingActJson = (await pendingActRes.json()) as {
    verified?: boolean;
    activated?: boolean;
    pendingActivation?: boolean;
  };
  assert.equal(pendingActJson.verified, true);
  assert.equal(pendingActJson.activated, false);
  assert.equal(pendingActJson.pendingActivation, true);
});

test("Plan selection redirects cleanly to /subscription/checkout, checkout integrates real coupon validation, all 6 payment states & membership refresh events are wired, and tips stay untouched", () => {
  const subscriptionPage = readRepoFile("app/subscription/page.tsx");
  const checkoutPage = readRepoFile("app/subscription/checkout/page.tsx");
  const checkoutClient = readRepoFile(
    "components/subscription/SubscriptionCheckoutClient.tsx",
  );
  const appChrome = readRepoFile("components/AppRouteChrome.tsx");
  const premiumProvider = readRepoFile("components/PremiumStatusProvider.tsx");
  const siteNav = readRepoFile("components/SiteNavigation.tsx");
  const dashboardPage = readRepoFile("app/dashboard/page.tsx");
  const studentProfile = readRepoFile("components/StudentProfile.tsx");
  const tipsRoute = readRepoFile("app/api/tips/route.ts");

  // Plan selection navigates rather than launching Razorpay directly & centers Pro as Starter -> Pro -> Plus
  assert.match(subscriptionPage, /buildCheckoutHref\(/);
  assert.match(subscriptionPage, /DISPLAY_PLAN_ORDER[\s\S]*starter:\s*0[\s\S]*pro:\s*1[\s\S]*plus:\s*2/);
  assert.match(subscriptionPage, /RECOMMENDED/);
  assert.match(subscriptionPage, /Your Complete Exam Preparation & Earning Opportunity\./);
  assert.match(subscriptionPage, /COMPLETE EXAM PREPARATION/);
  assert.match(subscriptionPage, /REFERRAL EARNING OPPORTUNITY/);
  assert.match(subscriptionPage, /Get Complete \$\{plan\.name\} Access – \$\{planPriceLabel\}/);
  assert.doesNotMatch(subscriptionPage, /checkout\.razorpay\.com/);
  assert.doesNotMatch(subscriptionPage, /\/api\/referrals\/validate/);

  // Dedicated checkout route & active coupon validation UI
  assert.match(checkoutPage, /SubscriptionCheckoutClient/);
  assert.match(checkoutClient, /Have a Referral Coupon\?/);
  assert.match(checkoutClient, /Apply Coupon/);
  assert.match(checkoutClient, /\/api\/referrals\/validate/);
  assert.match(checkoutClient, /couponCode: appliedCouponCode/);
  assert.match(checkoutClient, /handleRemoveCoupon/);
  assert.doesNotMatch(checkoutClient, /Coming Soon/);

  // All 6 result states + bounded status polling + automatic refresh broadcasts
  assert.match(checkoutClient, /Payment successful & membership active/);
  assert.match(checkoutClient, /Payment submitted — activation processing/);
  assert.match(checkoutClient, /Payment could not be completed/);
  assert.match(checkoutClient, /Checkout cancelled/);
  assert.match(checkoutClient, /Confirming payment on the server/);
  assert.match(checkoutClient, /Unable to verify payment yet/);
  assert.match(checkoutClient, /MAX_PENDING_STATUS_POLLS = 3/);
  assert.match(checkoutClient, /dispatchMembershipUpdated\(latestMembership\)/);
  assert.match(checkoutClient, /dispatchWalletUpdated\(\)/);
  assert.match(checkoutClient, /dispatchNotificationsUpdated\(\)/);
  assert.match(checkoutClient, /router\.refresh\(\)/);

  // Global membership synchronization across Navbar, Home, Dashboard, Profile
  assert.match(appChrome, /<PremiumStatusProvider>/);
  assert.match(premiumProvider, /MEMBERSHIP_UPDATED_EVENT/);
  assert.match(siteNav, /useOptionalPremiumStatus/);
  assert.match(dashboardPage, /useOptionalPremiumStatus/);
  assert.match(studentProfile, /MEMBERSHIP_UPDATED_EVENT/);

  // Existing tip payment flow remains untouched
  assert.match(tipsRoute, /tip amount/i);
});

test("PremiumStatusProvider never persists stale inactive status and revalidates across verify, webhooks, reloads, focus, and expiry", async () => {
  const premiumProvider = readRepoFile("components/PremiumStatusProvider.tsx");
  const homeBanner = readRepoFile("components/home/HomePremiumStatus.tsx");
  const membershipRoute = readRepoFile("app/api/profile/membership/route.ts");
  const verifyRoute = readRepoFile("app/api/subscription/verify/route.ts");
  const webhookRoute = readRepoFile("app/api/webhooks/razorpay/route.ts");
  const { isPremiumMembershipActive } = await import("@/lib/premium-status");

  // 1. Server API + route cache revalidation
  assert.match(membershipRoute, /export const dynamic = "force-dynamic"/);
  assert.match(verifyRoute, /revalidateMembershipRoutes\(\)/);
  assert.match(webhookRoute, /revalidateMembershipRoutes\(\)/);

  // 2. Client cache never caches "inactive" across reloads/sessions and ignores stale in-flight requests on forceRefresh
  assert.match(premiumProvider, /if \(value\.status !== "active"\)/);
  assert.match(premiumProvider, /if \(!forceRefresh && existingInFlight\)/);
  assert.match(premiumProvider, /verifyServerMembership\(\{ showLoading: false, forceRefresh: true \}\)/);
  assert.match(premiumProvider, /window\.addEventListener\("focus"/);
  assert.match(premiumProvider, /window\.addEventListener\("pageshow"/);
  assert.match(premiumProvider, /document\.addEventListener\("visibilitychange"/);
  assert.match(premiumProvider, /BroadcastChannel/);
  assert.match(premiumProvider, /commitStatus\("unavailable", null\)/);

  // 3. Homepage banner reads shared PremiumStatusProvider and provides Retry on unavailable state
  assert.match(homeBanner, /const \{ status, refresh \} = usePremiumStatus\(\)/);
  assert.match(homeBanner, /Premium Active/);
  assert.match(homeBanner, /Unlock Premium/);
  assert.match(homeBanner, /Premium status unavailable/);
  assert.match(homeBanner, /Retry/);

  // 4. Expired subscription & non-active states resolve to inactive on server helper
  const now = Date.parse("2026-12-17T13:00:00.000Z");
  assert.equal(
    isPremiumMembershipActive(
      [
        {
          entitlement_type: "premium",
          status: "active",
          starts_at: "2026-01-01T00:00:00.000Z",
          expires_at: "2026-12-16T00:00:00.000Z",
        },
      ],
      [
        {
          plan_code: "pro",
          status: "active",
          start_date: "2026-01-01T00:00:00.000Z",
          end_date: "2026-12-16T00:00:00.000Z",
        },
      ],
      now,
    ),
    false,
  );
  assert.equal(
    isPremiumMembershipActive(
      [
        {
          entitlement_type: "premium",
          status: "active",
          starts_at: "2026-01-01T00:00:00.000Z",
          expires_at: "2027-12-16T00:00:00.000Z",
        },
      ],
      [],
      now,
    ),
    true,
  );
});
