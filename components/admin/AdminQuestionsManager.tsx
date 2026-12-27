"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTheme } from "@/components/ThemeProvider";
import {
  AdminButton,
  AdminInput,
  AdminPageHeader,
  AdminSelect,
} from "@/components/admin/AdminUI";

type ExamRow = {
  id: number;
  slug: string;
  name: string;
  is_active: boolean | null;
};

type SubjectRow = {
  id: number;
  exam_id: number;
  name: string;
  slug: string;
  is_active: boolean | null;
};

type TopicRow = {
  id: number;
  exam_id: number;
  subject_id: number;
  name: string;
  slug: string;
  is_active: boolean | null;
};

type TestRow = {
  id: number;
  exam_id: number;
  title: string;
  is_published: boolean | null;
};

type QuestionRow = {
  id: number;
  test_id: number;
  question_number: number;
  section: string | null;
  question_text: string;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  correct_option: string | null;
  explanation: string | null;
  passage: string | null;
  difficulty: "easy" | "medium" | "hard";
  is_published: boolean;
  topic_ids: number[];
  duplicate_count: number;
};

type QuestionFormState = {
  id: number | null;
  test_id: string;
  question_number: string;
  section: string;
  difficulty: "easy" | "medium" | "hard";
  is_published: boolean;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_option: "A" | "B" | "C" | "D";
  explanation: string;
  passage: string;
  topic_ids: number[];
};

const emptyForm: QuestionFormState = {
  id: null,
  test_id: "",
  question_number: "",
  section: "General Awareness",
  difficulty: "medium",
  is_published: true,
  question_text: "",
  option_a: "",
  option_b: "",
  option_c: "",
  option_d: "",
  correct_option: "A",
  explanation: "",
  passage: "",
  topic_ids: [],
};

export default function AdminQuestionsManager({
  initialTestId = "",
  initialExamId = "",
}: {
  initialTestId?: string;
  initialExamId?: string;
} = {}) {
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

  const [questions, setQuestions] = useState<QuestionRow[]>([]);
  const [tests, setTests] = useState<TestRow[]>([]);
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [topics, setTopics] = useState<TopicRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [duplicateClusterCount, setDuplicateClusterCount] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  // Filters
  const [filterTestId, setFilterTestId] = useState(initialTestId);
  const [filterExamId, setFilterExamId] = useState(initialExamId);
  const [filterSubjectId, setFilterSubjectId] = useState("");
  const [filterTopicId, setFilterTopicId] = useState("");
  const [filterDifficulty, setFilterDifficulty] = useState("");
  const [filterPublished, setFilterPublished] = useState("");
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  // Question Editor Modal/Drawer
  const [showEditor, setShowEditor] = useState(false);
  const [form, setForm] = useState<QuestionFormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [duplicateMatches, setDuplicateMatches] = useState<
    Array<{ id: number; test_id: number; question_text: string }>
  >([]);

  // Subject/Topic Manager Drawer
  const [showTopicManager, setShowTopicManager] = useState(false);
  const [newEntityType, setNewEntityType] = useState<"subject" | "topic">(
    "topic",
  );
  const [newEntityExamId, setNewEntityExamId] = useState("");
  const [newEntitySubjectId, setNewEntitySubjectId] = useState("");
  const [newEntityName, setNewEntityName] = useState("");
  const [savingEntity, setSavingEntity] = useState(false);

  const buildQueryParams = useCallback(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: "25" });
    if (filterTestId) params.set("testId", filterTestId);
    if (filterExamId) params.set("examId", filterExamId);
    if (filterSubjectId) params.set("subjectId", filterSubjectId);
    if (filterTopicId) params.set("topicId", filterTopicId);
    if (filterDifficulty) params.set("difficulty", filterDifficulty);
    if (filterPublished) params.set("published", filterPublished);
    if (duplicatesOnly) params.set("duplicatesOnly", "1");
    if (search.trim()) params.set("search", search.trim());
    return params;
  }, [
    duplicatesOnly,
    filterDifficulty,
    filterExamId,
    filterPublished,
    filterSubjectId,
    filterTestId,
    filterTopicId,
    page,
    search,
  ]);

  const loadQuestions = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = buildQueryParams();
      const response = await fetch(`/api/admin/questions?${params.toString()}`, {
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to load question bank.");
      }
      setQuestions(Array.isArray(payload.questions) ? payload.questions : []);
      setTests(Array.isArray(payload.tests) ? payload.tests : []);
      setExams(Array.isArray(payload.exams) ? payload.exams : []);
      setSubjects(Array.isArray(payload.subjects) ? payload.subjects : []);
      setTopics(Array.isArray(payload.topics) ? payload.topics : []);
      setTotalCount(Number(payload.totalCount ?? 0));
      setDuplicateClusterCount(Number(payload.duplicateClusterCount ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load question bank.");
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams]);

  useEffect(() => {
    let active = true;
    const params = buildQueryParams();
    fetch(`/api/admin/questions?${params.toString()}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error ?? "Unable to load question bank.");
        }
        if (!active) return;
        setQuestions(Array.isArray(payload.questions) ? payload.questions : []);
        setTests(Array.isArray(payload.tests) ? payload.tests : []);
        setExams(Array.isArray(payload.exams) ? payload.exams : []);
        setSubjects(Array.isArray(payload.subjects) ? payload.subjects : []);
        setTopics(Array.isArray(payload.topics) ? payload.topics : []);
        setTotalCount(Number(payload.totalCount ?? 0));
        setDuplicateClusterCount(Number(payload.duplicateClusterCount ?? 0));
        setError("");
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Unable to load question bank.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [buildQueryParams]);

  const testMap = useMemo(
    () => new Map(tests.map((t) => [Number(t.id), t])),
    [tests],
  );
  const topicMap = useMemo(
    () => new Map(topics.map((t) => [Number(t.id), t])),
    [topics],
  );
  const subjectMap = useMemo(
    () => new Map(subjects.map((s) => [Number(s.id), s])),
    [subjects],
  );
  const examMap = useMemo(
    () => new Map(exams.map((e) => [Number(e.id), e])),
    [exams],
  );

  const visibleSubjects = useMemo(
    () =>
      filterExamId
        ? subjects.filter((s) => String(s.exam_id) === filterExamId)
        : subjects,
    [filterExamId, subjects],
  );

  const visibleTopics = useMemo(
    () =>
      topics.filter((t) => {
        if (filterExamId && String(t.exam_id) !== filterExamId) return false;
        if (filterSubjectId && String(t.subject_id) !== filterSubjectId) return false;
        return true;
      }),
    [filterExamId, filterSubjectId, topics],
  );

  function openCreateForm() {
    setForm({
      ...emptyForm,
      test_id: filterTestId || (tests[0] ? String(tests[0].id) : ""),
      question_number: "",
    });
    setDuplicateMatches([]);
    setShowEditor(true);
  }

  function openEditForm(q: QuestionRow) {
    setForm({
      id: q.id,
      test_id: String(q.test_id),
      question_number: String(q.question_number ?? ""),
      section: q.section ?? "General Awareness",
      difficulty: q.difficulty ?? "medium",
      is_published: q.is_published !== false,
      question_text: q.question_text ?? "",
      option_a: q.option_a ?? "",
      option_b: q.option_b ?? "",
      option_c: q.option_c ?? "",
      option_d: q.option_d ?? "",
      correct_option:
        (q.correct_option?.toUpperCase() as "A" | "B" | "C" | "D") || "A",
      explanation: q.explanation ?? "",
      passage: q.passage ?? "",
      topic_ids: Array.isArray(q.topic_ids) ? q.topic_ids : [],
    });
    setDuplicateMatches([]);
    setShowEditor(true);
  }

  async function saveQuestion(allowDuplicate = false) {
    setSaving(true);
    setError("");
    setStatusMessage("");
    try {
      const isEdit = form.id !== null;
      const response = await fetch("/api/admin/questions", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          test_id: Number(form.test_id),
          question_number:
            form.question_number.trim() && Number(form.question_number) > 0
              ? Number(form.question_number)
              : undefined,
          allowDuplicate,
        }),
      });
      const payload = await response.json();
      if (response.status === 409 && payload.code === "DUPLICATE_QUESTION") {
        setDuplicateMatches(
          Array.isArray(payload.duplicates) ? payload.duplicates : [],
        );
        return;
      }
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to save question.");
      }
      setShowEditor(false);
      setDuplicateMatches([]);
      setStatusMessage(
        isEdit
          ? `Updated question #${form.id}.`
          : `Created question #${payload.question?.id}.`,
      );
      await loadQuestions();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save question.");
    } finally {
      setSaving(false);
    }
  }

  async function togglePublished(q: QuestionRow) {
    setError("");
    try {
      const response = await fetch("/api/admin/questions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: q.id,
          is_published: !q.is_published,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to update publish state.");
      }
      setQuestions((prev) =>
        prev.map((row) =>
          row.id === q.id ? { ...row, is_published: !q.is_published } : row,
        ),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to toggle publish state.",
      );
    }
  }

  async function handleDelete(questionId: number) {
    setError("");
    setStatusMessage("");
    try {
      const response = await fetch(`/api/admin/questions?id=${questionId}`, {
        method: "DELETE",
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to delete question.");
      }
      setStatusMessage(`Deleted question #${questionId}.`);
      await loadQuestions();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete question.");
    }
  }

  async function createSubjectOrTopic() {
    if (!newEntityExamId || !newEntityName.trim()) return;
    setSavingEntity(true);
    setError("");
    try {
      const response = await fetch("/api/admin/topics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity: newEntityType,
          exam_id: Number(newEntityExamId),
          subject_id:
            newEntityType === "topic" ? Number(newEntitySubjectId) : undefined,
          name: newEntityName.trim(),
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to create taxonomy item.");
      }
      setNewEntityName("");
      setStatusMessage(`Added ${newEntityType} "${newEntityName.trim()}".`);
      await loadQuestions();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to create subject/topic.",
      );
    } finally {
      setSavingEntity(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / 25));

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Content Management"
        title="Question Bank & Topic Mapper"
        description="Manage published questions, assign Exam/Subject/Topic mappings, set difficulty levels, and detect duplicate question hashes across tests."
        actions={
          <div className="flex flex-wrap gap-2">
            <AdminButton
              variant="secondary"
              onClick={() => {
                setNewEntityExamId(filterExamId || (exams[0] ? String(exams[0].id) : ""));
                setShowTopicManager((v) => !v);
              }}
            >
              Subjects & Topics
            </AdminButton>
            <AdminButton variant="primary" onClick={openCreateForm}>
              + Add Question
            </AdminButton>
          </div>
        }
      />

      {/* Taxonomy Drawer */}
      {showTopicManager && (
        <section className={`rounded-2xl border p-5 space-y-4 ${panelClass}`}>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-cyan-400">
              Add Exam Subject or Topic
            </h2>
            <AdminButton
              variant="quiet"
              onClick={() => setShowTopicManager(false)}
            >
              Close
            </AdminButton>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <AdminSelect
              value={newEntityType}
              onChange={(e) =>
                setNewEntityType(e.target.value as "subject" | "topic")
              }
            >
              <option value="topic">Topic</option>
              <option value="subject">Subject</option>
            </AdminSelect>
            <AdminSelect
              value={newEntityExamId}
              onChange={(e) => {
                setNewEntityExamId(e.target.value);
                setNewEntitySubjectId("");
              }}
            >
              <option value="">Select Exam</option>
              {exams.map((exam) => (
                <option key={exam.id} value={String(exam.id)}>
                  {exam.name}
                </option>
              ))}
            </AdminSelect>
            {newEntityType === "topic" && (
              <AdminSelect
                value={newEntitySubjectId}
                onChange={(e) => setNewEntitySubjectId(e.target.value)}
              >
                <option value="">Select Subject</option>
                {subjects
                  .filter((s) => String(s.exam_id) === newEntityExamId)
                  .map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                    </option>
                  ))}
              </AdminSelect>
            )}
            <div className="flex gap-2">
              <AdminInput
                value={newEntityName}
                onChange={(e) => setNewEntityName(e.target.value)}
                placeholder={`New ${newEntityType} name`}
              />
              <AdminButton
                variant="primary"
                disabled={savingEntity}
                onClick={() => void createSubjectOrTopic()}
              >
                {savingEntity ? "Saving..." : "Add"}
              </AdminButton>
            </div>
          </div>
        </section>
      )}

      {/* Filter Bar */}
      <section className={`rounded-2xl border p-4 space-y-3 ${panelClass}`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <AdminInput
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search question text, ID, or section..."
          />
          <AdminSelect
            value={filterExamId}
            onChange={(e) => {
              setFilterExamId(e.target.value);
              setFilterSubjectId("");
              setFilterTopicId("");
              setPage(1);
            }}
          >
            <option value="">All Exams</option>
            {exams.map((exam) => (
              <option key={exam.id} value={String(exam.id)}>
                {exam.name}
              </option>
            ))}
          </AdminSelect>
          <AdminSelect
            value={filterSubjectId}
            onChange={(e) => {
              setFilterSubjectId(e.target.value);
              setFilterTopicId("");
              setPage(1);
            }}
          >
            <option value="">All Subjects</option>
            {visibleSubjects.map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name} ({examMap.get(s.exam_id)?.name ?? s.exam_id})
              </option>
            ))}
          </AdminSelect>
          <AdminSelect
            value={filterTopicId}
            onChange={(e) => {
              setFilterTopicId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Topics</option>
            {visibleTopics.map((t) => (
              <option key={t.id} value={String(t.id)}>
                {t.name}
              </option>
            ))}
          </AdminSelect>
          <AdminSelect
            value={filterTestId}
            onChange={(e) => {
              setFilterTestId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Source Tests</option>
            {tests.map((test) => (
              <option key={test.id} value={String(test.id)}>
                #{test.id} · {test.title}
              </option>
            ))}
          </AdminSelect>
          <AdminSelect
            value={filterDifficulty}
            onChange={(e) => {
              setFilterDifficulty(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Difficulties</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </AdminSelect>
          <AdminSelect
            value={filterPublished}
            onChange={(e) => {
              setFilterPublished(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Published + Drafts</option>
            <option value="true">Published Only</option>
            <option value="false">Unpublished Only</option>
          </AdminSelect>
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer px-2">
            <input
              type="checkbox"
              checked={duplicatesOnly}
              onChange={(e) => {
                setDuplicatesOnly(e.target.checked);
                setPage(1);
              }}
              className="accent-amber-500"
            />
            Duplicates Only ({duplicateClusterCount} clusters)
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs opacity-80">
          <span>
            Showing <strong>{questions.length}</strong> of{" "}
            <strong>{totalCount}</strong> matching questions
          </span>
          <span>
            Duplicate hash clusters: <strong>{duplicateClusterCount}</strong>
          </span>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
        >
          {error}
        </div>
      )}
      {statusMessage && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {statusMessage}
        </div>
      )}

      {/* Question Editor Drawer */}
      {showEditor && (
        <section className={`rounded-2xl border p-5 space-y-4 ${panelClass}`}>
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">
              {form.id ? `Edit Question #${form.id}` : "Create New Question"}
            </h2>
            <AdminButton variant="quiet" onClick={() => setShowEditor(false)}>
              Cancel
            </AdminButton>
          </div>

          <div className="grid gap-3 sm:grid-cols-5">
            <AdminSelect
              value={form.test_id}
              onChange={(e) => setForm({ ...form, test_id: e.target.value })}
              disabled={form.id !== null}
            >
              <option value="">Select Source Test</option>
              {tests.map((test) => (
                <option key={test.id} value={String(test.id)}>
                  #{test.id} · {test.title}
                </option>
              ))}
            </AdminSelect>
            <AdminInput
              type="number"
              min={1}
              value={form.question_number}
              onChange={(e) =>
                setForm({ ...form, question_number: e.target.value })
              }
              placeholder="Order # (auto)"
            />
            <AdminSelect
              value={form.difficulty}
              onChange={(e) =>
                setForm({
                  ...form,
                  difficulty: e.target.value as "easy" | "medium" | "hard",
                })
              }
            >
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </AdminSelect>
            <AdminInput
              value={form.section}
              onChange={(e) => setForm({ ...form, section: e.target.value })}
              placeholder="Section name"
            />
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer px-2">
              <input
                type="checkbox"
                checked={form.is_published}
                onChange={(e) =>
                  setForm({ ...form, is_published: e.target.checked })
                }
                className="accent-cyan-500"
              />
              Published to students
            </label>
          </div>

          <textarea
            rows={3}
            value={form.question_text}
            onChange={(e) =>
              setForm({ ...form, question_text: e.target.value })
            }
            placeholder="Question text..."
            className={`w-full rounded-xl border p-3 text-sm ${subPanelClass}`}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            {(["option_a", "option_b", "option_c", "option_d"] as const).map(
              (key, idx) => (
                <AdminInput
                  key={key}
                  value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                  placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                />
              ),
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <AdminSelect
              value={form.correct_option}
              onChange={(e) =>
                setForm({
                  ...form,
                  correct_option: e.target.value as "A" | "B" | "C" | "D",
                })
              }
            >
              <option value="A">Correct Answer: A</option>
              <option value="B">Correct Answer: B</option>
              <option value="C">Correct Answer: C</option>
              <option value="D">Correct Answer: D</option>
            </AdminSelect>
            <AdminInput
              value={form.explanation}
              onChange={(e) => setForm({ ...form, explanation: e.target.value })}
              placeholder="Explanation (optional)"
            />
          </div>

          <div className={`rounded-xl border p-3 ${subPanelClass}`}>
            <p className="text-xs font-bold uppercase tracking-wider text-cyan-400">
              Topic Mappings (Exam / Subject / Topic)
            </p>
            <div className="mt-2 flex max-h-40 flex-wrap gap-2 overflow-y-auto">
              {topics.map((topic) => {
                const checked = form.topic_ids.includes(topic.id);
                const examName = examMap.get(topic.exam_id)?.name ?? "";
                const subjectName = subjectMap.get(topic.subject_id)?.name ?? "";
                return (
                  <button
                    key={topic.id}
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        topic_ids: checked
                          ? prev.topic_ids.filter((id) => id !== topic.id)
                          : [...prev.topic_ids, topic.id],
                      }))
                    }
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                      checked
                        ? "border-cyan-400 bg-cyan-500/20 text-cyan-300"
                        : "border-white/10 opacity-75 hover:opacity-100"
                    }`}
                  >
                    {examName} · {subjectName} · {topic.name}
                  </button>
                );
              })}
            </div>
          </div>

          {duplicateMatches.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 space-y-2">
              <p className="font-bold">
                Duplicate question detected in Question Bank:
              </p>
              {duplicateMatches.map((dup) => (
                <p key={dup.id}>
                  • #{dup.id} (Test #{dup.test_id}): {dup.question_text}
                </p>
              ))}
              <AdminButton
                variant="secondary"
                disabled={saving}
                onClick={() => void saveQuestion(true)}
              >
                Save Anyway (Allow Intentional Copy)
              </AdminButton>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <AdminButton variant="quiet" onClick={() => setShowEditor(false)}>
              Cancel
            </AdminButton>
            <AdminButton
              variant="primary"
              disabled={saving}
              onClick={() => void saveQuestion(false)}
            >
              {saving
                ? "Saving..."
                : form.id
                  ? "Save Changes"
                  : "Create Question"}
            </AdminButton>
          </div>
        </section>
      )}

      {/* Question List */}
      <section className={`rounded-2xl border p-4 space-y-3 ${panelClass}`}>
        {loading ? (
          <p className="py-8 text-center text-sm opacity-70">
            Loading question bank...
          </p>
        ) : questions.length === 0 ? (
          <p className="py-8 text-center text-sm opacity-70">
            No questions match your current filters.
          </p>
        ) : (
          <div className="space-y-3">
            {questions.map((q) => {
              const testTitle =
                testMap.get(Number(q.test_id))?.title ?? `Test #${q.test_id}`;
              return (
                <article
                  key={q.id}
                  className={`rounded-xl border p-4 ${subPanelClass}`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                        <span className="rounded bg-cyan-500/15 px-2 py-0.5 text-cyan-400">
                          #{q.question_number} · Q#{q.id}
                        </span>
                        {q.section && (
                          <span className="rounded bg-indigo-500/15 px-2 py-0.5 text-indigo-300">
                            {q.section}
                          </span>
                        )}
                        <span className="opacity-75">{testTitle}</span>
                        <span className="rounded border border-white/10 px-2 py-0.5 capitalize">
                          {q.difficulty}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 ${
                            q.is_published
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-slate-500/20 text-slate-400"
                          }`}
                        >
                          {q.is_published ? "Published" : "Unpublished"}
                        </span>
                        {q.duplicate_count > 1 && (
                          <span className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-300">
                            Duplicate x{q.duplicate_count}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-medium">{q.question_text}</p>
                      <div className="flex flex-wrap gap-2 text-xs opacity-75">
                        <span>Ans: {q.correct_option}</span>
                        {q.topic_ids.map((tId) => {
                          const topic = topicMap.get(tId);
                          return topic ? (
                            <span
                              key={tId}
                              className="rounded bg-violet-500/15 px-2 py-0.5 text-[11px] text-violet-300"
                            >
                              {topic.name}
                            </span>
                          ) : null;
                        })}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 shrink-0">
                      <AdminButton
                        variant="secondary"
                        onClick={() => openEditForm(q)}
                      >
                        Edit
                      </AdminButton>
                      <AdminButton
                        variant="quiet"
                        onClick={() => void togglePublished(q)}
                      >
                        {q.is_published ? "Unpublish" : "Publish"}
                      </AdminButton>
                      <AdminButton
                        variant="danger"
                        onClick={() => void handleDelete(q.id)}
                      >
                        Delete
                      </AdminButton>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between pt-3 border-t border-white/10">
          <AdminButton
            variant="secondary"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Previous
          </AdminButton>
          <span className="text-xs opacity-75">
            Page {page} of {totalPages}
          </span>
          <AdminButton
            variant="secondary"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Next
          </AdminButton>
        </div>
      </section>
    </div>
  );
}
