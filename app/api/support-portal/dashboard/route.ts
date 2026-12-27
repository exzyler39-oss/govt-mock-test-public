import { NextResponse } from "next/server";
import { getSupportDashboardMetrics } from "@/lib/support-portal-tickets";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET() {
  const result = await getSupportDashboardMetrics();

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
      canViewUnassigned: result.canViewUnassigned,
      metrics: result.metrics,
    },
    { status: 200, headers: responseHeaders },
  );
}
