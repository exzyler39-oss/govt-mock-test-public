import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { settleAdminWithdrawalRequest } from "@/lib/referrals/admin-service";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function POST(
  request: Request,
  context: { params: Promise<{ withdrawalId: string }> },
) {
  const [paymentsAuth, referralsAuth] = await Promise.all([
    requireAdminPermission("payments.manage"),
    requireAdminPermission("referrals.manage"),
  ]);

  if (!paymentsAuth.authorized) {
    return NextResponse.json(
      { error: paymentsAuth.error },
      { status: paymentsAuth.status, headers: responseHeaders },
    );
  }
  if (!referralsAuth.authorized) {
    return NextResponse.json(
      { error: referralsAuth.error },
      { status: referralsAuth.status, headers: responseHeaders },
    );
  }

  const { withdrawalId } = await context.params;
  const body = await readJsonRecord(request);
  if (
    !body ||
    !hasOnlyKeys(body, ["paymentReference", "reviewNote"]) ||
    typeof body.paymentReference !== "string" ||
    (body.reviewNote !== undefined &&
      body.reviewNote !== null &&
      typeof body.reviewNote !== "string")
  ) {
    return NextResponse.json(
      {
        error:
          "Provide a valid paymentReference (6-120 characters) and optional reviewNote.",
      },
      { status: 400, headers: responseHeaders },
    );
  }

  const trimmedNote =
    typeof body.reviewNote === "string" ? body.reviewNote.trim() : undefined;
  if (trimmedNote && trimmedNote.length > 500) {
    return NextResponse.json(
      { error: "Review note cannot exceed 500 characters." },
      { status: 400, headers: responseHeaders },
    );
  }

  const result = await settleAdminWithdrawalRequest({
    actorId: paymentsAuth.userId,
    withdrawalId,
    paymentReference: body.paymentReference,
    reviewNote: trimmedNote || undefined,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    { withdrawal: result.withdrawal },
    { status: 200, headers: responseHeaders },
  );
}
