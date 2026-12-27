import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";

const recoveryCookieName = "govt-mock-test-password-recovery";

export async function GET() {
  const cookieStore = await cookies();
  const markerPresent =
    cookieStore.get(recoveryCookieName)?.value === "1";

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  const sessionPresent = Boolean(user);
  const recovery = sessionPresent;

  if (error && !sessionPresent) {
    return NextResponse.json(
      {
        recovery: false,
        markerPresent,
        sessionPresent: false,
        error: "Unable to verify your password reset session.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    {
      recovery,
      markerPresent,
      sessionPresent,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function DELETE() {
  const response = new NextResponse(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
  response.cookies.set(recoveryCookieName, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth/recovery-session",
    maxAge: 0,
  });
  return response;
}
