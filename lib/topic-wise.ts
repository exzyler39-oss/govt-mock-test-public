import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  collectPaginatedTopicMappings,
  type QuestionTopicMappingRow,
} from "@/lib/topic-wise-mappings";

export type TopicWiseExam = {
  id: number;
  slug: string;
  name: string;
  catalogHref: string;
};

export async function resolveTopicWiseExam(
  examSlug: string,
): Promise<TopicWiseExam | null> {
  const { data: exam, error: examError } = await supabaseAdmin
    .from("exams")
    .select("id, slug, name, exam_group_id, parent_exam_id")
    .eq("slug", examSlug)
    .eq("is_active", true)
    .maybeSingle();

  if (examError) throw examError;
  if (!exam) return null;

  const [groupResult, examsResult] = await Promise.all([
    supabaseAdmin
      .from("exam_groups")
      .select("slug")
      .eq("id", exam.exam_group_id)
      .eq("is_active", true)
      .maybeSingle(),
    supabaseAdmin
      .from("exams")
      .select("id, parent_exam_id, slug")
      .eq("exam_group_id", exam.exam_group_id)
      .eq("is_active", true),
  ]);
  if (groupResult.error) throw groupResult.error;
  if (examsResult.error) throw examsResult.error;
  if (!groupResult.data) return null;

  const examsById = new Map(
    (examsResult.data ?? []).map((item) => [item.id, item]),
  );
  const path = [exam.slug];
  const visited = new Set([exam.id]);
  let parentId = exam.parent_exam_id;
  while (parentId !== null && !visited.has(parentId)) {
    const parent = examsById.get(parentId);
    if (!parent) break;
    visited.add(parent.id);
    path.unshift(parent.slug);
    parentId = parent.parent_exam_id;
  }

  return {
    id: exam.id,
    slug: exam.slug,
    name: exam.name,
    catalogHref: `/exams/catalog/${groupResult.data.slug}/${path.join("/")}`,
  };
}

export async function resolveActiveTopicSubject(
  examId: number,
  subjectId: number,
) {
  const { data, error } = await supabaseAdmin
    .from("exam_subjects")
    .select("id, exam_id, name, slug, description")
    .eq("id", subjectId)
    .eq("exam_id", examId)
    .eq("is_active", true)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function resolveActiveTopic(
  examId: number,
  subjectId: number,
  topicId: number,
) {
  const { data, error } = await supabaseAdmin
    .from("exam_topics")
    .select("id, exam_id, subject_id, name, slug, description")
    .eq("id", topicId)
    .eq("exam_id", examId)
    .eq("subject_id", subjectId)
    .eq("is_active", true)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function fetchQuestionTopicMappings(
  filter:
    | { column: "topic_id"; ids: number[] }
    | { column: "question_id"; ids: number[] },
): Promise<QuestionTopicMappingRow[]> {
  return collectPaginatedTopicMappings(filter.ids, (idChunk, from, to) =>
    supabaseAdmin
      .from("question_topic_mappings")
      .select("topic_id, question_id")
      .in(filter.column, idChunk)
      .order("topic_id", { ascending: true })
      .order("question_id", { ascending: true })
      .range(from, to),
  );
}
