import "server-only";

import {
  getMockTestNumber,
  getMockTestPosition,
  isTestPublished,
} from "@/lib/exams";
import { supabaseAdmin } from "@/lib/supabase/admin";

type MockTestRecord = Record<string, unknown> & {
  id: number;
  exam_id: number;
  slug: string;
  title: string;
  display_order: number;
  is_published?: boolean | null;
  publication_status?: string | null;
  status?: string | null;
};

export async function resolveMockTestReference(
  examSlug: string,
  identifier: string,
): Promise<{
  examId: number;
  test: MockTestRecord;
  canonicalIdentifier: string;
} | null> {
  const { data: exam, error: examError } = await supabaseAdmin
    .from("exams")
    .select("id")
    .eq("slug", examSlug)
    .maybeSingle();

  if (examError) {
    console.error("Failed to resolve exam for mock test:", examError);
    throw new Error("Unable to resolve mock test.");
  }
  if (!exam) return null;

  let test: MockTestRecord | null = null;
  if (/^id-\d+$/.test(identifier)) {
    const { data, error } = await supabaseAdmin
      .from("tests")
      .select("*")
      .eq("id", Number(identifier.slice(3)))
      .eq("exam_id", exam.id)
      .maybeSingle();

    if (error) {
      console.error("Failed to resolve legacy mock test URL:", error);
      throw new Error("Unable to resolve mock test.");
    }
    test = data;
  } else {
    const { data, error } = await supabaseAdmin
      .from("tests")
      .select("*")
      .eq("slug", `${examSlug}-${identifier}`)
      .eq("exam_id", exam.id)
      .maybeSingle();

    if (error) {
      console.error("Failed to resolve mock test slug:", error);
      throw new Error("Unable to resolve mock test.");
    }
    test = data;
  }

  let publishedTests: MockTestRecord[] | null = null;
  if (!test || getMockTestNumber(test.slug, test.title) === null) {
    const { data, error } = await supabaseAdmin
      .from("tests")
      .select("*")
      .eq("exam_id", exam.id)
      .order("display_order", { ascending: true })
      .order("id", { ascending: true });

    if (error) {
      console.error("Failed to list mock tests for URL resolution:", error);
      throw new Error("Unable to resolve mock test.");
    }
    publishedTests = (data ?? []).filter(isTestPublished) as MockTestRecord[];
  }

  if (!test && /^mock-(\d+)$/i.test(identifier)) {
    const requestedNumber = Number(identifier.match(/\d+$/)?.[0]);
    test =
      publishedTests?.find(
        (candidate) =>
          getMockTestNumber(candidate.slug, candidate.title) === requestedNumber,
      ) ??
      (publishedTests
        ? publishedTests[requestedNumber - 1] ?? null
        : null);
  }
  if (!test) return null;

  let mockNumber = getMockTestNumber(test.slug, test.title);
  if (mockNumber === null) {
    if (!publishedTests) {
      const { data, error } = await supabaseAdmin
        .from("tests")
        .select("*")
        .eq("exam_id", exam.id)
        .order("display_order", { ascending: true })
        .order("id", { ascending: true });

      if (error) {
        console.error("Failed to determine mock test URL sequence:", error);
        throw new Error("Unable to resolve mock test.");
      }
      publishedTests = (data ?? []).filter(isTestPublished) as MockTestRecord[];
    }

    mockNumber = getMockTestPosition(publishedTests, test.id);
  }

  if (mockNumber === null) return null;
  return {
    examId: Number(exam.id),
    test,
    canonicalIdentifier: `mock-${String(mockNumber).padStart(2, "0")}`,
  };
}

export async function canUserAccessTest(userId: string, testId: number) {
  const { data, error } = await supabaseAdmin.rpc("can_user_access_test", {
    p_user_id: userId,
    p_test_id: testId,
  });

  if (error) {
    console.error("Failed to verify test access:", error);
    return { error: true as const };
  }

  return { allowed: data === true as const };
}

export async function getTestDisplayNumber(
  test: { id: number; slug: string; title: string },
  examId: number,
) {
  const sequenceNumber = getMockTestNumber(test.slug, test.title);
  if (sequenceNumber !== null) {
    return { number: sequenceNumber, error: false as const };
  }

  const { data: orderedTests, error } = await supabaseAdmin
    .from("tests")
    .select("*")
    .eq("exam_id", examId)
    .order("display_order", { ascending: true })
    .order("id", { ascending: true });

  if (error) {
    console.error("Failed to determine the mock test display number:", error);
    return { number: null, error: true as const };
  }

  const publishedTests = (orderedTests ?? []).filter(
    (candidate) =>
      isTestPublished(candidate) &&
      typeof candidate.display_order === "number",
  );
  return {
    number: getMockTestPosition(publishedTests, test.id),
    error: false as const,
  };
}
