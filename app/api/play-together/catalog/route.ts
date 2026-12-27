import { NextResponse } from "next/server";
import {
  playTogetherResponseHeaders,
  requireEligiblePlayTogetherUser,
} from "@/lib/play-together/auth";
import { listPlayTogetherExamCatalog } from "@/lib/play-together/service";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireEligiblePlayTogetherUser();
  if (!auth.user) return auth.response;

  try {
    const catalog = await listPlayTogetherExamCatalog(auth.user.id);
    return NextResponse.json(catalog, {
      headers: playTogetherResponseHeaders,
    });
  } catch (error) {
    console.error("Failed to load Play Together exam catalog:", error);
    return NextResponse.json(
      { error: "Unable to load available exams and mock tests." },
      { status: 500, headers: playTogetherResponseHeaders },
    );
  }
}
