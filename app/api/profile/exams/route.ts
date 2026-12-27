import { NextResponse } from "next/server";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { supabaseAdmin } from "@/lib/supabase/admin";

function getExamId(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = String(value).trim();
  if (!/^\d+$/.test(normalized)) return null;
  const examId = Number(normalized);
  return Number.isSafeInteger(examId) && examId > 0 ? examId : null;
}

export async function GET() {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: authentication.status ?? 401, headers: profileResponseHeaders },
    );
  }

  const [selectionsResult, preferencesResult] = await Promise.all([
    supabaseAdmin
      .from("user_exam_selections")
      .select("exam_id, created_at")
      .eq("user_id", authentication.user.id)
      .order("created_at", { ascending: true }),
    supabaseAdmin
      .from("user_preferences")
      .select("primary_exam_id")
      .eq("user_id", authentication.user.id)
      .maybeSingle(),
  ]);
  const { data, error } = selectionsResult;

  if (error) {
    console.error("Failed to load selected exams:", error);
    return NextResponse.json(
      { error: "Unable to load your selected exams." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  if (preferencesResult.error) {
    console.error("Failed to load the primary exam preference:", preferencesResult.error);
    return NextResponse.json(
      { error: "Unable to load your primary exam." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  const savedPrimaryExamId = getExamId(
    preferencesResult.data?.primary_exam_id,
  );
  const primaryExamId =
    savedPrimaryExamId !== null &&
    data?.some(
      (selection) => getExamId(selection.exam_id) === savedPrimaryExamId,
    )
      ? savedPrimaryExamId
      : null;

  return NextResponse.json(
    {
      exams: (data ?? []).map((selection) => ({
        examId: Number(selection.exam_id),
        createdAt: selection.created_at,
      })),
      primaryExamId,
    },
    { headers: profileResponseHeaders },
  );
}

export async function PATCH(request: Request) {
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
      { error: "A valid primary exam selection is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  const examId =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? getExamId((body as { examId?: unknown }).examId)
      : null;
  if (examId === null) {
    return NextResponse.json(
      { error: "A valid primary exam selection is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const { data: selection, error: selectionError } = await supabaseAdmin
    .from("user_exam_selections")
    .select("exam_id")
    .eq("user_id", authentication.user.id)
    .eq("exam_id", examId)
    .maybeSingle();

  if (selectionError) {
    console.error("Failed to verify the primary exam selection:", selectionError);
    return NextResponse.json(
      { error: "Unable to verify your selected exam." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  if (!selection) {
    return NextResponse.json(
      { error: "Add this exam to My Exams before setting it as primary." },
      { status: 409, headers: profileResponseHeaders },
    );
  }

  const { data: current, error: currentError } = await supabaseAdmin
    .from("user_preferences")
    .select("theme, language, email_exam_reminders, email_product_updates")
    .eq("user_id", authentication.user.id)
    .maybeSingle();

  if (currentError) {
    console.error("Failed to load preferences before setting primary exam:", currentError);
    return NextResponse.json(
      { error: "Unable to save your primary exam." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  const { error: updateError } = await supabaseAdmin
    .from("user_preferences")
    .upsert(
      {
        user_id: authentication.user.id,
        theme: current?.theme ?? "dark",
        language: current?.language ?? "en",
        email_exam_reminders: current?.email_exam_reminders ?? true,
        email_product_updates: current?.email_product_updates ?? false,
        primary_exam_id: examId,
      },
      { onConflict: "user_id" },
    );

  if (updateError) {
    console.error("Failed to save the primary exam preference:", updateError);
    return NextResponse.json(
      { error: "Unable to save your primary exam." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json(
    { primaryExamId: examId },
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
      { error: "A valid exam selection is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  const examId =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? getExamId((body as { examId?: unknown }).examId)
      : null;
  if (examId === null) {
    return NextResponse.json(
      { error: "A valid exam selection is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const { data: exam, error: examError } = await supabaseAdmin
    .from("exams")
    .select("id")
    .eq("id", examId)
    .maybeSingle();
  if (examError) {
    console.error("Failed to verify selected exam:", examError);
    return NextResponse.json(
      { error: "Unable to verify this exam." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  if (!exam) {
    return NextResponse.json(
      { error: "The selected exam was not found." },
      { status: 404, headers: profileResponseHeaders },
    );
  }

  const { error } = await supabaseAdmin
    .from("user_exam_selections")
    .insert({ user_id: authentication.user.id, exam_id: examId });
  if (error) {
    if (error.code === "23505") {
      return NextResponse.json(
        { error: "This exam is already in your preparation list." },
        { status: 409, headers: profileResponseHeaders },
      );
    }
    console.error("Failed to save selected exam:", error);
    return NextResponse.json(
      { error: "Unable to save this exam selection." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json({ examId }, { status: 201, headers: profileResponseHeaders });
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
      { error: "A valid exam selection is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  const examId =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? getExamId((body as { examId?: unknown }).examId)
      : null;
  if (examId === null) {
    return NextResponse.json(
      { error: "A valid exam selection is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const { error: primaryExamError } = await supabaseAdmin
    .from("user_preferences")
    .update({ primary_exam_id: null })
    .eq("user_id", authentication.user.id)
    .eq("primary_exam_id", examId);
  if (primaryExamError) {
    console.error("Failed to clear the removed primary exam:", primaryExamError);
    return NextResponse.json(
      { error: "Unable to update your primary exam." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  const { data, error } = await supabaseAdmin
    .from("user_exam_selections")
    .delete()
    .eq("user_id", authentication.user.id)
    .eq("exam_id", examId)
    .select("exam_id");

  if (error) {
    console.error("Failed to remove selected exam:", error);
    return NextResponse.json(
      { error: "Unable to remove this exam selection." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  if (!data?.length) {
    return NextResponse.json(
      { error: "This exam was not in your preparation list." },
      { status: 404, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json({ removed: true }, { headers: profileResponseHeaders });
}
