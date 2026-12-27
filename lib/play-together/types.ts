import { randomInt } from "node:crypto";

export const PLAY_TOGETHER_ELIGIBLE_PLAN_CODES = new Set(["plus", "pro"]);

export const PLAY_TOGETHER_MAX_PARTICIPANTS = 3;
export const PLAY_TOGETHER_MIN_PARTICIPANTS = 2;

const ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const ROOM_CODE_REGEX = /^GMT[A-Z0-9]{4,12}$/;

export type PlayTogetherRoomStatus =
  | "waiting"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "expired";

export type PlayTogetherParticipationState =
  | "joined"
  | "in_test"
  | "completed"
  | "left"
  | "abandoned";

export type PlayTogetherEligibilityReason =
  | "eligible"
  | "unauthenticated"
  | "starter_plan"
  | "inactive_subscription"
  | "schema_unavailable";

export type PlayTogetherEligibility = {
  eligible: boolean;
  reason: PlayTogetherEligibilityReason;
  planCode: string | null;
  planName: string | null;
  message: string;
};

export type PlayTogetherParticipantSummary = {
  id: string;
  userId: string;
  displayName: string;
  role: "host" | "member";
  isReady: boolean;
  participationState: PlayTogetherParticipationState;
  joinedAt: string;
  completedAt: string | null;
  isCurrentUser: boolean;
};

export type PlayTogetherComparisonEntry = {
  participantId: string;
  userId: string;
  displayName: string;
  role: "host" | "member";
  participationState: PlayTogetherParticipationState;
  isCurrentUser: boolean;
  rank: number | null;
  score: number | null;
  accuracy: number | null;
  correctCount: number | null;
  wrongCount: number | null;
  unansweredCount: number | null;
  timeTakenSeconds: number | null;
  submittedAt: string | null;
};

export type PlayTogetherRoomSummary = {
  id: string;
  roomCode: string;
  hostUserId: string;
  examId: number;
  examSlug: string;
  examName: string;
  testId: number;
  mockIdentifier: string;
  testTitle: string;
  durationSeconds: number;
  status: PlayTogetherRoomStatus;
  maxParticipants: number;
  minParticipants: number;
  expiresAt: string;
  startedAt: string | null;
  endsAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
};

export type PlayTogetherRoomSnapshot = {
  room: PlayTogetherRoomSummary;
  participants: PlayTogetherParticipantSummary[];
  currentUser: {
    userId: string;
    role: "host" | "member";
    isReady: boolean;
    participationState: PlayTogetherParticipationState;
    attemptId: string | null;
    submissionKey: string | null;
  };
  comparison: PlayTogetherComparisonEntry[];
  canStart: boolean;
  startBlockedReason: string | null;
  serverNow: string;
  remainingSeconds: number | null;
};

export function canPlanUsePlayTogether(planCode: string | null | undefined) {
  if (typeof planCode !== "string") return false;
  return PLAY_TOGETHER_ELIGIBLE_PLAN_CODES.has(planCode.trim().toLowerCase());
}

export function normalizeRoomCode(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isValidRoomCodeFormat(value: unknown): boolean {
  const normalized = normalizeRoomCode(value);
  return ROOM_CODE_REGEX.test(normalized);
}

export function getPlayTogetherRoomCodeValidationError(
  value: unknown,
): string | null {
  const normalized = normalizeRoomCode(value);
  if (!normalized) {
    return "Enter an 8-character Play Together room code (for example, GMT7K9P2).";
  }
  if (!normalized.startsWith("GMT")) {
    return "That is not a valid Play Together room code. Room codes start with GMT and are generated when a host creates a room (for example, GMT7K9P2) — referral coupon codes are only for subscription checkout.";
  }
  if (!ROOM_CODE_REGEX.test(normalized)) {
    return "Enter the full 8-character Play Together room code starting with GMT (for example, GMT7K9P2).";
  }
  return null;
}

export function generatePlayTogetherRoomCode(): string {
  let suffix = "";
  for (let index = 0; index < 5; index += 1) {
    suffix += ROOM_CODE_ALPHABET[randomInt(0, ROOM_CODE_ALPHABET.length)];
  }
  return `GMT${suffix}`;
}

export function computeRoomRemainingSeconds(
  endsAtIso: string | null,
  nowMs: number,
): number | null {
  if (!endsAtIso) return null;
  const endsMs = Date.parse(endsAtIso);
  if (!Number.isFinite(endsMs)) return null;
  return Math.max(0, Math.floor((endsMs - nowMs) / 1000));
}

export type ComparisonSourceParticipant = {
  id: string;
  userId: string;
  displayName: string;
  role: "host" | "member";
  participationState: PlayTogetherParticipationState;
  attemptId: string | null;
};

export type ComparisonSourceAttempt = {
  id: string;
  status: string;
  score: number | string | null;
  accuracy: number | string | null;
  correct_count: number | null;
  wrong_count: number | null;
  unanswered_count: number | null;
  time_taken_seconds: number | null;
  submitted_at: string | null;
};

export function computeRoomComparisonEntries(
  participants: ComparisonSourceParticipant[],
  attemptsById: Map<string, ComparisonSourceAttempt>,
  currentUserId: string,
): PlayTogetherComparisonEntry[] {
  const activeOrCompleted = participants.filter(
    (part) => part.participationState !== "left",
  );

  const rawEntries: PlayTogetherComparisonEntry[] = activeOrCompleted.map(
    (part) => {
      const attempt = part.attemptId
        ? attemptsById.get(part.attemptId) ?? null
        : null;
      const isCompletedAttempt =
        attempt !== null && attempt.status === "completed";
      const parsedScore =
        isCompletedAttempt && attempt.score !== null
          ? Number(attempt.score)
          : null;
      const parsedAccuracy =
        isCompletedAttempt && attempt.accuracy !== null
          ? Number(attempt.accuracy)
          : null;

      return {
        participantId: part.id,
        userId: part.userId,
        displayName: part.displayName,
        role: part.role,
        participationState: part.participationState,
        isCurrentUser: part.userId === currentUserId,
        rank: null,
        score:
          parsedScore !== null && Number.isFinite(parsedScore)
            ? parsedScore
            : null,
        accuracy:
          parsedAccuracy !== null && Number.isFinite(parsedAccuracy)
            ? parsedAccuracy
            : null,
        correctCount: isCompletedAttempt
          ? Number(attempt.correct_count ?? 0)
          : null,
        wrongCount: isCompletedAttempt
          ? Number(attempt.wrong_count ?? 0)
          : null,
        unansweredCount: isCompletedAttempt
          ? Number(attempt.unanswered_count ?? 0)
          : null,
        timeTakenSeconds:
          isCompletedAttempt && attempt.time_taken_seconds !== null
            ? Number(attempt.time_taken_seconds)
            : null,
        submittedAt: isCompletedAttempt ? attempt.submitted_at : null,
      };
    },
  );

  const ranked = rawEntries
    .filter((entry) => entry.score !== null)
    .slice()
    .sort((left, right) => {
      const scoreDiff = (right.score ?? 0) - (left.score ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      const accuracyDiff = (right.accuracy ?? 0) - (left.accuracy ?? 0);
      if (accuracyDiff !== 0) return accuracyDiff;
      const timeDiff =
        (left.timeTakenSeconds ?? Number.MAX_SAFE_INTEGER) -
        (right.timeTakenSeconds ?? Number.MAX_SAFE_INTEGER);
      if (timeDiff !== 0) return timeDiff;
      return left.displayName.localeCompare(right.displayName);
    });

  const rankByParticipantId = new Map<string, number>();
  ranked.forEach((entry, index) => {
    if (index === 0) {
      rankByParticipantId.set(entry.participantId, 1);
      return;
    }
    const prev = ranked[index - 1];
    const tied =
      prev.score === entry.score &&
      prev.accuracy === entry.accuracy &&
      prev.timeTakenSeconds === entry.timeTakenSeconds;
    rankByParticipantId.set(
      entry.participantId,
      tied ? rankByParticipantId.get(prev.participantId) ?? index + 1 : index + 1,
    );
  });

  const unranked = rawEntries.filter((entry) => entry.score === null);

  return [
    ...ranked.map((entry) => ({
      ...entry,
      rank: rankByParticipantId.get(entry.participantId) ?? null,
    })),
    ...unranked,
  ];
}

export function isPlayTogetherSchemaUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: string; message?: string };
  if (
    err.code === "42P01" ||
    err.code === "42883" ||
    err.code === "42703" ||
    err.code === "PGRST205" ||
    err.code === "PGRST202"
  ) {
    return true;
  }
  const message = (err.message ?? "").toLowerCase();
  return (
    message.includes("play_together_rooms") &&
    (message.includes("does not exist") || message.includes("schema cache"))
  );
}

export function mapPlayTogetherRpcError(error: unknown): {
  status: number;
  message: string;
} {
  if (isPlayTogetherSchemaUnavailableError(error)) {
    return {
      status: 503,
      message:
        "Play Together database setup is pending migration. Existing mock tests and subscriptions remain unaffected.",
    };
  }
  const err = error as { code?: string; message?: string } | null;
  const msg = typeof err?.message === "string" ? err.message : "";
  const lower = msg.toLowerCase();

  if (lower.includes("authentication required")) {
    return { status: 401, message: msg };
  }
  if (
    lower.includes("active plus or pro subscription required") ||
    lower.includes("not accessible for your account") ||
    lower.includes("does not have access to this mock test") ||
    lower.includes("only the room host")
  ) {
    return { status: 403, message: msg };
  }
  if (lower.includes("room not found") || lower.includes("not a participant")) {
    return { status: 404, message: msg };
  }
  if (
    lower.includes("invalid room code") ||
    lower.includes("valid exam") ||
    lower.includes("valid participant")
  ) {
    return { status: 400, message: msg };
  }
  if (
    lower.includes("room is full") ||
    lower.includes("already in progress") ||
    lower.includes("already completed") ||
    lower.includes("was cancelled") ||
    lower.includes("has expired") ||
    lower.includes("already have an active") ||
    lower.includes("leave or finish your active room") ||
    lower.includes("at least 2 participants") ||
    lower.includes("mark ready") ||
    lower.includes("only waiting rooms") ||
    lower.includes("not accepting") ||
    lower.includes("cannot be started")
  ) {
    return { status: 409, message: msg };
  }

  return {
    status: 500,
    message: msg || "Unable to complete Play Together request right now.",
  };
}
