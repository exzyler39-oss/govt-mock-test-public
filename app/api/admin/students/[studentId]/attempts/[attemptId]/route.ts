import { NextResponse } from "next/server";
import { getTestRuntimeConfig } from "@/lib/exams";
import {
  loadExamBlueprints,
  mapQuestionsToBlueprintSections,
  prepareTestWithBlueprint,
} from "@/lib/exam-blueprints";
import {
  getQuestionOptions,
  isCorrectQuestionAnswer,
  scoreTest,
  type MockQuestion,
} from "@/lib/mock-tests";
import {
  requireAdminPermission,
} from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

type RouteContext = {
  params: Promise<{ studentId: string; attemptId: string }>;
};

const responseHeaders = { "Cache-Control": "private, no-store" };
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getAnswerMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] =>
        entry[0].length > 0 && typeof entry[1] === "string",
    ),
  );
}

function getFiniteNumber(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function answerLabel(value: string | null, options: string[]) {
  if (!value) return null;
  const normalized = value.trim().toUpperCase().replace(/^OPTION[_ ]?/, "");
  const letterMatch = normalized.match(/^[A-Z]$/);
  const numericMatch = normalized.match(/^[1-9]\d*$/);
  const index = letterMatch
    ? normalized.charCodeAt(0) - 65
    : numericMatch
      ? Number(normalized) - 1
      : -1;
  if (index >= 0 && index < options.length) {
    return `${String.fromCharCode(65 + index)}. ${options[index]}`;
  }
  return value;
}

function getCorrectAnswerText(
  question: MockQuestion,
  options: string[],
): string | null {
  if (typeof question.correct_option !== "string") return null;
  const raw = question.correct_option.trim();
  const normalized = raw.toUpperCase().replace(/^OPTION[_ ]?/, "");
  const index = /^[A-Z]$/.test(normalized)
    ? normalized.charCodeAt(0) - 65
    : /^[1-9]\d*$/.test(normalized)
      ? Number(normalized) - 1
      : -1;
  if (index >= 0 && index < options.length) {
    return `${String.fromCharCode(65 + index)}. ${options[index]}`;
  }
  const matched = options.find(
    (option) => option.trim().toLowerCase() === raw.toLowerCase(),
  );
  return matched ?? raw;
}

function isDescriptive(
  question: MockQuestion,
  config: ReturnType<typeof getTestRuntimeConfig>,
) {
  if (config.isDescriptiveTest) return true;
  const responseType =
    typeof question.response_type === "string" ? question.response_type : "";
  if (/\b(descriptive|written|text|essay|letter|precis)\b/i.test(responseType)) {
    return true;
  }
  const normalizedSection = (question.section ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const matches = config.sections.filter(
    (section) =>
      section.responseType === "descriptive" &&
      [section.name, section.slug]
        .map((value) => value.trim().toLowerCase().replace(/[^a-z0-9]/g, ""))
        .includes(normalizedSection),
  );
  return matches.length === 1;
}

export async function GET(_request: Request, { params }: RouteContext) {
  const [studentPermission, resultsPermission, answersPermission] =
    await Promise.all([
      requireAdminPermission("students.view"),
      requireAdminPermission("results.view"),
      requireAdminPermission("answers.review"),
    ]);
  const denied = !studentPermission.authorized
    ? studentPermission
    : !resultsPermission.authorized
      ? resultsPermission
      : !answersPermission.authorized
        ? answersPermission
        : null;
  if (denied && !denied.authorized) {
    return NextResponse.json(
      { error: denied.error },
      { status: denied.status, headers: responseHeaders },
    );
  }
  if (!studentPermission.authorized) {
    return NextResponse.json(
      { error: studentPermission.error },
      { status: studentPermission.status, headers: responseHeaders },
    );
  }

  const { studentId, attemptId } = await params;
  if (!uuidPattern.test(studentId) || !uuidPattern.test(attemptId)) {
    return NextResponse.json(
      { error: "Test attempt not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  const { data: attempt, error: attemptError } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id, user_id, test_id, status, score, accuracy, correct_count, wrong_count, unanswered_count, time_taken_seconds, started_at, submitted_at, created_at, answers, config_snapshot",
    )
    .eq("id", attemptId)
    .eq("user_id", studentId)
    .maybeSingle();
  if (attemptError) {
    console.error("Student 360 attempt lookup failed.", {
      code: attemptError.code,
    });
    return NextResponse.json(
      { error: "Unable to load this test attempt." },
      { status: 500, headers: responseHeaders },
    );
  }
  if (!attempt) {
    return NextResponse.json(
      { error: "Test attempt not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  const [{ data: test, error: testError }, { data: questionsData, error: questionsError }] =
    await Promise.all([
      supabaseAdmin
        .from("tests")
        .select("*")
        .eq("id", attempt.test_id)
        .maybeSingle(),
      supabaseAdmin
        .from("questions")
        .select("*")
        .eq("test_id", attempt.test_id)
        .order("question_number", { ascending: true })
        .order("id", { ascending: true }),
    ]);
  if (testError || questionsError) {
    const error = testError ?? questionsError;
    console.error("Student 360 attempt content query failed.", {
      code: error?.code ?? "unknown",
    });
    return NextResponse.json(
      { error: "Unable to load test attempt details." },
      { status: 500, headers: responseHeaders },
    );
  }
  if (!test) {
    return NextResponse.json(
      { error: "Test details are unavailable." },
      { status: 404, headers: responseHeaders },
    );
  }

  const examId = getFiniteNumber(test.exam_id);
  const { data: exam, error: examError } = examId === null
    ? { data: null, error: null }
    : await supabaseAdmin
        .from("exams")
        .select("id, name, slug")
        .eq("id", examId)
        .maybeSingle();
  if (examError) {
    console.error("Student 360 attempt exam lookup failed.", {
      code: examError.code,
    });
    return NextResponse.json(
      { error: "Unable to load test attempt details." },
      { status: 500, headers: responseHeaders },
    );
  }

  let blueprint = null;
  let configuredTest: Record<string, unknown> = test;
  if (examId !== null) {
    const blueprintResult = await loadExamBlueprints(examId);
    if (blueprintResult.error || !blueprintResult.blueprints) {
      console.error("Student 360 attempt blueprint lookup failed.", {
        code: "blueprint_unavailable",
      });
      return NextResponse.json(
        { error: "Unable to load the test configuration for this attempt." },
        { status: 500, headers: responseHeaders },
      );
    }
    const prepared = prepareTestWithBlueprint(
      test,
      blueprintResult.blueprints,
      typeof exam?.slug === "string" ? exam.slug : undefined,
    );
    blueprint = prepared.blueprint;
    configuredTest = prepared.test;
  }

  const questions = mapQuestionsToBlueprintSections(
    (questionsData ?? []) as MockQuestion[],
    blueprint,
  );
  const config = isRecord(attempt.config_snapshot)
    ? getTestRuntimeConfig(attempt.config_snapshot)
    : getTestRuntimeConfig(configuredTest);
  const answers = getAnswerMap(attempt.answers);
  const scoring = scoreTest(questions, answers, config);
  const [
    { data: sectionTimings, error: sectionTimingError },
    { data: questionTimings, error: questionTimingError },
    { data: descriptiveSubmissions, error: descriptiveSubmissionError },
  ] = await Promise.all([
    supabaseAdmin
      .from("attempt_section_timings")
      .select("section_key, section_name, active_time_seconds")
      .eq("attempt_id", attemptId),
    supabaseAdmin
      .from("attempt_question_timings")
      .select(
        "question_id, section_key, section_name, active_time_seconds, visit_count, first_viewed_at, last_viewed_at",
      )
      .eq("attempt_id", attemptId),
    supabaseAdmin.rpc("get_admin_student_descriptive_submissions", {
      p_actor_id: studentPermission.userId,
      p_student_id: studentId,
      p_attempt_id: attemptId,
      p_limit: 10,
    }),
  ]);
  if (sectionTimingError) {
    console.error("Student 360 section timing query failed.", {
      code: sectionTimingError.code,
    });
  }
  if (questionTimingError) {
    console.error("Student 360 question timing query failed.", {
      code: questionTimingError.code,
    });
  }
  if (descriptiveSubmissionError) {
    console.error("Student 360 descriptive submission query failed.", {
      code: descriptiveSubmissionError.code,
    });
  }

  const questionTimingById = new Map(
    (questionTimings ?? []).map((timing) => [
      String(timing.question_id),
      timing,
    ]),
  );
  const sectionTimeByName = new Map<string, number>();
  for (const timing of sectionTimings ?? []) {
    sectionTimeByName.set(
      timing.section_name,
      (sectionTimeByName.get(timing.section_name) ?? 0) +
        Number(timing.active_time_seconds ?? 0),
    );
  }
  const questionsWithAnswers = questions.map((question) => {
    const answer =
      answers[String(question.id)] ??
      answers[String(question.question_number)] ??
      null;
    const options = getQuestionOptions(question);
    const descriptive = isDescriptive(question, config);
    const status = descriptive
      ? "descriptive"
      : typeof question.correct_option !== "string"
        ? "ungraded"
        : !answer
          ? "skipped"
          : isCorrectQuestionAnswer(question, answer)
            ? "correct"
            : "incorrect";
    const timing = questionTimingById.get(String(question.id));
    return {
      id: String(question.id),
      number: question.question_number,
      section: question.section,
      text: question.question_text,
      passage: question.passage ?? null,
      options: options.map((text, index) => ({
        key: String.fromCharCode(65 + index),
        text,
      })),
      selectedAnswer: answer,
      selectedAnswerLabel: answerLabel(answer, options),
      correctAnswer:
        descriptive || typeof question.correct_option !== "string"
          ? null
          : getCorrectAnswerText(question, options),
      explanation: question.explanation ?? null,
      responseType: question.response_type ?? null,
      status,
      timeSpentSeconds:
        timing && Number.isFinite(Number(timing.active_time_seconds))
          ? Number(timing.active_time_seconds)
          : null,
      visitCount:
        timing && Number.isFinite(Number(timing.visit_count))
          ? Number(timing.visit_count)
          : null,
      firstViewedAt: timing?.first_viewed_at ?? null,
      lastViewedAt: timing?.last_viewed_at ?? null,
    };
  });

  return NextResponse.json(
    {
      attempt: {
        id: String(attempt.id),
        status: attempt.status,
        score: getFiniteNumber(attempt.score),
        maximumMarks: config.totalMarks ?? scoring.maximumScore ?? null,
        accuracy: getFiniteNumber(attempt.accuracy),
        correct: getFiniteNumber(attempt.correct_count),
        incorrect: getFiniteNumber(attempt.wrong_count),
        skipped: getFiniteNumber(attempt.unanswered_count),
        timeTakenSeconds: getFiniteNumber(attempt.time_taken_seconds),
        createdAt: attempt.created_at,
        startedAt: attempt.started_at,
        submittedAt: attempt.submitted_at,
      },
      test: {
        id: Number(test.id),
        title: typeof test.title === "string" ? test.title : "Test",
        examName: typeof exam?.name === "string" ? exam.name : null,
      },
      sections: scoring.sections.map((section) => ({
        name: section.name,
        total: section.total,
        correct: section.correct,
        incorrect: section.wrong,
        skipped: section.unanswered,
        score: section.score,
        accuracy: section.accuracy,
        maximumMarks:
          config.sections.find((item) => item.name === section.name)
            ?.totalMarks ?? null,
        timeSpentSeconds: sectionTimeByName.get(section.name) ?? null,
      })),
      questions: questionsWithAnswers,
      descriptiveSubmissions: (() => {
        if (
          descriptiveSubmissionError ||
          !descriptiveSubmissions ||
          typeof descriptiveSubmissions !== "object" ||
          Array.isArray(descriptiveSubmissions)
        ) {
          return null;
        }
        const payload = descriptiveSubmissions as { submissions?: unknown[] };
        return Array.isArray(payload.submissions) ? payload.submissions : null;
      })(),
      timingErrors: {
        section: Boolean(sectionTimingError),
        question: Boolean(questionTimingError),
        descriptiveSubmission: Boolean(descriptiveSubmissionError),
        descriptiveMigrationPending: descriptiveSubmissionError?.code === "PGRST202",
      },
    },
    { headers: responseHeaders },
  );
}
