import { NextResponse } from "next/server";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { supabaseAdmin } from "@/lib/supabase/admin";

const preferenceFields =
  "theme, language, email_exam_reminders, email_product_updates";
const preferenceFieldsWithPrimaryExam =
  `${preferenceFields}, primary_exam_id`;

const defaultPreferences = {
  theme: "dark",
  language: "en",
  email_exam_reminders: true,
  email_product_updates: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function GET() {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: authentication.status ?? 401, headers: profileResponseHeaders },
    );
  }

  const { data, error } = await supabaseAdmin
    .from("user_preferences")
    .select(preferenceFields)
    .eq("user_id", authentication.user.id)
    .maybeSingle();

  if (error) {
    console.error("Failed to load authenticated user preferences:", error);
    return NextResponse.json(
      { error: "Unable to load preferences." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json(
    {
      preferences: {
        ...defaultPreferences,
        ...(data ?? {}),
        theme: data?.theme === "light" ? "light" : "dark",
      },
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
      { error: "A valid preferences object is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  if (!isRecord(body)) {
    return NextResponse.json(
      { error: "A valid preferences object is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const allowedFields = new Set([
    "theme",
    "language",
    "email_exam_reminders",
    "email_product_updates",
  ]);
  if (Object.keys(body).some((key) => !allowedFields.has(key))) {
    return NextResponse.json(
      { error: "One or more preference fields are not supported." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  if (
    ("theme" in body && !["light", "dark"].includes(String(body.theme))) ||
    ("language" in body && !["en", "hi"].includes(String(body.language))) ||
    ("email_exam_reminders" in body &&
      typeof body.email_exam_reminders !== "boolean") ||
    ("email_product_updates" in body &&
      typeof body.email_product_updates !== "boolean") ||
    Object.keys(body).length === 0
  ) {
    return NextResponse.json(
      { error: "One or more preference values are invalid." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const { data: current, error: currentError } = await supabaseAdmin
    .from("user_preferences")
    .select(preferenceFieldsWithPrimaryExam)
    .eq("user_id", authentication.user.id)
    .maybeSingle();

  if (currentError) {
    console.error("Failed to load preferences before update:", currentError);
    return NextResponse.json(
      { error: "Unable to save preferences." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  const { data, error } = await supabaseAdmin
    .from("user_preferences")
    .upsert(
      {
        user_id: authentication.user.id,
        ...defaultPreferences,
        ...(current ?? {}),
        theme: current?.theme === "light" ? "light" : "dark",
        ...body,
      },
      { onConflict: "user_id" },
    )
    .select(preferenceFields)
    .single();

  if (error) {
    console.error("Failed to save authenticated user preferences:", error);
    return NextResponse.json(
      { error: "Unable to save preferences." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json({ preferences: data }, { headers: profileResponseHeaders });
}
