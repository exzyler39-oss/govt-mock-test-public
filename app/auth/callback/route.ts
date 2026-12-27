import { NextResponse } from "next/server";

function getSafeNextPath(next: string | null, origin: string) {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) {
    return "/reset-password";
  }

  const nextUrl = new URL(next, origin);
  if (nextUrl.origin !== origin) {
    return "/reset-password";
  }

  return `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const next = getSafeNextPath(
    requestUrl.searchParams.get("next"),
    requestUrl.origin,
  );

  if (next === "/reset-password") {
    return NextResponse.redirect(
      new URL("/forgot-password?error=reset_link_deprecated", requestUrl.origin),
    );
  }

  return NextResponse.redirect(
    new URL("/login?error=auth_callback", requestUrl.origin),
  );
}
