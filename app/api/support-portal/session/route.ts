import { NextResponse } from "next/server";
import {
  buildSupportSessionResponse,
  getSupportStaffContext,
} from "@/lib/support-portal-auth";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET() {
  const result = await getSupportStaffContext();
  const payload = buildSupportSessionResponse(result);

  return NextResponse.json(payload.body, {
    status: payload.status,
    headers: responseHeaders,
  });
}
