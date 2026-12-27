"use client";

import Link from "@/components/MotionLink";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

type AdminRole = "super_admin" | "admin" | "moderator";
type AdminUser = { id: string; email: string | null; created_at: string; last_sign_in_at: string | null; full_name: string | null };
type Assignment = { id: string; user_id: string; role: AdminRole; is_active: boolean; created_at: string; updated_at: string };
type Payload = { assignments: Assignment[]; users: AdminUser[]; usersPageLimited: boolean };

const roleLabels: Record<AdminRole, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  moderator: "Moderator",
};

export default function AdminRolesClient() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<AdminRole>("moderator");
  const [isActive, setIsActive] = useState(true);
  const activeController = useRef<AbortController | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/admin/roles", { cache: "no-store", signal });
      const result = await response.json();
      if (signal?.aborted) return;
      if (!response.ok) throw new Error(result.error ?? "Unable to load admin accounts.");
      setData(result as Payload);
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "Unable to load admin accounts.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    activeController.current = controller;
    async function loadInitial() {
      try {
        const response = await fetch("/api/admin/roles", { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(result.error ?? "Unable to load admin accounts.");
        setData(result as Payload);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to load admin accounts.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadInitial();
    return () => {
      const currentController = activeController.current;
      currentController?.abort();
      if (activeController.current === currentController) activeController.current = null;
    };
  }, []);

  function refresh() {
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    setLoading(true);
    setError("");
    void load(controller.signal);
  }

  const userById = useMemo(
    () => new Map((data?.users ?? []).map((user) => [user.id, user])),
    [data?.users],
  );

  async function saveRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userId) {
      setError("Select a registered account first.");
      return;
    }
    const selected = userById.get(userId);
    const label = selected?.email ?? selected?.full_name ?? "this account";
    if (!window.confirm(`Save ${roleLabels[role]} access for ${label}?`)) return;

    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, role, isActive }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to save this role.");
      setNotice("Admin access updated and recorded in the audit trail.");
      refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save this role.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#070b16] px-4 py-8 text-white sm:px-7 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-sky-300">Access control</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">Admin management</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">Assign the minimum role needed for each team member. Every change is checked server-side and written to the audit trail.</p>
          </div>
          <Link href="/admin" className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-white/[0.06]">← Overview</Link>
        </header>

        <section className="mt-8 grid gap-4 lg:grid-cols-[0.85fr_1.15fr]">
          <form onSubmit={saveRole} className="rounded-2xl border border-white/[0.08] bg-[#111827] p-6">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500">Role assignment</p>
            <h2 className="mt-2 text-xl font-bold">Grant or update access</h2>
            <label className="mt-6 block text-xs font-semibold text-slate-300" htmlFor="admin-user">Registered account</label>
            <select id="admin-user" value={userId} onChange={(event) => setUserId(event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#080e1b] px-3 py-3 text-sm text-white outline-none focus:border-sky-300/50">
              <option value="">Select a user account</option>
              {(data?.users ?? []).map((user) => (
                <option key={user.id} value={user.id}>{user.full_name ? `${user.full_name} · ` : ""}{user.email ?? user.id}</option>
              ))}
            </select>
            <label className="mt-5 block text-xs font-semibold text-slate-300" htmlFor="admin-role">Access role</label>
            <select id="admin-role" value={role} onChange={(event) => setRole(event.target.value as AdminRole)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#080e1b] px-3 py-3 text-sm text-white outline-none focus:border-sky-300/50">
              <option value="moderator">Moderator · support and answer review</option>
              <option value="admin">Admin · platform operations</option>
              <option value="super_admin">Super Admin · full control</option>
            </select>
            <label className="mt-5 flex items-center gap-3 text-sm text-slate-300">
              <input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} className="h-4 w-4 accent-sky-400" />
              Active access
            </label>
            <button type="submit" disabled={saving || loading || !data?.users.length} className="mt-6 w-full rounded-xl bg-sky-400 px-4 py-3 text-sm font-black text-slate-950 transition hover:bg-sky-300 disabled:cursor-not-allowed disabled:opacity-50">
              {saving ? "Saving access…" : "Save role assignment"}
            </button>
            <p className="mt-3 text-[11px] leading-5 text-slate-500">The first Super Admin must be established through the one-time secure bootstrap in Supabase. This screen becomes available after that setup.</p>
          </form>

          <section className="rounded-2xl border border-white/[0.08] bg-[#111827] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500">Current access</p>
                <h2 className="mt-2 text-xl font-bold">Assigned administrators</h2>
              </div>
              <button type="button" onClick={refresh} className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-white/[0.06]">Refresh</button>
            </div>

            {loading ? <p className="mt-8 text-sm text-slate-500">Loading role assignments…</p> : (
              <div className="mt-5 space-y-3">
                {(data?.assignments ?? []).length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/10 p-6 text-center">
                    <p className="font-semibold text-slate-300">No admin accounts configured</p>
                    <p className="mt-2 text-xs leading-5 text-slate-500">The one-time Super Admin bootstrap is required before role assignments can be managed.</p>
                  </div>
                ) : (data?.assignments ?? []).map((assignment) => {
                  const user = userById.get(assignment.user_id);
                  return (
                    <article key={assignment.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-black/10 p-4">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-white">{user?.full_name ?? user?.email ?? assignment.user_id}</p>
                        <p className="mt-1 truncate text-xs text-slate-500">{user?.email ?? "Account email unavailable"}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-sky-300/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-sky-200">{roleLabels[assignment.role]}</span>
                        <span className={`rounded-full px-2.5 py-1.5 text-[10px] font-bold uppercase ${assignment.is_active ? "bg-emerald-400/10 text-emerald-300" : "bg-rose-400/10 text-rose-300"}`}>{assignment.is_active ? "Active" : "Inactive"}</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            {data?.usersPageLimited && <p className="mt-4 text-xs text-amber-300">Showing the first 200 registered accounts. Contact support if the target account is not listed.</p>}
          </section>
        </section>

        {error && <p role="alert" className="mt-5 rounded-xl border border-rose-400/20 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</p>}
        {notice && <p role="status" className="mt-5 rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-4 text-sm text-emerald-200">{notice}</p>}

        <section className="mt-8 grid gap-4 md:grid-cols-3">
          {[
            { name: "Super Admin", detail: "All modules, role administration, settings and audit history." },
            { name: "Admin", detail: "Student, exam, test, question, payment, verification and support operations." },
            { name: "Moderator", detail: "Support tickets, descriptive answer review and limited read-only views." },
          ].map((item) => (
            <article key={item.name} className="rounded-2xl border border-white/[0.08] bg-[#111827]/70 p-5">
              <h3 className="font-bold">{item.name}</h3>
              <p className="mt-2 text-xs leading-5 text-slate-400">{item.detail}</p>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
