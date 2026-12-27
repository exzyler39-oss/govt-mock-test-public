import { NextResponse } from "next/server";
import {
  addSupportStaffMemberByEmail,
  getSupportTeamOverview,
  updateSupportStaffMember,
} from "@/lib/support-portal-team";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET() {
  const result = await getSupportTeamOverview();

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        ...(result.status === 500 ? { unavailable: result.unavailable } : {}),
      },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    {
      currentUserId: result.currentUserId,
      canManage: result.canManage,
      staff: result.staff,
      auditLogs: result.auditLogs,
    },
    { status: 200, headers: responseHeaders },
  );
}

export async function POST(request: Request) {
  const body = await readJsonRecord(request);

  if (
    !body ||
    !("email" in body) ||
    !("role" in body) ||
    !hasOnlyKeys(body, ["email", "role"])
  ) {
    return NextResponse.json(
      { error: "Provide an email address and support role." },
      { status: 400, headers: responseHeaders },
    );
  }

  const result = await addSupportStaffMemberByEmail({
    email: body.email,
    role: body.role,
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        ...(result.status === 500 ? { unavailable: result.unavailable } : {}),
      },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    {
      staff: result.staff,
      reassignedCount: result.reassignedCount,
      unassignedCount: result.unassignedCount,
    },
    { status: 200, headers: responseHeaders },
  );
}

export async function PATCH(request: Request) {
  const body = await readJsonRecord(request);

  if (
    !body ||
    !("targetUserId" in body) ||
    !("role" in body) ||
    !("isActive" in body) ||
    !hasOnlyKeys(body, [
      "targetUserId",
      "role",
      "isActive",
      "reassignTo",
      "unassignActiveTickets",
    ])
  ) {
    return NextResponse.json(
      { error: "Provide a valid support staff update payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  const result = await updateSupportStaffMember({
    targetUserId: body.targetUserId,
    role: body.role,
    isActive: body.isActive,
    reassignTo: body.reassignTo,
    unassignActiveTickets: body.unassignActiveTickets,
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        ...(result.status === 500 ? { unavailable: result.unavailable } : {}),
      },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    {
      staff: result.staff,
      reassignedCount: result.reassignedCount,
      unassignedCount: result.unassignedCount,
    },
    { status: 200, headers: responseHeaders },
  );
}
