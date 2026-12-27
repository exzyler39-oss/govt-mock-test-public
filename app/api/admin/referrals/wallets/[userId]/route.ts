import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { toggleAdminWalletFreeze } from "@/lib/referrals/admin-service";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function PATCH(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  const auth = await requireAdminPermission("referrals.manage");
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: responseHeaders },
    );
  }

  const { userId } = await context.params;
  const body = await readJsonRecord(request);
  if (
    !body ||
    !hasOnlyKeys(body, ["isFrozen", "reason"]) ||
    typeof body.isFrozen !== "boolean" ||
    (body.reason !== undefined &&
      body.reason !== null &&
      typeof body.reason !== "string")
  ) {
    return NextResponse.json(
      { error: "Provide isFrozen state and optional reason." },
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

  const result = await toggleAdminWalletFreeze({
    actorId: auth.userId,
    userId,
    isFrozen: body.isFrozen,
    reason: trimmedReason || undefined,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    { wallet: result.wallet },
    { status: 200, headers: responseHeaders },
  );
}
