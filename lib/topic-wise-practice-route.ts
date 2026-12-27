import "server-only";

import { NextResponse } from "next/server";
import {
  formatPyqQuestionLabel,
  isPyqTestRecord,
  type PracticeRouteMode,
} from "@/lib/chapter-wise-pyq";
import { getTestRuntimeConfig, isTestPublished } from "@/lib/exams";
import {
  computeTopicDifficultyDurationMinutes,
  filterQuestionsByTopicDifficulty,
  parseTopicDifficultyFilter,
  summarizeTopicDifficultyCounts,
  type TopicDifficultySummary,
} from "@/lib/topic-wise-difficulty";
import {
  getAuthenticatedProfileUser,
  profileResponseHeaders,
} from "@/lib/profile-api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { canUserAccessTest } from "@/lib/test-access";
import {
  fetchQuestionTopicMappings,
  resolveActiveTopic,
  resolveActiveTopicSubject,
  resolveTopicWiseExam,
} from "@/lib/topic-wise";

type RouteContext = {
  params: Promise<{ examSlug: string }>;
};

const optionKeys = ["A", "B", "C", "D"] as const;
const QUESTION_PAGE_SIZE = 20;

function isPositiveInteger(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function isEligibleTestForMode(
  test: Record<string, unknown>,
  mode: PracticeRouteMode,
): boolean {
  if (!isTestPublished(test)) return false;
  if (mode === "chapter_wise_pyq") {
    return isPyqTestRecord(test);
  }
  return true;
}

function toCorrectOptionKey(value: unknown, options: string[]) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase().replace(/^OPTION[_ ]?/, "");
  let index = -1;

  if (/^[A-D]$/.test(normalized)) {
    index = normalized.charCodeAt(0) - 65;
  } else if (/^[1-4]$/.test(normalized)) {
    index = Number(normalized) - 1;
  } else {
    index = options.findIndex(
      (option) => option.trim().toUpperCase() === value.trim().toUpperCase(),
    );
  }

  return index >= 0 && index < optionKeys.length ? optionKeys[index] : null;
}

function emptyQuestionList(
  exam: NonNullable<Awaited<ReturnType<typeof resolveTopicWiseExam>>>,
  subject: NonNullable<Awaited<ReturnType<typeof resolveActiveTopicSubject>>>,
  topic: NonNullable<Awaited<ReturnType<typeof resolveActiveTopic>>>,
) {
  return NextResponse.json(
    {
      exam,
      subject,
      topic,
      questions: [],
      totalQuestions: 0,
      hasMoreQuestions: false,
    },
    { headers: profileResponseHeaders },
  );
}

export async function handlePracticeGet(
  request: Request,
  { params }: RouteContext,
  mode: PracticeRouteMode,
) {
  try {
    const { examSlug } = await params;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(examSlug)) {
      return NextResponse.json(
        { error: "Exam not found." },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    const exam = await resolveTopicWiseExam(examSlug);
    if (!exam) {
      return NextResponse.json(
        { error: "Exam not found." },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    const searchParams = new URL(request.url).searchParams;
    const rawSubjectId = searchParams.get("subjectId");
    const rawTopicId = searchParams.get("topicId");

    if (rawSubjectId === null) {
      if (rawTopicId !== null) {
        return NextResponse.json(
          {
            error:
              mode === "chapter_wise_pyq"
                ? "A subject is required to load chapters."
                : "A subject is required to load topics.",
          },
          { status: 400, headers: profileResponseHeaders },
        );
      }

      const { data: subjects, error } = await supabaseAdmin
        .from("exam_subjects")
        .select("id, name, slug, description, display_order")
        .eq("exam_id", exam.id)
        .eq("is_active", true)
        .order("display_order", { ascending: true })
        .order("id", { ascending: true });

      if (error) throw error;

      const subjectList = subjects ?? [];
      const topicCountBySubject = new Map<number, number>();
      if (subjectList.length > 0) {
        const { data: activeTopics, error: topicCountError } =
          await supabaseAdmin
            .from("exam_topics")
            .select("subject_id")
            .eq("exam_id", exam.id)
            .eq("is_active", true);
        if (topicCountError) throw topicCountError;
        for (const row of activeTopics ?? []) {
          const sId = Number(row.subject_id);
          topicCountBySubject.set(sId, (topicCountBySubject.get(sId) ?? 0) + 1);
        }
      }

      return NextResponse.json(
        {
          exam,
          subjects: subjectList.map((subjectRow) => ({
            ...subjectRow,
            topicCount: topicCountBySubject.get(Number(subjectRow.id)) ?? 0,
          })),
        },
        { headers: profileResponseHeaders },
      );
    }

    const subjectId = Number(rawSubjectId);
    if (!isPositiveInteger(subjectId)) {
      return NextResponse.json(
        { error: "Subject not found." },
        { status: 404, headers: profileResponseHeaders },
      );
    }
    const subject = await resolveActiveTopicSubject(exam.id, subjectId);
    if (!subject) {
      return NextResponse.json(
        { error: "Subject not found." },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    if (rawTopicId === null) {
      const { data: topics, error } = await supabaseAdmin
        .from("exam_topics")
        .select("id, name, slug, description, display_order")
        .eq("exam_id", exam.id)
        .eq("subject_id", subject.id)
        .eq("is_active", true)
        .order("display_order", { ascending: true })
        .order("id", { ascending: true });

      if (error) throw error;

      const topicList = topics ?? [];
      const questionIdsByTopic = new Map<number, Set<number>>();
      const allQuestionIds = new Set<number>();
      if (topicList.length > 0) {
        const topicIds = topicList.map((item) => Number(item.id));
        const mappings = await fetchQuestionTopicMappings({
          column: "topic_id",
          ids: topicIds,
        });

        for (const mapping of mappings) {
          const tId = Number(mapping.topic_id);
          const qId = Number(mapping.question_id);
          if (!isPositiveInteger(tId) || !isPositiveInteger(qId)) continue;
          const set = questionIdsByTopic.get(tId) ?? new Set<number>();
          set.add(qId);
          questionIdsByTopic.set(tId, set);
          allQuestionIds.add(qId);
        }
      }

      const eligibleQuestionIds = new Set<number>();
      if (allQuestionIds.size > 0) {
        const allIds = Array.from(allQuestionIds);
        const publishedRows: Array<{ id: number; test_id: number }> = [];
        for (let i = 0; i < allIds.length; i += 500) {
          const slice = allIds.slice(i, i + 500);
          let { data: qRows, error: qErr } = await supabaseAdmin
            .from("questions")
            .select("id, test_id")
            .in("id", slice)
            .eq("is_published", true);
          if (qErr?.code === "42703") {
            const legacy = await supabaseAdmin
              .from("questions")
              .select("id, test_id")
              .in("id", slice);
            qRows = legacy.data;
            qErr = legacy.error;
          }
          if (qErr) throw qErr;
          for (const row of qRows ?? []) {
            publishedRows.push({
              id: Number(row.id),
              test_id: Number(row.test_id),
            });
          }
        }

        const testIds = Array.from(
          new Set(publishedRows.map((row) => row.test_id)),
        );
        if (testIds.length > 0) {
          const { data: testRows, error: testErr } = await supabaseAdmin
            .from("tests")
            .select("*")
            .eq("exam_id", exam.id)
            .in("id", testIds);
          if (testErr) throw testErr;
          const eligibleTestIds = new Set(
            (testRows ?? [])
              .filter((row) => isEligibleTestForMode(row, mode))
              .map((t) => Number(t.id)),
          );
          for (const row of publishedRows) {
            if (eligibleTestIds.has(row.test_id)) {
              eligibleQuestionIds.add(row.id);
            }
          }
        }
      }

      return NextResponse.json(
        {
          exam,
          subject,
          topics: topicList.map((topicRow) => {
            const mapped = questionIdsByTopic.get(Number(topicRow.id));
            let questionCount = 0;
            if (mapped) {
              for (const qId of mapped) {
                if (eligibleQuestionIds.has(qId)) questionCount += 1;
              }
            }
            return {
              ...topicRow,
              questionCount,
            };
          }),
        },
        { headers: profileResponseHeaders },
      );
    }

    const topicId = Number(rawTopicId);
    if (!isPositiveInteger(topicId)) {
      return NextResponse.json(
        {
          error:
            mode === "chapter_wise_pyq"
              ? "Chapter not found."
              : "Topic not found.",
        },
        { status: 404, headers: profileResponseHeaders },
      );
    }
    const topic = await resolveActiveTopic(exam.id, subject.id, topicId);
    if (!topic) {
      return NextResponse.json(
        {
          error:
            mode === "chapter_wise_pyq"
              ? "Chapter not found."
              : "Topic not found.",
        },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    const rawDifficulty = searchParams.get("difficulty");
    const requestedDifficulty =
      rawDifficulty !== null ? parseTopicDifficultyFilter(rawDifficulty) : null;
    if (
      mode === "topic_wise" &&
      rawDifficulty !== null &&
      requestedDifficulty === null
    ) {
      return NextResponse.json(
        { error: "Invalid difficulty filter." },
        { status: 400, headers: profileResponseHeaders },
      );
    }

    const rawOffset = searchParams.get("offset");
    const offset = rawOffset === null ? 0 : Number(rawOffset);
    if (!Number.isSafeInteger(offset) || offset < 0) {
      return NextResponse.json(
        { error: "Invalid question page." },
        { status: 400, headers: profileResponseHeaders },
      );
    }

    const mappings = await fetchQuestionTopicMappings({
      column: "topic_id",
      ids: [topic.id],
    });
    const questionIds = [
      ...new Set(mappings.map((mapping) => mapping.question_id)),
    ].filter(isPositiveInteger);
    if (questionIds.length === 0) return emptyQuestionList(exam, subject, topic);

    const authentication = await getAuthenticatedProfileUser();
    if (!authentication.user) {
      return NextResponse.json(
        {
          error:
            authentication.status === 401
              ? mode === "chapter_wise_pyq"
                ? "Sign in to practice chapter-wise PYQs."
                : "Sign in to practice topic questions."
              : "Unable to verify your sign-in.",
        },
        {
          status: authentication.status ?? 500,
          headers: profileResponseHeaders,
        },
      );
    }

    const questions: Array<{
      id: number;
      test_id: number;
      question_number: number;
      question_text: string;
      option_a: string;
      option_b: string;
      option_c: string;
      option_d: string;
      passage: string | null;
      section: string | null;
      difficulty: string;
    }> = [];

    for (let i = 0; i < questionIds.length; i += 500) {
      const slice = questionIds.slice(i, i + 500);
      let { data: questionRows, error: questionError } = await supabaseAdmin
        .from("questions")
        .select(
          "id, test_id, question_number, question_text, option_a, option_b, option_c, option_d, passage, section, difficulty",
        )
        .in("id", slice)
        .eq("is_published", true);
      if (questionError?.code === "42703") {
        const legacy = await supabaseAdmin
          .from("questions")
          .select(
            "id, test_id, question_number, question_text, option_a, option_b, option_c, option_d, passage, section",
          )
          .in("id", slice);
        questionRows = (legacy.data ?? []).map((row) => ({
          ...row,
          difficulty: "medium",
        }));
        questionError = legacy.error;
      }
      if (questionError) throw questionError;
      for (const row of questionRows ?? []) {
        questions.push(row);
      }
    }

    const testIds = [...new Set(questions.map((question) => question.test_id))];
    if (testIds.length === 0) return emptyQuestionList(exam, subject, topic);

    const { data: tests, error: testsError } = await supabaseAdmin
      .from("tests")
      .select("*")
      .eq("exam_id", exam.id)
      .in("id", testIds);
    if (testsError) throw testsError;
    const eligibleTests = (tests ?? []).filter((row) =>
      isEligibleTestForMode(row, mode),
    );
    if (eligibleTests.length === 0) return emptyQuestionList(exam, subject, topic);

    const eligibleTestById = new Map<number, Record<string, unknown>>(
      eligibleTests.map((t) => [Number(t.id), t]),
    );

    const accessResults = await Promise.all(
      eligibleTests.map(async (test) => ({
        testId: Number(test.id),
        result: await canUserAccessTest(
          authentication.user.id,
          Number(test.id),
        ),
      })),
    );
    if (accessResults.some(({ result }) => "error" in result)) {
      return NextResponse.json(
        {
          error:
            mode === "chapter_wise_pyq"
              ? "Unable to verify access to chapter PYQs."
              : "Unable to verify access to topic questions.",
        },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    const accessibleTestIds = new Set(
      accessResults
        .filter(
          (
            access,
          ): access is {
            testId: number;
            result: { allowed: true } | { allowed: false };
          } => !("error" in access.result),
        )
        .filter(({ result }) => result.allowed)
        .map(({ testId }) => testId),
    );
    if (accessibleTestIds.size === 0) {
      return NextResponse.json(
        {
          error:
            mode === "chapter_wise_pyq"
              ? "Premium access is required to practice these PYQs."
              : "Premium access is required to practice these questions.",
        },
        { status: 403, headers: profileResponseHeaders },
      );
    }

    const accessibleSortedRaw = questions
      .filter((question) => accessibleTestIds.has(Number(question.test_id)))
      .sort((left, right) => {
        if (mode === "chapter_wise_pyq") {
          const leftYear = Number(
            eligibleTestById.get(Number(left.test_id))?.exam_year ?? 0,
          );
          const rightYear = Number(
            eligibleTestById.get(Number(right.test_id))?.exam_year ?? 0,
          );
          if (rightYear !== leftYear) return rightYear - leftYear;
        }
        return (
          Number(left.question_number) - Number(right.question_number) ||
          Number(left.id) - Number(right.id)
        );
      });

    const sanitizedWithSection = accessibleSortedRaw.flatMap((question) => {
      const options = [
        question.option_a,
        question.option_b,
        question.option_c,
        question.option_d,
      ];
      if (
        typeof question.question_text !== "string" ||
        !question.question_text.trim() ||
        options.some(
          (option) => typeof option !== "string" || !option.trim(),
        )
      ) {
        console.error("Skipping incomplete mapped question.", {
          questionId: question.id,
        });
        return [];
      }

      const testRecord = eligibleTestById.get(Number(question.test_id));
      const pyqLabel =
        mode === "chapter_wise_pyq"
          ? formatPyqQuestionLabel(testRecord)
          : null;

      return [
        {
          id: Number(question.id),
          questionText: question.question_text,
          passage:
            typeof question.passage === "string" ? question.passage : null,
          section:
            typeof question.section === "string" ? question.section : null,
          ...(pyqLabel ? { pyqLabel } : {}),
          options: options.map((text, index) => ({
            key: optionKeys[index],
            text: text as string,
          })),
        },
      ];
    });

    const difficultySummary: TopicDifficultySummary | null =
      mode === "topic_wise"
        ? summarizeTopicDifficultyCounts(sanitizedWithSection)
        : null;

    const filteredWithSection =
      mode === "topic_wise" &&
      difficultySummary?.hasDifficultyOptions &&
      requestedDifficulty &&
      requestedDifficulty !== "all"
        ? filterQuestionsByTopicDifficulty(
            sanitizedWithSection,
            requestedDifficulty,
          )
        : sanitizedWithSection;

    const sanitizedQuestions = filteredWithSection.map((item) => ({
      id: item.id,
      questionText: item.questionText,
      passage: item.passage,
      ...(item.pyqLabel ? { pyqLabel: item.pyqLabel } : {}),
      options: item.options,
    }));

    const primaryTopicTest =
      mode === "topic_wise"
        ? eligibleTests.find(
            (row) =>
              accessibleTestIds.has(Number(row.id)) &&
              row.content_category === "topic_wise",
          ) ??
          eligibleTests.find((row) => accessibleTestIds.has(Number(row.id))) ??
          null
        : null;
    const primaryTopicConfig = primaryTopicTest
      ? getTestRuntimeConfig(primaryTopicTest)
      : null;

    const pagedQuestions = sanitizedQuestions.slice(
      offset,
      offset + QUESTION_PAGE_SIZE,
    );

    if (pagedQuestions.length > 0) {
      const viewedAt = new Date().toISOString();
      await Promise.all(
        pagedQuestions.map(async (question) => {
          const { error: rpcErr } = await supabaseAdmin.rpc(
            "record_student_question_viewed",
            {
              p_user_id: authentication.user.id,
              p_question_id: question.id,
              p_viewed_at: viewedAt,
              p_exam_id: Number(exam.id),
              p_subject_id: Number(subject.id),
              p_topic_id: Number(topic.id),
            },
          );
          if (
            rpcErr &&
            rpcErr.code !== "42883" &&
            rpcErr.code !== "42P01" &&
            rpcErr.code !== "PGRST202"
          ) {
            console.error("Failed to record practice view:", rpcErr);
          }
        }),
      );
    }

    const primaryTopicDurationMinutes = primaryTopicConfig
      ? Math.max(
          1,
          Math.round((primaryTopicConfig.durationSeconds ?? 3600) / 60),
        )
      : 60;

    return NextResponse.json(
      {
        exam,
        subject,
        topic,
        questions: pagedQuestions,
        totalQuestions: sanitizedQuestions.length,
        hasMoreQuestions:
          offset + QUESTION_PAGE_SIZE < sanitizedQuestions.length,
        ...(difficultySummary ? { difficultySummary } : {}),
        ...(difficultySummary && primaryTopicConfig
          ? {
              topicTestConfig: {
                marksPerQuestion: primaryTopicConfig.scorePerCorrect ?? 2,
                negativeMarks: primaryTopicConfig.negativeMarks ?? 0.5,
                baseDurationMinutes: primaryTopicDurationMinutes,
                durationsByDifficulty: {
                  easy: computeTopicDifficultyDurationMinutes(
                    primaryTopicDurationMinutes,
                    difficultySummary.counts.all,
                    difficultySummary.counts.easy,
                  ),
                  medium: computeTopicDifficultyDurationMinutes(
                    primaryTopicDurationMinutes,
                    difficultySummary.counts.all,
                    difficultySummary.counts.medium,
                  ),
                  hard: computeTopicDifficultyDurationMinutes(
                    primaryTopicDurationMinutes,
                    difficultySummary.counts.all,
                    difficultySummary.counts.hard,
                  ),
                  all: computeTopicDifficultyDurationMinutes(
                    primaryTopicDurationMinutes,
                    difficultySummary.counts.all,
                    difficultySummary.counts.all,
                  ),
                },
              },
            }
          : {}),
      },
      { headers: profileResponseHeaders },
    );
  } catch (error) {
    console.error("Failed to load practice questions:", error);
    return NextResponse.json(
      { error: "Practice content could not be loaded." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
}

export async function handlePracticePost(
  request: Request,
  { params }: RouteContext,
  mode: PracticeRouteMode,
) {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      {
        error:
          authentication.status === 401
            ? "Sign in to submit an answer."
            : "Unable to verify your sign-in.",
      },
      {
        status: authentication.status ?? 500,
        headers: profileResponseHeaders,
      },
    );
  }

  try {
    const { examSlug } = await params;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(examSlug)) {
      return NextResponse.json(
        { error: "Exam not found." },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid answer request." },
        { status: 400, headers: profileResponseHeaders },
      );
    }
    if (
      payload === null ||
      typeof payload !== "object" ||
      Array.isArray(payload)
    ) {
      return NextResponse.json(
        { error: "Invalid answer request." },
        { status: 400, headers: profileResponseHeaders },
      );
    }
    const body = payload as Record<string, unknown>;
    const subjectId = body.subjectId;
    const topicId = body.topicId;
    const questionId = body.questionId;
    const selectedOption = body.selectedOption;
    if (
      typeof subjectId !== "number" ||
      !isPositiveInteger(subjectId) ||
      typeof topicId !== "number" ||
      !isPositiveInteger(topicId) ||
      typeof questionId !== "number" ||
      !isPositiveInteger(questionId) ||
      typeof selectedOption !== "string" ||
      !optionKeys.includes(selectedOption as (typeof optionKeys)[number])
    ) {
      return NextResponse.json(
        { error: "Invalid answer request." },
        { status: 400, headers: profileResponseHeaders },
      );
    }

    const exam = await resolveTopicWiseExam(examSlug);
    if (!exam) {
      return NextResponse.json(
        { error: "Exam not found." },
        { status: 404, headers: profileResponseHeaders },
      );
    }
    const subject = await resolveActiveTopicSubject(exam.id, subjectId);
    if (!subject) {
      return NextResponse.json(
        { error: "Subject not found." },
        { status: 404, headers: profileResponseHeaders },
      );
    }
    const topic = await resolveActiveTopic(exam.id, subject.id, topicId);
    if (!topic) {
      return NextResponse.json(
        {
          error:
            mode === "chapter_wise_pyq"
              ? "Chapter not found."
              : "Topic not found.",
        },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    const { data: mapping, error: mappingError } = await supabaseAdmin
      .from("question_topic_mappings")
      .select("question_id")
      .eq("topic_id", topic.id)
      .eq("question_id", questionId)
      .maybeSingle();
    if (mappingError) throw mappingError;
    if (!mapping) {
      return NextResponse.json(
        {
          error:
            mode === "chapter_wise_pyq"
              ? "Question not found for this chapter."
              : "Question not found for this topic.",
        },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    const { data: question, error: questionError } = await supabaseAdmin
      .from("questions")
      .select(
        "id, test_id, question_text, option_a, option_b, option_c, option_d, correct_option, explanation",
      )
      .eq("id", questionId)
      .maybeSingle();
    if (questionError) throw questionError;
    if (!question) {
      return NextResponse.json(
        { error: "Question not found." },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    const { data: test, error: testError } = await supabaseAdmin
      .from("tests")
      .select("*")
      .eq("id", question.test_id)
      .eq("exam_id", exam.id)
      .maybeSingle();
    if (testError) throw testError;
    if (!test || !isEligibleTestForMode(test, mode)) {
      return NextResponse.json(
        {
          error:
            mode === "chapter_wise_pyq"
              ? "PYQ question not found for this exam."
              : "Question not found for this exam.",
        },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    const access = await canUserAccessTest(
      authentication.user.id,
      Number(test.id),
    );
    if ("error" in access) {
      return NextResponse.json(
        { error: "Unable to verify access to this question." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    if (!access.allowed) {
      return NextResponse.json(
        { error: "Premium access is required to answer this question." },
        { status: 403, headers: profileResponseHeaders },
      );
    }

    const options = [
      question.option_a,
      question.option_b,
      question.option_c,
      question.option_d,
    ];
    if (
      options.some((option) => typeof option !== "string" || !option.trim()) ||
      typeof question.correct_option !== "string"
    ) {
      console.error("Mapped question has incomplete answer data.", {
        questionId,
      });
      return NextResponse.json(
        { error: "This question cannot be answered right now." },
        { status: 500, headers: profileResponseHeaders },
      );
    }

    const optionTexts = options as string[];
    const correctOption = toCorrectOptionKey(
      question.correct_option,
      optionTexts,
    );
    if (!correctOption) {
      console.error("Mapped question has an invalid correct option.", {
        questionId,
      });
      return NextResponse.json(
        { error: "This question cannot be answered right now." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    const isCorrect = selectedOption === correctOption;
    const correctIndex = optionKeys.indexOf(correctOption);

    const { error: attemptRpcErr } = await supabaseAdmin.rpc(
      "record_student_question_attempted_batch",
      {
        p_user_id: authentication.user.id,
        p_entries: [
          {
            question_id: questionId,
            is_correct: isCorrect,
            exam_id: Number(exam.id),
            subject_id: Number(subject.id),
            topic_id: Number(topic.id),
          },
        ],
      },
    );
    if (
      attemptRpcErr &&
      attemptRpcErr.code !== "42883" &&
      attemptRpcErr.code !== "42P01"
    ) {
      console.error("Failed to record practice attempt:", attemptRpcErr);
    }

    return NextResponse.json(
      {
        isCorrect,
        correctOption,
        correctAnswerText: optionTexts[correctIndex],
        explanation:
          typeof question.explanation === "string" &&
          question.explanation.trim()
            ? question.explanation
            : null,
      },
      { headers: profileResponseHeaders },
    );
  } catch (error) {
    console.error("Failed to submit practice answer:", error);
    return NextResponse.json(
      { error: "Your answer could not be submitted." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
}
