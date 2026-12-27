import { NextResponse } from "next/server";
import {
  playTogetherResponseHeaders,
  requireEligiblePlayTogetherUser,
} from "@/lib/play-together/auth";
import { createPlayTogetherRoom } from "@/lib/play-together/service";

export async function POST(request: Request) {
  const auth = await requireEligiblePlayTogetherUser();
  if (!auth.user) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400, headers: playTogetherResponseHeaders },
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400, headers: playTogetherResponseHeaders },
    );
  }

  const payload = body as Record<string, unknown>;
  const examSlug =
    typeof payload.examSlug === "string" ? payload.examSlug.trim() : "";
  const mockId =
    typeof payload.mockId === "string" ? payload.mockId.trim() : "";

  if (!examSlug || !mockId) {
    return NextResponse.json(
      { error: "Select both an exam and a mock test." },
      { status: 400, headers: playTogetherResponseHeaders },
    );
  }

  try {
    const result = await createPlayTogetherRoom(
      auth.user.id,
      auth.displayName,
      examSlug,
      mockId,
    );
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: playTogetherResponseHeaders },
      );
    }

    return NextResponse.json(
      { room: result.room },
      { status: 201, headers: playTogetherResponseHeaders },
    );
  } catch (error) {
    console.error("Failed to create Play Together room:", error);
    return NextResponse.json(
      { error: "Unable to create Play Together room." },
      { status: 500, headers: playTogetherResponseHeaders },
    );
  }
}
