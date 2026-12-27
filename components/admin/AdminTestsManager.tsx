"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTheme } from "@/components/ThemeProvider";
import {
  AdminButton,
  AdminInput,
  AdminLinkButton,
  AdminPageHeader,
  AdminSelect,
} from "@/components/admin/AdminUI";

type ExamRow = {
  id: number;
  name: string;
  slug: string;
  display_order: number;
  is_active: boolean | null;
};

type BlueprintSection = {
  section_code: string;
  section_name: string;
  question_count: number | null;
  duration_minutes: number | null;
  correct_marks: number | null;
  negative_marks: number | null;
  metadata?: Record<string, unknown> | null;
};

type BlueprintRow = {
  id: number | string;
  exam_id: number;
  stage_name: string | null;
  paper_code: string | null;
  paper_name: string | null;
  session_code: string | null;
  session_name: string | null;
  duration_minutes: number | null;
  total_questions: number | null;
  correct_marks: number | null;
  negative_marks: number | null;
  timing_mode: string | null;
  is_skill_test: boolean;
  sections: BlueprintSection[];
};

type CategoryRow = {
  exam_id: number;
  code: string;
  name: string;
};

type SectionDraft = {
  name: string;
  question_count: number;
  duration_minutes: string;
  marks_per_question: number;
  negative_marks: number;
  qualifying_only: boolean;
};

type TestRow = {
  id: number;
  exam_id: number;
  title: string;
  slug: string;
  duration_minutes: number;
  total_questions: number;
  marks_per_question: number;
  negative_marks: number;
  is_published: boolean;
  access_type: "free" | "premium";
  stage_name: string | null;
  paper: string | null;
  session: string | null;
  timing_mode: "overall" | "sectional";
  section_order_sequential: boolean;
  allow_section_navigation: boolean;
  content_category: string;
  difficulty_level: "easy" | "moderate" | "hard";
  display_order: number;
  sections: Array<Record<string, unknown>>;
};

type TestFormState = {
  id: number | null;
  exam_id: string;
  title: string;
  slug_suffix: string;
  content_category: string;
  access_type: "free" | "premium";
  difficulty_level: "easy" | "moderate" | "hard";
  stage_name: string;
  paper: string;
  session: string;
  duration_minutes: number;
  total_questions: number;
  marks_per_question: number;
  negative_marks: number;
  timing_mode: "overall" | "sectional";
  section_order_sequential: boolean;
  allow_section_navigation: boolean;
  sections: SectionDraft[];
};

const defaultForm: TestFormState = {
  id: null,
  exam_id: "",
  title: "",
  slug_suffix: "",
  content_category: "general_mock",
  access_type: "free",
  difficulty_level: "moderate",
  stage_name: "Tier 2",
  paper: "Paper I",
  session: "Session I",
  duration_minutes: 135,
  total_questions: 150,
  marks_per_question: 3,
  negative_marks: 1,
  timing_mode: "sectional",
  section_order_sequential: false,
  allow_section_navigation: true,
  sections: [
    {
      name: "Mathematical Abilities & Reasoning",
      question_count: 60,
      duration_minutes: "60",
      marks_per_question: 3,
      negative_marks: 1,
      qualifying_only: false,
    },
    {
      name: "English Language & General Awareness",
      question_count: 70,
      duration_minutes: "60",
      marks_per_question: 3,
      negative_marks: 1,
      qualifying_only: false,
    },
    {
      name: "Computer Knowledge Module",
      question_count: 20,
      duration_minutes: "15",
      marks_per_question: 3,
      negative_marks: 1,
      qualifying_only: true,
    },
  ],
};

export default function AdminTestsManager() {
  const { resolvedTheme, isDark } = useTheme();
  const pureBlack = resolvedTheme === "pure-black";
  const panelClass = pureBlack
    ? "border-white/15 bg-black text-white"
    : isDark
      ? "border-white/10 bg-[#0b1629]/90 text-white"
      : "border-slate-200 bg-white text-slate-900 shadow-sm";
  const subPanelClass = pureBlack
    ? "border-white/10 bg-zinc-950"
    : isDark
      ? "border-white/10 bg-[#07101f]"
      : "border-slate-200 bg-slate-50";

  const [tests, setTests] = useState<TestRow[]>([]);
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [blueprints, setBlueprints] = useState<BlueprintRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [questionCounts, setQuestionCounts] = useState<Record<number, number>>(
    {},
  );
  const [attemptCounts, setAttemptCounts] = useState<Record<number, number>>(
    {},
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Filters
  const [filterExamId, setFilterExamId] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [search, setSearch] = useState("");

  // Create / Edit form
  const [showEditor, setShowEditor] = useState(false);
  const [form, setForm] = useState<TestFormState>(defaultForm);
  const [saving, setSaving] = useState(false);

  const buildQuery = useCallback(() => {
    const params = new URLSearchParams();
    if (filterExamId) params.set("examId", filterExamId);
    return params.toString();
  }, [filterExamId]);

  const reloadTests = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = buildQuery();
      const response = await fetch(`/api/admin/tests${qs ? `?${qs}` : ""}`, {
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to load tests.");
      }
      setTests(Array.isArray(payload.tests) ? payload.tests : []);
      setExams(Array.isArray(payload.exams) ? payload.exams : []);
      setBlueprints(
        Array.isArray(payload.blueprints) ? payload.blueprints : [],
      );
      setCategories(
        Array.isArray(payload.categories) ? payload.categories : [],
      );
      setQuestionCounts(payload.questionCounts ?? {});
      setAttemptCounts(payload.attemptCounts ?? {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load tests.");
    } finally {
      setLoading(false);
    }
  }, [buildQuery]);

  useEffect(() => {
    let active = true;
    const qs = buildQuery();
    fetch(`/api/admin/tests${qs ? `?${qs}` : ""}`, { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error ?? "Unable to load tests.");
        }
        if (!active) return;
        setTests(Array.isArray(payload.tests) ? payload.tests : []);
        setExams(Array.isArray(payload.exams) ? payload.exams : []);
        setBlueprints(
          Array.isArray(payload.blueprints) ? payload.blueprints : [],
        );
        setCategories(
          Array.isArray(payload.categories) ? payload.categories : [],
        );
        setQuestionCounts(payload.questionCounts ?? {});
        setAttemptCounts(payload.attemptCounts ?? {});
        setError("");
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Unable to load tests.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [buildQuery]);

  const examMap = useMemo(
    () => new Map(exams.map((e) => [Number(e.id), e])),
    [exams],
  );

  const filteredTests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tests.filter((t) => {
      if (filterStatus === "published" && !t.is_published) return false;
      if (filterStatus === "draft" && t.is_published) return false;
      if (filterCategory && t.content_category !== filterCategory) return false;
      if (q) {
        const examName = examMap.get(t.exam_id)?.name ?? "";
        const haystack = `${t.title} ${t.slug} ${examName} ${t.paper ?? ""} ${t.stage_name ?? ""}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [examMap, filterCategory, filterStatus, search, tests]);

  const selectedExamBlueprints = useMemo(
    () => blueprints.filter((bp) => String(bp.exam_id) === form.exam_id),
    [blueprints, form.exam_id],
  );

  const selectedExamCategories = useMemo(() => {
    const list = categories.filter((c) => String(c.exam_id) === form.exam_id);
    if (list.length > 0) return list;
    return [
      { exam_id: 0, code: "general_mock", name: "General Mock Test" },
      { exam_id: 0, code: "pyq", name: "PYQs" },
      { exam_id: 0, code: "most_expected", name: "Most Expected" },
    ];
  }, [categories, form.exam_id]);

  function applyBlueprintPreset(bp: BlueprintRow) {
    const mappedSections: SectionDraft[] =
      bp.sections.length > 0
        ? bp.sections.map((s) => {
            const meta = s.metadata ?? {};
            const qual =
              meta.qualification_type === "qualifying" ||
              meta.qualifying === true;
            return {
              name: s.section_name,
              question_count: Number(s.question_count ?? 25),
              duration_minutes:
                s.duration_minutes !== null ? String(s.duration_minutes) : "",
              marks_per_question: Number(
                s.correct_marks ?? bp.correct_marks ?? 2,
              ),
              negative_marks: Number(
                s.negative_marks ?? bp.negative_marks ?? 0.5,
              ),
              qualifying_only: qual,
            };
          })
        : [
            {
              name: bp.paper_name ?? "Main Paper",
              question_count: Number(bp.total_questions ?? 100),
              duration_minutes:
                bp.duration_minutes !== null ? String(bp.duration_minutes) : "",
              marks_per_question: Number(bp.correct_marks ?? 2) || 2,
              negative_marks: Number(bp.negative_marks ?? 0.5) || 0,
              qualifying_only: false,
            },
          ];

    const totalQ = mappedSections.reduce((sum, s) => sum + s.question_count, 0);
    setForm((prev) => ({
      ...prev,
      stage_name: bp.stage_name ?? "",
      paper: bp.paper_name ?? "",
      session: bp.session_name ?? "",
      duration_minutes: Number(bp.duration_minutes ?? prev.duration_minutes),
      total_questions: totalQ > 0 ? totalQ : prev.total_questions,
      marks_per_question: Number(bp.correct_marks ?? 2) || 2,
      negative_marks: Number(bp.negative_marks ?? 0.5) || 0,
      timing_mode:
        bp.timing_mode === "sectioned" || bp.timing_mode === "sessioned"
          ? "sectional"
          : "overall",
      sections: mappedSections,
    }));
  }

  function openCreateForm() {
    const mainsExam = exams.find((e) => e.slug === "ssc-cgl-mains");
    const defaultExamId = filterExamId
      ? filterExamId
      : mainsExam
        ? String(mainsExam.id)
        : exams[0]
          ? String(exams[0].id)
          : "";
    const bp = blueprints.find(
      (b) => String(b.exam_id) === defaultExamId && !b.is_skill_test,
    );
    setForm({
      ...defaultForm,
      id: null,
      exam_id: defaultExamId,
    });
    if (bp) {
      setTimeout(() => applyBlueprintPreset(bp), 0);
    }
    setNotice("");
    setError("");
    setShowEditor(true);
  }

  function openEditForm(test: TestRow) {
    const parsedSections: SectionDraft[] =
      Array.isArray(test.sections) && test.sections.length > 0
        ? test.sections.map((s, idx) => ({
            name: String(s.name ?? `Section ${idx + 1}`),
            question_count: Number(s.question_count ?? test.total_questions),
            duration_minutes:
              typeof s.duration_minutes === "number" && s.duration_minutes > 0
                ? String(s.duration_minutes)
                : typeof s.duration_seconds === "number" && s.duration_seconds > 0
                  ? String(Math.round(s.duration_seconds / 60))
                  : "",
            marks_per_question: Number(
              s.marks_per_question ?? test.marks_per_question,
            ),
            negative_marks: Number(s.negative_marks ?? test.negative_marks),
            qualifying_only: s.qualifying_only === true,
          }))
        : [
            {
              name: "General Section",
              question_count: Number(test.total_questions),
              duration_minutes: "",
              marks_per_question: Number(test.marks_per_question),
              negative_marks: Number(test.negative_marks),
              qualifying_only: false,
            },
          ];

    setForm({
      id: test.id,
      exam_id: String(test.exam_id),
      title: test.title,
      slug_suffix: test.slug,
      content_category: test.content_category || "general_mock",
      access_type: test.access_type,
      difficulty_level: test.difficulty_level || "moderate",
      stage_name: test.stage_name ?? "",
      paper: test.paper ?? "",
      session: test.session ?? "",
      duration_minutes: Number(test.duration_minutes),
      total_questions: Number(test.total_questions),
      marks_per_question: Number(test.marks_per_question),
      negative_marks: Number(test.negative_marks),
      timing_mode: test.timing_mode || "overall",
      section_order_sequential: test.section_order_sequential === true,
      allow_section_navigation: test.allow_section_navigation !== false,
      sections: parsedSections,
    });
    setNotice("");
    setError("");
    setShowEditor(true);
  }

  async function saveTest() {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const isEdit = form.id !== null;
      const totalFromSections = form.sections.reduce(
        (sum, s) => sum + (Number(s.question_count) || 0),
        0,
      );
      const response = await fetch("/api/admin/tests", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: form.id,
          exam_id: Number(form.exam_id),
          title: form.title,
          slug_suffix: form.slug_suffix,
          content_category: form.content_category,
          access_type: form.access_type,
          difficulty_level: form.difficulty_level,
          stage_name: form.stage_name,
          paper: form.paper,
          session: form.session,
          duration_minutes: Number(form.duration_minutes),
          total_questions:
            totalFromSections > 0
              ? totalFromSections
              : Number(form.total_questions),
          marks_per_question: Number(form.marks_per_question),
          negative_marks: Number(form.negative_marks),
          timing_mode: form.timing_mode,
          section_order_sequential: form.section_order_sequential,
          allow_section_navigation: form.allow_section_navigation,
          sections: form.sections.map((s) => ({
            name: s.name,
            question_count: Number(s.question_count) || 1,
            duration_minutes: s.duration_minutes
              ? Number(s.duration_minutes)
              : null,
            marks_per_question: Number(s.marks_per_question),
            negative_marks: Number(s.negative_marks),
            qualifying_only: s.qualifying_only,
          })),
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to save mock test.");
      }
      setShowEditor(false);
      setNotice(
        isEdit
          ? `Updated mock test "${payload.test?.title ?? form.title}".`
          : `Created draft mock test "${payload.test?.title ?? form.title}".`,
      );
      await reloadTests();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save mock test.");
    } finally {
      setSaving(false);
    }
  }

  async function togglePublish(test: TestRow) {
    const nextPublished = !test.is_published;
    setNotice("");
    setError("");
    try {
      const response = await fetch("/api/admin/tests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: test.id, isPublished: nextPublished }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to update publish status.");
      }
      setTests((prev) =>
        prev.map((row) =>
          row.id === test.id ? { ...row, is_published: nextPublished } : row,
        ),
      );
      setNotice(
        `Test "${test.title}" ${nextPublished ? "published" : "archived (unpublished)"}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update test.");
    }
  }

  async function deleteOrArchiveTest(test: TestRow, archiveOnly = false) {
    setNotice("");
    setError("");
    try {
      const response = await fetch(
        `/api/admin/tests?id=${test.id}${archiveOnly ? "&archive=1" : ""}`,
        { method: "DELETE" },
      );
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to remove test.");
      }
      if (archiveOnly) {
        setTests((prev) =>
          prev.map((row) =>
            row.id === test.id ? { ...row, is_published: false } : row,
          ),
        );
        setNotice(`Archived "${test.title}". Historical attempts remain intact.`);
      } else {
        setTests((prev) => prev.filter((row) => row.id !== test.id));
        setNotice(`Deleted unused draft test "${test.title}".`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete test.");
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Content Management"
        title="Mock Test Management & Configuration"
        description="Create, edit, publish, archive, and configure exam patterns across SSC CGL Prelims (Tier 1), SSC CGL Mains (Tier 2), and all active examinations."
        actions={
          <div className="flex flex-wrap gap-2">
            <AdminLinkButton href="/admin">← Overview</AdminLinkButton>
            <AdminButton variant="secondary" onClick={() => void reloadTests()}>
              Refresh
            </AdminButton>
            <AdminButton variant="primary" onClick={openCreateForm}>
              + Create Mock Test
            </AdminButton>
          </div>
        }
      />

      {/* Filter Bar */}
      <section className={`rounded-2xl border p-4 space-y-3 ${panelClass}`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <AdminInput
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, slug, exam, or paper..."
          />
          <AdminSelect
            value={filterExamId}
            onChange={(e) => setFilterExamId(e.target.value)}
          >
            <option value="">All Examinations</option>
            {exams.map((exam) => (
              <option key={exam.id} value={String(exam.id)}>
                {exam.name} ({exam.slug})
              </option>
            ))}
          </AdminSelect>
          <AdminSelect
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="">Published + Drafts</option>
            <option value="published">Published Only</option>
            <option value="draft">Draft / Archived Only</option>
          </AdminSelect>
          <AdminSelect
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
          >
            <option value="">All Categories</option>
            <option value="general_mock">General Mock Test</option>
            <option value="pyq">PYQs</option>
            <option value="most_expected">Most Expected</option>
          </AdminSelect>
        </div>
      </section>

      {notice && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
        >
          {error}
        </div>
      )}

      {/* Create / Edit Test Drawer */}
      {showEditor && (
        <section className={`rounded-2xl border p-5 space-y-5 ${panelClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">
                {form.id
                  ? `Edit Test #${form.id} Configuration`
                  : "Create New Mock Test Paper"}
              </h2>
              <p className="text-xs opacity-75">
                Admin settings act as the single source of truth for runtime
                sections, duration, and scoring.
              </p>
            </div>
            <AdminButton variant="quiet" onClick={() => setShowEditor(false)}>
              Cancel
            </AdminButton>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <AdminSelect
              value={form.exam_id}
              disabled={form.id !== null}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, exam_id: e.target.value }))
              }
            >
              <option value="">Select Exam</option>
              {exams.map((exam) => (
                <option key={exam.id} value={String(exam.id)}>
                  {exam.name} ({exam.slug})
                </option>
              ))}
            </AdminSelect>

            <AdminInput
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Test title (e.g. SSC CGL Mains Tier 2 Mock 01)"
            />

            <AdminSelect
              value={form.content_category}
              onChange={(e) =>
                setForm({ ...form, content_category: e.target.value })
              }
            >
              {selectedExamCategories.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </AdminSelect>
          </div>

          {/* Blueprint Presets */}
          {selectedExamBlueprints.length > 0 && (
            <div className={`rounded-xl border p-3 ${subPanelClass}`}>
              <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">
                Load Official Pattern Preset (Optional — Fully Editable Below)
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {selectedExamBlueprints.map((bp) => (
                  <button
                    key={String(bp.id)}
                    type="button"
                    onClick={() => applyBlueprintPreset(bp)}
                    className="rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20"
                  >
                    {[bp.stage_name, bp.paper_name, bp.session_name]
                      .filter(Boolean)
                      .join(" · ") || "Default Pattern"}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <AdminInput
              value={form.stage_name}
              onChange={(e) => setForm({ ...form, stage_name: e.target.value })}
              placeholder="Stage (e.g. Tier 2)"
            />
            <AdminInput
              value={form.paper}
              onChange={(e) => setForm({ ...form, paper: e.target.value })}
              placeholder="Paper (e.g. Paper I)"
            />
            <AdminInput
              value={form.session}
              onChange={(e) => setForm({ ...form, session: e.target.value })}
              placeholder="Session (optional)"
            />
            <AdminSelect
              value={form.access_type}
              onChange={(e) =>
                setForm({
                  ...form,
                  access_type: e.target.value as "free" | "premium",
                })
              }
            >
              <option value="free">Free Access</option>
              <option value="premium">Premium Access</option>
            </AdminSelect>
            <AdminSelect
              value={form.difficulty_level}
              onChange={(e) =>
                setForm({
                  ...form,
                  difficulty_level: e.target.value as
                    | "easy"
                    | "moderate"
                    | "hard",
                })
              }
            >
              <option value="easy">Easy</option>
              <option value="moderate">Moderate</option>
              <option value="hard">Hard</option>
            </AdminSelect>
            <AdminSelect
              value={form.timing_mode}
              onChange={(e) =>
                setForm({
                  ...form,
                  timing_mode: e.target.value as "overall" | "sectional",
                })
              }
            >
              <option value="overall">Overall Timer</option>
              <option value="sectional">Sectional Timers</option>
            </AdminSelect>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <label className="text-xs space-y-1">
              <span className="opacity-75">Total Duration (min)</span>
              <AdminInput
                type="number"
                min={1}
                value={form.duration_minutes}
                onChange={(e) =>
                  setForm({ ...form, duration_minutes: Number(e.target.value) })
                }
              />
            </label>
            <label className="text-xs space-y-1">
              <span className="opacity-75">Default Marks (+ve)</span>
              <AdminInput
                type="number"
                step="0.25"
                min={0.25}
                value={form.marks_per_question}
                onChange={(e) =>
                  setForm({
                    ...form,
                    marks_per_question: Number(e.target.value),
                  })
                }
              />
            </label>
            <label className="text-xs space-y-1">
              <span className="opacity-75">Default Negative Marks (-ve)</span>
              <AdminInput
                type="number"
                step="0.25"
                min={0}
                value={form.negative_marks}
                onChange={(e) =>
                  setForm({ ...form, negative_marks: Number(e.target.value) })
                }
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold pt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.section_order_sequential}
                onChange={(e) =>
                  setForm({
                    ...form,
                    section_order_sequential: e.target.checked,
                    allow_section_navigation: !e.target.checked,
                  })
                }
                className="accent-cyan-500"
              />
              Lock Sequential Sections
            </label>
          </div>

          {/* Configurable Sections List */}
          <div className={`rounded-xl border p-4 space-y-3 ${subPanelClass}`}>
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-violet-400">
                Sections & Modules ({form.sections.length})
              </p>
              <AdminButton
                variant="secondary"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    sections: [
                      ...prev.sections,
                      {
                        name: `Section ${prev.sections.length + 1}`,
                        question_count: 25,
                        duration_minutes:
                          prev.timing_mode === "sectional" ? "30" : "",
                        marks_per_question: prev.marks_per_question,
                        negative_marks: prev.negative_marks,
                        qualifying_only: false,
                      },
                    ],
                  }))
                }
              >
                + Add Section
              </AdminButton>
            </div>

            {form.sections.map((section, idx) => (
              <div
                key={idx}
                className="grid gap-2 sm:grid-cols-6 items-center border-t border-white/10 pt-2"
              >
                <AdminInput
                  value={section.name}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      sections: prev.sections.map((s, i) =>
                        i === idx ? { ...s, name: e.target.value } : s,
                      ),
                    }))
                  }
                  placeholder="Section Name"
                  className="sm:col-span-2"
                />
                <AdminInput
                  type="number"
                  min={1}
                  value={section.question_count}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      sections: prev.sections.map((s, i) =>
                        i === idx
                          ? { ...s, question_count: Number(e.target.value) }
                          : s,
                      ),
                    }))
                  }
                  placeholder="Questions"
                />
                <AdminInput
                  type="number"
                  min={1}
                  value={section.duration_minutes}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      sections: prev.sections.map((s, i) =>
                        i === idx
                          ? { ...s, duration_minutes: e.target.value }
                          : s,
                      ),
                    }))
                  }
                  placeholder="Min (optional)"
                />
                <div className="flex gap-1">
                  <AdminInput
                    type="number"
                    step="0.25"
                    min={0.25}
                    value={section.marks_per_question}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        sections: prev.sections.map((s, i) =>
                          i === idx
                            ? {
                                ...s,
                                marks_per_question: Number(e.target.value),
                              }
                            : s,
                        ),
                      }))
                    }
                    placeholder="+M"
                  />
                  <AdminInput
                    type="number"
                    step="0.25"
                    min={0}
                    value={section.negative_marks}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        sections: prev.sections.map((s, i) =>
                          i === idx
                            ? { ...s, negative_marks: Number(e.target.value) }
                            : s,
                        ),
                      }))
                    }
                    placeholder="-M"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={section.qualifying_only}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          sections: prev.sections.map((s, i) =>
                            i === idx
                              ? { ...s, qualifying_only: e.target.checked }
                              : s,
                          ),
                        }))
                      }
                    />
                    Qualifying
                  </label>
                  {form.sections.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          sections: prev.sections.filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-xs text-rose-400 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <AdminButton variant="quiet" onClick={() => setShowEditor(false)}>
              Cancel
            </AdminButton>
            <AdminButton
              variant="primary"
              disabled={saving}
              onClick={() => void saveTest()}
            >
              {saving
                ? "Saving..."
                : form.id
                  ? "Save Configuration"
                  : "Create Draft Test"}
            </AdminButton>
          </div>
        </section>
      )}

      {/* Tests Table */}
      <section className={`rounded-2xl border p-4 space-y-3 ${panelClass}`}>
        {loading ? (
          <p className="py-8 text-center text-sm opacity-70">
            Loading mock tests...
          </p>
        ) : filteredTests.length === 0 ? (
          <p className="py-8 text-center text-sm opacity-70">
            No mock tests match your current filters.
          </p>
        ) : (
          <div className="space-y-3">
            {filteredTests.map((t) => {
              const examName = examMap.get(t.exam_id)?.name ?? `Exam #${t.exam_id}`;
              const loadedQ = questionCounts[t.id] ?? 0;
              const attemptCount = attemptCounts[t.id] ?? 0;
              return (
                <article
                  key={t.id}
                  className={`rounded-xl border p-4 ${subPanelClass}`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                        <span className="rounded bg-cyan-500/15 px-2 py-0.5 text-cyan-400">
                          {examName}
                        </span>
                        <span className="rounded border border-white/10 px-2 py-0.5">
                          #{t.id} · {t.slug}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 ${
                            t.is_published
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-amber-500/15 text-amber-300"
                          }`}
                        >
                          {t.is_published ? "Published" : "Draft / Archived"}
                        </span>
                        <span className="rounded bg-violet-500/15 px-2 py-0.5 text-violet-300 capitalize">
                          {t.access_type}
                        </span>
                      </div>
                      <h3 className="text-sm sm:text-base font-bold">
                        {t.title}
                      </h3>
                      <div className="flex flex-wrap gap-3 text-xs opacity-75">
                        <span>
                          {loadedQ}/{t.total_questions} Questions added
                        </span>
                        <span>{t.duration_minutes} min ({t.timing_mode})</span>
                        <span>
                          +{t.marks_per_question} / -{t.negative_marks}
                        </span>
                        {t.paper && <span>{t.paper}</span>}
                        {attemptCount > 0 && (
                          <span>{attemptCount} student attempts</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 shrink-0">
                      <Link
                        href={`/admin/questions?testId=${t.id}`}
                        className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20"
                      >
                        Manage Questions ({loadedQ})
                      </Link>
                      <AdminButton
                        variant="secondary"
                        onClick={() => openEditForm(t)}
                      >
                        Edit Config
                      </AdminButton>
                      <AdminButton
                        variant="quiet"
                        onClick={() => void togglePublish(t)}
                      >
                        {t.is_published ? "Archive" : "Publish"}
                      </AdminButton>
                      <AdminButton
                        variant="danger"
                        onClick={() =>
                          void deleteOrArchiveTest(t, attemptCount > 0)
                        }
                      >
                        {attemptCount > 0 ? "Archive Safe" : "Delete"}
                      </AdminButton>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
