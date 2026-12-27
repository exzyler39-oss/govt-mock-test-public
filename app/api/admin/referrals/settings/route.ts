import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { updateAdminReferralSettings } from "@/lib/referrals/admin-service";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

const ALLOWED_SETTINGS_KEYS = [
  "referralsEnabled",
  "rewardPoolPaise",
  "maxDiscountPaise",
  "maxRewardPaise",
  "minPayableAmountPaise",
  "maxActiveCouponsPerUser",
  "firstPaidPurchaseOnly",
  "excludeUpgrades",
  "minWithdrawalPaise",
  "kycHoldReason",
  "withdrawalsEnabled",
  "kycHoldActive",
];

export async function PATCH(request: Request) {
  // Global referral policy & payout compliance controls are restricted to Super Admin only.
  const auth = await requireAdminPermission("settings.manage");
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: responseHeaders },
    );
  }

  const body = await readJsonRecord(request);
  if (!body || !hasOnlyKeys(body, ALLOWED_SETTINGS_KEYS)) {
    return NextResponse.json(
      { error: "Invalid referral settings payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  if (body.withdrawalsEnabled === true || body.kycHoldActive === false) {
    return NextResponse.json(
      {
        error:
          "Live withdrawals and payout compliance hold release cannot be enabled until payout compliance sign-off is completed.",
      },
      { status: 403, headers: responseHeaders },
    );
  }

  const intFields = [
    "rewardPoolPaise",
    "maxDiscountPaise",
    "maxRewardPaise",
    "minPayableAmountPaise",
    "maxActiveCouponsPerUser",
    "minWithdrawalPaise",
  ] as const;

  for (const field of intFields) {
    const val = body[field];
    if (
      val !== undefined &&
      (typeof val !== "number" ||
        !Number.isInteger(val) ||
        val < 0 ||
        val > 100_000_000)
    ) {
      return NextResponse.json(
        { error: `Invalid numeric value for ${field}.` },
        { status: 400, headers: responseHeaders },
      );
    }
  }

  if (
    typeof body.minPayableAmountPaise === "number" &&
    body.minPayableAmountPaise < 100
  ) {
    return NextResponse.json(
      { error: "Minimum payable amount must be at least ₹1 (100 paise)." },
      { status: 400, headers: responseHeaders },
    );
  }
  if (
    typeof body.maxActiveCouponsPerUser === "number" &&
    (body.maxActiveCouponsPerUser < 1 || body.maxActiveCouponsPerUser > 50)
  ) {
    return NextResponse.json(
      { error: "Max active coupons per user must be between 1 and 50." },
      { status: 400, headers: responseHeaders },
    );
  }
  if (
    typeof body.minWithdrawalPaise === "number" &&
    body.minWithdrawalPaise < 100
  ) {
    return NextResponse.json(
      { error: "Minimum withdrawal threshold must be at least ₹1 (100 paise)." },
      { status: 400, headers: responseHeaders },
    );
  }
  if (
    typeof body.rewardPoolPaise === "number" &&
    ((typeof body.maxDiscountPaise === "number" &&
      body.maxDiscountPaise > body.rewardPoolPaise) ||
      (typeof body.maxRewardPaise === "number" &&
        body.maxRewardPaise > body.rewardPoolPaise))
  ) {
    return NextResponse.json(
      { error: "Max discount and max reward cannot exceed the reward pool." },
      { status: 400, headers: responseHeaders },
    );
  }

  const boolFields = [
    "referralsEnabled",
    "firstPaidPurchaseOnly",
    "excludeUpgrades",
  ] as const;

  for (const field of boolFields) {
    const val = body[field];
    if (val !== undefined && typeof val !== "boolean") {
      return NextResponse.json(
        { error: `Invalid boolean value for ${field}.` },
        { status: 400, headers: responseHeaders },
      );
    }
  }

  if (
    body.kycHoldReason !== undefined &&
    (typeof body.kycHoldReason !== "string" ||
      body.kycHoldReason.trim().length < 1 ||
      body.kycHoldReason.trim().length > 500)
  ) {
    return NextResponse.json(
      { error: "KYC hold reason must be between 1 and 500 characters." },
      { status: 400, headers: responseHeaders },
    );
  }

  const result = await updateAdminReferralSettings({
    actorId: auth.userId,
    referralsEnabled:
      typeof body.referralsEnabled === "boolean" ? body.referralsEnabled : undefined,
    rewardPoolPaise:
      typeof body.rewardPoolPaise === "number" ? body.rewardPoolPaise : undefined,
    maxDiscountPaise:
      typeof body.maxDiscountPaise === "number" ? body.maxDiscountPaise : undefined,
    maxRewardPaise:
      typeof body.maxRewardPaise === "number" ? body.maxRewardPaise : undefined,
    minPayableAmountPaise:
      typeof body.minPayableAmountPaise === "number"
        ? body.minPayableAmountPaise
        : undefined,
    maxActiveCouponsPerUser:
      typeof body.maxActiveCouponsPerUser === "number"
        ? body.maxActiveCouponsPerUser
        : undefined,
    firstPaidPurchaseOnly:
      typeof body.firstPaidPurchaseOnly === "boolean"
        ? body.firstPaidPurchaseOnly
        : undefined,
    excludeUpgrades:
      typeof body.excludeUpgrades === "boolean" ? body.excludeUpgrades : undefined,
    minWithdrawalPaise:
      typeof body.minWithdrawalPaise === "number"
        ? body.minWithdrawalPaise
        : undefined,
    kycHoldReason:
      typeof body.kycHoldReason === "string" ? body.kycHoldReason : undefined,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    { settings: result.settings },
    { status: 200, headers: responseHeaders },
  );
}
