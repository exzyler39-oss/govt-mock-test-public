import { redirect } from "next/navigation";
import PlayTogetherRoomClient from "@/components/play-together/PlayTogetherRoomClient";
import { normalizeRoomCode } from "@/lib/play-together/types";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PlayTogetherRoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ roomCode: string }>;
  searchParams: Promise<{ attempt?: string | string[] }>;
}) {
  const { roomCode } = await params;
  const query = await searchParams;
  const normalizedCode = normalizeRoomCode(roomCode);
  const rawAttempt = query.attempt;
  const submissionKey = Array.isArray(rawAttempt)
    ? rawAttempt[0] ?? null
    : rawAttempt ?? null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(
      `/login?next=${encodeURIComponent(
        `/play-together/room/${encodeURIComponent(normalizedCode)}`,
      )}`,
    );
  }

  return (
    <PlayTogetherRoomClient
      roomCode={normalizedCode}
      initialSubmissionKey={submissionKey}
    />
  );
}
