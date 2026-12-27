import { NextResponse } from "next/server";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { updateUserReferralCoupon } from "@/lib/referrals/service";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ couponId: string }> },
) {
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

  const { couponId } = await context.params;
  const body = await readJsonRecord(request);
  if (
    !body ||
    !hasOnlyKeys(body, ["isActive", "discountPaise", "rewardPaise"])
  ) {
    return NextResponse.json(
      { error: "Invalid coupon update payload." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  if (
    (body.isActive !== undefined && typeof body.isActive !== "boolean") ||
    (body.discountPaise !== undefined &&
      (typeof body.discountPaise !== "number" || !Number.isInteger(body.discountPaise))) ||
    (body.rewardPaise !== undefined &&
      (typeof body.rewardPaise !== "number" || !Number.isInteger(body.rewardPaise)))
  ) {
    return NextResponse.json(
      { error: "Invalid coupon update fields." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  if (
    body.isActive === undefined &&
    body.discountPaise === undefined &&
    body.rewardPaise === undefined
  ) {
    return NextResponse.json(
      { error: "No coupon changes supplied." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const result = await updateUserReferralCoupon({
    userId: auth.user.id,
    couponId,
    isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
    discountPaise:
      typeof body.discountPaise === "number" ? body.discountPaise : undefined,
    rewardPaise:
      typeof body.rewardPaise === "number" ? body.rewardPaise : undefined,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json(
    { coupon: result.coupon },
    { status: 200, headers: profileResponseHeaders },
  );
}
