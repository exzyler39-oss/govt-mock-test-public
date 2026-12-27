import { NextResponse } from "next/server";
import { isExamSlug, isTestPublished } from "@/lib/exams";
import { getAnswerVisibilityMode } from "@/lib/answer-visibility";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  canUserAccessTest,
  resolveMockTestReference,
} from "@/lib/test-access";

type RouteContext = {
  params: Promise<{ examSlug: string; mockId: string }>;
};

export async function GET(_request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to check for an active attempt." },
      { status: 401 },
    );
  }

  const { examSlug, mockId } = await params;
  if (
    !isExamSlug(examSlug) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(mockId)
  ) {
    return NextResponse.json({ error: "Mock test not found." }, { status: 404 });
  }

  const resolvedTest = await resolveMockTestReference(examSlug, mockId);
  if (!resolvedTest || !isTestPublished(resolvedTest.test)) {
    return NextResponse.json({ error: "Mock test not found." }, { status: 404 });
  }

  const access = await canUserAccessTest(user.id, resolvedTest.test.id);
  if ("error" in access) {
    return NextResponse.json(
      { error: "Unable to verify test access." },
      { status: 500 },
    );
  }
  if (!access.allowed) {
    return NextResponse.json({ error: "Premium access required." }, { status: 403 });
  }

  const { data: attempt, error: attemptError } = await supabaseAdmin
    .from("test_attempts")
    .select("id, answer_visibility_mode")
    .eq("user_id", user.id)
    .eq("test_id", resolvedTest.test.id)
    .eq("status", "in_progress")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (attemptError) {
    console.error("Failed to check for an active test attempt:", attemptError);
    return NextResponse.json(
      { error: "Unable to check for an active test attempt." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    activeAttempt: attempt
      ? {
          id: attempt.id,
          answer_visibility_mode: getAnswerVisibilityMode(
            attempt.answer_visibility_mode,
          ),
        }
      : null,
  });
}
