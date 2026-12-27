import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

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

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderConfirmationPage(tokenHash: string, next: string) {
  const safeTokenHash = escapeHtml(tokenHash);
  const safeNext = escapeHtml(next);

  return new Response(
    `<!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>Continue password recovery</title>
          <style>
            body { font-family: Arial, sans-serif; background: #f8fafc; color: #0f172a; display: grid; place-items: center; min-height: 100vh; margin: 0; }
            .card { max-width: 420px; width: min(90vw, 420px); background: white; border: 1px solid #e2e8f0; border-radius: 18px; padding: 32px; box-shadow: 0 20px 45px rgba(15, 23, 42, 0.08); }
            h1 { margin: 0 0 12px; font-size: 1.8rem; }
            p { color: #475569; line-height: 1.6; }
            form { margin-top: 22px; }
            button { width: 100%; border: none; border-radius: 12px; background: #2563eb; color: white; padding: 14px 18px; font-size: 1rem; font-weight: 600; cursor: pointer; }
            button:hover { background: #1d4ed8; }
          </style>
        </head>
        <body>
          <main class="card">
            <h1>Continue password recovery</h1>
            <p>Your password reset link is valid. Please continue to complete the reset securely.</p>
            <form method="POST" action="/auth/confirm">
              <input type="hidden" name="token_hash" value="${safeTokenHash}" />
              <input type="hidden" name="type" value="recovery" />
              <input type="hidden" name="next" value="${safeNext}" />
              <button type="submit">Continue to reset password</button>
            </form>
          </main>
        </body>
      </html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
      },
    },
  );
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const tokenHash = requestUrl.searchParams.get("token_hash");
  const type = requestUrl.searchParams.get("type");
  const next = getSafeNextPath(
    requestUrl.searchParams.get("next"),
    requestUrl.origin,
  );

  if (!tokenHash || type !== "recovery") {
    return NextResponse.redirect(
      new URL("/login?error=auth_callback", requestUrl.origin),
    );
  }

  return renderConfirmationPage(tokenHash, next);
}

export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const formData = await request.formData();
  const tokenHash = formData.get("token_hash");
  const type = formData.get("type");
  const nextValue = formData.get("next");
  const next = getSafeNextPath(
    typeof nextValue === "string" ? nextValue : null,
    requestUrl.origin,
  );

  if (typeof tokenHash !== "string" || type !== "recovery") {
    return NextResponse.redirect(
      new URL("/login?error=auth_callback", requestUrl.origin),
    );
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({
    type: "recovery",
    token_hash: tokenHash,
  });

  if (error) {
    return NextResponse.redirect(
      new URL("/login?error=auth_callback", requestUrl.origin),
    );
  }

  const response = NextResponse.redirect(new URL(next, requestUrl.origin));
  response.cookies.set("govt-mock-test-password-recovery", "1", {
    httpOnly: true,
    secure: requestUrl.protocol === "https:",
    sameSite: "lax",
    path: "/api/auth/recovery-session",
    maxAge: 30 * 60,
  });

  return response;
}
