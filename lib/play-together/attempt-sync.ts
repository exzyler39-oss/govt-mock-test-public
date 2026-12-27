import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerNowMs } from "@/lib/supabase/clock";
import {
  getPlayTogetherEligibility,
  provisionSynchronizedAttemptsForRoom,
} from "./service";
import {
  isPlayTogetherSchemaUnavailableError,
  isValidRoomCodeFormat,
  normalizeRoomCode,
} from "./types";

export async function resolvePlayTogetherAttemptForStart(
  userId: string,
  rawRoomCode: string,
  examSlug: string,
  testId: number,
) {
  const normalizedCode = normalizeRoomCode(rawRoomCode);
  if (!isValidRoomCodeFormat(normalizedCode)) {
    return { status: 400 as const, error: "Invalid Play Together room code." };
  }

  const eligibility = await getPlayTogetherEligibility(userId);
  if (!eligibility.eligible) {
    return {
      status:
        eligibility.reason === "schema_unavailable"
          ? (503 as const)
          : (403 as const),
      error: eligibility.message,
    };
  }

  const { data: room, error: roomError } = await supabaseAdmin
    .from("play_together_rooms")
    .select("*")
    .eq("room_code", normalizedCode)
    .maybeSingle();

  if (roomError) {
    if (isPlayTogetherSchemaUnavailableError(roomError)) {
      return {
        status: 503 as const,
        error: "Play Together database setup is pending migration.",
      };
    }
    return { status: 500 as const, error: "Unable to load Play Together room." };
  }
  if (!room) {
    return { status: 404 as const, error: "Play Together room not found." };
  }

  if (
    String(room.exam_slug) !== examSlug ||
    Number(room.test_id) !== testId
  ) {
    return {
      status: 403 as const,
      error: "This room is locked to a different exam or mock test.",
    };
  }

  if (room.status === "waiting") {
    return {
      status: 409 as const,
      error: "The host has not started this Play Together test yet.",
    };
  }
  if (room.status === "cancelled" || room.status === "expired") {
    return {
      status: 409 as const,
      error: `This Play Together room is ${room.status}.`,
    };
  }

  const { data: participant, error: partError } = await supabaseAdmin
    .from("play_together_participants")
    .select("*")
    .eq("room_id", room.id)
    .eq("user_id", userId)
    .maybeSingle();

  if (partError) {
    return {
      status: 500 as const,
      error: "Unable to verify Play Together room membership.",
    };
  }
  if (!participant || participant.participation_state === "left") {
    return {
      status: 403 as const,
      error: "You are not a participant of this Play Together room.",
    };
  }
  if (participant.participation_state === "abandoned") {
    return {
      status: 409 as const,
      error: "You have already left this Play Together test attempt.",
    };
  }

  await supabaseAdmin
    .from("play_together_participants")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("id", participant.id);

  let attemptId = participant.attempt_id ? String(participant.attempt_id) : null;
  if (!attemptId && room.status === "in_progress") {
    await provisionSynchronizedAttemptsForRoom(room);
    const { data: refreshedPart } = await supabaseAdmin
      .from("play_together_participants")
      .select("attempt_id")
      .eq("id", participant.id)
      .maybeSingle();
    attemptId = refreshedPart?.attempt_id
      ? String(refreshedPart.attempt_id)
      : null;
  }

  if (!attemptId) {
    return {
      status: 409 as const,
      error: "Your synchronized test attempt is unavailable for this room.",
    };
  }

  const { data: attemptRow, error: attemptError } = await supabaseAdmin
    .from("test_attempts")
    .select(
      "id, submission_key, started_at, status, submitted_at, score, correct_count, wrong_count, unanswered_count, accuracy, time_taken_seconds, config_snapshot, answers, answer_visibility_mode",
    )
    .eq("id", attemptId)
    .eq("user_id", userId)
    .eq("test_id", testId)
    .maybeSingle();

  if (attemptError || !attemptRow) {
    return {
      status: 500 as const,
      error: "Unable to load your synchronized Play Together attempt.",
    };
  }

  return {
    status: 200 as const,
    room: {
      id: String(room.id),
      roomCode: String(room.room_code),
      startedAt: room.started_at ? String(room.started_at) : null,
      endsAt: room.ends_at ? String(room.ends_at) : null,
      status: String(room.status),
    },
    attempt: attemptRow,
  };
}

export async function syncPlayTogetherAttemptLifecycle(
  userId: string,
  attemptId: string,
  outcome: "completed" | "abandoned",
  completedAtIso?: string | null,
) {
  try {
    const { data: participant, error: lookupError } = await supabaseAdmin
      .from("play_together_participants")
      .select("id, room_id, participation_state")
      .eq("attempt_id", attemptId)
      .eq("user_id", userId)
      .maybeSingle();

    if (lookupError) {
      if (!isPlayTogetherSchemaUnavailableError(lookupError)) {
        console.error(
          "Failed to check Play Together attempt linkage:",
          lookupError,
        );
      }
      return;
    }

    if (!participant) return;

    const timestamp = completedAtIso ?? new Date(getSupabaseServerNowMs()).toISOString();

    await supabaseAdmin
      .from("play_together_participants")
      .update({
        participation_state: outcome,
        ...(outcome === "completed" ? { completed_at: timestamp } : {}),
        last_seen_at: new Date().toISOString(),
      })
      .eq("id", participant.id)
      .eq("user_id", userId);

    const { count: remainingActive } = await supabaseAdmin
      .from("play_together_participants")
      .select("id", { count: "exact", head: true })
      .eq("room_id", participant.room_id)
      .in("participation_state", ["joined", "in_test"]);

    if ((remainingActive ?? 0) === 0) {
      await supabaseAdmin
        .from("play_together_rooms")
        .update({
          status: "completed",
          completed_at: timestamp,
        })
        .eq("id", participant.room_id)
        .eq("status", "in_progress");
    }
  } catch (error) {
    if (!isPlayTogetherSchemaUnavailableError(error)) {
      console.error("Failed to sync Play Together attempt lifecycle:", error);
    }
  }
}
