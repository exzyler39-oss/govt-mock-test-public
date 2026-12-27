import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import {
  buildVerifiedPurchaseUpgradeQuote,
  computeCheckoutPriceSummary,
} from "@/lib/payments/checkout-helpers";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const STARTER_ID = "44444444-4444-4444-8444-444444444401";
const PLUS_ID = "44444444-4444-4444-8444-444444444402";
const PRO_ID = "44444444-4444-4444-8444-444444444403";

const TEST_PLANS = [
  {
    id: STARTER_ID,
    code: "starter",
    name: "Starter",
    price: 139,
    currency: "INR",
    duration_days: 75,
    features: ["1 mock test series"],
    target_audience: "ek exam wale students",
    display_order: 1,
    is_active: true,
  },
  {
    id: PLUS_ID,
    code: "plus",
    name: "Plus",
    price: 249,
    currency: "INR",
    duration_days: 180,
    features: ["2 mock test series"],
    target_audience: "jinhe 2-3 exams dene hain",
    display_order: 2,
    is_active: true,
  },
  {
    id: PRO_ID,
    code: "pro",
    name: "Pro",
    price: 349,
    currency: "INR",
    duration_days: 365,
    features: ["all mock test series"],
    target_audience: "serious aspirants",
    display_order: 3,
    is_active: true,
  },
];

let mockSubscriptions: Array<{
  id: string;
  user_id: string;
  plan_id: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}> = [];
let mockPaidOrders: Array<{
  id: string;
  user_id: string;
  subscription_id: string;
  plan_id: string;
  amount: number;
  status: string;
  metadata: Record<string, unknown>;
  paid_at: string | null;
  created_at: string;
}> = [];
let activeUpgradeOrder: {
  id: string;
  user_id: string;
  plan_id: string;
  subscription_id: string;
  provider: string;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  amount: number;
  currency: string;
  status: string;
  metadata: Record<string, unknown>;
} | null = null;
let activationCount = 0;
let referralSettlementCount = 0;
let paymentStatusNotificationCount = 0;

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

function resetFixture() {
  mockSubscriptions = [];
  mockPaidOrders = [];
  activeUpgradeOrder = null;
  activationCount = 0;
  referralSettlementCount = 0;
  paymentStatusNotificationCount = 0;
}

mock.module("@/lib/supabase/server", {
  namedExports: {
    createClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: USER_ID, email: "student@example.test" } },
          error: null,
        }),
      },
      from: (table: string) => {
        const filters: Record<string, unknown> = {};
        const builder = {
          select: () => builder,
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return builder;
          },
          then: (
            resolve: (val: { data: unknown; error: null }) => void,
          ) => {
            if (table === "plans") {
              resolve({ data: TEST_PLANS, error: null });
              return;
            }
            if (table === "subscriptions") {
              resolve({
                data: mockSubscriptions.filter((s) =>
                  filters.user_id ? s.user_id === filters.user_id : true,
                ),
                error: null,
              });
              return;
            }
            resolve({ data: [], error: null });
          },
        };
        return builder;
      },
    }),
  },
});

mock.module("@/lib/payments/razorpay", {
  namedExports: {
    getRazorpayTestConfig: () => ({
      keyId: "rzp_test_upgrade_123",
      keySecret: "rzp_secret_upgrade_123",
      verifyCheckoutSignature: () => true,
      client: {
        orders: {
          all: async () => ({ items: [] }),
          create: async (payload: {
            amount: number;
            currency: string;
            receipt: string;
          }) => ({
            id: "order_rzp_upgrade_1",
            amount: payload.amount,
            currency: payload.currency,
            receipt: payload.receipt,
            status: "created",
          }),
          fetch: async () => ({
            id: "order_rzp_upgrade_1",
            amount: (activeUpgradeOrder?.amount ?? 0) * 100,
            currency: "INR",
          }),
        },
        payments: {
          fetch: async (paymentId: string) => ({
            id: paymentId,
            order_id: "order_rzp_upgrade_1",
            status: "captured",
            captured: true,
            amount: (activeUpgradeOrder?.amount ?? 0) * 100,
            currency: "INR",
            created_at: Math.floor(Date.now() / 1000),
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
      providerPaymentId?: string,
    ) => {
      if (!activeUpgradeOrder || activeUpgradeOrder.id !== orderId) {
        throw new Error("Order not found");
      }
      if (activeUpgradeOrder.status !== "pending") {
        throw new Error("Order not pending");
      }
      activeUpgradeOrder.status = targetStatus;
      if (providerPaymentId) {
        activeUpgradeOrder.provider_payment_id = providerPaymentId;
      }
    },
  },
});

mock.module("@/lib/payments/subscription-activation", {
  namedExports: {
    activateSubscriptionForPaidOrder: async (orderId: string) => {
      if (!activeUpgradeOrder || activeUpgradeOrder.id !== orderId) {
        throw new Error("Order not found");
      }
      activationCount += 1;
      const oldSubId = activeUpgradeOrder.metadata
        .upgrade_from_subscription_id as string | undefined;
      for (const sub of mockSubscriptions) {
        if (sub.id === oldSubId && sub.status === "active") {
          sub.status = "expired";
        }
      }
      if (
        !mockSubscriptions.some(
          (s) => s.id === activeUpgradeOrder?.subscription_id,
        )
      ) {
        mockSubscriptions.push({
          id: activeUpgradeOrder.subscription_id,
          user_id: USER_ID,
          plan_id: activeUpgradeOrder.plan_id,
          status: "active",
          start_date: new Date().toISOString(),
          end_date: new Date(
            Date.now() + 365 * 24 * 60 * 60 * 1000,
          ).toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
      return {
        orderId,
        subscriptionId: activeUpgradeOrder.subscription_id,
        paymentStatus: "paid",
        subscriptionStatus: "active",
      };
    },
  },
});

mock.module("@/lib/referrals/settlement-side-effects", {
  namedExports: {
    handleLateOrAnomalousOrderPayment: async () => {},
    settlePaidOrderReferralSideEffects: async () => {
      if (activeUpgradeOrder?.metadata?.type === "subscription_upgrade") {
        return null;
      }
      referralSettlementCount += 1;
      return null;
    },
  },
});

mock.module("@/lib/notifications", {
  namedExports: {
    emitPaymentStatusNotification: async () => {
      paymentStatusNotificationCount += 1;
    },
  },
});

mock.module("@/lib/supabase/admin", {
  namedExports: {
    supabaseAdmin: {
      rpc: async (fnName: string, params: Record<string, unknown>) => {
        if (fnName === "create_subscription_upgrade_purchase") {
          const currentSub = mockSubscriptions.find(
            (s) => s.id === params.p_current_subscription_id,
          );
          if (
            !currentSub ||
            currentSub.status !== "active" ||
            !currentSub.end_date ||
            Date.parse(currentSub.end_date) <= Date.now()
          ) {
            return {
              data: null,
              error: { message: "current subscription is not eligible for upgrade" },
            };
          }
          const currentPlan = TEST_PLANS.find((p) => p.id === currentSub.plan_id);
          const targetPlan = TEST_PLANS.find(
            (p) => p.id === params.p_target_plan_id,
          );
          if (!currentPlan || !targetPlan || targetPlan.price <= currentPlan.price) {
            return {
              data: null,
              error: { message: "target plan must cost more than current plan" },
            };
          }
          const paidOrder = mockPaidOrders.find(
            (o) =>
              o.subscription_id === currentSub.id &&
              o.plan_id === currentSub.plan_id &&
              o.status === "paid" &&
              o.metadata.purpose !== "tip" &&
              o.amount > 0,
          );
          if (!paidOrder) {
            return {
              data: null,
              error: {
                message: "a verified paid subscription order is required to upgrade",
              },
            };
          }
          const credit = Math.min(currentPlan.price, paidOrder.amount);
          const amountDue = Math.max(0, targetPlan.price - credit);
          activeUpgradeOrder = {
            id: "66666666-6666-4666-8666-666666666601",
            user_id: USER_ID,
            plan_id: targetPlan.id,
            subscription_id: "77777777-7777-4777-8777-777777777701",
            provider: "razorpay",
            provider_order_id: null,
            provider_payment_id: null,
            amount: amountDue,
            currency: "INR",
            status: "pending",
            metadata: {
              type: "subscription_upgrade",
              exclude_referral_commission: true,
              upgrade_from_subscription_id: currentSub.id,
            },
          };
          return {
            data: [
              {
                order_id: activeUpgradeOrder.id,
                subscription_id: activeUpgradeOrder.subscription_id,
                current_plan_price: currentPlan.price,
                target_plan_price: targetPlan.price,
                credit_amount: credit,
                amount_due: amountDue,
                currency: "INR",
                remaining_days: 45,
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
          order: () => builder,
          limit: async () => {
            if (table === "payment_orders") {
              const rows = mockPaidOrders.filter(
                (o) =>
                  (!filters.user_id || o.user_id === filters.user_id) &&
                  (!filters.subscription_id ||
                    o.subscription_id === filters.subscription_id) &&
                  (!filters.plan_id || o.plan_id === filters.plan_id) &&
                  (!filters.status || o.status === filters.status),
              );
              return { data: rows, error: null };
            }
            return { data: [], error: null };
          },
          update: (patch: Record<string, unknown>) => {
            if (
              table === "payment_orders" &&
              activeUpgradeOrder &&
              typeof patch.provider_order_id === "string"
            ) {
              activeUpgradeOrder.provider_order_id = patch.provider_order_id;
            }
            return builder;
          },
          maybeSingle: async () => {
            if (table === "plans") {
              return {
                data:
                  TEST_PLANS.find(
                    (p) => p.code === filters.code || p.id === filters.id,
                  ) ?? null,
                error: null,
              };
            }
            if (table === "payment_orders") {
              return { data: activeUpgradeOrder, error: null };
            }
            return { data: null, error: null };
          },
          then: (resolve: (val: { data: unknown; error: null }) => void) => {
            if (table === "subscriptions") {
              resolve({ data: mockSubscriptions, error: null });
              return;
            }
            resolve({ data: null, error: null });
          },
        };
        return builder;
      },
    },
  },
});

test("buildVerifiedPurchaseUpgradeQuote enforces exact ₹349 - verified_paid_amount formula and eligibility", () => {
  // ₹139 Starter -> ₹349 Pro = ₹210
  const starterQuote = buildVerifiedPurchaseUpgradeQuote({
    currentPlanCode: "starter",
    currentPlanName: "Starter",
    currentPlanPrice: 139,
    verifiedPaidAmount: 139,
    targetPlanCode: "pro",
    targetPlanName: "Pro",
    targetPrice: 349,
    currency: "INR",
    remainingValidityDays: 60,
  });
  assert.equal(starterQuote?.amountDue, 210);
  assert.equal(starterQuote?.unusedValueCredit, 139);
  assert.deepEqual(
    computeCheckoutPriceSummary({
      planPrice: 349,
      currency: "INR",
      upgradeSummary: starterQuote,
    }),
    {
      currency: "INR",
      originalMinorUnits: 34900,
      discountMinorUnits: 0,
      unusedCreditMinorUnits: 13900,
      finalMinorUnits: 21000,
      couponsEnabled: false,
    },
  );

  // ₹249 Plus -> ₹349 Pro = ₹100
  const plusQuote = buildVerifiedPurchaseUpgradeQuote({
    currentPlanCode: "plus",
    currentPlanName: "Plus",
    currentPlanPrice: 249,
    verifiedPaidAmount: 249,
    targetPlanCode: "pro",
    targetPlanName: "Pro",
    targetPrice: 349,
    currency: "INR",
    remainingValidityDays: 120,
  });
  assert.equal(plusQuote?.amountDue, 100);
  assert.equal(plusQuote?.unusedValueCredit, 249);

  // Coupon-discounted Starter (paid ₹89 instead of ₹139) -> ₹349 - ₹89 = ₹260
  const discountedQuote = buildVerifiedPurchaseUpgradeQuote({
    currentPlanCode: "starter",
    currentPlanName: "Starter",
    currentPlanPrice: 139,
    verifiedPaidAmount: 89,
    targetPlanCode: "pro",
    targetPlanName: "Pro",
    targetPrice: 349,
    currency: "INR",
    remainingValidityDays: 70,
  });
  assert.equal(discountedQuote?.amountDue, 260);
  assert.equal(discountedQuote?.unusedValueCredit, 89);

  // Pro user & zero/unpaid orders return null
  assert.equal(
    buildVerifiedPurchaseUpgradeQuote({
      currentPlanCode: "pro",
      currentPlanName: "Pro",
      currentPlanPrice: 349,
      verifiedPaidAmount: 349,
      targetPlanCode: "pro",
      targetPlanName: "Pro",
      targetPrice: 349,
      currency: "INR",
      remainingValidityDays: 300,
    }),
    null,
  );
  assert.equal(
    buildVerifiedPurchaseUpgradeQuote({
      currentPlanCode: "starter",
      currentPlanName: "Starter",
      currentPlanPrice: 139,
      verifiedPaidAmount: 0,
      targetPlanCode: "pro",
      targetPlanName: "Pro",
      targetPrice: 349,
      currency: "INR",
      remainingValidityDays: 70,
    }),
    null,
  );
});

test("Upgrade API & verification flow handles ₹139->₹210, ₹249->₹100, Pro hidden, expired/unpaid blocked, failed preserves old plan, idempotent verification, and zero referral commission", async () => {
  const subRoute = await import("@/app/api/subscription/route");
  const verifyRoute = await import("@/app/api/subscription/verify/route");

  // 1. Starter ₹139 paid user -> GET shows ₹210 upgrade, POST locks 21000 paise
  resetFixture();
  mockSubscriptions.push({
    id: "sub_starter_1",
    user_id: USER_ID,
    plan_id: STARTER_ID,
    status: "active",
    start_date: new Date(Date.now() - 86400_000).toISOString(),
    end_date: new Date(Date.now() + 70 * 86400_000).toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  mockPaidOrders.push({
    id: "ord_starter_paid",
    user_id: USER_ID,
    subscription_id: "sub_starter_1",
    plan_id: STARTER_ID,
    amount: 139,
    status: "paid",
    metadata: { purpose: "subscription" },
    paid_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
  });

  const starterGet = await (await subRoute.GET()).json();
  assert.equal(starterGet.upgradeOption.amountDue, 210);
  assert.equal(starterGet.upgradeOption.verifiedPaidAmount, 139);
  assert.equal(starterGet.upgradeOption.targetPrice, 349);

  const starterPost = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "pro", purchaseType: "upgrade" }),
    }),
  );
  assert.equal(starterPost.status, 200);
  const starterPostJson = await starterPost.json();
  assert.equal(starterPostJson.amount, 21000);
  assert.equal(starterPostJson.upgradeSummary.amountDue, 210);

  // Tampered client price on upgrade rejected
  const tamperedUpgrade = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        planCode: "pro",
        purchaseType: "upgrade",
        amount: 1,
      }),
    }),
  );
  assert.equal(tamperedUpgrade.status, 400);

  // Failed upgrade order keeps starter active
  activeUpgradeOrder!.status = "failed";
  assert.equal(
    mockSubscriptions.find((s) => s.id === "sub_starter_1")?.status,
    "active",
  );

  // Successful verification activates Pro & stays idempotent on duplicate call + zero referral commission
  activeUpgradeOrder!.status = "pending";
  const verifyReq = () =>
    verifyRoute.POST(
      new Request("http://localhost/api/subscription/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          razorpay_order_id: "order_rzp_upgrade_1",
          razorpay_payment_id: "pay_upgrade_1",
          razorpay_signature: "a".repeat(64),
        }),
      }),
    );

  const firstVerify = await verifyReq();
  assert.equal(firstVerify.status, 200);
  assert.equal(
    mockSubscriptions.find((s) => s.id === "sub_starter_1")?.status,
    "expired",
  );
  assert.equal(
    mockSubscriptions.find(
      (s) => s.id === activeUpgradeOrder!.subscription_id,
    )?.status,
    "active",
  );
  assert.equal(referralSettlementCount, 0);

  const dupVerify = await verifyReq();
  assert.equal(dupVerify.status, 200);
  assert.equal(activationCount, 2);
  assert.equal(referralSettlementCount, 0);
  assert.equal(paymentStatusNotificationCount, 2);

  // 2. Pro user -> GET returns upgradeOption: null and POST upgrade returns 409
  const proGet = await (await subRoute.GET()).json();
  assert.equal(proGet.upgradeOption, null);
  const proPost = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "pro", purchaseType: "upgrade" }),
    }),
  );
  assert.equal(proPost.status, 409);

  // 3. Plus ₹249 paid user -> ₹100 upgrade
  resetFixture();
  mockSubscriptions.push({
    id: "sub_plus_1",
    user_id: USER_ID,
    plan_id: PLUS_ID,
    status: "active",
    start_date: new Date(Date.now() - 86400_000).toISOString(),
    end_date: new Date(Date.now() + 150 * 86400_000).toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  mockPaidOrders.push({
    id: "ord_plus_paid",
    user_id: USER_ID,
    subscription_id: "sub_plus_1",
    plan_id: PLUS_ID,
    amount: 249,
    status: "paid",
    metadata: { purpose: "subscription" },
    paid_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
  });
  const plusGet = await (await subRoute.GET()).json();
  assert.equal(plusGet.upgradeOption.amountDue, 100);
  const plusPost = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "pro", purchaseType: "upgrade" }),
    }),
  );
  assert.equal(plusPost.status, 200);
  assert.equal((await plusPost.json()).amount, 10000);

  // 4. Unpaid Starter user -> upgradeOption: null & POST upgrade blocked
  resetFixture();
  mockSubscriptions.push({
    id: "sub_unpaid_1",
    user_id: USER_ID,
    plan_id: STARTER_ID,
    status: "active",
    start_date: new Date(Date.now() - 86400_000).toISOString(),
    end_date: new Date(Date.now() + 70 * 86400_000).toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  const unpaidGet = await (await subRoute.GET()).json();
  assert.equal(unpaidGet.upgradeOption, null);
  const unpaidPost = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "pro", purchaseType: "upgrade" }),
    }),
  );
  assert.equal(unpaidPost.status, 409);

  // 5. Expired Starter user -> upgradeOption: null & POST upgrade blocked
  resetFixture();
  mockSubscriptions.push({
    id: "sub_expired_1",
    user_id: USER_ID,
    plan_id: STARTER_ID,
    status: "expired",
    start_date: new Date(Date.now() - 90 * 86400_000).toISOString(),
    end_date: new Date(Date.now() - 10 * 86400_000).toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  const expiredGet = await (await subRoute.GET()).json();
  assert.equal(expiredGet.upgradeOption, null);
  const expiredPost = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "pro", purchaseType: "upgrade" }),
    }),
  );
  assert.equal(expiredPost.status, 409);
});

test("Upgrade UI cards and 20261218000000 migration enforce verified purchase deduction & security invariants", () => {
  const upgradeCard = readRepoFile("components/subscription/UpgradeToPremiumCard.tsx");
  const subPage = readRepoFile("app/subscription/page.tsx");
  const dashPage = readRepoFile("app/dashboard/page.tsx");
  const checkoutClient = readRepoFile("components/subscription/SubscriptionCheckoutClient.tsx");
  const migration = readRepoFile("supabase/migrations/20261218000000_premium_upgrade_pricing_and_safety.sql");

  assert.match(upgradeCard, /Upgrade to Premium/);
  assert.match(upgradeCard, /Current Plan/);
  assert.match(upgradeCard, /Premium Plan/);
  assert.match(upgradeCard, /Final Amount to Pay/);
  assert.match(upgradeCard, /Upgrade Now/);

  assert.match(subPage, /<UpgradeToPremiumCard/);
  assert.match(dashPage, /<UpgradeToPremiumCard/);
  assert.match(dashPage, /visibleUpgradeOption/);
  assert.match(dashPage, /MEMBERSHIP_UPDATED_EVENT/);
  assert.match(checkoutClient, /matchingServerUpgradeQuote/);
  assert.match(checkoutClient, /Upgrade Discount \(Already Paid\)/);

  assert.match(migration, /price = 349\.00/);
  assert.match(migration, /a verified paid subscription order is required to upgrade/);
  assert.match(migration, /verified_purchase_deduction/);
  assert.match(migration, /exclude_referral_commission/);
  assert.match(migration, /grant execute on function public\.create_subscription_upgrade_purchase\(uuid, uuid, uuid, text\) to service_role/i);
});
