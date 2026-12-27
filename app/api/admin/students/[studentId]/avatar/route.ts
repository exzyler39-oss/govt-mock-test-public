import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

type RouteContext = {
  params: Promise<{ studentId: string }>;
};

const responseHeaders = { "Cache-Control": "private, no-store" };
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, { params }: RouteContext) {
  const authorization = await requireAdminPermission("students.view");
  if (!authorization.authorized) {
    return NextResponse.json(
      { error: authorization.error },
      { status: authorization.status, headers: responseHeaders },
    );
  }

  const { studentId } = await params;
  if (!uuidPattern.test(studentId)) {
    return NextResponse.json({ error: "Not found." }, { status: 404, headers: responseHeaders });
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("avatar_url")
    .eq("id", studentId)
    .maybeSingle();
  if (profileError) {
    console.error("Student avatar profile lookup failed.", {
      code: profileError.code,
    });
    return NextResponse.json(
      { error: "Unable to load profile image." },
      { status: 500, headers: responseHeaders },
    );
  }

  const path = profile?.avatar_url;
  if (typeof path !== "string" || !path.startsWith(`${studentId}/`)) {
    return NextResponse.json({ error: "Not found." }, { status: 404, headers: responseHeaders });
  }

  const { data, error } = await supabaseAdmin.storage
    .from("avatars")
    .download(path);
  if (error || !data) {
    console.error("Student avatar download failed.", {
      code: error?.statusCode ?? "unknown",
    });
    return NextResponse.json(
      { error: "Unable to load profile image." },
      { status: 500, headers: responseHeaders },
    );
  }

  return new NextResponse(data, {
    headers: {
      ...responseHeaders,
      "Content-Type": data.type || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
