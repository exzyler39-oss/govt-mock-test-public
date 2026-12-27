import { NextResponse } from "next/server";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";
import {
  cancelStudentWithdrawalRequest,
  createStudentWithdrawalRequest,
  getNavbarWalletSummary,
  getStudentWalletSnapshot,
} from "@/lib/wallet/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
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

  const url = new URL(request.url);
  const view = url.searchParams.get("view");

  try {
    if (view === "summary") {
      const walletSummary = await getNavbarWalletSummary(auth.user.id);
      return NextResponse.json(
        { walletSummary },
        { status: 200, headers: profileResponseHeaders },
      );
    }

    const snapshot = await getStudentWalletSnapshot(auth.user.id);
    return NextResponse.json(
      { snapshot },
      { status: 200, headers: profileResponseHeaders },
    );
  } catch {
    return NextResponse.json(
      { error: "Unable to load wallet balance right now. Please try again." },
      { status: 503, headers: profileResponseHeaders },
    );
  }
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
  if (!body || typeof body.action !== "string") {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  if (
    body.action === "request_withdrawal" ||
    body.action === "prepare_withdrawal"
  ) {
    if (
      !hasOnlyKeys(body, ["action", "amountPaise"]) ||
      typeof body.amountPaise !== "number" ||
      !Number.isInteger(body.amountPaise) ||
      body.amountPaise <= 0
    ) {
      return NextResponse.json(
        { error: "Provide a valid positive withdrawal amount in whole paise." },
        { status: 400, headers: profileResponseHeaders },
      );
    }

    const result = await createStudentWithdrawalRequest({
      userId: auth.user.id,
      amountPaise: body.amountPaise,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: profileResponseHeaders },
      );
    }

    return NextResponse.json(
      { withdrawal: result.withdrawal },
      { status: 201, headers: profileResponseHeaders },
    );
  }

  if (body.action === "cancel_withdrawal") {
    if (
      !hasOnlyKeys(body, ["action", "withdrawalId", "reason"]) ||
      typeof body.withdrawalId !== "string" ||
      (body.reason !== undefined &&
        body.reason !== null &&
        typeof body.reason !== "string")
    ) {
      return NextResponse.json(
        { error: "Provide a valid withdrawalId to cancel." },
        { status: 400, headers: profileResponseHeaders },
      );
    }

    const reason =
      typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : undefined;
    const result = await cancelStudentWithdrawalRequest({
      userId: auth.user.id,
      withdrawalId: body.withdrawalId,
      reason: reason || undefined,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: profileResponseHeaders },
      );
    }

    return NextResponse.json(
      { withdrawal: result.withdrawal },
      { status: 200, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json(
    { error: "Unsupported wallet action." },
    { status: 400, headers: profileResponseHeaders },
  );
}
