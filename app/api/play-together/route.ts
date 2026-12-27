import { NextResponse } from "next/server";
import { playTogetherResponseHeaders } from "@/lib/play-together/auth";
import {
  getActiveAndRecentPlayTogetherRooms,
  getPlayTogetherEligibility,
} from "@/lib/play-together/service";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return NextResponse.json(
      {
        authenticated: false,
        eligibility: {
          eligible: false,
          reason: "unauthenticated",
          planCode: null,
          planName: null,
          message:
            "Sign in with an active Plus or Pro subscription to create or join Play Together rooms.",
        },
        activeRoom: null,
        recentRooms: [],
        schemaUnavailable: false,
      },
      { headers: playTogetherResponseHeaders },
    );
  }

  try {
    const [eligibility, rooms] = await Promise.all([
      getPlayTogetherEligibility(user.id),
      getActiveAndRecentPlayTogetherRooms(user.id),
    ]);

    return NextResponse.json(
      {
        authenticated: true,
        eligibility,
        activeRoom: rooms.activeRoom,
        recentRooms: rooms.recentRooms,
        schemaUnavailable:
          rooms.schemaUnavailable || eligibility.reason === "schema_unavailable",
      },
      { headers: playTogetherResponseHeaders },
    );
  } catch (err) {
    console.error("Failed to load Play Together status:", err);
    return NextResponse.json(
      { error: "Unable to load Play Together status right now." },
      { status: 500, headers: playTogetherResponseHeaders },
    );
  }
}
