import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { updateAdminReferralRewardHoldDays } from "@/lib/referrals/admin-service";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function PATCH(request: Request) {
  // Configuring pending->available release policy is restricted strictly to Super Admin.
  const auth = await requireAdminPermission("settings.manage");
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: responseHeaders },
    );
  }

  const body = await readJsonRecord(request);
  if (!body || !hasOnlyKeys(body, ["rewardHoldDays"])) {
    return NextResponse.json(
      { error: "Invalid reward hold policy payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  const raw = body.rewardHoldDays;
  if (
    raw !== null &&
    (typeof raw !== "number" ||
      !Number.isInteger(raw) ||
      raw < 1 ||
      raw > 90)
  ) {
    return NextResponse.json(
      {
        error:
          "Reward hold period must be between 1 and 90 days, or null to keep rewards pending indefinitely.",
      },
      { status: 400, headers: responseHeaders },
    );
  }

  const result = await updateAdminReferralRewardHoldDays({
    actorId: auth.userId,
    rewardHoldDays: raw,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    { rewardHoldDays: result.rewardHoldDays },
    { status: 200, headers: responseHeaders },
  );
}
