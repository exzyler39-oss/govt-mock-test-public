import { NextResponse } from "next/server";
import {
  playTogetherResponseHeaders,
  requireAuthenticatedPlayTogetherUser,
} from "@/lib/play-together/auth";
import { getPlayTogetherRoomSnapshot } from "@/lib/play-together/service";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ roomCode: string }>;
};

export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await requireAuthenticatedPlayTogetherUser();
  if (!auth.user) return auth.response;

  const { roomCode } = await params;

  try {
    const result = await getPlayTogetherRoomSnapshot(auth.user.id, roomCode);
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
    console.error("Failed to fetch Play Together room:", error);
    return NextResponse.json(
      { error: "Unable to load Play Together room." },
      { status: 500, headers: playTogetherResponseHeaders },
    );
  }
}
