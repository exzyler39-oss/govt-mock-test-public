import { NextResponse } from "next/server";
import {
  getTestRouteIdentifier,
  isTestPublished,
} from "@/lib/exams";
import {
  resolveTestDifficulty,
  type TestDifficulty,
} from "@/lib/mock-tests";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const revalidate = 120;

type CatalogGroup = {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  exams: CatalogExam[];
};

type CatalogExam = {
  id: number;
  parent_exam_id: number | null;
  slug: string;
  name: string;
  description: string | null;
  categories: Array<{
    code: string;
    name: string;
    description: string | null;
  }>;
  children: CatalogExam[];
};

type SearchItem = {
  id: string;
  kind: "page" | "exam" | "category" | "test";
  title: string;
  subtitle: string;
  description: string | null;
  href: string;
  examName?: string;
  contentCategory?: string | null;
  difficulty?: TestDifficulty | null;
  questionCount?: number | null;
  durationMinutes?: number | null;
  accessType?: "free" | "premium";
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function buildExamItems(groups: CatalogGroup[]) {
  const items: SearchItem[] = [];

  function visit(
    exam: CatalogExam,
    group: CatalogGroup,
    parentPath: string[],
  ) {
    const path = [...parentPath, exam.slug];
    const href = `/exams/catalog/${group.slug}/${path.join("/")}`;
    items.push({
      id: `exam-${exam.id}`,
      kind: "exam",
      title: exam.name,
      subtitle: group.name,
      description: exam.description,
      href,
      examName: exam.name,
    });

    for (const category of exam.categories) {
      items.push({
        id: `category-${exam.id}-${category.code}`,
        kind: "category",
        title: category.name,
        subtitle: exam.name,
        description: category.description,
        href: `${href}/${category.code}`,
        examName: exam.name,
        contentCategory: category.code,
      });
    }

    for (const child of exam.children) visit(child, group, path);
  }

  for (const group of groups) {
    for (const exam of group.exams) visit(exam, group, []);
  }

  return items;
}

export async function GET() {
  const [groupsResult, examsResult] = await Promise.all([
    supabaseAdmin
      .from("exam_groups")
      .select("id, slug, name, description, display_order")
      .eq("is_active", true)
      .order("display_order", { ascending: true }),
    supabaseAdmin
      .from("exams")
      .select("id, exam_group_id, parent_exam_id, slug, name, description, display_order")
      .eq("is_active", true)
      .order("display_order", { ascending: true }),
  ]);

  if (groupsResult.error || examsResult.error) {
    console.error(
      "Failed to load command-palette exam metadata:",
      groupsResult.error ?? examsResult.error,
    );
    return NextResponse.json(
      { error: "Search is temporarily unavailable." },
      { status: 500 },
    );
  }

  const exams = examsResult.data ?? [];
  const examIds = exams.map(({ id }) => id);
  const [categoriesResult, testsResult] = await Promise.all([
    examIds.length
      ? supabaseAdmin
          .from("exam_test_categories")
          .select("exam_id, code, name, description")
          .in("exam_id", examIds)
          .order("display_order", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    examIds.length
      ? supabaseAdmin
          .from("tests")
          .select(
            "id, exam_id, slug, title, access_type, content_category, difficulty_level, is_published, total_questions, duration_minutes, display_order",
          )
          .in("exam_id", examIds)
          .order("display_order", { ascending: true })
          .order("id", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (categoriesResult.error || testsResult.error) {
    console.error(
      "Failed to load command-palette search metadata:",
      categoriesResult.error ?? testsResult.error,
    );
    return NextResponse.json(
      { error: "Search is temporarily unavailable." },
      { status: 500 },
    );
  }

  const categoriesByExam = new Map<number, CatalogExam["categories"]>();
  for (const category of categoriesResult.data ?? []) {
    const list = categoriesByExam.get(category.exam_id) ?? [];
    list.push({
      code: category.code,
      name:
        category.code === "topic_wise"
          ? "Topic-wise Questions"
          : category.name,
      description: category.description,
    });
    categoriesByExam.set(category.exam_id, list);
  }

  const nodes = new Map<number, CatalogExam>();
  for (const exam of exams) {
    const categories = categoriesByExam.get(exam.id) ?? [];
    if (!categories.some(({ code }) => code === "topic_wise")) {
      categories.push({
        code: "topic_wise",
        name: "Topic-wise Questions",
        description: "Practice questions organized by subject and topic.",
      });
    }
    nodes.set(exam.id, {
      id: exam.id,
      parent_exam_id: exam.parent_exam_id,
      slug: exam.slug,
      name: exam.name,
      description: exam.description,
      categories,
      children: [],
    });
  }

  const groups = (groupsResult.data ?? []).map((group) => ({
    id: group.id,
    slug: group.slug,
    name: group.name,
    description: group.description,
    exams: [] as CatalogExam[],
  }));
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  for (const exam of exams) {
    const node = nodes.get(exam.id);
    if (!node) continue;
    const parent =
      exam.parent_exam_id === null ? null : nodes.get(exam.parent_exam_id);
    if (parent) {
      parent.children.push(node);
      continue;
    }
    groupsById.get(exam.exam_group_id)?.exams.push(node);
  }

  const examsById = new Map(exams.map((exam) => [exam.id, exam]));
  const publishedTests = (testsResult.data ?? []).filter(isTestPublished);
  const positionsByTestId = new Map<number, number>();
  const nextPositionByExamId = new Map<number, number>();
  for (const test of publishedTests) {
    if (!Number.isSafeInteger(test.id) || !Number.isSafeInteger(test.exam_id)) {
      continue;
    }
    const position = (nextPositionByExamId.get(test.exam_id) ?? 0) + 1;
    nextPositionByExamId.set(test.exam_id, position);
    positionsByTestId.set(test.id, position);
  }
  const testItems: SearchItem[] = publishedTests.flatMap((test) => {
      if (
        !Number.isSafeInteger(test.id) ||
        !Number.isSafeInteger(test.exam_id) ||
        !isNonEmptyString(test.slug) ||
        !isNonEmptyString(test.title) ||
        (test.access_type !== "free" && test.access_type !== "premium")
      ) {
        return [];
      }

      const exam = examsById.get(test.exam_id);
      if (!exam) return [];
      const examName = exam.name;
      const examSlug = exam.slug;

      const difficulty =
        test.difficulty_level === null ||
        test.difficulty_level === undefined
          ? null
          : resolveTestDifficulty(test.difficulty_level);
      const routeIdentifier = getTestRouteIdentifier(
        examSlug,
        test.slug,
        test.title,
        positionsByTestId.get(test.id) ?? 1,
      );

      return [
        {
          id: `test-${test.id}`,
          kind: "test" as const,
          title: test.title,
          subtitle: examName,
          description: null,
          href: `/test/${examSlug}/${routeIdentifier}/instructions`,
          examName,
          contentCategory: isNonEmptyString(test.content_category)
            ? test.content_category
            : null,
          difficulty,
          questionCount:
            typeof test.total_questions === "number" &&
            test.total_questions > 0
              ? test.total_questions
              : null,
          durationMinutes:
            typeof test.duration_minutes === "number"
              ? test.duration_minutes
              : null,
          accessType: test.access_type,
        },
      ];
    });

  const pages: SearchItem[] = [
    {
      id: "page-home",
      kind: "page",
      title: "Home",
      subtitle: "Website",
      description: "Return to the homepage.",
      href: "/",
    },
    {
      id: "page-exams",
      kind: "page",
      title: "Exams",
      subtitle: "Explore exams",
      description: "Browse the available exam categories.",
      href: "/exams",
    },
    {
      id: "page-exam-catalog",
      kind: "page",
      title: "Exam catalog",
      subtitle: "Explore exams",
      description: "Browse all available exams.",
      href: "/exams/catalog",
    },
    {
      id: "page-ssc",
      kind: "page",
      title: "SSC exams",
      subtitle: "Exam category",
      description: "Browse Staff Selection Commission exams.",
      href: "/exams/ssc",
    },
    {
      id: "page-banking",
      kind: "page",
      title: "Banking exams",
      subtitle: "Exam category",
      description: "Browse banking exams.",
      href: "/exams/banking",
    },
    {
      id: "page-profile",
      kind: "page",
      title: "Profile",
      subtitle: "Your account",
      description: "View your profile and progress.",
      href: "/profile",
    },
    {
      id: "page-dashboard",
      kind: "page",
      title: "Dashboard",
      subtitle: "Your performance",
      description: "Review your test history and analytics.",
      href: "/dashboard",
    },
    {
      id: "page-login",
      kind: "page",
      title: "Log in",
      subtitle: "Your account",
      description: "Sign in to your account.",
      href: "/login",
    },
    {
      id: "page-signup",
      kind: "page",
      title: "Create account",
      subtitle: "Get started",
      description: "Create a new account.",
      href: "/signup",
    },
    {
      id: "page-forgot-password",
      kind: "page",
      title: "Forgot password",
      subtitle: "Account recovery",
      description: "Recover access to your account.",
      href: "/forgot-password",
    },
    {
      id: "page-reset-password",
      kind: "page",
      title: "Reset password",
      subtitle: "Account recovery",
      description: "Set a new account password.",
      href: "/reset-password",
    },
    {
      id: "page-verify-email",
      kind: "page",
      title: "Verify email",
      subtitle: "Account verification",
      description: "Complete email verification.",
      href: "/verify-email",
    },
    {
      id: "page-otp-verification",
      kind: "page",
      title: "OTP verification",
      subtitle: "Account verification",
      description: "Verify your email using a one-time code.",
      href: "/verify-email",
    },
    {
      id: "page-subscription",
      kind: "page",
      title: "Premium",
      subtitle: "Membership",
      description: "Explore membership options.",
      href: "/subscription",
    },
  ];

  const items = [...pages, ...buildExamItems(groups), ...testItems];
  const recommendedTests = [
    ...testItems
      .filter(
        (item) =>
          !/pyq|previous[\s_-]*year|past[\s_-]*paper/i.test(
            item.contentCategory ?? "",
          ),
      )
      .slice(0, 6),
    ...testItems
      .filter((item) =>
        /pyq|previous[\s_-]*year|past[\s_-]*paper/i.test(
          item.contentCategory ?? "",
        ),
      )
      .slice(0, 6),
  ];
  const response = NextResponse.json({
    items,
    recommendedTests,
  });
  response.headers.set(
    "Cache-Control",
    "public, max-age=60, stale-while-revalidate=300",
  );
  return response;
}
