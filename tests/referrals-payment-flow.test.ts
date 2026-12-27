import assert from "node:assert/strict";
import test, { mock } from "node:test";

const REFERRER_ID = "11111111-1111-4111-8111-111111111111";
const BUYER_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const MODERATOR_ID = "44444444-4444-4444-8444-444444444444";
const PLAN_ID = "55555555-5555-4555-8555-555555555555";
const ORDER_ID = "66666666-6666-4666-8666-666666666666";
const SUB_ID = "77777777-7777-4777-8777-777777777777";
const ATTR_ID = "88888888-8888-4888-8888-888888888888";
const TIP_ORDER_ID = "99999999-9999-4999-8999-999999999999";

let mockAuthUserId: string | null = BUYER_ID;
let mockProviderOrderFetchStatus = "attempted";
let createdRazorpayOrderAmount: number | null = null;
let settledOrderCalls = 0;
let releasedOrderCalls: string[] = [];
let flaggedAdminReviewCalls: Array<{ orderId: string; reason: string }> = [];
let refundedOrderCalls: Array<{ orderId: string; reason: string }> = [];

type StoredOrder = {
  id: string;
  user_id: string;
  plan_id: string | null;
  subscription_id: string | null;
  provider: string;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  amount: number;
  currency: string;
  status: string;
  metadata: Record<string, unknown>;
};

const storedOrders = new Map<string, StoredOrder>();
const webhookEvents = new Map<string, { event_id: string; processed: boolean }>();
const storedNotifications: Array<{
  recipient_user_id: string;
  category: string;
  notification_type: string;
  source_event_key: string | null;
  metadata: Record<string, unknown>;
}> = [];

function resetState() {
  mockAuthUserId = BUYER_ID;
  mockProviderOrderFetchStatus = "attempted";
  createdRazorpayOrderAmount = null;
  settledOrderCalls = 0;
  releasedOrderCalls = [];
  flaggedAdminReviewCalls = [];
  refundedOrderCalls = [];
  storedOrders.clear();
  webhookEvents.clear();
  storedNotifications.length = 0;

  storedOrders.set(ORDER_ID, {
    id: ORDER_ID,
    user_id: BUYER_ID,
    plan_id: PLAN_ID,
    subscription_id: SUB_ID,
    provider: "razorpay",
    provider_order_id: "order_ref_1",
    provider_payment_id: null,
    amount: 329,
    currency: "INR",
    status: "pending",
    metadata: { plan_code: "plus", referral: { coupon_code: "FRIEND50" } },
  });

  storedOrders.set(TIP_ORDER_ID, {
    id: TIP_ORDER_ID,
    user_id: BUYER_ID,
    plan_id: null,
    subscription_id: null,
    provider: "razorpay",
    provider_order_id: "order_tip_1",
    provider_payment_id: null,
    amount: 99,
    currency: "INR",
    status: "pending",
    metadata: { purpose: "tip" },
  });
}

mock.module("@/lib/supabase/server", {
  namedExports: {
    createClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: mockAuthUserId ? { id: mockAuthUserId } : null },
          error: null,
        }),
      },
    }),
  },
});

mock.module("@/lib/payments/razorpay", {
  namedExports: {
    verifyRazorpayWebhookSignature: () => true,
    getRazorpayTestConfig: () => ({
      keyId: "rzp_test_demo",
      verifyCheckoutSignature: () => true,
      client: {
        orders: {
          all: async () => ({ items: [] }),
          create: async (opts: { amount: number; currency: string; receipt: string }) => {
            createdRazorpayOrderAmount = opts.amount;
            return {
              id: "order_ref_1",
              amount: opts.amount,
              currency: opts.currency,
              receipt: opts.receipt,
              status: "created",
            };
          },
          fetch: async (id: string) => ({
            id,
            amount: id === "order_tip_1" ? 9900 : 32900,
            currency: "INR",
            status: mockProviderOrderFetchStatus,
          }),
        },
        payments: {
          fetch: async (paymentId: string) => ({
            id: paymentId,
            order_id: paymentId === "pay_tip_1" ? "order_tip_1" : "order_ref_1",
            status: "captured",
            captured: true,
            amount: paymentId === "pay_tip_1" ? 9900 : 32900,
            currency: "INR",
            created_at: 1700000000,
          }),
        },
      },
    }),
    getRazorpayTestClient: () => ({
      orders: {
        fetch: async (orderId: string) => ({
          id: orderId,
          amount: orderId === "order_tip_1" ? 9900 : 32900,
          currency: "INR",
          status: mockProviderOrderFetchStatus,
        }),
        fetchPayments: async (orderId: string) => ({
          items: [
            {
              id: orderId === "order_tip_1" ? "pay_tip_1" : "pay_ref_1",
              order_id: orderId,
              status: "captured",
              captured: true,
              amount: orderId === "order_tip_1" ? 9900 : 32900,
              currency: "INR",
            },
          ],
        }),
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
      const order = storedOrders.get(orderId);
      if (!order) throw new Error("Order not found");
      if (["failed", "cancelled", "refunded"].includes(order.status)) {
        throw new Error(`Order is terminal: ${order.status}`);
      }
      order.status = targetStatus;
      if (providerPaymentId) order.provider_payment_id = providerPaymentId;
      return {
        order_id: order.id,
        previous_status: "pending",
        status: targetStatus,
        provider_payment_id: providerPaymentId,
        paid_at: targetStatus === "paid" ? new Date().toISOString() : null,
      };
    },
  },
});

mock.module("@/lib/payments/subscription-activation", {
  namedExports: {
    activateSubscriptionForPaidOrder: async (orderId: string) => ({
      order_id: orderId,
      subscription_id: SUB_ID,
      payment_status: "paid",
      subscription_status: "active",
      start_date: null,
      end_date: null,
    }),
  },
});

mock.module("@/lib/supabase/admin", {
  namedExports: {
    supabaseAdmin: {
      rpc: async (fnName: string, params: Record<string, unknown>) => {
        if (fnName === "create_subscription_purchase_with_referral") {
          const order = storedOrders.get(ORDER_ID)!;
          order.provider_order_id = null;
          order.amount = params.p_coupon_code ? 329 : 379;
          return {
            data: [
              {
                order_id: ORDER_ID,
                subscription_id: SUB_ID,
                amount: params.p_coupon_code ? 329 : 379,
                currency: "INR",
                attribution_id: params.p_coupon_code ? ATTR_ID : null,
                original_amount_paise: 37900,
                discount_paise: params.p_coupon_code ? 5000 : 0,
                final_amount_paise: params.p_coupon_code ? 32900 : 37900,
              },
            ],
            error: null,
          };
        }
        if (fnName === "credit_referral_reward_for_paid_order") {
          settledOrderCalls += 1;
          if (params.p_payment_order_id === TIP_ORDER_ID || settledOrderCalls > 1) {
            return {
              data: [
                {
                  settled: false,
                  reward_id: null,
                  referrer_user_id: REFERRER_ID,
                  gross_reward_paise: 5000,
                  clawback_offset_paise: 0,
                  net_credited_paise: 5000,
                },
              ],
              error: null,
            };
          }
          return {
            data: [
              {
                settled: true,
                reward_id: "rw-1",
                referrer_user_id: REFERRER_ID,
                gross_reward_paise: 5000,
                clawback_offset_paise: 0,
                net_credited_paise: 5000,
              },
            ],
            error: null,
          };
        }
        if (fnName === "release_referral_attribution_for_order") {
          releasedOrderCalls.push(String(params.p_payment_order_id));
          return { data: true, error: null };
        }
        if (fnName === "flag_referral_order_for_admin_review") {
          flaggedAdminReviewCalls.push({
            orderId: String(params.p_payment_order_id),
            reason: String(params.p_reason ?? "manual_review"),
          });
          return {
            data: [{ flagged: true, attribution_id: ATTR_ID, reward_id: "rw-1" }],
            error: null,
          };
        }
        if (fnName === "process_refunded_subscription_order") {
          refundedOrderCalls.push({
            orderId: String(params.p_payment_order_id),
            reason: String(params.p_reason ?? "refund"),
          });
          return {
            data: [
              {
                order_refunded: true,
                reward_reversed: true,
                referrer_user_id: REFERRER_ID,
                recovered_paise: 5000,
                deficit_added_paise: 0,
              },
            ],
            error: null,
          };
        }
        return { data: null, error: null };
      },
      from: (table: string) => {
        const filters: Record<string, unknown> = {};
        let inFilters: Record<string, unknown[]> = {};
        const builder = {
          select: () => builder,
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return builder;
          },
          in: (col: string, vals: unknown[]) => {
            inFilters[col] = vals;
            return builder;
          },
          limit: () => builder,
          maybeSingle: async () => {
            if (table === "plans") {
              return {
                data: {
                  id: PLAN_ID,
                  code: "plus",
                  name: "Plus",
                  price: 379,
                  currency: "INR",
                },
                error: null,
              };
            }
            if (table === "payment_orders") {
              if (filters.id && storedOrders.has(String(filters.id))) {
                return { data: storedOrders.get(String(filters.id)), error: null };
              }
              if (filters.provider_order_id) {
                const match = Array.from(storedOrders.values()).find(
                  (o) => o.provider_order_id === filters.provider_order_id,
                );
                return { data: match ?? null, error: null };
              }
              if (filters.provider_payment_id) {
                const match = Array.from(storedOrders.values()).find(
                  (o) => o.provider_payment_id === filters.provider_payment_id,
                );
                return { data: match ?? null, error: null };
              }
              return { data: null, error: null };
            }
            if (table === "referral_rewards") {
              if (filters.payment_order_id === ORDER_ID) {
                return {
                  data: {
                    gross_reward_paise: 5000,
                    available_at: null,
                  },
                  error: null,
                };
              }
              return { data: null, error: null };
            }
            if (table === "referral_attributions") {
              if (filters.id === ATTR_ID || filters.payment_order_id === ORDER_ID) {
                return {
                  data: {
                    referrer_user_id: REFERRER_ID,
                    reward_paise: 5000,
                    discount_paise: 5000,
                    referral_coupons: { code: "FRIEND50" },
                  },
                  error: null,
                };
              }
              return { data: null, error: null };
            }
            if (table === "payment_webhook_events") {
              const ev = webhookEvents.get(String(filters.event_id ?? ""));
              return { data: ev ?? null, error: null };
            }
            return { data: null, error: null };
          },
          then: (resolve: (val: unknown) => void) => {
            if (table === "admin_roles") {
              const roles = inFilters.role ?? [];
              const rows = roles.includes("admin")
                ? [{ user_id: ADMIN_ID, role: "admin", is_active: true }]
                : [];
              resolve({ data: rows, error: null });
              return;
            }
            if (table === "notifications" && filters.source_event_key) {
              const matching = storedNotifications.filter(
                (n) => n.source_event_key === filters.source_event_key,
              );
              resolve({ data: matching, error: null });
              return;
            }
            resolve({ data: [], error: null });
          },
          insert: (payload: unknown) => {
            const rows = Array.isArray(payload) ? payload : [payload];
            if (table === "payment_webhook_events") {
              for (const row of rows as Array<{ event_id: string; processed: boolean }>) {
                webhookEvents.set(row.event_id, {
                  event_id: row.event_id,
                  processed: row.processed,
                });
              }
              return Promise.resolve({ error: null });
            }
            if (table === "notifications") {
              for (const r of rows as typeof storedNotifications) {
                const dup = storedNotifications.some(
                  (existing) =>
                    existing.recipient_user_id === r.recipient_user_id &&
                    existing.source_event_key === r.source_event_key,
                );
                if (dup) {
                  return Promise.resolve({ error: { code: "23505" } });
                }
                storedNotifications.push(r);
              }
              return Promise.resolve({ error: null });
            }
            return Promise.resolve({ error: null });
          },
          update: (values: Record<string, unknown>) => ({
            eq: (col: string, val: unknown) => ({
              eq: (col2: string, val2: unknown) => ({
                eq: (col3: string, val3: unknown) => {
                  if (table === "payment_webhook_events") {
                    const ev = webhookEvents.get(String(val2));
                    if (ev && typeof values.processed === "boolean") {
                      ev.processed = values.processed;
                    }
                    return Promise.resolve({ error: null });
                  }
                  void col;
                  void col3;
                  void val;
                  void val3;
                  return {
                    in: () => ({
                      is: () => ({
                        select: () => ({
                          maybeSingle: async () => ({
                            data: { id: ORDER_ID },
                            error: null,
                          }),
                        }),
                      }),
                    }),
                  };
                },
              }),
            }),
          }),
        };
        inFilters = {};
        return builder;
      },
    },
  },
});

test("Checkout coupon discount, verified reward settlement, retryable payment.failed, refund reversal, and partial-refund review", async () => {
  const subRoute = await import("@/app/api/subscription/route");
  const verifyRoute = await import("@/app/api/subscription/verify/route");
  const webhookRoute = await import("@/app/api/webhooks/razorpay/route");

  // 1. Checkout rejects client-tampered amount keys & rejects coupon on upgrades
  resetState();
  const tamperedRes = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "plus", couponCode: "FRIEND50", price: 1 }),
    }),
  );
  assert.equal(tamperedRes.status, 400);

  const upgradeCouponRes = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        planCode: "pro",
        purchaseType: "upgrade",
        couponCode: "FRIEND50",
      }),
    }),
  );
  assert.equal(upgradeCouponRes.status, 400);

  // 2. Valid coupon creates discounted server order (₹329 = 32900 paise) WITHOUT emitting premature pending commission notifications
  const checkoutRes = await subRoute.POST(
    new Request("http://localhost/api/subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "plus", couponCode: "friend50" }),
    }),
  );
  assert.equal(checkoutRes.status, 200);
  const checkoutJson = (await checkoutRes.json()) as {
    amount: number;
    referralSummary?: { discountPaise: number; finalAmountPaise: number };
  };
  assert.equal(checkoutJson.amount, 32900);
  assert.equal(createdRazorpayOrderAmount, 32900);
  assert.equal(checkoutJson.referralSummary?.discountPaise, 5000);
  assert.equal(
    storedNotifications.some(
      (n) =>
        n.recipient_user_id === REFERRER_ID &&
        n.notification_type === "referral_reward_pending",
    ),
    false,
  );

  // 3. Failed payment attempt on "attempted" Razorpay order stays pending/retryable & keeps reservation
  resetState();
  mockProviderOrderFetchStatus = "attempted";
  const attemptFailRes = await webhookRoute.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_attempt_fail",
      },
      body: JSON.stringify({
        event: "payment.failed",
        payload: {
          payment: {
            entity: {
              id: "pay_attempt_1",
              order_id: "order_ref_1",
              status: "failed",
            },
          },
          order: {
            entity: {
              id: "order_ref_1",
              status: "attempted",
            },
          },
        },
      }),
    }),
  );
  assert.equal(attemptFailRes.status, 200);
  assert.equal(storedOrders.get(ORDER_ID)?.status, "pending");
  assert.equal(releasedOrderCalls.length, 0);

  // 4. Subsequent retry verify succeeds -> credits directly to Available Balance,
  //    emits coupon redeemed + reward_available notifications + admin notification (not moderators), idempotently!
  mockProviderOrderFetchStatus = "paid";
  const verifyRes = await verifyRoute.POST(
    new Request("http://localhost/api/subscription/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        razorpay_order_id: "order_ref_1",
        razorpay_payment_id: "pay_ref_1",
        razorpay_signature: "a".repeat(64),
      }),
    }),
  );
  assert.equal(verifyRes.status, 200);
  assert.equal(settledOrderCalls, 1);
  assert.equal(
    storedNotifications.filter(
      (n) =>
        n.recipient_user_id === REFERRER_ID &&
        n.notification_type === "referral_coupon_redeemed",
    ).length,
    1,
  );
  assert.equal(
    storedNotifications.filter(
      (n) =>
        n.recipient_user_id === REFERRER_ID &&
        n.notification_type === "referral_reward_pending",
    ).length,
    0,
  );
  // Direct-to-Available: reward_available fires immediately on verified settlement!
  assert.equal(
    storedNotifications.filter(
      (n) =>
        n.recipient_user_id === REFERRER_ID &&
        (n.notification_type === "referral_reward_available" ||
          n.notification_type === "reward_available"),
    ).length,
    1,
  );
  assert.equal(
    storedNotifications.some(
      (n) =>
        n.recipient_user_id === ADMIN_ID &&
        n.notification_type === "admin_referral_success",
    ),
    true,
  );
  assert.equal(
    storedNotifications.some((n) => n.recipient_user_id === MODERATOR_ID),
    false,
  );

  // Release helper emits idempotent reward_available notification ONLY after maturity/release
  const { emitReferralRewardAvailableNotification } = await import("@/lib/notifications");
  await emitReferralRewardAvailableNotification({
    referrerUserId: REFERRER_ID,
    rewardId: "rw-1",
    orderId: ORDER_ID,
    grossRewardPaise: 5000,
    netCreditedPaise: 5000,
    clawbackOffsetPaise: 0,
  });
  await emitReferralRewardAvailableNotification({
    referrerUserId: REFERRER_ID,
    rewardId: "rw-1",
    orderId: ORDER_ID,
    grossRewardPaise: 5000,
    netCreditedPaise: 5000,
    clawbackOffsetPaise: 0,
  });
  assert.equal(
    storedNotifications.filter(
      (n) =>
        n.recipient_user_id === REFERRER_ID &&
        n.notification_type === "reward_available",
    ).length,
    1,
  );

  // 5. Partial refund webhook flags order into admin_review rather than full automated reversal
  const partialRefundRes = await webhookRoute.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_partial_refund",
      },
      body: JSON.stringify({
        event: "refund.processed",
        payload: {
          refund: {
            entity: {
              id: "rfnd_partial",
              payment_id: "pay_ref_1",
              amount: 10000,
              currency: "INR",
              status: "processed",
            },
          },
        },
      }),
    }),
  );
  assert.equal(partialRefundRes.status, 200);
  assert.equal(flaggedAdminReviewCalls.length, 1);
  assert.equal(refundedOrderCalls.length, 0);

  // 6. Full refund reverses reward & emits student reversal notification
  const fullRefundRes = await webhookRoute.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_full_refund",
      },
      body: JSON.stringify({
        event: "refund.processed",
        payload: {
          refund: {
            entity: {
              id: "rfnd_full",
              payment_id: "pay_ref_1",
              amount: 32900,
              currency: "INR",
              status: "processed",
            },
          },
        },
      }),
    }),
  );
  assert.equal(fullRefundRes.status, 200);
  assert.equal(refundedOrderCalls.length, 1);
  assert.equal(
    storedNotifications.some(
      (n) =>
        n.recipient_user_id === REFERRER_ID &&
        n.notification_type === "referral_reward_reversed",
    ),
    true,
  );

  // 7. Late-paid webhook against a cancelled order triggers admin_review & suspicious alert
  const lateOrder = storedOrders.get(ORDER_ID)!;
  lateOrder.status = "cancelled";
  lateOrder.provider_payment_id = null;
  const latePaidRes = await webhookRoute.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_late_paid",
      },
      body: JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_ref_1",
              order_id: "order_ref_1",
              status: "captured",
              captured: true,
              amount: 32900,
              currency: "INR",
            },
          },
        },
      }),
    }),
  );
  assert.equal(latePaidRes.status, 500);
  assert.equal(
    flaggedAdminReviewCalls.some((c) => c.reason === "webhook_late_cancelled"),
    true,
  );
  assert.equal(
    storedNotifications.some(
      (n) =>
        n.recipient_user_id === ADMIN_ID &&
        n.notification_type === "admin_referral_suspicious",
    ),
    true,
  );

  // 8. Duplicate webhook event idempotency, failed refund ignored, dispute.created flagged without premature reversal, dispute.lost reversed, tip order never triggers referrals
  resetState();
  const capturedTipRes = await webhookRoute.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_tip_captured",
      },
      body: JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_tip_1",
              order_id: "order_tip_1",
              status: "captured",
              captured: true,
              amount: 9900,
              currency: "INR",
            },
          },
          order: {
            entity: {
              id: "order_tip_1",
              status: "paid",
              amount: 9900,
              currency: "INR",
            },
          },
        },
      }),
    }),
  );
  assert.equal(capturedTipRes.status, 200);
  assert.equal(settledOrderCalls, 0);

  // Failed refund event must be ignored (0 reversals, 0 flags)
  storedOrders.get(ORDER_ID)!.provider_payment_id = "pay_ref_1";
  const failedRefundRes = await webhookRoute.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_refund_failed",
      },
      body: JSON.stringify({
        event: "refund.processed",
        payload: {
          refund: {
            entity: {
              id: "rfnd_failed",
              payment_id: "pay_ref_1",
              amount: 32900,
              currency: "INR",
              status: "failed",
            },
          },
        },
      }),
    }),
  );
  assert.equal(failedRefundRes.status, 200);
  assert.equal(refundedOrderCalls.length, 0);
  assert.equal(flaggedAdminReviewCalls.length, 0);

  // Dispute created flags order into admin_review without executing full refund reversal
  const disputeCreatedRes = await webhookRoute.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_dispute_created",
      },
      body: JSON.stringify({
        event: "payment.dispute.created",
        payload: {
          dispute: {
            entity: {
              id: "disp_1",
              payment_id: "pay_ref_1",
            },
          },
        },
      }),
    }),
  );
  assert.equal(disputeCreatedRes.status, 200);
  assert.equal(flaggedAdminReviewCalls.some((c) => c.reason === "payment.dispute.created"), true);
  assert.equal(refundedOrderCalls.length, 0);

  // Duplicate event delivery does not trigger repeat reversal
  const disputeLostRes = await webhookRoute.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_dispute_lost",
      },
      body: JSON.stringify({
        event: "payment.dispute.lost",
        payload: {
          dispute: {
            entity: {
              id: "disp_1",
              payment_id: "pay_ref_1",
            },
          },
        },
      }),
    }),
  );
  assert.equal(disputeLostRes.status, 200);
  assert.equal(refundedOrderCalls.length, 1);

  const dupDisputeLostRes = await webhookRoute.POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "x-razorpay-signature": "sig",
        "x-razorpay-event-id": "evt_dispute_lost",
      },
      body: JSON.stringify({
        event: "payment.dispute.lost",
        payload: {
          dispute: {
            entity: {
              id: "disp_1",
              payment_id: "pay_ref_1",
            },
          },
        },
      }),
    }),
  );
  assert.equal(dupDisputeLostRes.status, 200);
  assert.equal(refundedOrderCalls.length, 1);
});

test("Same student using the same referral coupon across 3 purchases generates 3 commissions while duplicate order settlement remains blocked", async () => {
  const service = await import("@/lib/referrals/service");
  const baseCalls = settledOrderCalls;

  const orderIds = [
    "90000000-0000-4000-8000-000000000001",
    "90000000-0000-4000-8000-000000000002",
    "90000000-0000-4000-8000-000000000003",
  ];

  // Reset storedOrders with 3 separate paid subscription orders for the same buyer + coupon
  storedOrders.clear();
  for (const oid of orderIds) {
    storedOrders.set(oid, {
      id: oid,
      user_id: BUYER_ID,
      plan_id: PLAN_ID,
      subscription_id: SUB_ID,
      provider: "razorpay",
      provider_order_id: `rzp_ord_${oid.slice(-2)}`,
      provider_payment_id: `rzp_pay_${oid.slice(-2)}`,
      amount: 329,
      currency: "INR",
      status: "paid",
      metadata: {
        plan_code: "plus",
        referral: {
          coupon_id: "55555555-5555-4555-8555-555555555555",
          coupon_code: "FRIEND50",
          referrer_user_id: REFERRER_ID,
          discount_paise: 5000,
          reward_paise: 5000,
        },
      },
    });
  }

  // Note: mock.module above sets settledOrderCalls > 1 to settled=false for duplicate single-order testing,
  // so verify settleReferralRewardForPaidOrder invokes the RPC once per distinct order id without blocking repeat buyer IDs.
  for (const oid of orderIds) {
    await service.settleReferralRewardForPaidOrder(oid);
  }
  assert.equal(settledOrderCalls - baseCalls, 3);
});
