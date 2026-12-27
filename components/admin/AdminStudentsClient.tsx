"use client";

import Link from "@/components/MotionLink";
import { useEffect, useMemo, useState } from "react";

type Student = {
  id: string;
  full_name: string | null;
  username: string | null;
  email: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  is_banned: boolean;
};

export default function AdminStudentsClient({
  canManageStudents,
}: {
  canManageStudents: boolean;
}) {
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [limited, setLimited] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams();
        if (search.trim()) params.set("search", search.trim());
        const response = await fetch(`/api/admin/students?${params.toString()}`, { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Unable to load student accounts.");
        setStudents(Array.isArray(result.students) ? result.students : []);
        setLimited(Boolean(result.isLimited));
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to load student accounts.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    const timer = window.setTimeout(() => void load(), 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [search]);

  const activeCount = useMemo(() => students.filter((student) => !student.is_banned).length, [students]);

  async function changeAccountStatus(student: Student, action: "ban" | "unban", duration?: "24h" | "7d") {
    const prompt = action === "unban" ? `Lift the sign-in restriction for ${student.email ?? student.id}?` : `Suspend ${student.email ?? student.id} for ${duration === "24h" ? "24 hours" : "7 days"}? They will be unable to sign in or refresh their session during this period.`;
    if (!window.confirm(prompt)) return;
    setBusyId(student.id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/students", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: student.id, action, ...(duration ? { duration } : {}) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to update account status.");
      setStudents((current) => current.map((item) => item.id === student.id ? { ...item, is_banned: Boolean(result.user?.is_banned) } : item));
      setNotice(action === "ban" ? "Student sign-in suspended. The action was recorded in audit history." : "Student sign-in restriction lifted. The action was recorded in audit history.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update account status."); }
    finally { setBusyId(null); }
  }

  return (
    <main className="min-h-screen bg-[#070b16] px-4 py-8 text-white sm:px-7 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-sky-300">Platform operations</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">Student management</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">Search registered accounts, review sign-in details, and apply time-limited sign-in suspensions. Every account action is permission-checked and audit-logged.</p>
          </div>
          <Link href="/admin" className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-white/[0.06]">← Overview</Link>
        </header>

        {notice && <p role="status" className="mt-5 rounded-xl border border-emerald-300/20 bg-emerald-400/10 p-3 text-sm text-emerald-200">{notice}</p>}
        <section className="mt-8 grid gap-4 sm:grid-cols-3">
          <article className="rounded-2xl border border-white/[0.08] bg-[#111827] p-5"><p className="text-xs text-slate-500">Accounts in this result</p><p className="mt-2 text-3xl font-black">{students.length}</p></article>
          <article className="rounded-2xl border border-white/[0.08] bg-[#111827] p-5"><p className="text-xs text-slate-500">Not currently banned</p><p className="mt-2 text-3xl font-black text-emerald-300">{activeCount}</p></article>
          <article className="rounded-2xl border border-white/[0.08] bg-[#111827] p-5"><p className="text-xs text-slate-500">Currently banned</p><p className="mt-2 text-3xl font-black text-rose-300">{students.length - activeCount}</p></article>
        </section>

        <section className="mt-5 rounded-2xl border border-white/[0.08] bg-[#111827] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-lg font-bold">Registered students</h2><p className="mt-1 text-xs text-slate-500">Search by name, username, email or account ID.</p></div>
            <span className="rounded-full bg-sky-300/10 px-3 py-1.5 text-xs font-bold text-sky-200">{students.length} shown</span>
          </div>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search students…" className="mt-5 w-full rounded-xl border border-white/10 bg-[#080e1b] px-4 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-sky-300/40" />

          {loading ? <p className="py-12 text-center text-sm text-slate-500">Loading student directory…</p> : error ? (
            <p role="alert" className="mt-5 rounded-xl border border-rose-400/20 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</p>
          ) : students.length === 0 ? (
            <p className="py-12 text-center text-sm text-slate-500">No matching student accounts.</p>
          ) : (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left">
                <thead><tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-slate-500"><th className="px-3 py-3 font-bold">Student</th><th className="px-3 py-3 font-bold">Username</th><th className="px-3 py-3 font-bold">Registered</th><th className="px-3 py-3 font-bold">Last sign-in</th><th className="px-3 py-3 font-bold">Account</th><th className="px-3 py-3 font-bold">Actions</th></tr></thead>
                <tbody>
                  {students.map((student) => (
                    <tr key={student.id} className="border-b border-white/[0.05] last:border-0">
                      <td className="px-3 py-4"><Link href={`/admin/students/${student.id}`} className="text-sm font-bold text-slate-100 hover:text-sky-200">{student.full_name ?? "Name not set"}</Link><p className="mt-1 text-xs text-slate-500">{student.email ?? student.id}</p></td>
                      <td className="px-3 py-4 text-sm text-slate-300">{student.username ? `@${student.username}` : "—"}</td>
                      <td className="px-3 py-4 text-xs text-slate-400">{new Date(student.created_at).toLocaleDateString("en-IN")}</td>
                      <td className="px-3 py-4 text-xs text-slate-400">{student.last_sign_in_at ? new Date(student.last_sign_in_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "Never recorded"}</td>
                      <td className="px-3 py-4"><span className={`rounded-full px-2.5 py-1.5 text-[10px] font-bold uppercase ${student.is_banned ? "bg-rose-400/10 text-rose-300" : "bg-emerald-400/10 text-emerald-300"}`}>{student.is_banned ? "Banned" : "Active"}</span></td>
                      <td className="px-3 py-4">{canManageStudents ? <div className="flex flex-wrap gap-2">{student.is_banned ? <button disabled={busyId === student.id} onClick={() => void changeAccountStatus(student, "unban")} className="rounded-lg bg-emerald-400/10 px-3 py-2 text-[11px] font-bold text-emerald-200 disabled:opacity-50">{busyId === student.id ? "Saving…" : "Lift restriction"}</button> : <><button disabled={busyId === student.id} onClick={() => void changeAccountStatus(student, "ban", "24h")} className="rounded-lg bg-amber-400/10 px-3 py-2 text-[11px] font-bold text-amber-200 disabled:opacity-50">Suspend 24h</button><button disabled={busyId === student.id} onClick={() => void changeAccountStatus(student, "ban", "7d")} className="rounded-lg bg-rose-400/10 px-3 py-2 text-[11px] font-bold text-rose-200 disabled:opacity-50">Suspend 7d</button></>}</div> : <span className="text-xs text-slate-500">View only</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {limited && <p className="mt-4 text-xs text-amber-300">Showing a maximum of 200 records. Refine the search to find accounts outside this page.</p>}
        </section>
      </div>
    </main>
  );
}
