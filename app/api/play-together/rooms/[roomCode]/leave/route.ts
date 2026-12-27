import { NextResponse } from "next/server";
import {
  playTogetherResponseHeaders,
  requireAuthenticatedPlayTogetherUser,
} from "@/lib/play-together/auth";
import { leavePlayTogetherRoomSession } from "@/lib/play-together/service";

type RouteContext = {
  params: Promise<{ roomCode: string }>;
};

export async function POST(_request: Request, { params }: RouteContext) {
  const auth = await requireAuthenticatedPlayTogetherUser();
  if (!auth.user) return auth.response;

  const { roomCode } = await params;

  try {
    const result = await leavePlayTogetherRoomSession(auth.user.id, roomCode);
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: playTogetherResponseHeaders },
      );
    }

    return NextResponse.json(result.result, {
      headers: playTogetherResponseHeaders,
    });
  } catch (error) {
    console.error("Failed to leave Play Together room:", error);
    return NextResponse.json(
      { error: "Unable to leave Play Together room right now." },
      { status: 500, headers: playTogetherResponseHeaders },
    );
  }
}
