import { NextResponse } from "next/server";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { validateReferralCouponForCheckout } from "@/lib/referrals/service";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const ALLOWED_PURCHASE_PLAN_CODES = new Set(["starter", "plus", "pro"]);

export async function POST(request: Request) {
  const auth = await getAuthenticatedProfileUser();
  if (!auth.user) {
    return NextResponse.json(
      {
        error:
          auth.status === 401
            ? "Authentication required."
            : "Unable to authenticate request.",
      },
      { status: auth.status, headers: profileResponseHeaders },
    );
  }

  const body = await readJsonRecord(request);
  if (
    !body ||
    !hasOnlyKeys(body, ["planCode", "couponCode"]) ||
    typeof body.planCode !== "string" ||
    typeof body.couponCode !== "string"
  ) {
    return NextResponse.json(
      { error: "Provide a planCode and couponCode to validate." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const planCode = body.planCode.trim().toLowerCase();
  if (!ALLOWED_PURCHASE_PLAN_CODES.has(planCode)) {
    return NextResponse.json(
      { error: "Referral coupons apply only to eligible tiered subscription plans." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  if (body.couponCode.trim().length > 64) {
    return NextResponse.json(
      { error: "Coupon code is too long." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const result = await validateReferralCouponForCheckout({
    userId: auth.user.id,
    planCode,
    couponCode: body.couponCode,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: profileResponseHeaders },
    );
  }

  if (!result.valid) {
    return NextResponse.json(
      { valid: false, reason: result.reason },
      { status: 200, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json(
    {
      valid: true,
      couponCode: result.code,
      planCode: result.planCode,
      originalAmountPaise: result.originalAmountPaise,
      discountPaise: result.discountPaise,
      finalAmountPaise: result.finalAmountPaise,
    },
    { status: 200, headers: profileResponseHeaders },
  );
}
