import { NextResponse } from "next/server";
import { getSupportPortalReports } from "@/lib/support-portal-reports";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };
const ACCEPTED_QUERY_KEYS = new Set(["period", "startDate", "endDate"]);

export async function GET(request: Request) {
  const url = new URL(request.url);
  for (const key of url.searchParams.keys()) {
    if (!ACCEPTED_QUERY_KEYS.has(key)) {
      return NextResponse.json(
        { error: "Unsupported report filter parameter." },
        { status: 400, headers: responseHeaders },
      );
    }
  }

  const result = await getSupportPortalReports({
    period: url.searchParams.get("period"),
    startDate: url.searchParams.get("startDate"),
    endDate: url.searchParams.get("endDate"),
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
      range: result.range,
      summary: result.summary,
      agents: result.agents,
      unassigned: result.unassigned,
      otherAssigned: result.otherAssigned,
      breakdowns: result.breakdowns,
    },
    { status: 200, headers: responseHeaders },
  );
}
