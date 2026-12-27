import { NextResponse } from "next/server";
import { assignSupportTicket } from "@/lib/support-portal-operations";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

type RouteContext = { params: Promise<{ ticketId: string }> };

export async function POST(request: Request, { params }: RouteContext) {
  const { ticketId } = await params;
  const body = await readJsonRecord(request);

  if (
    !body ||
    !("assigneeId" in body) ||
    !hasOnlyKeys(body, ["assigneeId", "reason"])
  ) {
    return NextResponse.json(
      { error: "Enter a valid ticket assignment payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  const result = await assignSupportTicket({
    ticketId,
    assigneeId: body.assigneeId,
    reason: body.reason,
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
      changed: result.changed,
      previousAssignee: result.previousAssignee,
      newAssignee: result.newAssignee,
      slaDueAt: result.slaDueAt,
    },
    { status: 200, headers: responseHeaders },
  );
}
