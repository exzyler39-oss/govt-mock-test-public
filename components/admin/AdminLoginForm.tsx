"use client";

import Link from "@/components/MotionLink";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function AdminLoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;

    setError("");
    setLoading(true);

    const supabase = createClient();

    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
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

      const response = await fetch("/api/admin/overview", {
        method: "GET",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });

      if (response.status === 401 || response.status === 403) {
        await supabase.auth.signOut();
        setError("This account does not have active admin access.");
        return;
      }

      if (!response.ok) {
        setError("We couldn't verify admin access right now. Please try again.");
        return;
      }

      router.replace("/admin");
      router.refresh();
    } catch {
      setError("Unable to connect. Check your internet connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#050b18] px-4 py-10 text-white">
      <div aria-hidden="true" className="pointer-events-none absolute -left-28 top-[-8rem] h-96 w-96 rounded-full bg-cyan-500/10 blur-[120px]" />
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 bottom-[-8rem] h-96 w-96 rounded-full bg-violet-500/10 blur-[120px]" />

      <section className="relative w-full max-w-md rounded-[28px] border border-sky-300/15 bg-slate-900/85 p-6 shadow-[0_30px_100px_rgba(0,0,0,0.5)] backdrop-blur-2xl sm:p-9">
        <Link href="/" className="inline-flex items-center gap-3 text-sm font-semibold text-slate-200 transition hover:text-white">
          <span className="grid h-10 w-10 place-items-center rounded-xl border border-cyan-300/25 bg-cyan-300/10 text-lg font-black text-cyan-200">G</span>
          <span>Govt Mock Test <span className="block text-[9px] font-bold tracking-[0.2em] text-slate-500">ADMIN PORTAL</span></span>
        </Link>

        <div className="mt-9">
          <p className="text-[10px] font-bold tracking-[0.25em] text-cyan-300">RESTRICTED WORKSPACE</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight">Admin sign in</h1>
          <p className="mt-3 text-sm leading-6 text-slate-400">Sign in with your authorized administrator account to continue.</p>
        </div>

        {error && (
          <p role="alert" className="mt-6 rounded-xl border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm leading-6 text-rose-200">
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit} className="mt-7 space-y-5">
          <div>
            <label htmlFor="admin-email" className="mb-2 block text-xs font-semibold text-slate-300">Admin email</label>
            <input
              id="admin-email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={loading}
              placeholder="admin@example.com"
              className="h-12 w-full rounded-xl border border-white/10 bg-slate-950/70 px-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-cyan-300/50 focus:ring-2 focus:ring-cyan-300/10 disabled:opacity-60"
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-3">
              <label htmlFor="admin-password" className="text-xs font-semibold text-slate-300">Password</label>
              <Link href="/forgot-password" className="text-xs font-semibold text-cyan-300 transition hover:text-cyan-200">Forgot password?</Link>
            </div>
            <div className="relative">
              <input
                id="admin-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={loading}
                placeholder="Enter your password"
                className="h-12 w-full rounded-xl border border-white/10 bg-slate-950/70 px-4 pr-20 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-cyan-300/50 focus:ring-2 focus:ring-cyan-300/10 disabled:opacity-60"
              />
              <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute inset-y-0 right-3 text-xs font-semibold text-slate-400 transition hover:text-white" aria-label={showPassword ? "Hide password" : "Show password"}>
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <button type="submit" disabled={loading} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-cyan-200/20 bg-gradient-to-r from-cyan-500 to-blue-600 px-4 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-950/30 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60">
            {loading ? "Verifying access…" : "Sign in to Admin Portal"}
            {!loading && <span aria-hidden="true">→</span>}
          </button>
        </form>

        <div className="mt-7 border-t border-white/[0.08] pt-5 text-center">
          <p className="text-xs text-slate-500">Admin access is restricted to accounts with an active assigned role.</p>
          <Link href="/" className="mt-4 inline-flex text-xs font-semibold text-slate-300 transition hover:text-white">← Back to student website</Link>
        </div>
      </section>
    </main>
  );
}
