import { NextResponse } from "next/server";
import {
  publicExamTestsCache,
  setCachedPublicExamTests,
} from "@/lib/public-tests-cache";
import {
  getTestRuntimeConfig,
  isExamSlug,
  isTestPublished,
} from "@/lib/exams";
import {
  validateTestForPublication,
  resolveTestDifficulty,
  type MockQuestion,
  type TestDifficulty,
} from "@/lib/mock-tests";
import {
  loadExamBlueprints,
  mapQuestionsToBlueprintSections,
  prepareTestWithBlueprint,
} from "@/lib/exam-blueprints";
import { getAuthenticatedProfileUser } from "@/lib/profile-api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { canUserAccessTest } from "@/lib/test-access";

const PUBLIC_TESTS_CACHE_TTL_MS = 30_000;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ examSlug: string }> },
) {
  const { examSlug } = await params;
  const searchParams = new URL(request.url).searchParams;
  const category = searchParams.get("category");
  const includePremiumAccess =
    searchParams.get("includePremiumAccess") === "true";

  if (!isExamSlug(examSlug)) {
    return NextResponse.json(
      { error: "Exam not found" },
      { status: 404 },
    );
  }

  const cacheKey = `${examSlug}::${category ?? ""}`;
  const rawCachedEntry = publicExamTestsCache.get(cacheKey);
  const cachedEntry =
    rawCachedEntry && rawCachedEntry.expiresAt > Date.now()
      ? rawCachedEntry
      : null;
  if (rawCachedEntry && !cachedEntry) {
    publicExamTestsCache.delete(cacheKey);
  }
  if (cachedEntry) {
    const accessByTestId = new Map<number, boolean>();
    if (includePremiumAccess) {
      let authenticatedUserId: string | null = null;
      try {
        const authentication = await getAuthenticatedProfileUser();
        authenticatedUserId = authentication.user?.id ?? null;
      } catch (authenticationError) {
        console.error(
          "Unable to verify Premium access for the public test catalogue:",
          authenticationError,
        );
      }
      if (authenticatedUserId) {
        const premiumTests = cachedEntry.baseTests.filter(
          (test) => test.access_type === "premium",
        );
        const accessChecks = await Promise.all(
          premiumTests.map(async (test) => {
            const access = await canUserAccessTest(
              authenticatedUserId!,
              Number(test.id),
            );
            return [
              Number(test.id),
              "error" in access ? false : access.allowed,
            ] as const;
          }),
        );
        for (const [testId, allowed] of accessChecks) {
          accessByTestId.set(testId, allowed);
        }
      }
    }

    const response = NextResponse.json({
      tests: cachedEntry.baseTests.map((test) => ({
        ...test,
        premium_access_granted: accessByTestId.get(Number(test.id)) === true,
      })),
      invalidTests: cachedEntry.invalidTests,
    });
    response.headers.set(
      "Cache-Control",
      includePremiumAccess
        ? "private, no-store"
        : "public, max-age=60, stale-while-revalidate=300",
    );
    return response;
  }

  const { data: exam, error: examError } = await supabaseAdmin
    .from("exams")
    .select("id")
    .eq("slug", examSlug)
    .maybeSingle();

  if (examError) {
    console.error("Failed to fetch exam:", examError);

    return NextResponse.json(
      { error: "Failed to fetch tests" },
      { status: 500 },
    );
  }

  if (!exam) {
    return NextResponse.json(
      { error: "Exam not found" },
      { status: 404 },
    );
  }

  let testsQuery = supabaseAdmin
    .from("tests")
    .select("*")
    .eq("exam_id", exam.id);
  if (category) {
    testsQuery = testsQuery.eq("content_category", category);
  }
  const { data, error } = await testsQuery
    .order("display_order", { ascending: true })
    .order("id", { ascending: true });

  if (error) {
    console.error("Failed to fetch tests:", error);

    return NextResponse.json(
      { error: "Failed to fetch tests" },
      { status: 500 },
    );
  }

  const tests = data ?? [];
  if (
    tests.some(
      (test) =>
        test.access_type !== "free" && test.access_type !== "premium",
    )
  ) {
    console.error("Encountered test with invalid access type.");
    return NextResponse.json(
      { error: "Failed to fetch tests" },
      { status: 500 },
    );
  }
  const difficultyByTestId = new Map<number, TestDifficulty>();
  for (const test of tests) {
    const difficulty = resolveTestDifficulty(test.difficulty_level);
    if (!difficulty) {
      console.error(`Test ${test.id} has an invalid difficulty level.`);
      return NextResponse.json(
        { error: "A test has an invalid difficulty level." },
        { status: 500 },
      );
    }
    difficultyByTestId.set(Number(test.id), difficulty);
  }

  const publishedTests = tests.filter((test) => isTestPublished(test));
  const premiumAccessPromise = (async () => {
    const accessByTestId = new Map<number, boolean>();
    if (!includePremiumAccess) return accessByTestId;

    let authenticatedUserId: string | null = null;
    try {
      const authentication = await getAuthenticatedProfileUser();
      authenticatedUserId = authentication.user?.id ?? null;
    } catch (authenticationError) {
      console.error(
        "Unable to verify Premium access for the public test catalogue:",
        authenticationError,
      );
    }

    const accessChecks = await Promise.all(
      publishedTests
        .filter((test) => test.access_type === "premium")
        .map(async (test) => {
          if (!authenticatedUserId) return [Number(test.id), false] as const;
          const access = await canUserAccessTest(
            authenticatedUserId,
            Number(test.id),
          );
          return [
            Number(test.id),
            "error" in access ? false : access.allowed,
          ] as const;
        }),
    );
    for (const [testId, allowed] of accessChecks) {
      accessByTestId.set(testId, allowed);
    }
    return accessByTestId;
  })();

  const sectionCounts = new Map<number | string, Set<string>>();
  const questionsByTest = new Map<number | string, MockQuestion[]>();
  let blueprintRows: Awaited<ReturnType<typeof loadExamBlueprints>>["blueprints"] = [];
  let premiumAccessByTestId: Map<number, boolean>;

  if (publishedTests.length > 0) {
    const [questionResult, blueprintResult, accessByTestId] = await Promise.all([
      supabaseAdmin
        .from("questions")
        .select(
          "id, test_id, question_number, section, question_text, option_a, option_b, option_c, option_d, correct_option",
        )
        .in(
          "test_id",
          publishedTests.map((test) => test.id),
        ),
      loadExamBlueprints(Number(exam.id)),
      premiumAccessPromise,
    ]);
    premiumAccessByTestId = accessByTestId;
    const { data: allQuestions, error: sectionsError } = questionResult;

    if (sectionsError) {
      console.error("Failed to fetch test sections:", sectionsError);

      return NextResponse.json(
        { error: "Failed to fetch tests" },
        { status: 500 },
      );
    }
    if (blueprintResult.error || !blueprintResult.blueprints) {
      return NextResponse.json(
        {
          error:
            blueprintResult.error ??
            "Unable to load exam configuration.",
        },
        { status: 500 },
      );
    }
    blueprintRows = blueprintResult.blueprints;

    for (const row of allQuestions ?? []) {
      if (typeof row.section === "string" && row.section.length > 0) {
        const sections = sectionCounts.get(row.test_id) ?? new Set<string>();
        sections.add(row.section);
        sectionCounts.set(row.test_id, sections);
      }

      const questionList = questionsByTest.get(row.test_id) ?? [];
      questionList.push(row);
      questionsByTest.set(row.test_id, questionList);
    }
  } else {
    premiumAccessByTestId = await premiumAccessPromise;
  }

  const formattedTests = [];
  const invalidTests = [];

  for (const test of publishedTests) {
    const rawQuestions = questionsByTest.get(test.id) ?? [];
    const prepared = prepareTestWithBlueprint(
      test,
      blueprintRows ?? [],
      examSlug,
    );
    const configuredTest = prepared.test;
    const runtimeConfig = getTestRuntimeConfig(configuredTest);
    const questions = mapQuestionsToBlueprintSections(
      rawQuestions,
      prepared.blueprint,
    );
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
      invalidTests.push({
        slug: test.slug,
        issues: validation.issues,
      });
      continue;
    }

    const sections = sectionCounts.get(test.id);
    const configuredSections = Array.isArray(configuredTest.section_names)
      ? configuredTest.section_names.filter(
          (section: unknown): section is string =>
            typeof section === "string",
        )
      : [];
    const hasBlueprint = runtimeConfig.blueprintId !== null;
    const sectionNames = hasBlueprint
      ? configuredSections
      : configuredSections.length > 0
        ? configuredSections
        : sections && sections.size > 0
          ? Array.from(sections)
          : runtimeConfig.sectionNames;
    const sectionCount = hasBlueprint
      ? runtimeConfig.sections.length > 0
        ? runtimeConfig.sections.length
        : null
      : typeof configuredTest.section_count === "number"
        ? configuredTest.section_count
        : sections && sections.size > 0
          ? sections.size
          : runtimeConfig.sectionCount;
    const difficulty = difficultyByTestId.get(Number(test.id));
    if (!difficulty) {
      console.error(`Unable to resolve difficulty for test ${test.id}.`);
      return NextResponse.json(
        { error: "Unable to load test difficulty." },
        { status: 500 },
      );
    }

    formattedTests.push({
        id: configuredTest.id,
        title: configuredTest.title,
        slug: configuredTest.slug,
        display_order: configuredTest.display_order,
        access_type: configuredTest.access_type,
        difficulty_level: difficulty,
        premium_access_granted:
          premiumAccessByTestId.get(Number(test.id)) === true,
        content_category:
          typeof configuredTest.content_category === "string"
            ? configuredTest.content_category
            : null,
        duration_minutes: runtimeConfig.durationSeconds === null
          ? null
          : runtimeConfig.durationSeconds / 60,
        marks_per_question: runtimeConfig.scorePerCorrect,
        exam_year:
          typeof configuredTest.exam_year === "number" ||
          typeof configuredTest.exam_year === "string"
            ? configuredTest.exam_year
            : null,
        exam_shift:
          typeof configuredTest.exam_shift === "string"
            ? configuredTest.exam_shift
            : null,
        paper_label:
          typeof configuredTest.paper_label === "string"
            ? configuredTest.paper_label
            : null,
        stage_name: runtimeConfig.stage,
        stage: runtimeConfig.stage,
        variant_name: runtimeConfig.variantName,
        blueprint_id: runtimeConfig.blueprintId,
        paper: runtimeConfig.paper,
        session: runtimeConfig.session,
        total_questions: runtimeConfig.totalQuestions,
        duration_seconds: runtimeConfig.durationSeconds,
        score_per_correct: runtimeConfig.scorePerCorrect,
        negative_marks: runtimeConfig.negativeMarks,
        total_marks: runtimeConfig.totalMarks,
        display_marks_per_correct:
          runtimeConfig.displayMarksPerCorrect,
        timing_mode: runtimeConfig.timingMode,
        is_skill_test: runtimeConfig.isSkillTest,
        is_descriptive_test: runtimeConfig.isDescriptiveTest,
        has_descriptive_component: runtimeConfig.hasDescriptiveComponent,
        descriptive_tasks: runtimeConfig.descriptiveTasks,
        sections: runtimeConfig.sections,
        section_order_sequential: runtimeConfig.sectionOrderSequential,
        allow_section_navigation: runtimeConfig.allowSectionNavigation,
        qualifying_only: runtimeConfig.qualifyingOnly,
        qualification_threshold_percent:
          runtimeConfig.qualificationThresholdPercent,
        sectional_cutoff_percent: runtimeConfig.sectionalCutoffPercent,
        branch_selection: runtimeConfig.branchSelection,
        section_count: sectionCount,
        section_names: sectionNames,
    });
  }

  const baseTestsForCache = formattedTests.map((test) => ({
    ...test,
    id: Number(test.id),
    access_type:
      test.access_type === "premium"
        ? ("premium" as const)
        : ("free" as const),
    premium_access_granted: false,
  }));
  setCachedPublicExamTests(cacheKey, {
    expiresAt: Date.now() + PUBLIC_TESTS_CACHE_TTL_MS,
    baseTests: baseTestsForCache,
    invalidTests,
  });

  const response = NextResponse.json({
    tests: formattedTests,
    invalidTests,
  });
  response.headers.set(
    "Cache-Control",
    includePremiumAccess
      ? "private, no-store"
      : "public, max-age=60, stale-while-revalidate=300",
  );
  return response;
}
