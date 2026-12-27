import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { reviewAdminWithdrawalRequest } from "@/lib/referrals/admin-service";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function PATCH(
  request: Request,
  context: { params: Promise<{ withdrawalId: string }> },
) {
  const auth = await requireAdminPermission("referrals.manage");
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: responseHeaders },
    );
  }

  const { withdrawalId } = await context.params;
  const body = await readJsonRecord(request);
  if (
    !body ||
    !hasOnlyKeys(body, ["status", "reviewNote"]) ||
    typeof body.status !== "string" ||
    (body.reviewNote !== undefined &&
      body.reviewNote !== null &&
      typeof body.reviewNote !== "string")
  ) {
    return NextResponse.json(
      { error: "Provide valid withdrawal status and optional review note." },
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

  const result = await reviewAdminWithdrawalRequest({
    actorId: auth.userId,
    withdrawalId,
    targetStatus: body.status,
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
