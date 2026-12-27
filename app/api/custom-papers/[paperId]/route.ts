import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  buildCustomPaperBootstrap,
  isValidUuid,
  loadOwnedCustomPaper,
} from "@/lib/custom-papers/attempt-service";
import { sanitizePaperTitle } from "@/lib/custom-papers/types";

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
      { error: "Sign in to access this custom paper." },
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

    const bootstrap = buildCustomPaperBootstrap(loaded);
    if (!bootstrap) {
      return NextResponse.json(
        { error: "Unable to prepare custom paper configuration." },
        { status: 500, headers: responseHeaders },
      );
    }

    return NextResponse.json(
      {
        paper: loaded.paper,
        ...bootstrap,
      },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("Failed to fetch custom paper details:", error);
    return NextResponse.json(
      { error: "Unable to load custom paper." },
      { status: 500, headers: responseHeaders },
    );
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to update this custom paper." },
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid update payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Invalid update payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  const payload = body as Record<string, unknown>;
  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (typeof payload.isSaved === "boolean") {
    updates.is_saved = payload.isSaved;
  }
  if (typeof payload.title === "string" && payload.title.trim()) {
    updates.title = sanitizePaperTitle(payload.title, "Custom Paper");
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from("custom_papers")
    .update(updates)
    .eq("id", paperId)
    .eq("user_id", user.id)
    .select("id, title, is_saved")
    .maybeSingle();

  if (updateError) {
    console.error("Failed to update custom paper:", updateError);
    return NextResponse.json(
      { error: "Unable to update custom paper." },
      { status: 500, headers: responseHeaders },
    );
  }
  if (!updated) {
    return NextResponse.json(
      { error: "Custom paper not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  return NextResponse.json({ paper: updated }, { headers: responseHeaders });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to delete this custom paper." },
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

  const { data: deleted, error: deleteError } = await supabaseAdmin
    .from("custom_papers")
    .delete()
    .eq("id", paperId)
    .eq("user_id", user.id)
    .select("id");

  if (deleteError) {
    console.error("Failed to delete custom paper:", deleteError);
    return NextResponse.json(
      { error: "Unable to delete custom paper." },
      { status: 500, headers: responseHeaders },
    );
  }
  if (!deleted?.length) {
    return NextResponse.json(
      { error: "Custom paper not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  return NextResponse.json({ deleted: true }, { headers: responseHeaders });
}
