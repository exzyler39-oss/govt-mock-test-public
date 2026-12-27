import assert from "node:assert/strict";
import test, { mock } from "node:test";

const ORDER_ID = "10000000-0000-4000-8000-000000000001";
const SUBSCRIPTION_ID = "20000000-0000-4000-8000-000000000002";
const ENTITLEMENT_ID = "30000000-0000-4000-8000-000000000003";
const REFERRER_ID = "40000000-0000-4000-8000-000000000004";

let mockEntitlementRpcReturn: unknown = ENTITLEMENT_ID;

mock.module("@/lib/supabase/admin", {
  namedExports: {
    supabaseAdmin: {
      rpc: async (fnName: string, params: Record<string, unknown>) => {
        if (fnName === "activate_subscription_for_paid_order") {
          assert.equal(params.p_order_id, ORDER_ID);
          return {
            data: [
              {
                order_id: ORDER_ID,
                subscription_id: SUBSCRIPTION_ID,
                payment_status: "paid",
                subscription_status: "active",
                start_date: "2026-12-15T19:45:10.000Z",
                end_date: "2027-01-14T19:45:10.000Z",
              },
            ],
            error: null,
          };
        }
        if (fnName === "sync_premium_entitlement_from_active_subscription") {
          assert.equal(params.p_subscription_id, SUBSCRIPTION_ID);
          return {
            data: mockEntitlementRpcReturn,
            error: null,
          };
        }
        return { data: null, error: null };
      },
    },
  },
});

test("activateSubscriptionForPaidOrder accepts scalar UUID returned by sync_premium_entitlement_from_active_subscription", async () => {
  const { activateSubscriptionForPaidOrder } = await import(
    "@/lib/payments/subscription-activation"
  );

  // Actual Postgres function RETURNS uuid (PostgREST returns a bare string).
  mockEntitlementRpcReturn = ENTITLEMENT_ID;
  const scalarResult = await activateSubscriptionForPaidOrder(ORDER_ID);
  assert.equal(scalarResult.order_id, ORDER_ID);
  assert.equal(scalarResult.subscription_id, SUBSCRIPTION_ID);
  assert.equal(scalarResult.subscription_status, "active");

  // Backward-compatible object/array format also remains supported.
  mockEntitlementRpcReturn = { entitlement_id: ENTITLEMENT_ID };
  const objectResult = await activateSubscriptionForPaidOrder(ORDER_ID);
  assert.equal(objectResult.subscription_id, SUBSCRIPTION_ID);

  // Blank or null values still fail loudly.
  mockEntitlementRpcReturn = "";
  await assert.rejects(
    () => activateSubscriptionForPaidOrder(ORDER_ID),
    /invalid result/i,
  );
  mockEntitlementRpcReturn = null;
  await assert.rejects(
    () => activateSubscriptionForPaidOrder(ORDER_ID),
    /invalid result/i,
  );
});

test("emitReferralPendingNotification labels checkout initiation clearly before payment verification", async () => {
  const { emitReferralPendingNotification, emitReferralRewardSettledNotifications } =
    await import("@/lib/notifications");

  const captured: Array<Record<string, unknown>> = [];
  const fakeWriter = {
    insertNotificationRow: async (payload: Record<string, unknown>) => {
      captured.push(payload);
      return { error: null };
    },
    insertNotificationBatch: async () => ({ error: null }),
    findExistingRecipientsForEvent: async () => ({ data: [], error: null }),
    listExamSubscriberUserIds: async () => ({ data: [], error: null }),
  };

  await emitReferralPendingNotification(
    {
      referrerUserId: REFERRER_ID,
      orderId: ORDER_ID,
      couponCode: "DEMOREF9",
      rewardPaise: 5000,
    },
    fakeWriter as never,
  );

  assert.equal(captured.length, 1);
  assert.equal(captured[0]?.title, "Referral checkout started (DEMOREF9)");
  assert.match(String(captured[0]?.body ?? ""), /awaits payment verification/i);

  await emitReferralRewardSettledNotifications(
    {
      referrerUserId: REFERRER_ID,
      orderId: ORDER_ID,
      rewardId: "rw-123",
      couponCode: "DEMOREF9",
      grossRewardPaise: 5000,
      netCreditedPaise: 5000,
      clawbackOffsetPaise: 0,
    },
    fakeWriter as never,
  );

  assert.equal(captured.length, 3);
  assert.equal(captured[1]?.notification_type, "referral_coupon_redeemed");
  assert.equal(captured[2]?.notification_type, "reward_available");
  assert.equal(captured[2]?.title, "Referral reward available: ₹50");
  assert.match(String(captured[2]?.body ?? ""), /credited directly to your Available Balance/i);
});
