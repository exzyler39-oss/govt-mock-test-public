import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getBuilderOptionsForUser } from "@/lib/custom-papers/generator";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to load Custom Paper Builder options." },
      { status: 401, headers: responseHeaders },
    );
  }

  const examSlug = new URL(request.url).searchParams.get("examSlug") ?? "";
  if (!examSlug.trim()) {
    return NextResponse.json(
      { error: "Primary exam slug is required." },
      { status: 400, headers: responseHeaders },
    );
  }

  try {
    const options = await getBuilderOptionsForUser(user.id, examSlug);
    if (!options) {
      return NextResponse.json(
        { error: "Exam not found." },
        { status: 404, headers: responseHeaders },
      );
    }
    return NextResponse.json(options, { headers: responseHeaders });
  } catch (error) {
    console.error("Failed to load builder options:", error);
    return NextResponse.json(
      { error: "Unable to load builder options." },
      { status: 500, headers: responseHeaders },
    );
  }
}
