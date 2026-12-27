import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { toggleAdminReferralCoupon } from "@/lib/referrals/admin-service";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function PATCH(
  request: Request,
  context: { params: Promise<{ couponId: string }> },
) {
  const auth = await requireAdminPermission("referrals.manage");
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: responseHeaders },
    );
  }

  const { couponId } = await context.params;
  const body = await readJsonRecord(request);
  if (
    !body ||
    !hasOnlyKeys(body, ["adminDisabled", "reason"]) ||
    typeof body.adminDisabled !== "boolean" ||
    (body.reason !== undefined &&
      body.reason !== null &&
      typeof body.reason !== "string")
  ) {
    return NextResponse.json(
      { error: "Provide adminDisabled state and optional reason." },
      { status: 400, headers: responseHeaders },
    );
  }

  const trimmedReason =
    typeof body.reason === "string" ? body.reason.trim() : undefined;
  if (trimmedReason && trimmedReason.length > 500) {
    return NextResponse.json(
      { error: "Reason cannot exceed 500 characters." },
      { status: 400, headers: responseHeaders },
    );
  }

  const result = await toggleAdminReferralCoupon({
    actorId: auth.userId,
    couponId,
    disable: body.adminDisabled,
    reason: trimmedReason || undefined,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    { coupon: result.coupon },
    { status: 200, headers: responseHeaders },
  );
}
