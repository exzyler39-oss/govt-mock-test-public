import { NextResponse } from "next/server";
import { canUserAccessTest } from "@/lib/test-access";
import { isTestPublished } from "@/lib/exams";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type QuestionRecord = {
  id: number;
  test_id: number;
  question_number: number | null;
  section: string | null;
  question_text: string;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  correct_option: string | null;
  explanation: string | null;
};

type TestRecord = {
  id: number;
  title: string;
  slug: string;
  is_published?: boolean | null;
  publication_status?: string | null;
  status?: string | null;
  access_type: string;
};

export async function GET(request: Request) {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: authentication.status ?? 401, headers: profileResponseHeaders },
    );
  }
  const userId = authentication.user.id;
  const supabase = await createClient();
  const requestedIds = new URL(request.url).searchParams.get("questionIds");
  const questionIds = requestedIds === null
    ? null
    : [...new Set(requestedIds.split(",").map(Number))];

  if (
    questionIds?.some((id) => !Number.isSafeInteger(id) || id <= 0)
  ) {
    return NextResponse.json(
      { error: "A valid question reference is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  if (questionIds?.length === 0) {
    return NextResponse.json(
      { questionIds: [] },
      { headers: profileResponseHeaders },
    );
  }

  const savedRows: Array<{ question_id: number; saved_at: string | null }> = [];
  let savedCount: number | null = null;
  if (questionIds && questionIds.length <= 500) {
    const { data, error } = await supabase
      .from("saved_questions")
      .select("question_id, saved_at")
      .eq("user_id", userId)
      .in("question_id", questionIds)
      .limit(questionIds.length);

    if (error) {
      console.error("Profile saved-question query failed: " + JSON.stringify({
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      }));
      return NextResponse.json(
        { error: "Unable to load saved questions." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    savedRows.push(...(data ?? []));
  } else {
    for (let from = 0; ; from += 500) {
      let query = supabase
        .from("saved_questions")
        .select("question_id, saved_at", { count: from === 0 ? "exact" : undefined })
        .eq("user_id", userId)
        .order("saved_at", { ascending: false })
        .range(from, from + 499);
      if (questionIds) query = query.in("question_id", questionIds);

      const { data, error, count } = await query;
      if (error) {
        console.error("Profile saved-question query failed: " + JSON.stringify({
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        }));
        return NextResponse.json(
          { error: "Unable to load saved questions." },
          { status: 500, headers: profileResponseHeaders },
        );
      }
      if (from === 0) savedCount = count;
      savedRows.push(...(data ?? []));
      if (!data || data.length < 500) break;
    }
  }

  if (questionIds) {
    return NextResponse.json(
      { questionIds: savedRows.map((row) => Number(row.question_id)) },
      { headers: profileResponseHeaders },
    );
  }

  const savedQuestionIds = [...new Set(savedRows.map((row) => Number(row.question_id)))];
  if (!savedQuestionIds.length) {
    return NextResponse.json(
      { questions: [], totalCount: savedCount },
      { headers: profileResponseHeaders },
    );
  }

  const { data: questionRows, error: questionsError } = await supabaseAdmin
    .from("questions")
    .select("id, test_id, question_number, section, question_text, option_a, option_b, option_c, option_d, correct_option, explanation")
    .in("id", savedQuestionIds);
  if (questionsError) {
    console.error("Failed to load saved question metadata:", questionsError);
    return NextResponse.json(
      { error: "Unable to load saved question metadata." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  const questions = (questionRows ?? []) as QuestionRecord[];
  const testIds = [...new Set(questions.map((question) => question.test_id))];
  const { data: testRows, error: testsError } = testIds.length
    ? await supabaseAdmin
        .from("tests")
        .select("id, title, slug, is_published, access_type")
        .in("id", testIds)
    : { data: [], error: null };
  if (testsError) {
    console.error("Failed to load tests for saved question access checks:", testsError);
    return NextResponse.json(
      { error: "Unable to verify saved question access." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  const testsById = new Map<number, TestRecord>(
    ((testRows ?? []) as TestRecord[])
      .filter(isTestPublished)
      .map((test) => [Number(test.id), test]),
  );
  const accessibleTestIds = new Set<number>();
  const accessResults = await Promise.all(
    [...testsById.values()].map(async (test) => ({
      testId: test.id,
      access: await canUserAccessTest(userId, test.id),
    })),
  );
  if (accessResults.some(({ access }) => "error" in access)) {
    return NextResponse.json(
      { error: "Unable to verify access to saved questions." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  for (const { testId, access } of accessResults) {
    if ("allowed" in access && access.allowed) accessibleTestIds.add(testId);
  }

  const questionsById = new Map(questions.map((question) => [Number(question.id), question]));
  return NextResponse.json(
    {
      totalCount: savedCount,
      questions: savedRows.flatMap((saved) => {
        const question = questionsById.get(Number(saved.question_id));
        if (!question || !accessibleTestIds.has(Number(question.test_id))) return [];
        const test = testsById.get(Number(question.test_id));
        if (!test) return [];
        return [
          {
            savedId: String(saved.question_id),
            questionNumber: question.question_number,
            section: question.section,
            testTitle: test.title,
            testSlug: test.slug,
            questionText: question.question_text,
            options: [question.option_a, question.option_b, question.option_c, question.option_d],
            correctOption: question.correct_option,
            explanation: question.explanation,
            savedAt: saved.saved_at,
          },
        ];
      }),
    },
    { headers: profileResponseHeaders },
  );
}

export async function POST(request: Request) {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: authentication.status ?? 401, headers: profileResponseHeaders },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "A valid question reference is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  const questionId =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? Number((body as { questionId?: unknown }).questionId)
      : NaN;
  if (!Number.isSafeInteger(questionId) || questionId <= 0) {
    return NextResponse.json(
      { error: "A valid question reference is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const { data: question, error: questionError } = await supabaseAdmin
    .from("questions")
    .select("id, test_id")
    .eq("id", questionId)
    .maybeSingle();
  if (questionError) {
    console.error("Failed to find question for bookmark:", questionError);
    return NextResponse.json(
      { error: "Unable to verify this question." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  if (!question) {
    return NextResponse.json(
      { error: "Question not found." },
      { status: 404, headers: profileResponseHeaders },
    );
  }

  const { data: test, error: testError } = await supabaseAdmin
    .from("tests")
    .select("id, is_published")
    .eq("id", question.test_id)
    .maybeSingle();
  if (testError) {
    console.error("Failed to verify test publication for bookmark:", testError);
    return NextResponse.json(
      { error: "Unable to verify this question." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  if (!test || !isTestPublished(test)) {
    return NextResponse.json(
      { error: "Only questions from published tests can be saved." },
      { status: 403, headers: profileResponseHeaders },
    );
  }

  const access = await canUserAccessTest(authentication.user.id, Number(test.id));
  if ("error" in access) {
    return NextResponse.json(
      { error: "Unable to verify access to this test." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  if (!access.allowed) {
    return NextResponse.json(
      { error: "You do not have access to this test." },
      { status: 403, headers: profileResponseHeaders },
    );
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("saved_questions")
    .insert({ user_id: authentication.user.id, question_id: questionId });
  if (error) {
    if (error.code === "23505") {
      return NextResponse.json(
        { saved: true },
        { headers: profileResponseHeaders },
      );
    }
    console.error("Failed to save question bookmark:", error);
    return NextResponse.json(
      { error: "Unable to save this question." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json({ saved: true }, { status: 201, headers: profileResponseHeaders });
}

export async function DELETE(request: Request) {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: authentication.status ?? 401, headers: profileResponseHeaders },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "A saved question reference is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  const savedId =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as { savedId?: unknown }).savedId
      : null;
  const questionId =
    typeof savedId === "string" && /^\d+$/.test(savedId)
      ? Number(savedId)
      : NaN;
  if (!Number.isSafeInteger(questionId) || questionId <= 0) {
    return NextResponse.json(
      { error: "A saved question reference is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("saved_questions")
    .delete()
    .eq("question_id", questionId)
    .eq("user_id", authentication.user.id)
    .select("question_id");
  if (error) {
    console.error("Failed to remove saved question:", error);
    return NextResponse.json(
      { error: "Unable to remove this saved question." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  if (!data?.length) {
    return NextResponse.json(
      { error: "Saved question not found." },
      { status: 404, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json({ removed: true }, { headers: profileResponseHeaders });
}
