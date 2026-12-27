"use client";

import Link from "@/components/MotionLink";
import { useEffect, useMemo, useState } from "react";

type AuditLog = {
  id: string;
  admin_user_id: string;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export default function AdminAuditClient() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/admin/audit", { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Unable to load audit history.");
        setLogs(Array.isArray(result.logs) ? result.logs : []);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to load audit history.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return logs;
    return logs.filter((log) =>
      [log.action, log.target_type, log.target_id ?? "", log.admin_user_id, JSON.stringify(log.metadata ?? {})]
        .join(" ").toLowerCase().includes(term),
    );
  }, [logs, query]);

  return (
    <main className="min-h-screen bg-[#070b16] px-4 py-8 text-white sm:px-7 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-sky-300">Security & accountability</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">Admin audit history</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">A read-only record of privileged actions. Entries are loaded through a permission-checked database function.</p>
          </div>
          <Link href="/admin" className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-white/[0.06]">← Overview</Link>
        </header>

        <section className="mt-8 rounded-2xl border border-white/[0.08] bg-[#111827] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">Recent actions</h2>
              <p className="mt-1 text-xs text-slate-500">Latest 100 records · newest first</p>
            </div>
            <span className="rounded-full bg-sky-300/10 px-3 py-1.5 text-xs font-bold text-sky-200">{filtered.length} records</span>
          </div>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter by action, target or ID…" className="mt-5 w-full rounded-xl border border-white/10 bg-[#080e1b] px-4 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-sky-300/40" />

          {loading ? <p className="py-12 text-center text-sm text-slate-500">Loading audit records…</p> : error ? (
            <p role="alert" className="mt-5 rounded-xl border border-rose-400/20 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</p>
          ) : filtered.length === 0 ? (
            <div className="py-14 text-center">
              <p className="font-semibold text-slate-300">No audit records found</p>
              <p className="mt-2 text-xs text-slate-500">{query ? "Try a different filter." : "Admin actions will appear here as the team uses the control centre."}</p>
            </div>
          ) : (
            <div className="mt-5 space-y-3">
              {filtered.map((log) => (
                <article key={log.id} className="rounded-xl border border-white/[0.07] bg-black/10 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-all text-sm font-bold text-white">{log.action.replaceAll(".", " · ")}</p>
                      <p className="mt-1 text-xs text-slate-400">Target: {log.target_type}{log.target_id ? ` · ${log.target_id}` : ""}</p>
                    </div>
                    <time className="shrink-0 text-[11px] text-slate-500" dateTime={log.created_at}>{new Date(log.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</time>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-500">
                    <span>Actor: {log.admin_user_id}</span>
                    <span>Event ID: {log.id}</span>
                  </div>
                  {log.metadata && <pre className="mt-3 overflow-x-auto rounded-lg bg-black/20 p-3 text-[11px] leading-5 text-slate-400">{JSON.stringify(log.metadata, null, 2)}</pre>}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
