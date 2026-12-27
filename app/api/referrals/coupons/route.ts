import { NextResponse } from "next/server";
import { emitReferralCouponCreatedNotification } from "@/lib/notifications";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import {
  createUserReferralCoupon,
  getReferralSettingsPublic,
  getUserReferrerEligibility,
  isReferralSchemaUnavailableError,
  mapCouponRow,
} from "@/lib/referrals/service";
import { isRecord } from "@/lib/support";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET() {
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

  const [settingsRes, eligibilityRes, couponsRes] = await Promise.all([
    getReferralSettingsPublic(),
    getUserReferrerEligibility(auth.user.id),
    supabaseAdmin
      .from("referral_coupons")
      .select("*")
      .eq("owner_user_id", auth.user.id)
      .order("created_at", { ascending: false }),
  ]);

  const schemaUnavailable =
    settingsRes.schemaUnavailable ||
    eligibilityRes.schemaUnavailable ||
    isReferralSchemaUnavailableError(couponsRes.error);

  const coupons =
    !schemaUnavailable && Array.isArray(couponsRes.data)
      ? couponsRes.data.filter(isRecord).map(mapCouponRow)
      : [];

  return NextResponse.json(
    {
      schemaUnavailable,
      settings: settingsRes.settings,
      eligibility: eligibilityRes.eligibility,
      coupons,
    },
    { status: 200, headers: profileResponseHeaders },
  );
}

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
    !hasOnlyKeys(body, ["code", "discountPaise", "rewardPaise"]) ||
    typeof body.code !== "string" ||
    typeof body.discountPaise !== "number" ||
    !Number.isInteger(body.discountPaise) ||
    typeof body.rewardPaise !== "number" ||
    !Number.isInteger(body.rewardPaise)
  ) {
    return NextResponse.json(
      {
        error:
          "Provide a valid coupon code plus whole-paise friend discount and reward amounts.",
      },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const result = await createUserReferralCoupon({
    userId: auth.user.id,
    code: body.code,
    discountPaise: body.discountPaise,
    rewardPaise: body.rewardPaise,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: profileResponseHeaders },
    );
  }

  await emitReferralCouponCreatedNotification({
    userId: auth.user.id,
    couponId: result.coupon.id,
    code: result.coupon.code,
  });

  return NextResponse.json(
    { coupon: result.coupon },
    { status: 201, headers: profileResponseHeaders },
  );
}
