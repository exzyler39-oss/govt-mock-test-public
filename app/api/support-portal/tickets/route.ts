import { NextResponse } from "next/server";
import { getSupportTicketQueue } from "@/lib/support-portal-tickets";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const result = await getSupportTicketQueue({
    page: url.searchParams.get("page"),
    pageSize: url.searchParams.get("pageSize"),
    status: url.searchParams.get("status"),
    category: url.searchParams.get("category"),
    search: url.searchParams.get("search"),
    assignment: url.searchParams.get("assignment"),
    assignedTo: url.searchParams.get("assignedTo"),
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
      scope: result.scope,
      canViewAssignedStaff: result.canViewAssignedStaff,
      tickets: result.tickets,
      page: result.page,
      pageSize: result.pageSize,
      total: result.total,
      totalPages: result.totalPages,
    },
    { status: 200, headers: responseHeaders },
  );
}
