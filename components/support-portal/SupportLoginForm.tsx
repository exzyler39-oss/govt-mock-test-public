"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import SupportSignOutButton from "@/components/support-portal/SupportSignOutButton";

type SessionApiErrorResponse = {
  authenticated?: boolean;
  error?: string;
  unavailable?: boolean;
};

export default function SupportLoginForm({
  existingUnauthorizedEmail,
}: {
  existingUnauthorizedEmail: string | null;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [unavailableNotice, setUnavailableNotice] = useState("");
  const [unauthorizedEmail, setUnauthorizedEmail] = useState<string | null>(
    existingUnauthorizedEmail,
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;

    const trimmedEmail = email.trim();
    setError("");
    setUnavailableNotice("");
    setLoading(true);

    const supabase = createClient();

    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (signInError) {
        setError(
          signInError.code === "invalid_credentials"
            ? "Email or password is incorrect."
            : "Unable to sign in. Please try again.",
        );
        return;
      }

      const response = await fetch("/api/support-portal/session", {
        method: "GET",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });

      const payload = (await response
        .json()
        .catch(() => null)) as SessionApiErrorResponse | null;

      if (response.status === 403) {
        // Preserve the Supabase Auth session and let the user explicitly sign out if switching accounts.
        setPassword("");
        setUnauthorizedEmail(trimmedEmail || "Current signed-in account");
        setError(
          payload?.error ||
            "This account does not have active Support Portal access.",
        );
        return;
      }

      if (response.status === 401) {
        setError(
          payload?.error ||
            "Your session could not be verified. Please try signing in again.",
        );
        return;
      }

      if (!response.ok) {
        setUnavailableNotice(
          payload?.unavailable
            ? "Support Portal verification is temporarily unavailable while database setup completes. Try again shortly."
            : "We could not verify Support Portal access right now. Please try again.",
        );
        return;
      }

      router.replace("/support-portal");
      router.refresh();
    } catch {
      setError("Unable to connect. Check your internet connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#061014] px-4 py-10 text-white">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-28 top-[-8rem] h-96 w-96 rounded-full bg-teal-500/12 blur-[120px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 bottom-[-8rem] h-96 w-96 rounded-full bg-emerald-500/10 blur-[120px]"
      />

      <section className="relative w-full max-w-md rounded-[28px] border border-teal-300/15 bg-slate-950/85 p-6 shadow-[0_30px_100px_rgba(0,0,0,0.55)] backdrop-blur-2xl sm:p-9">
        <div className="inline-flex items-center gap-3 text-sm font-semibold text-slate-100">
          <span className="grid h-10 w-10 place-items-center rounded-xl border border-teal-300/25 bg-teal-400/10 text-lg font-black text-teal-200">
            S
          </span>
          <span>
            Govt Mock Test
            <span className="block text-[9px] font-bold tracking-[0.2em] text-teal-300/80">
              SUPPORT TEAM PORTAL
            </span>
          </span>
        </div>

        <div className="mt-8">
          <p className="text-[10px] font-bold tracking-[0.25em] text-teal-300">
            SEPARATE SUPPORT WORKSPACE
          </p>
          <h1 className="mt-2.5 text-3xl font-black tracking-tight">
            Support team sign in
          </h1>
          <p className="mt-2.5 text-sm leading-6 text-slate-400">
            Sign in with an active Support Agent or Support Manager account.
          </p>
        </div>

        {unavailableNotice && (
          <div
            role="alert"
            className="mt-6 rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-sm leading-6 text-amber-100"
          >
            {unavailableNotice}
          </div>
        )}

        {unauthorizedEmail ? (
          <div
            role="status"
            className="mt-6 space-y-4 rounded-2xl border border-rose-400/25 bg-rose-500/10 p-4 text-sm text-rose-100"
          >
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-rose-200">
                403 · Support Access Not Granted
              </p>
              <p className="mt-2 leading-6">
                You are currently signed in as{" "}
                <span className="font-semibold text-white">
                  {unauthorizedEmail}
                </span>
                , which does not have active Support Portal membership.
              </p>
              {error && <p className="mt-2 text-xs text-rose-200">{error}</p>}
            </div>

            <p className="rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2.5 text-xs leading-5 text-slate-300">
              Authentication is shared across Govt Mock Test portals in this
              browser. Your existing Student or Admin session has been left
              intact. Signing out here will sign out across portals so you can
              switch to a Support Team account.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <SupportSignOutButton
                label="Sign out and switch account"
                onSignedOut={() => {
                  setUnauthorizedEmail(null);
                  setError("");
                  setPassword("");
                }}
              />
              <Link
                href="/"
                className="text-xs font-semibold text-slate-300 transition hover:text-white"
              >
                ← Back to student website
              </Link>
            </div>
          </div>
        ) : (
          <>
            {error && (
              <p
                role="alert"
                className="mt-6 rounded-xl border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm leading-6 text-rose-200"
              >
                {error}
              </p>
            )}

            <form className="mt-7 space-y-5" onSubmit={handleSubmit}>
              <div>
                <label
                  htmlFor="support-email"
                  className="mb-2 block text-xs font-semibold text-slate-300"
                >
                  Support staff email
                </label>
                <input
                  id="support-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={loading}
                  placeholder="support@example.com"
                  className="h-12 w-full rounded-xl border border-white/10 bg-slate-900/75 px-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-teal-300/50 focus:ring-2 focus:ring-teal-300/15 disabled:opacity-60"
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <label
                    htmlFor="support-password"
                    className="text-xs font-semibold text-slate-300"
                  >
                    Password
                  </label>
                  <Link
                    href="/forgot-password"
                    className="text-xs font-semibold text-teal-300 transition hover:text-teal-200"
                  >
                    Forgot password?
                  </Link>
                </div>
                <div className="relative">
                  <input
                    id="support-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    disabled={loading}
                    placeholder="Enter your password"
                    className="h-12 w-full rounded-xl border border-white/10 bg-slate-900/75 px-4 pr-20 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-teal-300/50 focus:ring-2 focus:ring-teal-300/15 disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute inset-y-0 right-3 text-xs font-semibold text-slate-400 transition hover:text-white"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-teal-200/20 bg-gradient-to-r from-teal-400 to-emerald-500 px-4 text-sm font-bold text-slate-950 shadow-lg shadow-teal-950/35 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading
                  ? "Verifying support access…"
                  : "Sign in to Support Portal"}
                {!loading && <span aria-hidden="true">→</span>}
              </button>
            </form>
          </>
        )}

        <div className="mt-7 space-y-2 border-t border-white/[0.08] pt-5 text-center">
          <p className="text-xs leading-5 text-slate-400">
            Support staff accounts are provisioned internally. Public signup is
            disabled for this portal.
          </p>
          <p className="text-[11px] leading-5 text-slate-500">
            Shared Supabase session notice: signing in or signing out updates
            your active session across Govt Mock Test portals in this browser.
          </p>
          <Link
            href="/"
            className="mt-2 inline-flex text-xs font-semibold text-slate-300 transition hover:text-white"
          >
            ← Back to student website
          </Link>
        </div>
      </section>
    </main>
  );
}
