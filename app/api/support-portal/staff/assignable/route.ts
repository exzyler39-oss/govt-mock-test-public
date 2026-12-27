import { NextResponse } from "next/server";
import { listAssignableSupportStaff } from "@/lib/support-portal-operations";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET() {
  const result = await listAssignableSupportStaff();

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
    { staff: result.staff },
    { status: 200, headers: responseHeaders },
  );
}
