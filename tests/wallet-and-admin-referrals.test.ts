import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";

const STUDENT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_STUDENT_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const SUPER_ADMIN_ID = "44444444-4444-4444-8444-444444444444";
const MODERATOR_ID = "55555555-5555-4555-8555-555555555555";
const COUPON_ID = "66666666-6666-4666-8666-666666666666";
const WITHDRAWAL_ID = "77777777-7777-4777-8777-777777777777";
const PLAN_ID = "88888888-8888-4888-8888-888888888888";

let mockProfileUserId: string | null = STUDENT_ID;
let mockAdminActorId = SUPER_ADMIN_ID;
let mockAdminRole: "super_admin" | "admin" | "moderator" = "super_admin";
let mockEligibleRpcResult: {
  data: unknown;
  error: { code: string; message: string } | null;
} = { data: null, error: null };
let mockCreateCouponWrapArray = false;
let mockFakeActiveSubscription = false;
let mockEligibilityFixture: {
  entitlements: Array<Record<string, unknown>>;
  subscriptions: Array<Record<string, unknown>>;
  plans: Array<Record<string, unknown>>;
  paymentOrders: Array<Record<string, unknown>>;
} | null = null;
let mockWalletFixture: {
  walletAccount: Record<string, unknown> | null;
  walletError?: { code?: string; message?: string } | null;
  attributions: Array<Record<string, unknown>>;
  rewards: Array<Record<string, unknown>>;
  transactions: Array<Record<string, unknown>>;
} | null = null;
let mockLastHoldDaysUpdated: number | null | undefined = undefined;
let mockComplianceUnlocked = false;
let mockDenyPaymentsManage = false;

const storedNotifications: Array<{
  recipient_user_id: string;
  notification_type: string;
}> = [];

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

mock.module("@/lib/profile-api", {
  namedExports: {
    profileResponseHeaders: { "Cache-Control": "private, no-store" },
    getAuthenticatedProfileUser: async () =>
      mockProfileUserId
        ? { user: { id: mockProfileUserId }, status: null }
        : { user: null, status: 401 },
  },
});

mock.module("@/lib/admin-auth", {
  namedExports: {
    requireAdminPermission: async (permission: string) => {
      if (mockAdminRole === "moderator") {
        return {
          authorized: false as const,
          status: 403 as const,
          error: "Moderator denied",
        };
      }
      if (permission === "payments.manage" && mockDenyPaymentsManage) {
        return {
          authorized: false as const,
          status: 403 as const,
          error: "Payment management permission required",
        };
      }
      if (permission === "settings.manage" && mockAdminRole !== "super_admin") {
        return {
          authorized: false as const,
          status: 403 as const,
          error: "Super Admin required",
        };
      }
      return { authorized: true as const, userId: mockAdminActorId };
    },
  },
});

mock.module("@/lib/supabase/admin", {
  namedExports: {
    supabaseAdmin: {
      auth: {
        admin: {
          listUsers: async ({ page }: { page: number; perPage: number }) => ({
            data: {
              users:
                page === 1
                  ? [
                      {
                        id: STUDENT_ID,
                        email: "referrer@example.test",
                        phone: "9999999999",
                      },
                    ]
                  : [],
            },
            error: null,
          }),
        },
      },
      rpc: async (fnName: string, params: Record<string, unknown>) => {
        if (fnName === "create_referral_coupon") {
          assert.equal(params.p_user_id, STUDENT_ID);
          assert.equal("p_owner_user_id" in params, false);
          const created = {
            id: COUPON_ID,
            owner_user_id: STUDENT_ID,
            code: params.p_code,
            discount_paise: params.p_discount_paise,
            reward_paise: params.p_reward_paise,
            is_active: true,
            admin_disabled: false,
            disable_reason: null,
            redemptions_count: 0,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          return {
            data: mockCreateCouponWrapArray ? [created] : created,
            error: null,
          };
        }
        if (fnName === "update_own_referral_coupon") {
          assert.equal(params.p_user_id, STUDENT_ID);
          assert.equal("p_owner_user_id" in params, false);
          assert.equal(params.p_coupon_id, COUPON_ID);
          return {
            data: {
              id: COUPON_ID,
              owner_user_id: STUDENT_ID,
              code: "FRIEND50",
              discount_paise: params.p_discount_paise ?? 5000,
              reward_paise: params.p_reward_paise ?? 5000,
              is_active: params.p_is_active ?? true,
              admin_disabled: false,
              disable_reason: null,
              redemptions_count: 0,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
            error: null,
          };
        }
        if (fnName === "validate_referral_coupon_for_checkout") {
          assert.equal(params.p_user_id, STUDENT_ID);
          assert.equal("p_buyer_user_id" in params, false);
          assert.equal(params.p_plan_id, PLAN_ID);
          assert.equal(params.p_purchase_type, "purchase");

          if (params.p_coupon_code === "SELF") {
            return {
              data: [
                {
                  valid: false,
                  error_message: "You cannot apply your own referral coupon.",
                  coupon_id: null,
                  code: null,
                  referrer_user_id: null,
                  original_amount_paise: 37900,
                  discount_paise: 0,
                  final_amount_paise: 37900,
                  reward_paise: 0,
                  currency: "INR",
                },
              ],
              error: null,
            };
          }
          return {
            data: [
              {
                valid: true,
                error_message: null,
                coupon_id: COUPON_ID,
                code: "FRIEND50",
                referrer_user_id: OTHER_STUDENT_ID,
                original_amount_paise: 37900,
                discount_paise: 5000,
                final_amount_paise: 32900,
                reward_paise: 5000,
                currency: "INR",
              },
            ],
            error: null,
          };
        }
        if (fnName === "has_admin_permission") {
          if (mockAdminRole === "moderator") return { data: false, error: null };
          if (params.p_permission === "settings.manage") {
            return { data: mockAdminRole === "super_admin", error: null };
          }
          return { data: true, error: null };
        }
        if (fnName === "admin_toggle_referral_coupon") {
          return {
            data: {
              id: params.p_coupon_id,
              owner_user_id: STUDENT_ID,
              code: "FRIEND50",
              admin_disabled: params.p_admin_disabled,
              is_active: false,
              updated_at: "2026-12-09T12:00:00.000Z",
            },
            error: null,
          };
        }
        if (fnName === "admin_update_referral_settings") {
          return {
            data: {
              referrals_enabled: params.p_referrals_enabled,
              reward_pool_paise: params.p_reward_pool_paise,
              max_discount_paise: params.p_max_discount_paise,
              max_reward_paise: params.p_max_reward_paise,
              min_payable_paise: params.p_min_payable_paise,
              max_active_coupons_per_user: params.p_max_active_coupons_per_user,
              first_paid_purchase_only: params.p_first_paid_purchase_only,
              exclude_upgrades: params.p_exclude_upgrades,
              withdrawals_enabled: false,
              kyc_hold_active: true,
              kyc_hold_reason: params.p_kyc_hold_reason,
              min_withdrawal_paise: params.p_min_withdrawal_paise,
            },
            error: null,
          };
        }
        if (fnName === "admin_toggle_wallet_freeze") {
          return {
            data: { user_id: params.p_user_id, is_frozen: params.p_is_frozen },
            error: null,
          };
        }
        if (fnName === "admin_update_referral_reward_hold_days") {
          assert.equal(typeof params.p_actor_id, "string");
          mockLastHoldDaysUpdated =
            typeof params.p_reward_hold_days === "number"
              ? params.p_reward_hold_days
              : null;
          return { data: mockLastHoldDaysUpdated, error: null };
        }
        if (fnName === "create_withdrawal_request_with_reservation") {
          return {
            data: {
              id: WITHDRAWAL_ID,
              user_id: params.p_user_id,
              amount_paise: params.p_amount_paise,
              status: "requested",
            },
            error: null,
          };
        }
        if (fnName === "cancel_own_withdrawal_request") {
          return {
            data: {
              id: params.p_withdrawal_id,
              user_id: params.p_user_id,
              amount_paise: 5000,
              status: "cancelled",
            },
            error: null,
          };
        }
        if (fnName === "admin_review_withdrawal_request") {
          return {
            data: {
              id: params.p_withdrawal_id,
              user_id: STUDENT_ID,
              amount_paise: 5000,
              status: params.p_target_status,
            },
            error: null,
          };
        }
        if (fnName === "admin_settle_withdrawal_request") {
          return {
            data: {
              id: params.p_withdrawal_id,
              user_id: STUDENT_ID,
              amount_paise: 12000,
              status: "paid",
              payment_reference: params.p_payment_reference,
              settled_at: "2026-12-15T12:00:00.000Z",
            },
            error: null,
          };
        }
        if (fnName === "is_user_eligible_premium_referrer") {
          return mockEligibleRpcResult;
        }
        return { data: null, error: null };
      },
      from: (table: string) => {
        const eqFilters: Record<string, unknown> = {};
        const builder = {
          select: (cols?: string) => {
            if (table === "profiles" && typeof cols === "string") {
              assert.doesNotMatch(cols, /\bemail\b/);
            }
            return builder;
          },
          eq: (col?: string, val?: unknown) => {
            if (typeof col === "string") {
              eqFilters[col] = val;
            }
            return builder;
          },
          or: () => builder,
          in: () => builder,
          order: () => builder,
          limit: () => builder,
          maybeSingle: async () => {
            if (table === "referral_settings") {
              return {
                data: {
                  referrals_enabled: true,
                  reward_pool_paise: 10000,
                  max_discount_paise: 10000,
                  max_reward_paise: 10000,
                  min_payable_paise: 100,
                  max_active_coupons_per_user: 1,
                  first_paid_purchase_only: true,
                  exclude_upgrades: true,
                  withdrawals_enabled: mockComplianceUnlocked,
                  kyc_hold_active: !mockComplianceUnlocked,
                  reward_hold_days: null,
                  kyc_hold_reason: "Compliance & KYC hold active",
                  min_withdrawal_paise: 5000,
                },
                error: null,
              };
            }
            if (table === "plans") {
              return { data: { id: PLAN_ID, code: "plus", is_active: true }, error: null };
            }
            if (
              mockWalletFixture &&
              table === "wallet_accounts"
            ) {
              return {
                data: mockWalletFixture.walletError ? null : mockWalletFixture.walletAccount,
                error: mockWalletFixture.walletError ?? null,
              };
            }
            if (
              mockFakeActiveSubscription &&
              (table === "user_entitlements" || table === "subscriptions")
            ) {
              return { data: { id: "sub_active_1" }, error: null };
            }
            return { data: null, error: null };
          },
          then: (resolve: (val: unknown) => void) => {
            if (table === "referral_coupons") {
              const allCoupons = [
                {
                  id: COUPON_ID,
                  owner_user_id: STUDENT_ID,
                  code: "FRIEND50",
                  discount_paise: 5000,
                  reward_paise: 5000,
                  is_active: true,
                  admin_disabled: false,
                  disable_reason: null,
                  redemptions_count: 1,
                },
                {
                  id: "99999999-9999-4999-8999-999999999999",
                  owner_user_id: OTHER_STUDENT_ID,
                  code: "MISSINGUSR",
                  discount_paise: 4000,
                  reward_paise: 6000,
                  is_active: true,
                  admin_disabled: false,
                  disable_reason: null,
                  redemptions_count: 0,
                },
              ];
              const filtered =
                typeof eqFilters.owner_user_id === "string"
                  ? allCoupons.filter(
                      (row) => row.owner_user_id === eqFilters.owner_user_id,
                    )
                  : allCoupons;
              resolve({
                data: filtered,
                error: null,
              });
              return;
            }
            if (table === "profiles") {
              resolve({
                data: [{ id: STUDENT_ID, full_name: "Aarav Sharma", username: "aarav" }],
                error: null,
              });
              return;
            }
            if (mockWalletFixture) {
              if (table === "referral_attributions") {
                resolve({ data: mockWalletFixture.attributions, error: null });
                return;
              }
              if (table === "referral_rewards") {
                resolve({ data: mockWalletFixture.rewards, error: null });
                return;
              }
              if (table === "wallet_transactions") {
                resolve({ data: mockWalletFixture.transactions, error: null });
                return;
              }
            }
            if (mockEligibilityFixture) {
              if (table === "user_entitlements") {
                resolve({ data: mockEligibilityFixture.entitlements, error: null });
                return;
              }
              if (table === "subscriptions") {
                resolve({ data: mockEligibilityFixture.subscriptions, error: null });
                return;
              }
              if (table === "plans") {
                resolve({ data: mockEligibilityFixture.plans, error: null });
                return;
              }
              if (table === "payment_orders") {
                resolve({ data: mockEligibilityFixture.paymentOrders, error: null });
                return;
              }
            }
            if (mockFakeActiveSubscription && table === "payment_orders") {
              resolve({
                data: [{ id: "ord_paid_1", status: "paid", metadata: { purpose: "subscription" } }],
                error: null,
              });
              return;
            }
            resolve({ data: [], error: null });
          },
          insert: (row: { recipient_user_id: string; notification_type: string }) => {
            storedNotifications.push(row);
            return Promise.resolve({ error: null });
          },
        };
        return builder;
      },
    },
  },
});

test("Student Wallet & Coupon APIs enforce session auth, key allowlists, compliance holds, and notifications", async () => {
  const walletRoute = await import("@/app/api/wallet/route");
  const couponsRoute = await import("@/app/api/referrals/coupons/route");
  const validateRoute = await import("@/app/api/referrals/validate/route");
  const { maskStudentLabel } = await import("@/lib/wallet/service");

  assert.equal(maskStudentLabel("Aarav Sharma", STUDENT_ID), "A***a");

  mockProfileUserId = null;
  const unauthRes = await walletRoute.GET(
    new Request("http://localhost/api/wallet?view=summary"),
  );
  assert.equal(unauthRes.status, 401);

  mockProfileUserId = STUDENT_ID;
  mockEligibleRpcResult = { data: true, error: null };
  mockEligibilityFixture = {
    entitlements: [
      {
        entitlement_type: "premium",
        status: "active",
        starts_at: "2026-01-01T00:00:00.000Z",
        expires_at: "2099-01-01T00:00:00.000Z",
      },
    ],
    subscriptions: [
      {
        id: "sub_pro_1",
        plan_id: PLAN_ID,
        status: "active",
        start_date: "2026-01-01T00:00:00.000Z",
        end_date: "2099-01-01T00:00:00.000Z",
      },
    ],
    plans: [{ id: PLAN_ID, code: "pro", price: 379 }],
    paymentOrders: [
      {
        id: "ord_pro_paid_1",
        subscription_id: "sub_pro_1",
        plan_id: PLAN_ID,
        amount: 379,
        status: "paid",
        metadata: { purpose: "subscription" },
      },
    ],
  };

  try {
    const withdrawBlocked = await walletRoute.POST(
      new Request("http://localhost/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request_withdrawal", amountPaise: 50000 }),
      }),
    );
    assert.equal(withdrawBlocked.status, 403);

    // Reject client-supplied ownerUserId
    const spoofCoupon = await couponsRoute.POST(
      new Request("http://localhost/api/referrals/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: "FRIEND50",
          discountPaise: 5000,
          rewardPaise: 5000,
          ownerUserId: OTHER_STUDENT_ID,
        }),
      }),
    );
    assert.equal(spoofCoupon.status, 400);

    const createCouponRes = await couponsRoute.POST(
      new Request("http://localhost/api/referrals/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: "FRIEND50",
          discountPaise: 5000,
          rewardPaise: 5000,
        }),
      }),
    );
    assert.equal(createCouponRes.status, 201);
    assert.equal(
      storedNotifications.some(
        (n) =>
          n.recipient_user_id === STUDENT_ID &&
          n.notification_type === "referral_coupon_created",
      ),
      true,
    );

    // Validation response must map SQL error_message cleanly and never leak rewardPaise or referrerUserId
  const invalidSelfRes = await validateRoute.POST(
    new Request("http://localhost/api/referrals/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "plus", couponCode: "SELF" }),
    }),
  );
  assert.equal(invalidSelfRes.status, 200);
  const invalidSelfJson = (await invalidSelfRes.json()) as Record<string, unknown>;
  assert.equal(invalidSelfJson.valid, false);
  assert.equal(invalidSelfJson.reason, "You cannot apply your own referral coupon.");

  const validateRes = await validateRoute.POST(
    new Request("http://localhost/api/referrals/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "plus", couponCode: "FRIEND50" }),
    }),
  );
  assert.equal(validateRes.status, 200);
  const validateJson = (await validateRes.json()) as Record<string, unknown>;
  assert.equal(validateJson.valid, true);
  assert.equal(validateJson.couponCode, "FRIEND50");
  assert.equal(validateJson.discountPaise, 5000);
  assert.equal(validateJson.finalAmountPaise, 32900);
  assert.equal("rewardPaise" in validateJson, false);
  assert.equal("referrerUserId" in validateJson, false);

  // Oversized coupon code rejected before hitting RPC
  const oversizedCodeRes = await validateRoute.POST(
    new Request("http://localhost/api/referrals/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "plus", couponCode: "A".repeat(65) }),
    }),
  );
  assert.equal(oversizedCodeRes.status, 400);

  // Own coupon update enforces session ownership parameter (p_user_id) & rejects bad UUID
  const couponDetailRoute = await import("@/app/api/referrals/coupons/[couponId]/route");
  const badCouponUuidRes = await couponDetailRoute.PATCH(
    new Request("http://localhost/api/referrals/coupons/not-a-uuid", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: false }),
    }),
    { params: Promise.resolve({ couponId: "not-a-uuid" }) },
  );
  assert.equal(badCouponUuidRes.status, 400);

  const ownUpdateRes = await couponDetailRoute.PATCH(
    new Request(`http://localhost/api/referrals/coupons/${COUPON_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ discountPaise: 6000, rewardPaise: 4000, isActive: false }),
    }),
    { params: Promise.resolve({ couponId: COUPON_ID }) },
  );
  assert.equal(ownUpdateRes.status, 200);
  const ownUpdateJson = (await ownUpdateRes.json()) as {
    coupon: { discountPaise: number; isActive: boolean };
  };
  assert.equal(ownUpdateJson.coupon.discountPaise, 6000);
  assert.equal(ownUpdateJson.coupon.isActive, false);
  } finally {
    mockEligibilityFixture = null;
    mockEligibleRpcResult = { data: null, error: null };
  }
});

test("Admin Referrals APIs enforce RBAC (Super Admin settings only, Moderator excluded) and compliance hold", async () => {
  const adminOverview = await import("@/app/api/admin/referrals/route");
  const adminSettings = await import("@/app/api/admin/referrals/settings/route");
  const adminCoupon = await import("@/app/api/admin/referrals/coupons/[couponId]/route");
  const adminWallet = await import("@/app/api/admin/referrals/wallets/[userId]/route");
  const adminWithdrawal = await import(
    "@/app/api/admin/referrals/withdrawals/[withdrawalId]/route"
  );

  // Moderator excluded across all privileged endpoints (direct HTTP calls)
  mockAdminRole = "moderator";
  mockAdminActorId = MODERATOR_ID;
  assert.equal(
    (await adminOverview.GET(new Request("http://localhost/api/admin/referrals"))).status,
    403,
  );
  assert.equal(
    (
      await adminCoupon.PATCH(
        new Request(`http://localhost/api/admin/referrals/coupons/${COUPON_ID}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ adminDisabled: true }),
        }),
        { params: Promise.resolve({ couponId: COUPON_ID }) },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await adminWallet.PATCH(
        new Request(`http://localhost/api/admin/referrals/wallets/${STUDENT_ID}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isFrozen: true }),
        }),
        { params: Promise.resolve({ userId: STUDENT_ID }) },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await adminWithdrawal.PATCH(
        new Request(`http://localhost/api/admin/referrals/withdrawals/${WITHDRAWAL_ID}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "rejected" }),
        }),
        { params: Promise.resolve({ withdrawalId: WITHDRAWAL_ID }) },
      )
    ).status,
    403,
  );

  // Admin can view overview, disable coupon, freeze wallet, review withdrawals — but NOT change settings
  mockAdminRole = "admin";
  mockAdminActorId = ADMIN_ID;
  const adminOverviewRes = await adminOverview.GET(
    new Request("http://localhost/api/admin/referrals"),
  );
  assert.equal(adminOverviewRes.status, 200);
  const overviewJson = (await adminOverviewRes.json()) as {
    coupons: Array<{
      code: string;
      ownerName: string | null;
      ownerEmail: string | null;
    }>;
  };
  const friendCoupon = overviewJson.coupons.find((c) => c.code === "FRIEND50");
  const missingUserCoupon = overviewJson.coupons.find((c) => c.code === "MISSINGUSR");
  assert.equal(friendCoupon?.ownerName, "Aarav Sharma");
  assert.equal(friendCoupon?.ownerEmail, "referrer@example.test");
  assert.equal("phone" in (friendCoupon ?? {}), false);
  assert.equal(missingUserCoupon?.ownerEmail, null);
  assert.equal(
    (
      await adminSettings.PATCH(
        new Request("http://localhost/api/admin/referrals/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rewardPoolPaise: 12000 }),
        }),
      )
    ).status,
    403,
  );

  const disableCouponRes = await adminCoupon.PATCH(
    new Request(`http://localhost/api/admin/referrals/coupons/${COUPON_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adminDisabled: true, reason: "Policy audit" }),
    }),
    { params: Promise.resolve({ couponId: COUPON_ID }) },
  );
  assert.equal(disableCouponRes.status, 200);
  assert.equal(
    storedNotifications.some(
      (n) =>
        n.recipient_user_id === STUDENT_ID &&
        n.notification_type === "referral_coupon_disabled",
    ),
    true,
  );

  assert.equal(
    (
      await adminWallet.PATCH(
        new Request(`http://localhost/api/admin/referrals/wallets/${STUDENT_ID}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isFrozen: true, reason: "Chargeback review" }),
        }),
        { params: Promise.resolve({ userId: STUDENT_ID }) },
      )
    ).status,
    200,
  );

  assert.equal(
    (
      await adminWithdrawal.PATCH(
        new Request(`http://localhost/api/admin/referrals/withdrawals/${WITHDRAWAL_ID}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "approved", reviewNote: "Held pending KYC" }),
        }),
        { params: Promise.resolve({ withdrawalId: WITHDRAWAL_ID }) },
      )
    ).status,
    200,
  );

  // Super Admin cannot unlock live withdrawals / drop KYC hold
  mockAdminRole = "super_admin";
  mockAdminActorId = SUPER_ADMIN_ID;
  const payoutUnlockAttempt = await adminSettings.PATCH(
    new Request("http://localhost/api/admin/referrals/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ withdrawalsEnabled: true, kycHoldActive: false }),
    }),
  );
  assert.equal(payoutUnlockAttempt.status, 403);

  // Boundary guards on search, settings, invalid UUID, and reason lengths
  const oversizedSearchRes = await adminOverview.GET(
    new Request(`http://localhost/api/admin/referrals?search=${"X".repeat(101)}`),
  );
  assert.equal(oversizedSearchRes.status, 400);

  const lowPayableSettingsRes = await adminSettings.PATCH(
    new Request("http://localhost/api/admin/referrals/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ minPayableAmountPaise: 50 }),
    }),
  );
  assert.equal(lowPayableSettingsRes.status, 400);

  const splitExceedsPoolRes = await adminSettings.PATCH(
    new Request("http://localhost/api/admin/referrals/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rewardPoolPaise: 10000, maxDiscountPaise: 15000 }),
    }),
  );
  assert.equal(splitExceedsPoolRes.status, 400);

  const invalidWalletUuidRes = await adminWallet.PATCH(
    new Request("http://localhost/api/admin/referrals/wallets/bad-uuid", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isFrozen: true }),
    }),
    { params: Promise.resolve({ userId: "bad-uuid" }) },
  );
  assert.equal(invalidWalletUuidRes.status, 400);

  const oversizedReasonRes = await adminCoupon.PATCH(
    new Request(`http://localhost/api/admin/referrals/coupons/${COUPON_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adminDisabled: true, reason: "R".repeat(501) }),
    }),
    { params: Promise.resolve({ couponId: COUPON_ID }) },
  );
  assert.equal(oversizedReasonRes.status, 400);
});

test("Student Navbar Wallet, /dashboard/wallet, /subscription/checkout coupon UI, and /admin/referrals contracts", () => {
  const siteNav = readRepoFile("components/SiteNavigation.tsx");
  const walletNav = readRepoFile("components/wallet/WalletNavbarControl.tsx");
  const walletDash = readRepoFile("components/wallet/WalletDashboardClient.tsx");
  const showcase = readRepoFile("components/wallet/ReferralProgramShowcase.tsx");
  const adminShell = readRepoFile("components/admin/AdminWorkspaceShell.tsx");
  const adminReferrals = readRepoFile("components/admin/AdminReferralsClient.tsx");
  const subscriptionPage = readRepoFile("app/subscription/page.tsx");
  const checkoutClient = readRepoFile(
    "components/subscription/SubscriptionCheckoutClient.tsx",
  );

  assert.match(siteNav, /<WalletNavbarControl\s+key=\{user\?\.id \?\? "guest"\}\s+userId=\{user\?\.id \?\? null\}/);
  assert.doesNotMatch(siteNav, /user && <WalletNavbarControl/);
  assert.match(siteNav, /\{!authLoading && user && <NotificationBell userId=\{user\.id\} \/>\}/);
  assert.match(siteNav, /\/dashboard\/wallet/);
  assert.match(siteNav, /pathname === "\/wallet"/);
  assert.match(walletNav, /Unlock Referral Earnings/);
  assert.match(walletNav, /Purchase ₹349 Premium Plan/);
  assert.match(walletNav, /href="\/wallet"/);
  assert.match(walletNav, /href="\/dashboard\/wallet"/);
  assert.match(walletNav, /href="\/subscription\/checkout\?plan=pro"/);
  assert.match(walletNav, /Referral Setup Pending/);
  assert.doesNotMatch(
    walletNav,
    /PROD DB|DEV DB|Connected to Production DB|\.env\.local/,
  );
  assert.match(walletNav, /My Wallet/);
  assert.match(walletNav, /Your referral earnings/);
  assert.doesNotMatch(
    walletNav,
    /Pending Commission|Pending Reward|Reward Pending|legacy pending/i,
  );
  assert.match(walletNav, /credited directly after successful payment verification/);
  assert.match(walletNav, /Total Income/);
  assert.match(walletNav, /Reserved for Withdrawal/);
  assert.match(walletNav, /Withdrawn Amount/);
  assert.match(walletNav, /View Wallet/);
  assert.doesNotMatch(walletNav, /Total Earnings|Total Reversed|Reversed Amount|Reversal Summary/);
  assert.match(walletDash, /YOUR REFERRAL CODE/);
  assert.match(walletDash, /Copy Code/);
  assert.match(walletDash, /Copied!/);
  assert.match(walletDash, /featured-referral-code-card/);
  assert.ok(
    walletDash.indexOf("featured-referral-code-card") <
      walletDash.indexOf("Back to Dashboard"),
    "Featured referral code card must render above Back to Dashboard",
  );
  assert.match(walletDash, /coupon\.ownerUserId === user\.id/);
  assert.match(walletDash, /ReferralProgramShowcase/);
  assert.match(walletDash, /₹349 Pro Plan Required/);
  assert.match(walletDash, /Referral Database Setup Pending/);
  assert.match(showcase, /Earn Through Referrals/);
  assert.match(showcase, /Share your referral coupon with others and earn commission on eligible purchases\./);
  assert.match(showcase, /Purchase the ₹349 Premium Plan/);
  assert.match(showcase, /Unlock referral coupon creation/);
  assert.match(showcase, /Create your own referral coupon/);
  assert.match(showcase, /Share it with friends/);
  assert.match(showcase, /Credited to Available Balance/);
  assert.match(showcase, /Referral coupon creation is available only to students with an active, successfully purchased ₹349 Premium Plan\./);
  assert.match(showcase, /Unlock Referral Earnings/);
  assert.match(showcase, /Purchase ₹349 Premium Plan/);
  assert.match(showcase, /href="\/login"/);
  assert.match(showcase, /href="\/subscription\/checkout\?plan=pro"/);
  assert.match(showcase, /not fixed or guaranteed/i);
  assert.doesNotMatch(
    walletDash,
    /PROD DB|DEV DB|Production Environment Active|DEV Environment Active|127\.0\.0\.1:3002|\.env\.local/,
  );
  assert.match(walletDash, /Payouts Disabled/);
  assert.match(walletDash, /Total Income/);
  assert.doesNotMatch(walletDash, /Total Earnings/);
  assert.doesNotMatch(
    walletDash,
    /Pending Commission|Pending Reward|Pending Checkout|Legacy Pending|legacy pending rewards|Pending review hold/i,
  );
  assert.match(walletDash, /credited directly to your Available Balance after successful payment verification/i);
  assert.match(walletDash, /Available Balance/);
  assert.match(walletDash, /Reserved for Withdrawal/);
  assert.match(walletDash, /Withdrawn Amount/);
  assert.match(walletDash, /Withdrawals &amp; Accounting Preview/);
  assert.doesNotMatch(walletDash, /upiId|bankAccount|ifsc|aadhaar|panNumber/i);
  assert.doesNotMatch(walletDash, /Total Reversed|Reversed Amount|Reversal Summary/);
  assert.match(walletDash, /Reward Available/);
  assert.match(walletDash, /Reward Reversed/);
  assert.match(walletDash, /Admin Review/);
  assert.match(walletDash, /Referral History/);
  assert.match(walletDash, /aria-controls="referral-history-panel"/);
  assert.match(walletDash, /Wallet Transaction History/);
  assert.match(walletDash, /aria-controls="wallet-transactions-panel"/);
  assert.match(walletDash, /"Credits"/);
  assert.match(walletDash, /"Debits"/);
  assert.match(walletDash, /"Reversals"/);
  assert.doesNotMatch(walletDash, /\["pending",\s*"Pending"\]/);
  assert.match(walletDash, /hasAccurateRunningBalance/);
  assert.match(walletDash, /Minimum withdrawal:/);
  assert.match(walletDash, /Prepare Amount Check \(Min \{formatPaise\(snapshot\.settings\.minWithdrawalPaise\)\}\)/);
  assert.match(walletDash, /Withdrawals Temporarily Unavailable/);
  assert.doesNotMatch(walletNav, /\bKYC\b/);
  assert.doesNotMatch(walletDash, /\bKYC\b/);
  assert.match(walletDash, /couponFeedback/);
  assert.match(walletDash, /isReservedCouponCode/);
  assert.match(walletDash, /refreshSnapshotSilent/);
  assert.match(walletDash, /!snapshot\.schemaUnavailable/);
  assert.match(walletDash, /aria-labelledby="pause-coupon-dialog-title"/);
  assert.match(walletDash, /event\.key === "Escape"/);
  assert.match(adminShell, /\/admin\/referrals/);
  assert.match(adminShell, /Payments & Commissions/);
  assert.match(adminShell, /NotificationBell/);
  assert.match(adminReferrals, /Payments & Commissions/);
  assert.match(adminReferrals, /Payment Overview/);
  assert.match(adminReferrals, /Customer Payments/);
  assert.match(adminReferrals, /Referral Coupons/);
  assert.match(adminReferrals, /Commission Management/);
  assert.match(adminReferrals, /Withdrawal Requests/);
  assert.match(adminReferrals, /Payment Settlement/);
  assert.match(adminReferrals, /Payment History/);
  assert.match(adminReferrals, /Financial Reports/);
  assert.match(adminReferrals, /Mark as Paid/);
  assert.match(adminReferrals, /Payouts Locked/);
  assert.doesNotMatch(adminReferrals, /\bKYC\b/);
  assert.match(adminReferrals, /Reward Release & Review Hold Policy/);
  assert.match(adminReferrals, /\/api\/admin\/referrals\/reward-hold/);
  assert.match(adminReferrals, /\/withdrawals\/.*\/settle/);
  assert.match(adminReferrals, /resets the maturity clock/);
  assert.match(subscriptionPage, /buildCheckoutHref/);
  assert.match(checkoutClient, /Have a Referral Coupon\?/);
  assert.match(checkoutClient, /\/api\/referrals\/validate/);
});

test("mapReferralRpcError classifies SQL referral validation failures as HTTP 400/409/403", async () => {
  const { mapReferralRpcError } = await import("@/lib/referrals/service");
  assert.equal(
    mapReferralRpcError(
      { message: "This coupon code uses a reserved keyword." },
      "fallback",
    ).status,
    400,
  );
  assert.equal(
    mapReferralRpcError(
      {
        message:
          "Create a coupon after your first paid Premium subscription completes.",
      },
      "fallback",
    ).status,
    400,
  );
  assert.equal(
    mapReferralRpcError(
      { message: "Your account already holds an active referral coupon." },
      "fallback",
    ).status,
    400,
  );
  assert.equal(
    mapReferralRpcError(
      { message: "Invalid coupon split configuration." },
      "fallback",
    ).status,
    400,
  );
  assert.equal(
    mapReferralRpcError(
      { message: "Discounted amount is below the minimum payable limit." },
      "fallback",
    ).status,
    400,
  );
  assert.equal(
    mapReferralRpcError({ message: "Coupon code already exists." }, "fallback")
      .status,
    409,
  );
  assert.equal(
    mapReferralRpcError({ message: "Insufficient permission." }, "fallback")
      .status,
    403,
  );
});

test("Coupon creation rejects reserved words, unwraps single-element RPC rows, and blocks eligibility fallback when schema is unavailable", async () => {
  const { isReservedCouponCode } = await import("@/lib/referrals/pricing");
  const { createUserReferralCoupon, getUserReferrerEligibility } = await import(
    "@/lib/referrals/service"
  );

  assert.equal(isReservedCouponCode(" test "), true);
  assert.equal(isReservedCouponCode("STUDY50"), false);

  try {
    mockEligibleRpcResult = { data: true, error: null };
    mockEligibilityFixture = {
      entitlements: [
        {
          entitlement_type: "premium",
          status: "active",
          starts_at: "2026-01-01T00:00:00.000Z",
          expires_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      subscriptions: [
        {
          id: "sub_pro_wrap",
          plan_id: PLAN_ID,
          status: "active",
          start_date: "2026-01-01T00:00:00.000Z",
          end_date: "2099-01-01T00:00:00.000Z",
        },
      ],
      plans: [{ id: PLAN_ID, code: "pro", price: 379 }],
      paymentOrders: [
        {
          id: "ord_pro_wrap",
          subscription_id: "sub_pro_wrap",
          plan_id: PLAN_ID,
          amount: 379,
          status: "paid",
          metadata: { purpose: "subscription" },
        },
      ],
    };

    const reservedRes = await createUserReferralCoupon({
      userId: STUDENT_ID,
      code: "TEST",
      discountPaise: 5000,
      rewardPaise: 5000,
    });
    assert.equal(reservedRes.ok, false);
    if (!reservedRes.ok) {
      assert.equal(reservedRes.status, 400);
    }

    mockCreateCouponWrapArray = true;
    const wrappedRes = await createUserReferralCoupon({
      userId: STUDENT_ID,
      code: "STUDY50",
      discountPaise: 5000,
      rewardPaise: 5000,
    });
    assert.equal(wrappedRes.ok, true);
    if (wrappedRes.ok) {
      assert.equal(wrappedRes.coupon.code, "STUDY50");
    }

    mockEligibilityFixture = null;
    mockFakeActiveSubscription = true;
    mockEligibleRpcResult = {
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    };
    const eligRes = await getUserReferrerEligibility(STUDENT_ID);
    assert.equal(eligRes.schemaUnavailable, true);
    assert.equal(eligRes.eligibility.isEligible, false);
  } finally {
    mockCreateCouponWrapArray = false;
    mockFakeActiveSubscription = false;
    mockEligibilityFixture = null;
    mockEligibleRpcResult = { data: null, error: null };
  }
});

test("with-dev-env blocks Production URL, missing DEV secret key, publishable key misuse, and live Razorpay keys", async () => {
  const { validateDevEnvVars } = await import("../scripts/with-dev-env.mjs");
  const expectedDevUrl = "https://demo-dev-ref.supabase.co";
  const prodRef = "demo-prod-ref";

  const missingSecretErrors = validateDevEnvVars(
    {
      NEXT_PUBLIC_SUPABASE_URL: expectedDevUrl,
      SUPABASE_URL: expectedDevUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_dev_ok",
      SUPABASE_SECRET_KEY: "",
    },
    { expectedDevUrl, forbiddenProdRef: prodRef },
  );
  assert.equal(missingSecretErrors.length > 0, true);

  const prodErrors = validateDevEnvVars(
    {
      NEXT_PUBLIC_SUPABASE_URL: `https://${prodRef}.supabase.co`,
      SUPABASE_URL: `https://${prodRef}.supabase.co`,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_prod",
      SUPABASE_SECRET_KEY: "sb_secret_dummy",
    },
    { expectedDevUrl, forbiddenProdRef: prodRef },
  );
  assert.equal(
    prodErrors.some((msg: string) => msg.includes(prodRef)),
    true,
  );

  const liveRazorpayErrors = validateDevEnvVars(
    {
      NEXT_PUBLIC_SUPABASE_URL: expectedDevUrl,
      SUPABASE_URL: expectedDevUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_dev_ok",
      SUPABASE_SECRET_KEY: "sb_secret_dev_dummy",
      RAZORPAY_KEY_ID: "rzp_live_forbidden",
    },
    { expectedDevUrl, forbiddenProdRef: prodRef },
  );
  assert.equal(
    liveRazorpayErrors.some((msg: string) => msg.includes("rzp_test_")),
    true,
  );

  const validErrors = validateDevEnvVars(
    {
      NEXT_PUBLIC_SUPABASE_URL: expectedDevUrl,
      SUPABASE_URL: expectedDevUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_dev_ok",
      SUPABASE_SECRET_KEY: "sb_secret_dev_dummy",
      RAZORPAY_KEY_ID: "rzp_test_dev_ok",
    },
    { expectedDevUrl, forbiddenProdRef: prodRef },
  );
  assert.deepEqual(validErrors, []);
});

test("getUserReferrerEligibility explains exact mismatch between Premium ACTIVE badge and server referral eligibility", async () => {
  const { getUserReferrerEligibility } = await import("@/lib/referrals/service");
  const { getNavbarWalletSummary } = await import("@/lib/wallet/service");

  const activeEntitlement = {
    entitlement_type: "premium",
    status: "active",
    starts_at: "2026-01-01T00:00:00.000Z",
    expires_at: "2099-01-01T00:00:00.000Z",
  };
  const activePaidSub = {
    id: "sub_1",
    plan_id: PLAN_ID,
    status: "active",
    start_date: "2026-01-01T00:00:00.000Z",
    end_date: "2099-01-01T00:00:00.000Z",
  };

  try {
    // Case 1: Active Premium entitlement badge only (no paid plan subscription)
    mockEligibleRpcResult = { data: false, error: null };
    mockEligibilityFixture = {
      entitlements: [activeEntitlement],
      subscriptions: [],
      plans: [],
      paymentOrders: [],
    };
    const entOnly = await getUserReferrerEligibility(STUDENT_ID);
    assert.equal(entOnly.eligibility.hasActivePremium, true);
    assert.equal(entOnly.eligibility.isEligible, false);
    assert.match(entOnly.eligibility.reason ?? "", /entitlement grant/i);

    const navSummary = await getNavbarWalletSummary(STUDENT_ID);
    assert.equal(navSummary.hasActivePremium, true);
    assert.equal(navSummary.isEligible, false);
    assert.match(navSummary.eligibilityReason ?? "", /entitlement grant/i);

    // Case 2: Active paid Pro subscription without synced user_entitlements row
    mockEligibilityFixture = {
      entitlements: [],
      subscriptions: [activePaidSub],
      plans: [{ id: PLAN_ID, code: "pro", price: 379 }],
      paymentOrders: [{ id: "ord_1", subscription_id: "sub_1", plan_id: PLAN_ID, amount: 379, status: "paid", metadata: { purpose: "subscription" } }],
    };
    const subUnsynced = await getUserReferrerEligibility(STUDENT_ID);
    assert.equal(subUnsynced.eligibility.hasActivePremium, true);
    assert.equal(subUnsynced.eligibility.isEligible, false);
    assert.match(subUnsynced.eligibility.reason ?? "", /entitlement record is not yet synced/i);

    // Case 3: Active Pro subscription + entitlement RPC true, but only a tip payment (no paid subscription order)
    mockEligibleRpcResult = { data: true, error: null };
    mockEligibilityFixture = {
      entitlements: [activeEntitlement],
      subscriptions: [activePaidSub],
      plans: [{ id: PLAN_ID, code: "pro", price: 379 }],
      paymentOrders: [{ id: "ord_tip", subscription_id: "sub_1", plan_id: PLAN_ID, amount: 50, status: "paid", metadata: { purpose: "tip" } }],
    };
    const tipOnly = await getUserReferrerEligibility(STUDENT_ID);
    assert.equal(tipOnly.eligibility.hasActivePremium, true);
    assert.equal(tipOnly.eligibility.isEligible, false);
    assert.match(tipOnly.eligibility.reason ?? "", /no verified paid ₹349 subscription order/i);

    // Case 4: Full eligible ₹379 Pro subscriber (active pro subscription + entitlement + non-tip paid order + RPC true)
    mockEligibilityFixture = {
      entitlements: [activeEntitlement],
      subscriptions: [activePaidSub],
      plans: [{ id: PLAN_ID, code: "pro", price: 379 }],
      paymentOrders: [{ id: "ord_paid", subscription_id: "sub_1", plan_id: PLAN_ID, amount: 379, status: "paid", metadata: { purpose: "subscription" } }],
    };
    const eligible = await getUserReferrerEligibility(STUDENT_ID);
    assert.equal(eligible.eligibility.hasActivePremium, true);
    assert.equal(eligible.eligibility.isEligible, true);
    assert.equal(eligible.eligibility.reason, null);

    // Case 5: Active paid Plus (₹249) subscriber is denied even if legacy RPC returns true
    mockEligibilityFixture = {
      entitlements: [activeEntitlement],
      subscriptions: [activePaidSub],
      plans: [{ id: PLAN_ID, code: "plus", price: 249 }],
      paymentOrders: [{ id: "ord_plus", subscription_id: "sub_1", plan_id: PLAN_ID, amount: 249, status: "paid", metadata: { purpose: "subscription" } }],
    };
    const plusSub = await getUserReferrerEligibility(STUDENT_ID);
    assert.equal(plusSub.eligibility.hasActivePremium, true);
    assert.equal(plusSub.eligibility.isEligible, false);
    assert.match(plusSub.eligibility.reason ?? "", /₹349 Premium Plan/);
  } finally {
    mockEligibilityFixture = null;
    mockEligibleRpcResult = { data: null, error: null };
  }
});

test("getLocalSupabaseEnvInfo identifies localhost DEV vs Production without exposing non-local hostnames", async () => {
  const { getLocalSupabaseEnvInfo } = await import("@/lib/referrals/pricing");
  const mockEnv = {
    SUPABASE_DEV_PROJECT_REF: "demo-dev-ref",
    SUPABASE_EXPECTED_PROJECT_REF: "demo-prod-ref",
  };

  assert.deepEqual(
    getLocalSupabaseEnvInfo(
      "https://demo-dev-ref.supabase.co",
      "127.0.0.1",
      mockEnv,
    ),
    {
      isLocalHost: true,
      projectRef: "demo-dev-ref",
      target: "dev",
    },
  );

  assert.deepEqual(
    getLocalSupabaseEnvInfo(
      "https://demo-prod-ref.supabase.co",
      "localhost",
      mockEnv,
    ),
    {
      isLocalHost: true,
      projectRef: "demo-prod-ref",
      target: "production",
    },
  );

  assert.equal(
    getLocalSupabaseEnvInfo(
      "https://demo-prod-ref.supabase.co",
      "demo.example.app",
      mockEnv,
    ).isLocalHost,
    false,
  );
});

test("Super Admin reward hold policy route enforces RBAC/validation and Wallet snapshot distinguishes Pending/Available/Reversed/Admin Review", async () => {
  const rewardHoldRoute = await import("@/app/api/admin/referrals/reward-hold/route");
  const { getNavbarWalletSummary, getStudentWalletSnapshot } = await import(
    "@/lib/wallet/service"
  );

  // 1. Moderator & Admin rejected (403); only Super Admin permitted
  mockAdminRole = "moderator";
  mockAdminActorId = MODERATOR_ID;
  assert.equal(
    (
      await rewardHoldRoute.PATCH(
        new Request("http://localhost/api/admin/referrals/reward-hold", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rewardHoldDays: 7 }),
        }),
      )
    ).status,
    403,
  );

  mockAdminRole = "admin";
  mockAdminActorId = ADMIN_ID;
  assert.equal(
    (
      await rewardHoldRoute.PATCH(
        new Request("http://localhost/api/admin/referrals/reward-hold", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rewardHoldDays: 7 }),
        }),
      )
    ).status,
    403,
  );

  // 2. Super Admin validates bounds (NULL or 1..90) and persists updates cleanly
  mockAdminRole = "super_admin";
  mockAdminActorId = SUPER_ADMIN_ID;

  for (const invalidVal of [0, -5, 91, 7.5, "7"]) {
    const badRes = await rewardHoldRoute.PATCH(
      new Request("http://localhost/api/admin/referrals/reward-hold", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rewardHoldDays: invalidVal }),
      }),
    );
    assert.equal(badRes.status, 400);
  }

  const set14Res = await rewardHoldRoute.PATCH(
    new Request("http://localhost/api/admin/referrals/reward-hold", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rewardHoldDays: 14 }),
    }),
  );
  assert.equal(set14Res.status, 200);
  assert.deepEqual(await set14Res.json(), { rewardHoldDays: 14 });
  assert.equal(mockLastHoldDaysUpdated, 14);

  const setNullRes = await rewardHoldRoute.PATCH(
    new Request("http://localhost/api/admin/referrals/reward-hold", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rewardHoldDays: null }),
    }),
  );
  assert.equal(setNullRes.status, 200);
  assert.deepEqual(await setNullRes.json(), { rewardHoldDays: null });
  assert.equal(mockLastHoldDaysUpdated, null);

  // 3. Wallet snapshot tracks Pending vs Available separately & labels all 4 transaction states
  try {
    mockProfileUserId = STUDENT_ID;
    mockWalletFixture = {
      walletAccount: {
        available_balance_paise: 5000,
        pending_balance_paise: 6000,
        lifetime_earned_paise: 15000,
        lifetime_reversed_paise: 4000,
        withdrawn_total_paise: 0,
        clawback_deficit_paise: 1000,
        is_frozen: false,
        freeze_reason: null,
        updated_at: "2026-12-13T04:00:00.000Z",
      },
      attributions: [
        {
          id: "attr-pend",
          coupon_id: COUPON_ID,
          referred_user_id: OTHER_STUDENT_ID,
          plan_id: PLAN_ID,
          original_amount_paise: 37900,
          discount_paise: 4000,
          final_amount_paise: 33900,
          reward_paise: 6000,
          status: "applied",
          created_at: "2026-12-13T04:00:00.000Z",
          applied_at: "2026-12-13T04:01:00.000Z",
          reversed_at: null,
        },
        {
          id: "attr-rev",
          coupon_id: COUPON_ID,
          referred_user_id: OTHER_STUDENT_ID,
          plan_id: PLAN_ID,
          original_amount_paise: 37900,
          discount_paise: 5000,
          final_amount_paise: 32900,
          reward_paise: 5000,
          status: "admin_review",
          created_at: "2026-12-13T03:00:00.000Z",
          applied_at: "2026-12-13T03:01:00.000Z",
          reversed_at: null,
        },
      ],
      rewards: [
        {
          id: "rw-pend",
          attribution_id: "attr-pend",
          gross_reward_paise: 6000,
          clawback_offset_paise: 0,
          net_credited_paise: 0,
          status: "pending",
          available_after: null,
          available_at: null,
        },
        {
          id: "rw-admin",
          attribution_id: "attr-rev",
          gross_reward_paise: 5000,
          clawback_offset_paise: 0,
          net_credited_paise: 0,
          status: "admin_review",
          available_after: null,
          available_at: null,
        },
      ],
      transactions: [
        {
          id: "tx-pend",
          entry_type: "reward_credit",
          direction: "credit",
          amount_paise: 0,
          deficit_delta_paise: 0,
          pending_delta_paise: 6000,
          balance_after_paise: 5000,
          pending_balance_after_paise: 6000,
          deficit_after_paise: 1000,
          reference_type: "referral_reward",
          reference_id: "rw-pend",
          metadata: { state: "pending" },
          created_at: "2026-12-13T04:01:00.000Z",
        },
        {
          id: "tx-avail",
          entry_type: "reward_release",
          direction: "credit",
          amount_paise: 5000,
          deficit_delta_paise: 0,
          pending_delta_paise: -5000,
          balance_after_paise: 5000,
          pending_balance_after_paise: 0,
          deficit_after_paise: 0,
          reference_type: "referral_reward",
          reference_id: "rw-avail",
          metadata: { state: "available" },
          created_at: "2026-12-12T04:01:00.000Z",
        },
        {
          id: "tx-rev",
          entry_type: "reward_reversal",
          direction: "debit",
          amount_paise: 0,
          deficit_delta_paise: 4000,
          pending_delta_paise: 0,
          balance_after_paise: 0,
          pending_balance_after_paise: 0,
          deficit_after_paise: 4000,
          reference_type: "referral_reward",
          reference_id: "rw-rev-1",
          metadata: { reason: "refund.processed" },
          created_at: "2026-12-11T04:01:00.000Z",
        },
        {
          id: "tx-admin",
          entry_type: "reward_credit",
          direction: "credit",
          amount_paise: 0,
          deficit_delta_paise: 0,
          pending_delta_paise: 5000,
          balance_after_paise: 5000,
          pending_balance_after_paise: 11000,
          deficit_after_paise: 1000,
          reference_type: "referral_reward",
          reference_id: "rw-admin",
          metadata: { state: "pending" },
          created_at: "2026-12-10T04:01:00.000Z",
        },
      ],
    };

    const nav = await getNavbarWalletSummary(STUDENT_ID);
    assert.equal(nav.availableBalancePaise, 5000);
    assert.equal(nav.pendingBalancePaise, 6000);
    assert.equal(nav.clawbackDeficitPaise, 1000);

    const snap = await getStudentWalletSnapshot(STUDENT_ID);
    assert.equal(snap.wallet.availableBalancePaise, 5000);
    assert.equal(snap.wallet.pendingBalancePaise, 6000);
    assert.equal(snap.wallet.lifetimeReversedPaise, 4000);
    assert.equal(snap.wallet.clawbackDeficitPaise, 1000);
    assert.equal(snap.pendingReferrals.length, 1);
    assert.equal(snap.pendingReferrals[0]?.rewardStatus, "pending");
    assert.deepEqual(
      snap.transactions.map((t) => t.stateLabel),
      ["Reward Pending", "Reward Available", "Reward Reversed", "Admin Review"],
    );
    assert.equal(snap.transactions[0]?.pendingDeltaPaise, 6000);
    assert.equal(snap.transactions[3]?.isAdminReview, true);

    // Owner isolation: student snapshot only contains the logged-in owner's coupons
    assert.deepEqual(
      snap.coupons.map((c) => c.code),
      ["FRIEND50"],
    );
    const otherSnap = await getStudentWalletSnapshot(OTHER_STUDENT_ID);
    assert.deepEqual(
      otherSnap.coupons.map((c) => c.code),
      ["MISSINGUSR"],
    );
    const noCouponSnap = await getStudentWalletSnapshot(ADMIN_ID);
    assert.deepEqual(noCouponSnap.coupons, []);
  } finally {
    mockWalletFixture = null;
    mockLastHoldDaysUpdated = undefined;
  }
});

test("Phase 3-4 withdrawal reservation, cancellation, settlement accounting & RBAC enforce no double deduction and compliance locks", async () => {
  const accounting = await import("@/lib/wallet/accounting");
  const walletRoute = await import("@/app/api/wallet/route");
  const settleRoute = await import(
    "@/app/api/admin/referrals/withdrawals/[withdrawalId]/settle/route"
  );

  // 1. Exact accounting scenario from specification:
  // Initial available = ₹220 (22000), request ₹120 (12000) -> remaining ₹100 (10000), reserved ₹120.
  const baseWallet = {
    availableBalancePaise: 22000,
    reservedBalancePaise: 0,
    pendingBalancePaise: 0,
    withdrawnTotalPaise: 0,
    clawbackDeficitPaise: 0,
    isFrozen: false,
  };
  const unlockedPolicy = {
    minWithdrawalPaise: 5000,
    withdrawalsEnabled: true,
    kycHoldActive: false,
    kycHoldReason: "",
  };
  const lockedPolicy = {
    minWithdrawalPaise: 5000,
    withdrawalsEnabled: false,
    kycHoldActive: true,
    kycHoldReason: "KYC hold active",
  };

  // Preview works in compliance hold mode without mutating state
  const preview = accounting.calculateWithdrawalPreview({
    wallet: baseWallet,
    policy: lockedPolicy,
    requestedAmountPaise: 12000,
  });
  assert.equal(preview.ok, true);
  if (preview.ok) {
    assert.equal(preview.remainingWithdrawablePaise, 10000);
    assert.equal(preview.reservedAfterRequestPaise, 12000);
    assert.equal(preview.afterSettlementAvailablePaise, 10000);
    assert.equal(preview.afterSettlementWithdrawnPaise, 12000);
    assert.equal(preview.submissionBlockedByCompliance, true);
  }

  // Reserve ₹120 -> ₹100 available, ₹120 reserved, withdrawal_hold debit
  const reserved = accounting.reserveWithdrawalAccounting({
    wallet: baseWallet,
    policy: unlockedPolicy,
    requestId: WITHDRAWAL_ID,
    userId: STUDENT_ID,
    requestedAmountPaise: 12000,
  });
  assert.equal(reserved.ok, true);
  if (!reserved.ok) return;
  assert.equal(reserved.wallet.availableBalancePaise, 10000);
  assert.equal(reserved.wallet.reservedBalancePaise, 12000);
  assert.equal(reserved.ledger.entryType, "withdrawal_hold");
  assert.equal(reserved.ledger.direction, "debit");
  assert.equal(reserved.ledger.amountPaise, 12000);

  // Duplicate ₹120 request fails cleanly because only ₹100 remains
  const duplicateAttempt = accounting.reserveWithdrawalAccounting({
    wallet: reserved.wallet,
    policy: unlockedPolicy,
    requestId: "99999999-9999-4999-8999-999999999998",
    userId: STUDENT_ID,
    requestedAmountPaise: 12000,
  });
  assert.equal(duplicateAttempt.ok, false);
  if (!duplicateAttempt.ok) assert.equal(duplicateAttempt.status, 400);

  // Cancellation releases ₹120 back to ₹220 available
  const cancelled = accounting.cancelWithdrawalAccounting({
    wallet: reserved.wallet,
    request: reserved.request,
    actingUserId: STUDENT_ID,
  });
  assert.equal(cancelled.ok, true);
  if (!cancelled.ok) return;
  assert.equal(cancelled.wallet.availableBalancePaise, 22000);
  assert.equal(cancelled.wallet.reservedBalancePaise, 0);
  assert.equal(cancelled.request.status, "cancelled");
  assert.equal(cancelled.ledger?.entryType, "withdrawal_release");

  // Re-reserve ₹120 -> settle with verified payment reference -> ₹100 available, ₹0 reserved, ₹120 withdrawn
  const reservedAgain = accounting.reserveWithdrawalAccounting({
    wallet: cancelled.wallet,
    policy: unlockedPolicy,
    requestId: WITHDRAWAL_ID,
    userId: STUDENT_ID,
    requestedAmountPaise: 12000,
  });
  assert.equal(reservedAgain.ok, true);
  if (!reservedAgain.ok) return;

  const settled = accounting.settleWithdrawalAccounting({
    wallet: reservedAgain.wallet,
    policy: unlockedPolicy,
    request: reservedAgain.request,
    paymentReference: "NEFT-HDFC-20261215-01",
    permissions: { canManagePayments: true, canManageReferrals: true },
  });
  assert.equal(settled.ok, true);
  if (!settled.ok) return;
  assert.equal(settled.request.status, "paid");
  assert.equal(settled.request.paymentReference, "NEFT-HDFC-20261215-01");
  assert.equal(settled.wallet.availableBalancePaise, 10000);
  assert.equal(settled.wallet.reservedBalancePaise, 0);
  assert.equal(settled.wallet.withdrawnTotalPaise, 12000);

  // Double settlement & post-settlement cancellation rejected
  const doubleSettle = accounting.settleWithdrawalAccounting({
    wallet: settled.wallet,
    policy: unlockedPolicy,
    request: settled.request,
    paymentReference: "NEFT-SECOND-999999",
    permissions: { canManagePayments: true, canManageReferrals: true },
  });
  assert.equal(doubleSettle.ok, false);
  if (!doubleSettle.ok) assert.equal(doubleSettle.status, 409);

  const cancelAfterPaid = accounting.cancelWithdrawalAccounting({
    wallet: settled.wallet,
    request: settled.request,
    actingUserId: STUDENT_ID,
  });
  assert.equal(cancelAfterPaid.ok, false);

  // Over-balance (₹300 > ₹220 avail) rejected, and frozen wallet settlement rejected (403)
  const overBalance = accounting.calculateWithdrawalPreview({
    wallet: baseWallet,
    policy: unlockedPolicy,
    requestedAmountPaise: 30000,
  });
  assert.equal(overBalance.ok, false);

  const frozenSettle = accounting.settleWithdrawalAccounting({
    wallet: { ...reservedAgain.wallet, isFrozen: true },
    policy: unlockedPolicy,
    request: reservedAgain.request,
    paymentReference: "NEFT-FROZEN-20261215",
    permissions: { canManagePayments: true, canManageReferrals: true },
  });
  assert.equal(frozenSettle.ok, false);
  if (!frozenSettle.ok) assert.equal(frozenSettle.status, 403);

  const { mapReferralRpcError } = await import("@/lib/referrals/service");
  const dupRefErr = mapReferralRpcError({
    code: "23505",
    message: 'duplicate key value violates unique constraint "withdrawal_requests_payment_ref_uidx"',
  });
  assert.equal(dupRefErr.status, 409);
  assert.match(dupRefErr.error, /payment reference/i);

  // 2. API Route Compliance Lock, Key Allowlist, RBAC & Notification verification
  try {
    mockProfileUserId = STUDENT_ID;
    mockAdminRole = "super_admin";
    mockAdminActorId = SUPER_ADMIN_ID;
    mockComplianceUnlocked = false;
    mockDenyPaymentsManage = false;

    // Student cannot send UPI/bank fields in withdrawal request
    const rejectPiiField = await walletRoute.POST(
      new Request("http://localhost/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepare_withdrawal",
          amountPaise: 12000,
          upiId: "student@upi",
        }),
      }),
    );
    assert.equal(rejectPiiField.status, 400);

    // Compliance hold blocks both student withdrawal creation & cancel
    const lockedCreate = await walletRoute.POST(
      new Request("http://localhost/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "prepare_withdrawal", amountPaise: 12000 }),
      }),
    );
    assert.equal(lockedCreate.status, 403);

    const lockedCancel = await walletRoute.POST(
      new Request("http://localhost/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "cancel_withdrawal",
          withdrawalId: WITHDRAWAL_ID,
        }),
      }),
    );
    assert.equal(lockedCancel.status, 403);

    // Compliance hold blocks admin Mark as Paid & Settle
    const lockedSettle = await settleRoute.POST(
      new Request(`http://localhost/api/admin/referrals/withdrawals/${WITHDRAWAL_ID}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentReference: "UTR-COMPLIANCE-LOCKED" }),
      }),
      { params: Promise.resolve({ withdrawalId: WITHDRAWAL_ID }) },
    );
    assert.equal(lockedSettle.status, 403);

    // When unlocked (local/mock testing only), RBAC strictly checked + notification emitted
    mockComplianceUnlocked = true;
    mockAdminRole = "moderator";
    const modSettle = await settleRoute.POST(
      new Request(`http://localhost/api/admin/referrals/withdrawals/${WITHDRAWAL_ID}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentReference: "UTR-MOD-123456" }),
      }),
      { params: Promise.resolve({ withdrawalId: WITHDRAWAL_ID }) },
    );
    assert.equal(modSettle.status, 403);

    mockAdminRole = "admin";
    mockDenyPaymentsManage = true;
    const noPayPermSettle = await settleRoute.POST(
      new Request(`http://localhost/api/admin/referrals/withdrawals/${WITHDRAWAL_ID}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentReference: "UTR-NOPERM-123456" }),
      }),
      { params: Promise.resolve({ withdrawalId: WITHDRAWAL_ID }) },
    );
    assert.equal(noPayPermSettle.status, 403);

    mockDenyPaymentsManage = false;
    mockAdminRole = "super_admin";
    const pricingMod = await import("@/lib/referrals/pricing");
    assert.equal(pricingMod.DEFAULT_REFERRAL_SETTINGS.minWithdrawalPaise, 5000);
  const { mapReferralSettingsRow } = await import("@/lib/referrals/service");
  const mappedLegacy = mapReferralSettingsRow({
    withdrawals_enabled: false,
    kyc_hold_active: true,
    kyc_hold_reason:
      "Withdrawals are temporarily on hold pending KYC and regulatory payout compliance activation. Eligible wallet rewards remain safely recorded.",
    min_withdrawal_paise: 5000,
  });
  assert.equal(mappedLegacy.withdrawalsEnabled, false);
  assert.equal(mappedLegacy.kycHoldActive, true);
  assert.doesNotMatch(mappedLegacy.kycHoldReason, /\bKYC\b/i);

    // Below ₹50 minimum rejected in preview + API (when unlocked)
    const subMinPreview = accounting.calculateWithdrawalPreview({
      wallet: {
        availableBalancePaise: 22000,
        reservedBalancePaise: 0,
        pendingBalancePaise: 0,
        withdrawnTotalPaise: 0,
        clawbackDeficitPaise: 0,
        isFrozen: false,
      },
      policy: unlockedPolicy,
      requestedAmountPaise: 4900,
    });
    assert.equal(subMinPreview.ok, false);
    if (!subMinPreview.ok) {
      assert.equal(subMinPreview.error, "Minimum withdrawal amount is ₹50.");
    }

    const exactMinPreview = accounting.calculateWithdrawalPreview({
      wallet: {
        availableBalancePaise: 22000,
        reservedBalancePaise: 0,
        pendingBalancePaise: 0,
        withdrawnTotalPaise: 0,
        clawbackDeficitPaise: 0,
        isFrozen: false,
      },
      policy: unlockedPolicy,
      requestedAmountPaise: 5000,
    });
    assert.equal(exactMinPreview.ok, true);

    const subMinApi = await walletRoute.POST(
      new Request("http://localhost/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request_withdrawal", amountPaise: 4900 }),
      }),
    );
    assert.equal(subMinApi.status, 400);

    // Request, cancel & admin review emit withdrawal lifecycle notifications
    const beforeLifecycleCount = storedNotifications.length;
    const reqCreate = await walletRoute.POST(
      new Request("http://localhost/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request_withdrawal", amountPaise: 5000 }),
      }),
    );
    assert.equal(reqCreate.status, 201);
    const reqCancel = await walletRoute.POST(
      new Request("http://localhost/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "cancel_withdrawal",
          withdrawalId: WITHDRAWAL_ID,
        }),
      }),
    );
    assert.equal(reqCancel.status, 200);
    const adminReviewMod = await import(
      "@/app/api/admin/referrals/withdrawals/[withdrawalId]/route"
    );
    const reqReject = await adminReviewMod.PATCH(
      new Request(`http://localhost/api/admin/referrals/withdrawals/${WITHDRAWAL_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "rejected", reviewNote: "Test reject" }),
      }),
      { params: Promise.resolve({ withdrawalId: WITHDRAWAL_ID }) },
    );
    assert.equal(reqReject.status, 200);
    const emittedTypes = new Set(
      storedNotifications.slice(beforeLifecycleCount).map((n) => n.notification_type),
    );
    assert.ok(emittedTypes.has("referral_withdrawal_requested"));
    assert.ok(emittedTypes.has("referral_withdrawal_cancelled"));
    assert.ok(emittedTypes.has("referral_withdrawal_reviewed"));

    const beforeCount = storedNotifications.length;
    const okSettle = await settleRoute.POST(
      new Request(`http://localhost/api/admin/referrals/withdrawals/${WITHDRAWAL_ID}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentReference: "UTR-SETTLE-20261215" }),
      }),
      { params: Promise.resolve({ withdrawalId: WITHDRAWAL_ID }) },
    );
    assert.equal(okSettle.status, 200);
    assert.ok(
      storedNotifications
        .slice(beforeCount)
        .some(
          (n) =>
            n.recipient_user_id === STUDENT_ID &&
            n.notification_type === "referral_withdrawal_paid",
        ),
    );
  } finally {
    mockComplianceUnlocked = false;
    mockDenyPaymentsManage = false;
    mockAdminRole = "super_admin";
    mockAdminActorId = SUPER_ADMIN_ID;
    mockProfileUserId = STUDENT_ID;
  }
});

test("Unlimited repeat coupon policy defaults, repeat checkout validation, renewal UI, and admin/student repeat-purchase visibility", async () => {
  const pricing = await import("@/lib/referrals/pricing");
  assert.equal(pricing.DEFAULT_REFERRAL_SETTINGS.firstPaidPurchaseOnly, false);

  const validateRoute = await import("@/app/api/referrals/validate/route");
  for (let purchaseNum = 1; purchaseNum <= 3; purchaseNum += 1) {
    const res = await validateRoute.POST(
      new Request("http://localhost/api/referrals/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planCode: "plus", couponCode: "FRIEND50" }),
      }),
    );
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      valid: boolean;
      discountPaise?: number;
      finalAmountPaise?: number;
    };
    assert.equal(json.valid, true);
    assert.equal(json.discountPaise, 5000);
    assert.equal(json.finalAmountPaise, 32900);
  }

  const selfRes = await validateRoute.POST(
    new Request("http://localhost/api/referrals/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planCode: "plus", couponCode: "SELF" }),
    }),
  );
  const selfJson = (await selfRes.json()) as { valid: boolean; reason?: string };
  assert.equal(selfJson.valid, false);
  assert.equal(selfJson.reason, "You cannot apply your own referral coupon.");

  const subscriptionPage = readRepoFile("app/subscription/page.tsx");
  const checkoutClient = readRepoFile("components/subscription/SubscriptionCheckoutClient.tsx");
  const walletDash = readRepoFile("components/wallet/WalletDashboardClient.tsx");
  const adminReferrals = readRepoFile("components/admin/AdminReferralsClient.tsx");
  const migrationSql = readRepoFile(
    "supabase/migrations/20261215160000_unlimited_repeat_referral_coupons.sql",
  );
  const prodMigrationSql = readRepoFile(
    "supabase/migrations/20261215193432_enable_unlimited_repeat_referral_coupons.sql",
  );

  assert.match(subscriptionPage, /isRenewal/);
  assert.match(subscriptionPage, /Renew \$\{plan\.name\}/);
  assert.match(checkoutClient, /isRenewalPurchase/);
  assert.match(checkoutClient, /Renewal Benefit/);
  assert.doesNotMatch(checkoutClient, /first-ever paid Premium subscription/);
  assert.match(walletDash, /Purchase #\$\{purchaseOrderSequence\.index\}/);
  assert.match(adminReferrals, /Repeat purchases:/);
  assert.match(adminReferrals, /Unlimited repeat coupon usage enabled/);
  assert.match(
    migrationSql,
    /drop index if exists public\.referral_attributions_one_applied_buyer_uidx;/,
  );
  assert.match(migrationSql, /activate_subscription_with_plan_duration/);
  assert.match(
    prodMigrationSql,
    /drop index if exists public\.referral_attributions_one_applied_buyer_uidx;/,
  );
  assert.match(prodMigrationSql, /alter column first_paid_purchase_only set default false;/);
  assert.match(prodMigrationSql, /first_paid_purchase_only = false/);
  assert.doesNotMatch(
    prodMigrationSql,
    /Referral coupons apply only to your first paid subscription purchase/,
  );
});

test("Homepage navbar wallet widget stays synchronized with authoritative wallet snapshot across ₹150, pending, ₹0, user switch, and API errors", async () => {
  const walletRoute = await import("@/app/api/wallet/route");
  const { getNavbarWalletSummary, getStudentWalletSnapshot } = await import(
    "@/lib/wallet/service"
  );

  try {
    // 1 & 2. Available ₹150 (15000 paise) + Pending ₹50 (5000 paise) -> Total Earnings ₹200 (20000 paise)
    mockProfileUserId = STUDENT_ID;
    mockWalletFixture = {
      walletAccount: {
        user_id: STUDENT_ID,
        available_balance_paise: 15000,
        reserved_balance_paise: 0,
        pending_balance_paise: 5000,
        lifetime_earned_paise: 20000,
        lifetime_reversed_paise: 0,
        withdrawn_total_paise: 0,
        clawback_deficit_paise: 0,
        is_frozen: false,
      },
      attributions: [],
      rewards: [],
      transactions: [],
    };

    const [summaryRes, dashRes, navDirect, snapDirect] = await Promise.all([
      walletRoute.GET(new Request("http://localhost/api/wallet?view=summary")),
      walletRoute.GET(new Request("http://localhost/api/wallet")),
      getNavbarWalletSummary(STUDENT_ID),
      getStudentWalletSnapshot(STUDENT_ID),
    ]);
    assert.equal(summaryRes.status, 200);
    assert.equal(dashRes.status, 200);

    const summaryJson = (await summaryRes.json()) as {
      walletSummary: {
        availableBalancePaise: number;
        pendingBalancePaise: number;
        totalEarningsPaise: number;
      };
    };
    const dashJson = (await dashRes.json()) as {
      snapshot: {
        wallet: {
          availableBalancePaise: number;
          pendingBalancePaise: number;
          lifetimeEarnedPaise: number;
        };
      };
    };

    assert.equal(summaryJson.walletSummary.availableBalancePaise, 15000);
    assert.equal(summaryJson.walletSummary.pendingBalancePaise, 5000);
    assert.equal(summaryJson.walletSummary.totalEarningsPaise, 20000);

    assert.equal(
      summaryJson.walletSummary.availableBalancePaise,
      dashJson.snapshot.wallet.availableBalancePaise,
    );
    assert.equal(
      summaryJson.walletSummary.pendingBalancePaise,
      dashJson.snapshot.wallet.pendingBalancePaise,
    );
    assert.equal(
      summaryJson.walletSummary.totalEarningsPaise,
      dashJson.snapshot.wallet.lifetimeEarnedPaise,
    );
    assert.equal(navDirect.availableBalancePaise, snapDirect.wallet.availableBalancePaise);

    // 3. Available balance ₹0 -> returns 0 identically
    mockWalletFixture.walletAccount = {
      user_id: STUDENT_ID,
      available_balance_paise: 0,
      reserved_balance_paise: 0,
      pending_balance_paise: 0,
      lifetime_earned_paise: 0,
      lifetime_reversed_paise: 0,
      withdrawn_total_paise: 0,
      clawback_deficit_paise: 0,
      is_frozen: false,
    };
    const zeroSummary = (await (
      await walletRoute.GET(new Request("http://localhost/api/wallet?view=summary"))
    ).json()) as { walletSummary: { availableBalancePaise: number; pendingBalancePaise: number; totalEarningsPaise: number } };
    assert.equal(zeroSummary.walletSummary.availableBalancePaise, 0);
    assert.equal(zeroSummary.walletSummary.pendingBalancePaise, 0);
    assert.equal(zeroSummary.walletSummary.totalEarningsPaise, 0);

    // 7. Non-schema wallet_accounts DB error -> HTTP 503 error instead of fake ₹0
    mockWalletFixture = {
      walletAccount: null,
      walletError: { code: "57014", message: "statement timeout" },
      attributions: [],
      rewards: [],
      transactions: [],
    };
    const errSummaryRes = await walletRoute.GET(
      new Request("http://localhost/api/wallet?view=summary"),
    );
    const errDashRes = await walletRoute.GET(
      new Request("http://localhost/api/wallet"),
    );
    assert.equal(errSummaryRes.status, 503);
    assert.equal(errDashRes.status, 503);
  } finally {
    mockWalletFixture = null;
    mockProfileUserId = STUDENT_ID;
  }

  // UI sync, user switch isolation, and explicit error-state contracts
  const siteNav = readRepoFile("components/SiteNavigation.tsx");
  const walletNav = readRepoFile("components/wallet/WalletNavbarControl.tsx");
  const walletDash = readRepoFile("components/wallet/WalletDashboardClient.tsx");

  assert.match(siteNav, /<WalletNavbarControl\s+key=\{user\?\.id \?\? "guest"\}\s+userId=\{user\?\.id \?\? null\}/);
  assert.match(walletNav, /summaryState && summaryState\.ownerUserId === userId/);
  assert.match(walletNav, /usePathname\(\)/);
  assert.match(walletNav, /window\.addEventListener\("focus"/);
  assert.match(walletNav, /Unable to load wallet balance/);
  assert.match(walletNav, /Retry/);
  assert.doesNotMatch(walletNav, /summary\?\.availableBalancePaise \?\? 0/);
  assert.match(walletDash, /toNavbarWalletSummary\(nextSnapshot\)/);
});

test("Three direct-available referral purchases reflect ₹150 Available, ₹150 Total Earnings, ₹0 Pending, and deficit-offset credits stay Available", async () => {
  const walletRoute = await import("@/app/api/wallet/route");
  const { getStudentWalletSnapshot } = await import("@/lib/wallet/service");

  try {
    mockProfileUserId = STUDENT_ID;
    mockWalletFixture = {
      walletAccount: {
        user_id: STUDENT_ID,
        available_balance_paise: 15000,
        reserved_balance_paise: 0,
        pending_balance_paise: 0,
        lifetime_earned_paise: 15000,
        lifetime_reversed_paise: 0,
        withdrawn_total_paise: 0,
        clawback_deficit_paise: 0,
        is_frozen: false,
      },
      attributions: [],
      rewards: [
        { id: "rw-dir-1", attribution_id: "attr-1", gross_reward_paise: 5000, clawback_offset_paise: 0, net_credited_paise: 5000, status: "credited", available_after: "2026-12-16T07:00:00Z", available_at: "2026-12-16T07:00:00Z" },
        { id: "rw-dir-2", attribution_id: "attr-2", gross_reward_paise: 5000, clawback_offset_paise: 0, net_credited_paise: 5000, status: "credited", available_after: "2026-12-16T07:05:00Z", available_at: "2026-12-16T07:05:00Z" },
        { id: "rw-dir-3", attribution_id: "attr-3", gross_reward_paise: 5000, clawback_offset_paise: 0, net_credited_paise: 5000, status: "credited", available_after: "2026-12-16T07:10:00Z", available_at: "2026-12-16T07:10:00Z" },
      ],
      transactions: [
        { id: "tx-dir-1", entry_type: "reward_credit", direction: "credit", amount_paise: 5000, deficit_delta_paise: 0, pending_delta_paise: 0, reserved_delta_paise: 0, balance_after_paise: 5000, pending_balance_after_paise: 0, reserved_balance_after_paise: 0, deficit_after_paise: 0, reference_type: "referral_reward", reference_id: "rw-dir-1", metadata: { state: "available" }, created_at: "2026-12-16T07:00:00Z" },
        { id: "tx-dir-2", entry_type: "reward_credit", direction: "credit", amount_paise: 5000, deficit_delta_paise: 0, pending_delta_paise: 0, reserved_delta_paise: 0, balance_after_paise: 10000, pending_balance_after_paise: 0, reserved_balance_after_paise: 0, deficit_after_paise: 0, reference_type: "referral_reward", reference_id: "rw-dir-2", metadata: { state: "available" }, created_at: "2026-12-16T07:05:00Z" },
        { id: "tx-dir-3", entry_type: "reward_credit", direction: "credit", amount_paise: 5000, deficit_delta_paise: 0, pending_delta_paise: 0, reserved_delta_paise: 0, balance_after_paise: 15000, pending_balance_after_paise: 0, reserved_balance_after_paise: 0, deficit_after_paise: 0, reference_type: "referral_reward", reference_id: "rw-dir-3", metadata: { state: "available" }, created_at: "2026-12-16T07:10:00Z" },
        { id: "tx-offset-4", entry_type: "reward_credit", direction: "credit", amount_paise: 0, deficit_delta_paise: -5000, pending_delta_paise: 0, reserved_delta_paise: 0, balance_after_paise: 15000, pending_balance_after_paise: 0, reserved_balance_after_paise: 0, deficit_after_paise: 0, reference_type: "referral_reward", reference_id: "rw-offset-4", metadata: { state: "available" }, created_at: "2026-12-16T07:12:00Z" },
      ],
    };

    const summaryRes = await walletRoute.GET(new Request("http://localhost/api/wallet?view=summary"));
    assert.equal(summaryRes.status, 200);
    const summaryJson = (await summaryRes.json()) as {
      walletSummary: { availableBalancePaise: number; pendingBalancePaise: number; totalEarningsPaise: number };
    };
    assert.equal(summaryJson.walletSummary.availableBalancePaise, 15000);
    assert.equal(summaryJson.walletSummary.pendingBalancePaise, 0);
    assert.equal(summaryJson.walletSummary.totalEarningsPaise, 15000);

    const snap = await getStudentWalletSnapshot(STUDENT_ID);
    assert.equal(snap.wallet.availableBalancePaise, 15000);
    assert.equal(snap.wallet.pendingBalancePaise, 0);
    assert.equal(snap.wallet.lifetimeEarnedPaise, 15000);
    assert.deepEqual(
      snap.transactions.map((t) => t.stateLabel),
      ["Reward Available", "Reward Available", "Reward Available", "Reward Available"],
    );
  } finally {
    mockWalletFixture = null;
    mockProfileUserId = STUDENT_ID;
  }
});

test("Server coupon creation and management APIs strictly enforce ₹379 Pro paid eligibility and preserve history on expiry", async () => {
  const couponsRoute = await import("@/app/api/referrals/coupons/route");
  const couponByIdRoute = await import("@/app/api/referrals/coupons/[couponId]/route");
  const walletRoute = await import("@/app/api/wallet/route");

  const activeEntitlement = {
    entitlement_type: "premium",
    status: "active",
    starts_at: "2026-01-01T00:00:00.000Z",
    expires_at: "2099-01-01T00:00:00.000Z",
  };
  const activeProSub = {
    id: "sub_pro_enforce",
    plan_id: PLAN_ID,
    status: "active",
    start_date: "2026-01-01T00:00:00.000Z",
    end_date: "2099-01-01T00:00:00.000Z",
  };

  try {
    // 1. Logged-out visitor cannot create or manage coupons
    mockProfileUserId = null;
    const anonCreate = await couponsRoute.POST(
      new Request("http://localhost/api/referrals/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "ANON50", discountPaise: 5000, rewardPaise: 5000 }),
      }),
    );
    assert.equal(anonCreate.status, 401);

    mockProfileUserId = STUDENT_ID;

    // 2. Free plan student cannot create or update coupons even with manipulated extra fields
    mockEligibleRpcResult = { data: false, error: null };
    mockEligibilityFixture = {
      entitlements: [],
      subscriptions: [],
      plans: [],
      paymentOrders: [],
    };
    const freeCreate = await couponsRoute.POST(
      new Request("http://localhost/api/referrals/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "FREE50", discountPaise: 5000, rewardPaise: 5000 }),
      }),
    );
    assert.equal(freeCreate.status, 403);

    const freeSpoofBody = await couponsRoute.POST(
      new Request("http://localhost/api/referrals/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: "FREE50",
          discountPaise: 5000,
          rewardPaise: 5000,
          planCode: "pro",
          price: 379,
        }),
      }),
    );
    assert.equal(freeSpoofBody.status, 400);

    // 3. Starter (₹139) / Plus (₹249) subscribers are denied HTTP 403 even if DB RPC returned true
    mockEligibleRpcResult = { data: true, error: null };
    mockEligibilityFixture = {
      entitlements: [activeEntitlement],
      subscriptions: [{ ...activeProSub, id: "sub_starter_1" }],
      plans: [{ id: PLAN_ID, code: "starter", price: 139 }],
      paymentOrders: [
        {
          id: "ord_st_1",
          subscription_id: "sub_starter_1",
          plan_id: PLAN_ID,
          amount: 139,
          status: "paid",
          metadata: { purpose: "subscription" },
        },
      ],
    };
    const starterCreate = await couponsRoute.POST(
      new Request("http://localhost/api/referrals/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "START50", discountPaise: 5000, rewardPaise: 5000 }),
      }),
    );
    assert.equal(starterCreate.status, 403);

    // 4. Unpaid ₹379 order does not grant coupon creation/management access
    mockEligibilityFixture = {
      entitlements: [activeEntitlement],
      subscriptions: [activeProSub],
      plans: [{ id: PLAN_ID, code: "pro", price: 379 }],
      paymentOrders: [
        {
          id: "ord_unpaid_pro",
          subscription_id: "sub_pro_enforce",
          plan_id: PLAN_ID,
          amount: 379,
          status: "pending",
          metadata: { purpose: "subscription" },
        },
      ],
    };
    const unpaidCreate = await couponsRoute.POST(
      new Request("http://localhost/api/referrals/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "UNPAID50", discountPaise: 5000, rewardPaise: 5000 }),
      }),
    );
    assert.equal(unpaidCreate.status, 403);

    // 5. Expired ₹379 Pro subscription cannot create or pause/manage coupons, while wallet & existing coupon history remain intact
    mockEligibilityFixture = {
      entitlements: [
        {
          entitlement_type: "premium",
          status: "active",
          starts_at: "2024-01-01T00:00:00.000Z",
          expires_at: "2025-01-01T00:00:00.000Z",
        },
      ],
      subscriptions: [
        {
          ...activeProSub,
          end_date: "2025-01-01T00:00:00.000Z",
        },
      ],
      plans: [{ id: PLAN_ID, code: "pro", price: 379 }],
      paymentOrders: [
        {
          id: "ord_exp_pro",
          subscription_id: "sub_pro_enforce",
          plan_id: PLAN_ID,
          amount: 379,
          status: "paid",
          metadata: { purpose: "subscription" },
        },
      ],
    };
    const expiredPatch = await couponByIdRoute.PATCH(
      new Request(`http://localhost/api/referrals/coupons/${COUPON_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ couponId: COUPON_ID }) },
    );
    assert.equal(expiredPatch.status, 403);

    mockWalletFixture = {
      walletAccount: {
        user_id: STUDENT_ID,
        available_balance_paise: 15000,
        reserved_balance_paise: 0,
        pending_balance_paise: 0,
        lifetime_earned_paise: 15000,
        lifetime_reversed_paise: 0,
        withdrawn_total_paise: 0,
        clawback_deficit_paise: 0,
        is_frozen: false,
      },
      attributions: [],
      rewards: [],
      transactions: [],
    };
    const walletHistoryRes = await walletRoute.GET(new Request("http://localhost/api/wallet"));
    assert.equal(walletHistoryRes.status, 200);
    const walletJson = (await walletHistoryRes.json()) as {
      snapshot: {
        eligibility: { isEligible: boolean };
        wallet: { availableBalancePaise: number; lifetimeEarnedPaise: number };
        coupons: Array<{ code: string }>;
      };
    };
    assert.equal(walletJson.snapshot.eligibility.isEligible, false);
    assert.equal(walletJson.snapshot.wallet.availableBalancePaise, 15000);
    assert.equal(walletJson.snapshot.wallet.lifetimeEarnedPaise, 15000);
    assert.equal(walletJson.snapshot.coupons.length, 1);

    // 6. Active paid ₹379 Pro subscriber CAN create and manage coupons
    mockEligibilityFixture = {
      entitlements: [activeEntitlement],
      subscriptions: [activeProSub],
      plans: [{ id: PLAN_ID, code: "pro", price: 379 }],
      paymentOrders: [
        {
          id: "ord_valid_pro",
          subscription_id: "sub_pro_enforce",
          plan_id: PLAN_ID,
          amount: 379,
          status: "paid",
          metadata: { purpose: "subscription" },
        },
      ],
    };
    const proPatch = await couponByIdRoute.PATCH(
      new Request(`http://localhost/api/referrals/coupons/${COUPON_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ couponId: COUPON_ID }) },
    );
    assert.equal(proPatch.status, 200);
  } finally {
    mockWalletFixture = null;
    mockEligibilityFixture = null;
    mockEligibleRpcResult = { data: null, error: null };
    mockProfileUserId = STUDENT_ID;
  }
});
