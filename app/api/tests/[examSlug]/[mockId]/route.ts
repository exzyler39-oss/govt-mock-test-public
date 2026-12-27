import { NextResponse } from "next/server";
import {
  getTestRuntimeConfig,
  isExamSlug,
  isTestPublished,
} from "@/lib/exams";
import {
  resolveTestDifficulty,
  validateTestForPublication,
  type MockQuestion,
} from "@/lib/mock-tests";
import { buildMockTestBootstrap } from "@/lib/mock-test-bootstrap";
import {
  loadExamBlueprints,
  mapQuestionsToBlueprintSections,
  prepareTestWithBlueprint,
} from "@/lib/exam-blueprints";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  canUserAccessTest,
  getTestDisplayNumber,
  resolveMockTestReference,
} from "@/lib/test-access";

export async function GET(
  _request: Request,
  {
    params,
  }: { params: Promise<{ examSlug: string; mockId: string }> },
) {
  const { examSlug, mockId } = await params;

  if (!isExamSlug(examSlug)) {
    return NextResponse.json(
      { error: "Exam not found" },
      { status: 404 },
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to access test questions." },
      { status: 401 },
    );
  }

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(mockId)) {
    return NextResponse.json(
      { error: "Mock test not found" },
      { status: 404 },
    );
  }

  const resolvedTest = await resolveMockTestReference(examSlug, mockId);
  if (!resolvedTest) {
    return NextResponse.json(
      { error: "Mock test not found" },
      { status: 404 },
    );
  }
  const { test, examId } = resolvedTest;
  if (!resolveTestDifficulty(test.difficulty_level)) {
    console.error(`Test ${test.id} has an invalid difficulty level.`);
    return NextResponse.json(
      { error: "Test difficulty is not configured correctly." },
      { status: 500 },
    );
  }

  if (test.access_type !== "free" && test.access_type !== "premium") {
    console.error("Encountered mock test with invalid access type.");
    return NextResponse.json(
      { error: "Unable to fetch mock test" },
      { status: 500 },
    );
  }

  if (!isTestPublished(test)) {
    return NextResponse.json(
      { error: "Mock test not found" },
      { status: 404 },
    );
  }

  const access = await canUserAccessTest(user.id, test.id);
  if ("error" in access) {
    return NextResponse.json(
      { error: "Unable to verify test access." },
      { status: 500 },
    );
  }
  if (!access.allowed) {
    return NextResponse.json(
      { error: "Premium access required." },
      { status: 403 },
    );
  }

  const displayNumber = await getTestDisplayNumber(test, examId);
  if (displayNumber.error) {
    return NextResponse.json(
      { error: "Unable to load mock test details." },
      { status: 500 },
    );
  }

  const [questionResult, blueprintResult] = await Promise.all([
    supabaseAdmin
      .from("questions")
      .select("*")
      .eq("test_id", test.id)
      .order("question_number", { ascending: true }),
    loadExamBlueprints(examId),
  ]);
  const { data, error } = questionResult;

  if (error) {
    console.error("Failed to fetch questions:", error);

    return NextResponse.json(
      { error: "Failed to fetch questions" },
      { status: 500 },
    );
  }
  if (blueprintResult.error || !blueprintResult.blueprints) {
    return NextResponse.json(
      { error: blueprintResult.error ?? "Unable to load exam configuration." },
      { status: 500 },
    );
  }

  const prepared = prepareTestWithBlueprint(
    test,
    blueprintResult.blueprints,
    examSlug,
  );
  const configuredTest = prepared.test;
  const runtimeConfig = getTestRuntimeConfig(configuredTest);
  const questions = mapQuestionsToBlueprintSections(
    (data ?? []) as MockQuestion[],
    prepared.blueprint,
  );
  if (
    runtimeConfig.isDescriptiveTest ||
    (runtimeConfig.isSkillTest && !runtimeConfig.hasDescriptiveComponent)
  ) {
    const validation = validateTestForPublication(
      configuredTest,
      questions,
      examSlug,
      runtimeConfig,
    );
    if (!validation.valid) {
      return NextResponse.json(
        {
          error: "Test configuration is incomplete, ambiguous, or inconsistent.",
          issues: validation.issues,
        },
        { status: 422 },
      );
    }

    const bootstrap = buildMockTestBootstrap(
      configuredTest,
      displayNumber.number,
      runtimeConfig,
      questions,
    );
    if (!bootstrap) {
      console.error(`Test ${test.id} has an invalid difficulty level.`);
      return NextResponse.json(
        { error: "Test difficulty is not configured correctly." },
        { status: 500 },
      );
    }
    return NextResponse.json(bootstrap);
  }

  const validation = validateTestForPublication(
    configuredTest,
    questions,
    examSlug,
    runtimeConfig,
  );

  if (!validation.valid) {
    console.error(
      `Published test ${test.slug} failed configuration validation:`,
      validation.issues,
    );
    return NextResponse.json(
      {
        error: "Test configuration is incomplete, ambiguous, or inconsistent.",
        issues: validation.issues,
      },
      { status: 422 },
    );
  }

  const bootstrap = buildMockTestBootstrap(
    configuredTest,
    displayNumber.number,
    runtimeConfig,
    questions,
  );
  if (!bootstrap) {
    console.error(`Test ${test.id} has an invalid difficulty level.`);
    return NextResponse.json(
      { error: "Test difficulty is not configured correctly." },
      { status: 500 },
    );
  }
  return NextResponse.json(bootstrap);
}
