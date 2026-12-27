import { NextResponse } from "next/server";
import {
  playTogetherResponseHeaders,
  requireEligiblePlayTogetherUser,
} from "@/lib/play-together/auth";
import { cancelPlayTogetherRoomSession } from "@/lib/play-together/service";

type RouteContext = {
  params: Promise<{ roomCode: string }>;
};

export async function POST(_request: Request, { params }: RouteContext) {
  const auth = await requireEligiblePlayTogetherUser();
  if (!auth.user) return auth.response;

  const { roomCode } = await params;

  try {
    const result = await cancelPlayTogetherRoomSession(auth.user.id, roomCode);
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
    console.error("Failed to cancel Play Together room:", error);
    return NextResponse.json(
      { error: "Unable to cancel Play Together room right now." },
      { status: 500, headers: playTogetherResponseHeaders },
    );
  }
}
