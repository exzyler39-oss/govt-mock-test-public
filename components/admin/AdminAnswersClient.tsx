"use client";

import Link from "@/components/MotionLink";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { getDistinctDisplayMetadata } from "@/lib/display-metadata";

type Answer = {
  id: string;
  question_key: string;
  answer_text: string;
  answer_text_length?: number;
  answer_truncated?: boolean;
  word_count: number;
  awarded_marks: number | null;
  evaluator_notes: string | null;
};
type Submission = {
  id: string;
  student_name: string;
  user_id: string;
  status: string;
  max_marks: number | null;
  blueprint: Record<string, unknown> | null;
  submitted_at: string | null;
  evaluated_at: string | null;
  awarded_marks: number | null;
  evaluator_notes: string | null;
  optional_subject: string | null;
  test_id: number | null;
  total_answer_count?: number;
  answers_truncated?: boolean;
  answers: Answer[];
};

function formatBlueprintSummary(submission: Submission) {
  const blueprint = submission.blueprint;
  return getDistinctDisplayMetadata([
    submission.optional_subject,
    blueprint && typeof blueprint.stage_name === "string"
      ? blueprint.stage_name
      : null,
    blueprint && typeof blueprint.paper_name === "string"
      ? blueprint.paper_name
      : null,
    blueprint && typeof blueprint.session_name === "string"
      ? blueprint.session_name
      : null,
  ]).join(" · ");
}

function EvaluationEditor({ submission, saving, onSave }: { submission: Submission; saving: boolean; onSave: (marks: string, notes: string) => Promise<void> }) {
  const [marks, setMarks] = useState(submission.awarded_marks === null ? "" : String(submission.awarded_marks));
  const [notes, setNotes] = useState(submission.evaluator_notes ?? "");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onSave(marks, notes);
  }

  return <form onSubmit={submit} className="mt-6 space-y-4 border-t border-white/[0.08] pt-5"><h3 className="font-bold">Evaluation</h3>{submission.max_marks!==null&&<p className="text-xs text-slate-500">Maximum marks for this paper: {submission.max_marks}</p>}<label className="block text-xs font-semibold text-slate-400">Total awarded marks<input type="number" min="0" max={submission.max_marks??10000} step="0.25" required value={marks} onChange={(e)=>setMarks(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#080e1b] px-3 py-3 text-sm text-white outline-none focus:border-sky-300/40"/></label><label className="block text-xs font-semibold text-slate-400">Evaluator feedback<textarea maxLength={10000} rows={4} value={notes} onChange={(e)=>setNotes(e.target.value)} placeholder="Write constructive feedback for the student…" className="mt-2 w-full rounded-xl border border-white/10 bg-[#080e1b] px-3 py-3 text-sm leading-6 text-white outline-none focus:border-sky-300/40"/></label><button disabled={saving||["draft","cancelled"].includes(submission.status)} className="rounded-xl border border-emerald-300/20 bg-emerald-400/10 px-5 py-3 text-sm font-bold text-emerald-200 disabled:opacity-40">{saving?"Saving…":"Save evaluation"}</button><p className="text-[10px] leading-5 text-slate-600">Only submitted responses can be evaluated. Marks are validated against the linked paper maximum before saving.</p></form>;
}

export default function AdminAnswersClient() {
  const [items,setItems]=useState<Submission[]>([]);
  const [selected,setSelected]=useState<Submission|null>(null);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [search,setSearch]=useState("");
  const [limited,setLimited]=useState(false);
  const activeController = useRef<AbortController|null>(null);

  const load=useCallback(async(signal?:AbortSignal)=>{
    try{
      const response=await fetch("/api/admin/answers",{cache:"no-store",signal});
      const result=await response.json();
      if(signal?.aborted)return;
      if(!response.ok)throw new Error(result.error??"Unable to load answer submissions.");
      const submissions:Submission[]=result.submissions??[];
      setItems(submissions);
      setLimited(Boolean(result.limited));
      setSelected((current)=>current?submissions.find((x)=>x.id===current.id)??null:submissions[0]??null);
    }catch(cause){if(!signal?.aborted)setError(cause instanceof Error?cause.message:"Unable to load answer submissions.");}
    finally{if(!signal?.aborted)setLoading(false);}
  },[]);
  useEffect(()=>{const controller=new AbortController();activeController.current=controller;async function loadInitial(){try{const response=await fetch("/api/admin/answers",{cache:"no-store",signal:controller.signal});const result=await response.json();if(controller.signal.aborted)return;if(!response.ok)throw new Error(result.error??"Unable to load answer submissions.");const submissions:Submission[]=result.submissions??[];setItems(submissions);setLimited(Boolean(result.limited));setSelected((current)=>current?submissions.find((x)=>x.id===current.id)??null:submissions[0]??null);}catch(cause){if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:"Unable to load answer submissions.");}finally{if(!controller.signal.aborted)setLoading(false);}}void loadInitial();return()=>{const currentController=activeController.current;currentController?.abort();if(activeController.current===currentController)activeController.current=null;};},[]);

  const filtered=items.filter((x)=>[x.student_name,x.status,x.optional_subject??"",x.id].join(" ").toLowerCase().includes(search.toLowerCase()));
  async function saveEvaluation(submissionId:string, marks:string, notes:string){
    const numeric=Number(marks);
    if(!marks.trim()||!Number.isFinite(numeric)||numeric<0||numeric>10000){setError("Enter a valid non-negative marks value.");return;}
    setSaving(true);setError("");setNotice("");
    try{
      const response=await fetch("/api/admin/answers",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:submissionId,marks:numeric,notes})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error??"Unable to save evaluation.");
      setItems((current)=>current.map((x)=>x.id===submissionId?{...x,...result.submission}:x));
      setSelected((current)=>current?.id===submissionId?{...current,...result.submission}:current);
      setNotice("Evaluation saved and added to the audit history.");
    }catch(cause){setError(cause instanceof Error?cause.message:"Unable to save evaluation.");}
    finally{setSaving(false);}
  }

  return <main className="min-h-screen bg-[#070b16] px-4 py-8 text-white sm:px-7 lg:px-10"><div className="mx-auto max-w-[1500px]">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-[11px] font-bold uppercase tracking-[0.25em] text-sky-300">Academic review</p><h1 className="mt-2 text-3xl font-black sm:text-4xl">Descriptive answer checking</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">Review submitted written responses, record marks and evaluator feedback. Every evaluation is permission-checked and audited.</p></div><div className="flex gap-2"><button onClick={()=>{activeController.current?.abort();const controller=new AbortController();activeController.current=controller;setLoading(true);setError("");void load(controller.signal);}} className="rounded-xl border border-sky-300/20 bg-sky-300/10 px-4 py-2.5 text-sm font-semibold text-sky-100">Refresh</button><Link href="/admin" className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-slate-200">← Overview</Link></div></header>
    {error&&<p role="alert" className="mt-5 rounded-xl border border-rose-400/20 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}{notice&&<p role="status" className="mt-5 rounded-xl border border-emerald-300/20 bg-emerald-400/10 p-3 text-sm text-emerald-200">{notice}</p>}{limited&&<p role="status" className="mt-5 rounded-xl border border-amber-300/20 bg-amber-400/10 p-3 text-xs text-amber-200">Showing the latest {items.length} submissions. Older descriptive submissions are omitted to bound payload size.</p>}
    <div className="mt-7 grid gap-5 lg:grid-cols-[minmax(18rem,.75fr)_minmax(0,1.5fr)]">
      <section className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111827]"><div className="border-b border-white/[0.08] p-4"><div className="flex items-center justify-between"><h2 className="font-bold">Submissions</h2><span className="text-xs text-slate-500">{items.length} loaded</span></div><input value={search} onChange={(e)=>setSearch(e.target.value)} placeholder="Search student, subject or ID…" className="mt-4 w-full rounded-xl border border-white/10 bg-[#080e1b] px-3 py-3 text-xs text-white outline-none placeholder:text-slate-600"/></div><div className="max-h-[70vh] space-y-2 overflow-y-auto p-3">{loading?<p className="py-10 text-center text-xs text-slate-500">Loading submissions…</p>:filtered.length===0?<p className="py-10 text-center text-xs text-slate-500">No descriptive submissions available.</p>:filtered.map((item)=><button key={item.id} onClick={()=>setSelected(item)} className={`w-full rounded-xl border p-3 text-left ${selected?.id===item.id?"border-sky-300/30 bg-sky-300/[0.08]":"border-white/[0.06] bg-black/10 hover:bg-white/[0.04]"}`}><div className="flex justify-between gap-2"><span className="text-sm font-bold">{item.student_name}</span><span className="text-[10px] text-sky-200">{item.status}</span></div><p className="mt-1 text-[10px] text-slate-500">{item.optional_subject??"Descriptive paper"} · {item.answers.length} answer(s){item.answers_truncated&&item.total_answer_count?` (of ${item.total_answer_count})`:""}</p><p className="mt-2 truncate text-[10px] text-slate-600">{item.id}</p></button>)}</div></section>
      <section className="min-w-0 rounded-2xl border border-white/[0.08] bg-[#111827] p-5 sm:p-6">{!selected?<div className="grid min-h-72 place-items-center text-center text-sm text-slate-500">Select a submission to review.</div>:<><div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-4"><div><p className="text-xs text-slate-500">Student response</p><h2 className="mt-1 text-xl font-bold">{selected.student_name}</h2><p className="mt-1 text-xs text-slate-500">Submitted {selected.submitted_at?new Date(selected.submitted_at).toLocaleString("en-IN"):"date unavailable"}</p>{formatBlueprintSummary(selected)&&<p className="mt-1 text-xs text-slate-400">Blueprint: {formatBlueprintSummary(selected)}{selected.max_marks!==null?` · Max ${selected.max_marks} marks`:""}</p>}</div><span className="rounded-full bg-sky-300/10 px-3 py-1.5 text-xs font-bold text-sky-200">{selected.status}</span></div>
        {selected.answers_truncated&&<p role="status" className="mt-4 rounded-xl border border-amber-300/20 bg-amber-400/10 p-3 text-xs text-amber-200">Showing the first {selected.answers.length} of {selected.total_answer_count??selected.answers.length} attached answers to keep review loading responsive.</p>}
        <div className="mt-5 space-y-4">{selected.answers.length===0?<p className="py-10 text-center text-sm text-slate-500">No answer text is attached to this submission.</p>:selected.answers.map((answer,index)=><article key={answer.id} className="rounded-xl border border-white/[0.07] bg-black/15 p-4"><div className="flex justify-between gap-2"><h3 className="text-sm font-bold">Answer {index+1} · {answer.question_key}</h3><span className="text-[10px] text-slate-500">{answer.word_count} words</span></div><p className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-slate-300">{answer.answer_text||"No response text."}</p>{answer.answer_truncated&&<p className="mt-2 text-xs text-amber-300">Answer preview truncated to {answer.answer_text.length} of {answer.answer_text_length??answer.answer_text.length} characters.</p>}{answer.awarded_marks!==null&&<p className="mt-3 text-xs text-emerald-300">Recorded marks: {answer.awarded_marks}</p>}{answer.evaluator_notes&&<p className="mt-1 text-xs text-slate-400">Answer notes: {answer.evaluator_notes}</p>}</article>)}</div>
        <EvaluationEditor key={selected.id} submission={selected} saving={saving} onSave={(marks,notes)=>saveEvaluation(selected.id,marks,notes)} /></>}</section>
    </div>
  </div></main>;
}
