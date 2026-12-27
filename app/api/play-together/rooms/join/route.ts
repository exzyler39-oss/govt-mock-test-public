import { NextResponse } from "next/server";
import {
  playTogetherResponseHeaders,
  requireEligiblePlayTogetherUser,
} from "@/lib/play-together/auth";
import { joinPlayTogetherRoom } from "@/lib/play-together/service";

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
  const roomCode =
    typeof payload.roomCode === "string" ? payload.roomCode : "";

  try {
    const result = await joinPlayTogetherRoom(
      auth.user.id,
      auth.displayName,
      roomCode,
    );
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: playTogetherResponseHeaders },
      );
    }

    return NextResponse.json(
      { room: result.room },
      { status: 200, headers: playTogetherResponseHeaders },
    );
  } catch (error) {
    console.error("Failed to join Play Together room:", error);
    return NextResponse.json(
      { error: "Unable to join Play Together room." },
      { status: 500, headers: playTogetherResponseHeaders },
    );
  }
}
