import { NextResponse } from "next/server";
import {
  playTogetherResponseHeaders,
  requireEligiblePlayTogetherUser,
} from "@/lib/play-together/auth";
import { setParticipantReadyState } from "@/lib/play-together/service";

type RouteContext = {
  params: Promise<{ roomCode: string }>;
};

export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requireEligiblePlayTogetherUser();
  if (!auth.user) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid readiness request." },
      { status: 400, headers: playTogetherResponseHeaders },
    );
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof (body as Record<string, unknown>).isReady !== "boolean"
  ) {
    return NextResponse.json(
      { error: "A boolean readiness value is required." },
      { status: 400, headers: playTogetherResponseHeaders },
    );
  }

  const { roomCode } = await params;
  const isReady = (body as { isReady: boolean }).isReady;

  try {
    const result = await setParticipantReadyState(
      auth.user.id,
      roomCode,
      isReady,
    );
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: playTogetherResponseHeaders },
      );
    }

    return NextResponse.json(result.snapshot, {
      headers: playTogetherResponseHeaders,
    });
  } catch (error) {
    console.error("Failed to update Play Together readiness:", error);
    return NextResponse.json(
      { error: "Unable to update readiness right now." },
      { status: 500, headers: playTogetherResponseHeaders },
    );
  }
}
