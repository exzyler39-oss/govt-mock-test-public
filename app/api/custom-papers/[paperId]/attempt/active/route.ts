import { NextResponse } from "next/server";
import { getAnswerVisibilityMode } from "@/lib/answer-visibility";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  isValidUuid,
  loadOwnedCustomPaper,
} from "@/lib/custom-papers/attempt-service";

type RouteContext = {
  params: Promise<{ paperId: string }>;
};

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET(_request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to check active attempt." },
      { status: 401, headers: responseHeaders },
    );
  }

  const { paperId } = await params;
  if (!isValidUuid(paperId)) {
    return NextResponse.json(
      { error: "Custom paper not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  try {
    const loaded = await loadOwnedCustomPaper(paperId, user.id);
    if (!loaded) {
      return NextResponse.json(
        { error: "Custom paper not found." },
        { status: 404, headers: responseHeaders },
      );
    }

    const { data: activeAttempt, error } = await supabaseAdmin
      .from("custom_paper_attempts")
      .select("id, answer_visibility_mode")
      .eq("user_id", user.id)
      .eq("paper_id", paperId)
      .eq("status", "in_progress")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    return NextResponse.json(
      {
        activeAttempt: activeAttempt
          ? {
              id: activeAttempt.id,
              answer_visibility_mode: getAnswerVisibilityMode(
                activeAttempt.answer_visibility_mode,
              ),
            }
          : null,
      },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("Failed to check active custom paper attempt:", error);
    return NextResponse.json(
      { error: "Unable to check active attempt." },
      { status: 500, headers: responseHeaders },
    );
  }
}
