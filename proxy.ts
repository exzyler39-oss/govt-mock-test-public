import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  const requestCookies = request.cookies.getAll();
  const hasSupabaseAuthCookie = requestCookies.some((cookie) =>
    cookie.name.startsWith("sb-"),
  );
  if (!hasSupabaseAuthCookie) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return requestCookies;
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          response = NextResponse.next({ request });

          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });

          Object.entries(headers).forEach(([name, value]) => {
            response.headers.set(name, value);
          });
        },
      },
    },
  );

  await supabase.auth.getClaims();

  return response;
}

export const config = {
  // Refresh Supabase auth cookies on interactive app routes only (API & /auth routes excluded).
  // Cookie refresh preserves session continuity and never replaces server-side authorization or RBAC.
  matcher: [
    "/",
    "/dashboard/:path*",
    "/notifications/:path*",
    "/profile/:path*",
    "/subscription/:path*",
    "/play-together/:path*",
    "/test/:path*",
    "/admin/:path*",
    "/support-portal/:path*",
  ],
};
