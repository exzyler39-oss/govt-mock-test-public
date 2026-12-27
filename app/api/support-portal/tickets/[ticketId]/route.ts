import { NextResponse } from "next/server";
import { updateSupportTicketLifecycle } from "@/lib/support-portal-operations";
import { getSupportTicketDetail } from "@/lib/support-portal-ticket-detail";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

type RouteContext = { params: Promise<{ ticketId: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const { ticketId } = await params;
  const result = await getSupportTicketDetail(ticketId);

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
      scope: result.scope,
      staffRole: result.staffRole,
      canViewAssignedStaff: result.canViewAssignedStaff,
      canReplyPublic: result.canReplyPublic,
      canAddInternalNote: result.canAddInternalNote,
      canAssignTicket: result.canAssignTicket,
      canChangeStatus: result.canChangeStatus,
      canEscalate: result.canEscalate,
      canClearEscalation: result.canClearEscalation,
      ticket: result.ticket,
      messages: result.messages,
      attachments: result.attachments,
      events: result.events,
    },
    { status: 200, headers: responseHeaders },
  );
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const { ticketId } = await params;
  const body = await readJsonRecord(request);

  if (
    !body ||
    !hasOnlyKeys(body, ["status", "priority", "escalate", "escalationReason"])
  ) {
    return NextResponse.json(
      { error: "Enter a valid ticket lifecycle update payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  const result = await updateSupportTicketLifecycle({
    ticketId,
    status: body.status,
    priority: body.priority,
    escalate: body.escalate,
    escalationReason: body.escalationReason,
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
    { ticket: result.ticket },
    { status: 200, headers: responseHeaders },
  );
}
