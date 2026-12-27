import { NextResponse } from "next/server";
import {
  playTogetherResponseHeaders,
  requireEligiblePlayTogetherUser,
} from "@/lib/play-together/auth";
import { startPlayTogetherRoomSession } from "@/lib/play-together/service";

type RouteContext = {
  params: Promise<{ roomCode: string }>;
};

export async function POST(_request: Request, { params }: RouteContext) {
  const auth = await requireEligiblePlayTogetherUser();
  if (!auth.user) return auth.response;

  const { roomCode } = await params;

  try {
    const result = await startPlayTogetherRoomSession(auth.user.id, roomCode);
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
    console.error("Failed to start Play Together room:", error);
    return NextResponse.json(
      { error: "Unable to start Play Together test right now." },
      { status: 500, headers: playTogetherResponseHeaders },
    );
  }
}
