"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatNetworkErrorMessage,
  isAbortError,
  resilientFetch,
} from "@/lib/network-resilience";
import {
  AdminButton,
  AdminInput,
  AdminLinkButton,
  AdminPageHeader,
  AdminSelect,
} from "@/components/admin/AdminUI";

type Column = { key: string; label: string; wide?: boolean; format?: "date" };
type Resource = "exams" | "tests" | "questions" | "results";
type Props = { resource: Resource; title: string; eyebrow: string; description: string; columns: Column[]; };
type Row = Record<string, unknown>;

const endpoints: Record<Resource, string> = {
  exams: "/api/admin/exams",
  tests: "/api/admin/tests",
  questions: "/api/admin/questions",
  results: "/api/admin/results",
};
const rowKeys: Record<Resource, string> = { exams: "exams", tests: "tests", questions: "questions", results: "attempts" };
const dateFormat = (value: unknown) => value ? new Date(String(value)).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
const compact = (value: unknown) => value === null || value === undefined || value === "" ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value);

export function AdminResourcePage({ resource, title, eyebrow, description, columns }: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [groups, setGroups] = useState<Row[]>([]);
  const [subjects, setSubjects] = useState<Row[]>([]);
  const [topics, setTopics] = useState<Row[]>([]);
  const [tests, setTests] = useState<Row[]>([]);
  const [summary, setSummary] = useState<Record<string, number | null> | null>(null);
  const [limited, setLimited] = useState(false);
  const [search, setSearch] = useState("");
  const [testId, setTestId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const activeController = useRef<AbortController | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const params = new URLSearchParams();
      if (resource === "questions" && testId) params.set("testId", testId);
      const response = await resilientFetch(
        `${endpoints[resource]}${params.size ? `?${params}` : ""}`,
        {
          cache: "no-store",
          signal,
          timeoutMs: 15_000,
          retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
        },
      );
      const result = await response.json();
      if (signal?.aborted) return;
      if (!response.ok) throw new Error(result.error ?? "Unable to load this module.");
      if (resource === "exams") {
        setGroups(result.groups ?? []); setRows(result.exams ?? []); setSubjects(result.subjects ?? []); setTopics(result.topics ?? []); setLimited(false);
      } else {
        setRows(result[rowKeys[resource]] ?? []);
        setLimited(Boolean(result.limited));
        if (resource === "tests") setTests(result.exams ?? []);
        if (resource === "questions") setTests(result.tests ?? []);
        if (resource === "results") setSummary(result.summary ?? null);
      }
    } catch (cause) {
      if (!signal?.aborted && !isAbortError(cause)) {
        setError(formatNetworkErrorMessage(cause, "Unable to load this module."));
      }
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [resource, testId]);

  useEffect(() => {
    const controller = new AbortController();
    activeController.current = controller;
    async function loadInitial() {
      try {
        const params = new URLSearchParams();
        if (resource === "questions" && testId) params.set("testId", testId);
        const response = await resilientFetch(
          `${endpoints[resource]}${params.size ? `?${params}` : ""}`,
          {
            cache: "no-store",
            signal: controller.signal,
            timeoutMs: 15_000,
            retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
          },
        );
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(result.error ?? "Unable to load this module.");
        if (resource === "exams") {
          setGroups(result.groups ?? []); setRows(result.exams ?? []); setSubjects(result.subjects ?? []); setTopics(result.topics ?? []); setLimited(false);
        } else {
          setRows(result[rowKeys[resource]] ?? []);
          setLimited(Boolean(result.limited));
          if (resource === "tests") setTests(result.exams ?? []);
          if (resource === "questions") setTests(result.tests ?? []);
          if (resource === "results") setSummary(result.summary ?? null);
        }
      } catch (cause) {
        if (!controller.signal.aborted && !isAbortError(cause)) {
          setError(formatNetworkErrorMessage(cause, "Unable to load this module."));
        }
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
  }, [resource, testId]);
  function refresh() {
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    setLoading(true);
    setError("");
    void load(controller.signal);
  }

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((row) => Object.values(row).some((value) => compact(value).toLowerCase().includes(term)));
  }, [rows, search]);

  async function togglePublish(row: Row) {
    const nextPublished = !row.is_published;
    const label = typeof row.title === "string" ? row.title : `Test #${row.id}`;
    if (!window.confirm(`${nextPublished ? "Publish" : "Unpublish"} "${label}"? This changes whether students can access this test.`)) return;
    setNotice(""); setError("");
    try {
      const response = await fetch("/api/admin/tests", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: row.id, isPublished: nextPublished }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to update publish status.");
      setRows((current) => current.map((item) => item.id === row.id ? { ...item, is_published: result.test.is_published } : item));
      setNotice(`Test ${result.test.is_published ? "published" : "unpublished"} successfully.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update test."); }
  }

  return (
    <main className="min-h-screen bg-[#070b16] px-4 py-8 text-white sm:px-7 lg:px-10">
      <div className="mx-auto max-w-[1500px]">
        <AdminPageHeader
          actions={
            <>
              <AdminButton onClick={refresh} variant="primary">
                Refresh
              </AdminButton>
              <AdminLinkButton href="/admin">← Overview</AdminLinkButton>
            </>
          }
          description={description}
          eyebrow={eyebrow}
          title={title}
        />

        {summary && <section className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{Object.entries(summary).map(([key,value]) => <article key={key} className="rounded-2xl border border-white/[0.08] bg-[#111827] p-5"><p className="text-xs capitalize text-slate-500">{key.replaceAll(/([A-Z])/g," $1")}</p><p className="mt-2 text-3xl font-black">{value === null ? "—" : key === "averageAccuracy" ? `${value}%` : value}</p></article>)}</section>}

        {resource === "exams" && <section className="mt-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[{label:"Exam groups",value:groups.length},{label:"Exams",value:rows.length},{label:"Subjects",value:subjects.length},{label:"Topics",value:topics.length}].map((item)=><article key={item.label} className="rounded-2xl border border-white/[0.08] bg-[#111827] p-5"><p className="text-xs text-slate-500">{item.label}</p><p className="mt-2 text-3xl font-black">{item.value}</p></article>)}</section>}

        {notice && <p role="status" className="mt-5 rounded-xl border border-emerald-300/20 bg-emerald-400/10 p-3 text-sm text-emerald-200">{notice}</p>}
        {error && <p role="alert" className="mt-5 rounded-xl border border-rose-400/20 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}

        <section className="mt-7 rounded-2xl border border-white/[0.08] bg-[#111827] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">{resource === "exams" ? "Exam catalogue" : resource === "tests" ? "Test papers" : resource === "questions" ? "Question bank" : "Recent test attempts"}</h2><p className="mt-1 text-xs text-slate-500">Search and inspect live database records.</p></div><span className="rounded-full bg-sky-300/10 px-3 py-1.5 text-xs font-bold text-sky-200">{filtered.length} records</span></div>
          <div className="mt-5 flex flex-col gap-3 sm:flex-row">
            <AdminInput
              className="min-w-0 flex-1"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search records…"
              value={search}
            />
            {resource === "questions" && (
              <AdminSelect
                className="sm:max-w-xs"
                onChange={(event) => {
                  setLoading(true);
                  setTestId(event.target.value);
                }}
                value={testId}
              >
                <option value="">All tests</option>
                {tests.map((test) => (
                  <option key={String(test.id)} value={String(test.id)}>
                    {String(test.title ?? test.id)}
                  </option>
                ))}
              </AdminSelect>
            )}
          </div>
          {loading ? <p className="py-14 text-center text-sm text-slate-500">Loading live records…</p> : filtered.length === 0 ? <p className="py-14 text-center text-sm text-slate-500">No matching records found.</p> : (
            <div className="mt-5 overflow-x-auto"><table className="w-full min-w-[760px] border-collapse text-left"><thead><tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-slate-500">{columns.map((column)=><th key={column.key} className="px-3 py-3 font-bold">{column.label}</th>)}{resource === "tests" && <th className="px-3 py-3 font-bold">Publishing</th>}</tr></thead><tbody>{filtered.map((row,index)=><tr key={String(row.id ?? index)} className="border-b border-white/[0.05] last:border-0 align-top">{columns.map((column)=><td key={column.key} className={`max-w-[360px] whitespace-pre-wrap break-words px-3 py-4 text-xs text-slate-300 ${column.wide ? "min-w-[260px]" : ""}`}>{column.format === "date" ? dateFormat(row[column.key]) : compact(row[column.key])}</td>)}{resource === "tests" && <td className="px-3 py-4"><button onClick={()=>void togglePublish(row)} className={`rounded-full px-3 py-1.5 text-[10px] font-bold ${row.is_published ? "bg-emerald-400/10 text-emerald-300" : "bg-amber-400/10 text-amber-200"}`}>{row.is_published ? "Published · unpublish" : "Draft · publish"}</button><p className="mt-2 max-w-40 text-[10px] text-slate-600">Publish only after verifying questions and scoring.</p></td>}</tr>)}</tbody></table></div>
          )}
          <p className="mt-4 text-[11px] text-slate-600">Read-only catalogue view. Test publishing is the only write action on this screen; question and exam content edits are deliberately not exposed until validated forms are ready.</p>
          {limited && <p className="mt-2 text-xs text-amber-300" role="status">Showing a maximum of {rows.length} recent records. Any summary metrics above reflect only these loaded records.</p>}
        </section>

        {resource === "exams" && <section className="mt-5 grid gap-4 lg:grid-cols-3">{[{title:"Exam groups",items:groups},{title:"Subjects",items:subjects},{title:"Topics",items:topics}].map((section)=><article key={section.title} className="rounded-2xl border border-white/[0.08] bg-[#111827] p-5"><h3 className="font-bold">{section.title}</h3><div className="mt-3 max-h-64 space-y-2 overflow-y-auto">{section.items.map((item)=><div key={String(item.id)} className="flex items-center justify-between gap-2 rounded-lg bg-black/15 px-3 py-2 text-xs"><span className="min-w-0 truncate text-slate-300">{String(item.name ?? item.slug)}</span><span className={`shrink-0 text-[10px] ${item.is_active ? "text-emerald-300" : "text-slate-500"}`}>{item.is_active ? "Active" : "Inactive"}</span></div>)}</div></article>)}</section>}
      </div>
    </main>
  );
}
