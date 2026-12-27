import "server-only";

import { getAuthenticatedProfileUser } from "@/lib/profile-api";
import { formatPaise } from "@/lib/referrals/pricing";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isRecord, isUuid } from "@/lib/support";

type DbErrorLike = { code?: string | null; message?: string | null };

const NOTIFICATION_SCHEMA_UNAVAILABLE_CODES = new Set([
  "PGRST202",
  "PGRST204",
  "PGRST205",
  "42703",
  "42883",
  "42P01",
]);

export type NotificationItem = {
  id: string;
  category: string;
  notificationType: string;
  title: string;
  body: string;
  actionUrl: string | null;
  metadata: Record<string, unknown>;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
};

export type ListUserNotificationsResult =
  | {
      ok: true;
      notifications: NotificationItem[];
      unreadCount: number;
    }
  | {
      ok: false;
      status: 400 | 401 | 500;
      error: string;
      unavailable: boolean;
    };

export type MarkUserNotificationsReadResult =
  | {
      ok: true;
      updatedCount: number;
      unreadCount: number;
    }
  | {
      ok: false;
      status: 400 | 401 | 500;
      error: string;
      unavailable: boolean;
    };

type RawNotificationRow = {
  id: string;
  category: string;
  notification_type: string;
  title: string;
  body: string;
  action_url: string | null;
  metadata: unknown;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
};

export type NotificationStore = {
  listNotifications: (params: {
    recipientUserId: string;
    unreadOnly: boolean;
    limit: number;
  }) => Promise<{
    data: RawNotificationRow[] | null;
    error: DbErrorLike | null;
  }>;
  countUnreadNotifications: (recipientUserId: string) => Promise<{
    count: number | null;
    error: DbErrorLike | null;
  }>;
  markNotificationsRead: (params: {
    recipientUserId: string;
    notificationId: string | null;
    readAtIso: string;
  }) => Promise<{
    data: Array<{ id: string }> | null;
    error: DbErrorLike | null;
  }>;
};

export type NotificationServiceDeps = {
  getAuthenticatedUser: () => Promise<
    | { userId: string; status: null }
    | { userId: null; status: 401 | 500 }
  >;
  store: NotificationStore;
};

function isSchemaUnavailableError(
  error: DbErrorLike | null | undefined,
): boolean {
  return (
    typeof error?.code === "string" &&
    NOTIFICATION_SCHEMA_UNAVAILABLE_CODES.has(error.code)
  );
}

function mapNotificationDbError(
  operation: string,
  error: DbErrorLike,
  fallbackMessage: string,
): {
  status: 500;
  error: string;
  unavailable: boolean;
} {
  const unavailable = isSchemaUnavailableError(error);
  console.error(`[notifications] ${operation} failed.`, {
    code: error.code ?? "unknown",
    unavailable,
  });

  return {
    status: 500,
    unavailable,
    error: unavailable
      ? "Notifications are temporarily unavailable while database setup completes."
      : fallbackMessage,
  };
}

const defaultStore: NotificationStore = {
  async listNotifications({ recipientUserId, unreadOnly, limit }) {
    let query = supabaseAdmin
      .from("notifications")
      .select(
        "id, category, notification_type, title, body, action_url, metadata, is_read, read_at, created_at",
      )
      .eq("recipient_user_id", recipientUserId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit);

    if (unreadOnly) {
      query = query.eq("is_read", false);
    }

    const { data, error } = await query;
    return {
      data: (data as RawNotificationRow[] | null) ?? null,
      error,
    };
  },

  async countUnreadNotifications(recipientUserId) {
    const { count, error } = await supabaseAdmin
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_user_id", recipientUserId)
      .eq("is_read", false);

    return { count, error };
  },

  async markNotificationsRead({ recipientUserId, notificationId, readAtIso }) {
    let query = supabaseAdmin
      .from("notifications")
      .update({ is_read: true, read_at: readAtIso })
      .eq("recipient_user_id", recipientUserId)
      .eq("is_read", false);

    if (notificationId) {
      query = query.eq("id", notificationId);
    }

    const { data, error } = await query.select("id");
    return {
      data: (data as Array<{ id: string }> | null) ?? null,
      error,
    };
  },
};

const defaultDeps: NotificationServiceDeps = {
  async getAuthenticatedUser() {
    const result = await getAuthenticatedProfileUser();
    if (!result.user) {
      return { userId: null, status: result.status };
    }
    return { userId: result.user.id, status: null };
  },
  store: defaultStore,
};

function parseNotificationLimit(
  rawLimit: number | string | null | undefined,
): number | null {
  if (rawLimit === undefined || rawLimit === null) {
    return 25;
  }

  let parsed: number;
  if (typeof rawLimit === "number") {
    parsed = rawLimit;
  } else {
    const trimmed = rawLimit.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    parsed = Number(trimmed);
  }

  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 50) {
    return null;
  }

  return parsed;
}

export function buildAttemptResultNotificationUrl(
  attemptId: string | null | undefined,
): string {
  const normalized = typeof attemptId === "string" ? attemptId.trim() : "";
  if (!normalized || /[\s/?#\\]/.test(normalized) || normalized.length > 128) {
    return "/dashboard";
  }
  return `/dashboard?attemptId=${encodeURIComponent(normalized)}`;
}

function normalizeNotificationRow(row: RawNotificationRow): NotificationItem {
  const metadata = isRecord(row.metadata) ? row.metadata : {};
  let actionUrl = typeof row.action_url === "string" ? row.action_url : null;

  if (
    row.notification_type === "result_available" &&
    typeof metadata.attempt_id === "string"
  ) {
    const resolvedAttemptUrl = buildAttemptResultNotificationUrl(
      metadata.attempt_id,
    );
    if (resolvedAttemptUrl !== "/dashboard") {
      actionUrl = resolvedAttemptUrl;
    }
  }

  return {
    id: row.id,
    category: row.category,
    notificationType: row.notification_type,
    title: row.title,
    body: typeof row.body === "string" ? row.body : "",
    actionUrl,
    metadata,
    isRead: Boolean(row.is_read),
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

/**
 * Lists notifications belonging strictly to the authenticated session user.
 */
export async function listUserNotifications(
  input: { unreadOnly?: boolean; limit?: number | string | null } = {},
  deps: NotificationServiceDeps = defaultDeps,
): Promise<ListUserNotificationsResult> {
  const auth = await deps.getAuthenticatedUser();
  if (auth.userId === null) {
    return {
      ok: false,
      status: auth.status,
      error:
        auth.status === 401
          ? "Authentication required."
          : "Unable to authenticate request.",
      unavailable: false,
    };
  }

  const limit = parseNotificationLimit(input.limit);
  if (limit === null) {
    return {
      ok: false,
      status: 400,
      error: "Choose a notification limit between 1 and 50.",
      unavailable: false,
    };
  }

  const [listRes, unreadRes] = await Promise.all([
    deps.store.listNotifications({
      recipientUserId: auth.userId,
      unreadOnly: Boolean(input.unreadOnly),
      limit,
    }),
    deps.store.countUnreadNotifications(auth.userId),
  ]);

  const err = listRes.error ?? unreadRes.error;
  if (err) {
    const mapped = mapNotificationDbError(
      "list",
      err,
      "Unable to load notifications.",
    );
    return { ok: false, ...mapped };
  }

  return {
    ok: true,
    notifications: (listRes.data ?? []).map(normalizeNotificationRow),
    unreadCount: unreadRes.count ?? 0,
  };
}

/**
 * Marks one or all unread notifications as read for the authenticated session
 * user only. Never mutates another user's notifications.
 */
export async function markUserNotificationsRead(
  input: { notificationId?: unknown; markAll?: unknown },
  deps: NotificationServiceDeps = defaultDeps,
): Promise<MarkUserNotificationsReadResult> {
  const auth = await deps.getAuthenticatedUser();
  if (auth.userId === null) {
    return {
      ok: false,
      status: auth.status,
      error:
        auth.status === 401
          ? "Authentication required."
          : "Unable to authenticate request.",
      unavailable: false,
    };
  }

  const hasMarkAll = input.markAll !== undefined;
  const hasNotificationId = input.notificationId !== undefined;

  if (hasMarkAll && typeof input.markAll !== "boolean") {
    return {
      ok: false,
      status: 400,
      error: "Enter a valid notification update request.",
      unavailable: false,
    };
  }

  if (hasNotificationId && typeof input.notificationId !== "string") {
    return {
      ok: false,
      status: 400,
      error: "Specify a valid notification ID or set markAll to true.",
      unavailable: false,
    };
  }

  const markAll = input.markAll === true;
  if (markAll && hasNotificationId) {
    return {
      ok: false,
      status: 400,
      error: "Specify either notificationId or markAll, not both.",
      unavailable: false,
    };
  }

  let notificationId: string | null = null;
  if (!markAll) {
    if (
      typeof input.notificationId !== "string" ||
      !isUuid(input.notificationId)
    ) {
      return {
        ok: false,
        status: 400,
        error: "Specify a valid notification ID or set markAll to true.",
        unavailable: false,
      };
    }
    notificationId = input.notificationId;
  }

  const { data: updatedRows, error: updateError } =
    await deps.store.markNotificationsRead({
      recipientUserId: auth.userId,
      notificationId,
      readAtIso: new Date().toISOString(),
    });

  if (updateError) {
    const mapped = mapNotificationDbError(
      "mark read",
      updateError,
      "Unable to update notification status.",
    );
    return { ok: false, ...mapped };
  }

  const { count: unreadCount, error: countError } =
    await deps.store.countUnreadNotifications(auth.userId);

  if (countError) {
    const mapped = mapNotificationDbError(
      "unread count",
      countError,
      "Unable to count unread notifications.",
    );
    return { ok: false, ...mapped };
  }

  return {
    ok: true,
    updatedCount: (updatedRows ?? []).length,
    unreadCount: unreadCount ?? 0,
  };
}

const VALID_NOTIFICATION_CATEGORY_REGEX = /^[a-z][a-z0-9_]*$/;
const VALID_NOTIFICATION_TYPE_REGEX = /^[a-z][a-z0-9_]*$/;

export type NotificationCategory =
  | "support"
  | "tests"
  | "results"
  | "payments"
  | "referrals"
  | "system";

export type PlatformNotificationInput = {
  recipientUserId: string;
  category: NotificationCategory;
  notificationType: string;
  title: string;
  body?: string;
  actionUrl?: string | null;
  sourceEventKey?: string | null;
  metadata?: Record<string, unknown>;
};

export type NotificationInsertRow = {
  recipient_user_id: string;
  category: string;
  notification_type: string;
  title: string;
  body: string;
  action_url: string | null;
  source_event_key: string | null;
  metadata: Record<string, unknown>;
};

export type NotificationWriter = {
  insertNotificationRow: (
    row: NotificationInsertRow,
  ) => Promise<{ error: DbErrorLike | null }>;
  insertNotificationBatch: (
    rows: NotificationInsertRow[],
  ) => Promise<{ error: DbErrorLike | null }>;
  findExistingRecipientsForEvent: (
    sourceEventKey: string,
    recipientUserIds: string[],
  ) => Promise<{ data: Array<{ recipient_user_id: string }> | null; error: DbErrorLike | null }>;
  listExamSubscriberUserIds: (
    examId: number,
  ) => Promise<{ data: Array<{ user_id: string }> | null; error: DbErrorLike | null }>;
};

function sanitizeSafeActionUrl(actionUrl: string | null | undefined): string | null {
  if (typeof actionUrl !== "string") return null;
  const trimmed = actionUrl.trim();
  if (!trimmed || trimmed.length > 500 || !/^\/([^/]|$)/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function buildNotificationInsertRow(
  input: PlatformNotificationInput,
): NotificationInsertRow | null {
  if (!isUuid(input.recipientUserId)) return null;

  const category = input.category.trim();
  if (
    category.length < 1 ||
    category.length > 64 ||
    !VALID_NOTIFICATION_CATEGORY_REGEX.test(category)
  ) {
    return null;
  }

  const notificationType = input.notificationType.trim();
  if (
    notificationType.length < 1 ||
    notificationType.length > 80 ||
    !VALID_NOTIFICATION_TYPE_REGEX.test(notificationType)
  ) {
    return null;
  }

  const title = input.title.trim().slice(0, 240);
  if (!title) return null;

  const body =
    typeof input.body === "string" ? input.body.trim().slice(0, 2000) : "";

  let sourceEventKey: string | null = null;
  if (input.sourceEventKey !== undefined && input.sourceEventKey !== null) {
    const trimmedKey = input.sourceEventKey.trim();
    if (!trimmedKey || trimmedKey.length > 255) {
      return null;
    }
    sourceEventKey = trimmedKey;
  }

  return {
    recipient_user_id: input.recipientUserId,
    category,
    notification_type: notificationType,
    title,
    body,
    action_url: sanitizeSafeActionUrl(input.actionUrl),
    source_event_key: sourceEventKey,
    metadata: isRecord(input.metadata) ? input.metadata : {},
  };
}

const defaultWriter: NotificationWriter = {
  async insertNotificationRow(row) {
    const { error } = await supabaseAdmin.from("notifications").insert(row);
    return { error };
  },
  async insertNotificationBatch(rows) {
    const { error } = await supabaseAdmin.from("notifications").insert(rows);
    return { error };
  },
  async findExistingRecipientsForEvent(sourceEventKey, recipientUserIds) {
    const { data, error } = await supabaseAdmin
      .from("notifications")
      .select("recipient_user_id")
      .eq("source_event_key", sourceEventKey)
      .in("recipient_user_id", recipientUserIds);
    return {
      data: (data as Array<{ recipient_user_id: string }> | null) ?? null,
      error,
    };
  },
  async listExamSubscriberUserIds(examId) {
    const { data, error } = await supabaseAdmin
      .from("user_exam_selections")
      .select("user_id")
      .eq("exam_id", examId)
      .limit(5000);
    return {
      data: (data as Array<{ user_id: string }> | null) ?? null,
      error,
    };
  },
};

function isDuplicateNotificationError(error: DbErrorLike | null | undefined): boolean {
  return error?.code === "23505";
}

/**
 * Safely creates a single platform notification idempotently. Never throws or
 * breaks the primary workflow if notification persistence fails or is pending setup.
 */
export async function createUserNotification(
  input: PlatformNotificationInput,
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  const row = buildNotificationInsertRow(input);
  if (!row) return { ok: false };

  try {
    const { error } = await writer.insertNotificationRow(row);
    if (!error) return { ok: true };
    if (isDuplicateNotificationError(error)) {
      return { ok: true, duplicate: true };
    }
    console.error("[notifications] create failed.", {
      type: row.notification_type,
      code: error.code ?? "unknown",
      unavailable: isSchemaUnavailableError(error),
    });
    return { ok: false };
  } catch (err) {
    console.error("[notifications] create threw unexpectedly.", {
      type: row.notification_type,
      message: err instanceof Error ? err.message : "unknown",
    });
    return { ok: false };
  }
}

/**
 * Emits idempotent test-publication alerts to students who selected the exam.
 */
export async function emitTestPublishedNotifications(
  params: {
    testId: number;
    testTitle: string;
    examId: number;
    examSlug?: string | null;
    mockIdentifier?: string | null;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; insertedCount: number }> {
  if (
    !Number.isSafeInteger(params.testId) ||
    params.testId <= 0 ||
    !Number.isSafeInteger(params.examId) ||
    params.examId <= 0
  ) {
    return { ok: false, insertedCount: 0 };
  }

  try {
    const { data: subscribers, error: subError } =
      await writer.listExamSubscriberUserIds(params.examId);
    if (subError) {
      console.error("[notifications] subscriber lookup failed.", {
        code: subError.code ?? "unknown",
      });
      return { ok: false, insertedCount: 0 };
    }

    const uniqueUserIds = [
      ...new Set(
        (subscribers ?? [])
          .map((item) => item.user_id)
          .filter((id): id is string => isUuid(id)),
      ),
    ];
    if (uniqueUserIds.length === 0) {
      return { ok: true, insertedCount: 0 };
    }

    const sourceEventKey = `test_published:${params.testId}`;
    const cleanTitle = params.testTitle.trim() || "New mock test";
    const actionUrl =
      params.examSlug && params.mockIdentifier
        ? `/test/${params.examSlug}/${params.mockIdentifier}/instructions`
        : params.examSlug
          ? `/exams/${params.examSlug}`
          : "/exams";

    let insertedCount = 0;
    const chunkSize = 200;
    for (let i = 0; i < uniqueUserIds.length; i += chunkSize) {
      const chunkIds = uniqueUserIds.slice(i, i + chunkSize);
      const { data: existingRows, error: existingError } =
        await writer.findExistingRecipientsForEvent(sourceEventKey, chunkIds);

      if (existingError) {
        console.error("[notifications] existing check failed.", {
          code: existingError.code ?? "unknown",
          unavailable: isSchemaUnavailableError(existingError),
        });
        return { ok: false, insertedCount };
      }

      const alreadyNotified = new Set(
        (existingRows ?? []).map((row) => row.recipient_user_id),
      );
      const rows = chunkIds
        .filter((uid) => !alreadyNotified.has(uid))
        .map((uid) =>
          buildNotificationInsertRow({
            recipientUserId: uid,
            category: "tests",
            notificationType: "test_published",
            title: `New mock test published: ${cleanTitle}`,
            body: "A new mock test for your selected exam is ready to attempt.",
            actionUrl,
            sourceEventKey,
            metadata: {
              test_id: params.testId,
              exam_id: params.examId,
            },
          }),
        )
        .filter((row): row is NotificationInsertRow => row !== null);

      if (rows.length === 0) continue;

      const { error: batchError } = await writer.insertNotificationBatch(rows);
      if (!batchError) {
        insertedCount += rows.length;
        continue;
      }

      if (isDuplicateNotificationError(batchError)) {
        for (const row of rows) {
          const { error: singleError } = await writer.insertNotificationRow(row);
          if (!singleError) insertedCount += 1;
        }
        continue;
      }

      console.error("[notifications] test_published batch insert failed.", {
        code: batchError.code ?? "unknown",
        unavailable: isSchemaUnavailableError(batchError),
      });
      return { ok: false, insertedCount };
    }

    return { ok: true, insertedCount };
  } catch (err) {
    console.error("[notifications] emitTestPublishedNotifications failed.", {
      message: err instanceof Error ? err.message : "unknown",
    });
    return { ok: false, insertedCount: 0 };
  }
}

/**
 * Emits a result_available notification when an objective mock test attempt completes.
 */
export async function emitAttemptResultNotification(
  params: {
    userId: string;
    attemptId: string;
    testId: number;
    testTitle: string;
    examSlug?: string | null;
    mockIdentifier?: string | null;
    score?: number | null;
    isDescriptive?: boolean;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  if (params.isDescriptive) {
    return { ok: true };
  }
  const cleanTitle = params.testTitle.trim() || "Mock test";
  const scoreCopy =
    typeof params.score === "number" && Number.isFinite(params.score)
      ? ` Score: ${params.score}.`
      : "";
  const actionUrl = buildAttemptResultNotificationUrl(params.attemptId);

  return createUserNotification(
    {
      recipientUserId: params.userId,
      category: "results",
      notificationType: "result_available",
      title: `Result ready: ${cleanTitle}`,
      body: `Your test evaluation and scorecard are now available.${scoreCopy}`,
      actionUrl,
      sourceEventKey: `result_available:attempt:${params.attemptId}`,
      metadata: {
        attempt_id: params.attemptId,
        test_id: params.testId,
      },
    },
    writer,
  );
}

/**
 * Emits a result_available notification when an admin evaluates a descriptive paper.
 */
export async function emitDescriptiveResultNotification(
  params: {
    userId: string;
    submissionId: string;
    paperName?: string | null;
    stageName?: string | null;
    awardedMarks?: number | null;
    blueprintId?: number | null;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  const label = [params.stageName, params.paperName]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .join(" — ") || "Descriptive paper";
  const marksCopy =
    typeof params.awardedMarks === "number" && Number.isFinite(params.awardedMarks)
      ? ` Awarded marks: ${params.awardedMarks}.`
      : "";

  return createUserNotification(
    {
      recipientUserId: params.userId,
      category: "results",
      notificationType: "result_available",
      title: `Descriptive result available: ${label}`,
      body: `Your evaluated response and reviewer feedback are ready.${marksCopy}`,
      actionUrl: "/dashboard",
      sourceEventKey: `result_available:descriptive:${params.submissionId}`,
      metadata: {
        submission_id: params.submissionId,
        ...(typeof params.blueprintId === "number"
          ? { blueprint_id: params.blueprintId }
          : {}),
      },
    },
    writer,
  );
}

/**
 * Emits payment_verified or payment_failed notifications idempotently by orderId.
 */
export async function emitPaymentStatusNotification(
  params: {
    userId: string;
    orderId: string;
    status: "paid" | "failed";
    purpose?: "subscription" | "tip";
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  const isTip = params.purpose === "tip";
  if (params.status === "paid") {
    return createUserNotification(
      {
        recipientUserId: params.userId,
        category: "payments",
        notificationType: isTip ? "tip_payment_verified" : "payment_verified",
        title: isTip ? "Tip payment confirmed" : "Premium subscription activated",
        body: isTip
          ? "Thank you! Your contribution payment has been verified."
          : "Your payment is verified and premium mock test access is now active.",
        actionUrl: isTip ? "/dashboard" : "/subscription",
        sourceEventKey: `payment_verified:${params.orderId}`,
        metadata: {
          order_id: params.orderId,
          purpose: isTip ? "tip" : "subscription",
        },
      },
      writer,
    );
  }

  return createUserNotification(
    {
      recipientUserId: params.userId,
      category: "payments",
      notificationType: "payment_failed",
      title: "Payment could not be completed",
      body: "Your recent payment attempt did not go through. You can safely retry from the subscription page.",
      actionUrl: "/subscription",
      sourceEventKey: `payment_failed:${params.orderId}`,
      metadata: {
        order_id: params.orderId,
        purpose: isTip ? "tip" : "subscription",
      },
    },
    writer,
  );
}

/**
 * Ensures a student notification exists for a committed non-internal staff or admin
 * public support reply using the exact canonical deduplication key shared with
 * forward_customer_support_notification(). Safe if the trigger already inserted it.
 */
export async function emitSupportReplyNotification(
  params: {
    recipientUserId: string;
    ticketId: string;
    messageId: string;
    ticketSubject?: string | null;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  if (
    !isUuid(params.recipientUserId) ||
    !isUuid(params.ticketId) ||
    !isUuid(params.messageId)
  ) {
    return { ok: false };
  }

  const normalizedTicketId = params.ticketId.trim().toLowerCase();
  const normalizedMessageId = params.messageId.trim().toLowerCase();
  const cleanSubject =
    typeof params.ticketSubject === "string" && params.ticketSubject.trim()
      ? params.ticketSubject.trim()
      : "Support request";

  return createUserNotification(
    {
      recipientUserId: params.recipientUserId,
      category: "support",
      notificationType: "support_replied",
      title: `New support reply: ${cleanSubject}`,
      body: "The support team replied to your ticket.",
      actionUrl: `/dashboard?supportTicket=${normalizedTicketId}`,
      sourceEventKey: `support_replied:${normalizedTicketId}:message:${normalizedMessageId}`,
      metadata: {
        ticket_id: params.ticketId,
        message_id: params.messageId,
        support_source_event_key: `message:${normalizedMessageId}`,
      },
    },
    writer,
  );
}

/**
 * Emits student notification when a referral coupon is created.
 */
export async function emitReferralCouponCreatedNotification(
  params: { userId: string; couponId: string; code: string },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  return createUserNotification(
    {
      recipientUserId: params.userId,
      category: "referrals",
      notificationType: "referral_coupon_created",
      title: `Referral coupon ${params.code} created`,
      body: "Your custom referral coupon is ready to share from your wallet.",
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `referral_coupon_created:${params.couponId}`,
      metadata: {
        coupon_id: params.couponId,
        coupon_code: params.code,
      },
    },
    writer,
  );
}

/**
 * Emits student notification when a friend reserves a referral coupon during checkout.
 */
export async function emitReferralPendingNotification(
  params: {
    referrerUserId: string;
    orderId: string;
    couponCode: string;
    rewardPaise: number;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  return createUserNotification(
    {
      recipientUserId: params.referrerUserId,
      category: "referrals",
      notificationType: "referral_reward_pending",
      title: `Referral checkout started (${params.couponCode})`,
      body: `A checkout using coupon ${params.couponCode} awaits payment verification (${formatPaise(params.rewardPaise)} eligible reward once verified).`,
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `referral_pending:${params.orderId}`,
      metadata: {
        order_id: params.orderId,
        coupon_code: params.couponCode,
        reward_paise: params.rewardPaise,
      },
    },
    writer,
  );
}

/**
 * Emits student notification when a referred friend's payment is verified
 * and the referral reward enters Pending hold status.
 */
export async function emitReferralRewardPendingNotification(
  params: {
    referrerUserId: string;
    orderId: string;
    rewardId?: string | null;
    couponCode?: string | null;
    grossRewardPaise: number;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  const codeText = params.couponCode ? ` for coupon ${params.couponCode}` : "";
  return createUserNotification(
    {
      recipientUserId: params.referrerUserId,
      category: "referrals",
      notificationType: "referral_reward_pending",
      title: `Referral reward pending (${formatPaise(params.grossRewardPaise)})`,
      body: `Verified payment${codeText} added ${formatPaise(params.grossRewardPaise)} to your Pending Rewards while the review period runs.`,
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `referral_reward_pending:${params.orderId}`,
      metadata: {
        order_id: params.orderId,
        ...(params.rewardId ? { reward_id: params.rewardId } : {}),
        ...(params.couponCode ? { coupon_code: params.couponCode } : {}),
        gross_reward_paise: params.grossRewardPaise,
      },
    },
    writer,
  );
}

/**
 * Emits student notification when a Pending referral reward completes its
 * review period and becomes Available in the wallet ledger.
 */
export async function emitReferralRewardAvailableNotification(
  params: {
    referrerUserId: string;
    rewardId: string;
    orderId?: string | null;
    grossRewardPaise: number;
    netCreditedPaise: number;
    clawbackOffsetPaise: number;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  const rewardBody =
    params.clawbackOffsetPaise > 0
      ? params.netCreditedPaise > 0
        ? `${formatPaise(params.netCreditedPaise)} is now available in your wallet after offsetting ${formatPaise(params.clawbackOffsetPaise)} prior clawback deficit.`
        : `${formatPaise(params.grossRewardPaise)} verified referral reward cleared ${formatPaise(params.clawbackOffsetPaise)} of your outstanding clawback deficit.`
      : `${formatPaise(params.netCreditedPaise)} from your verified referral has been credited directly to your Available Balance.`;

  return createUserNotification(
    {
      recipientUserId: params.referrerUserId,
      category: "referrals",
      notificationType: "reward_available",
      title:
        params.netCreditedPaise > 0
          ? `Referral reward available: ${formatPaise(params.netCreditedPaise)}`
          : "Referral reward applied to deficit",
      body: rewardBody,
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `referral_reward_available:${params.rewardId}`,
      metadata: {
        reward_id: params.rewardId,
        ...(params.orderId ? { order_id: params.orderId } : {}),
        gross_reward_paise: params.grossRewardPaise,
        amount_paise: params.netCreditedPaise,
        net_credited_paise: params.netCreditedPaise,
        clawback_offset_paise: params.clawbackOffsetPaise,
      },
    },
    writer,
  );
}

/**
 * Emits idempotent student notifications when a friend's payment is verified.
 * Only emits reward_available when funds actually enter Available balance;
 * otherwise emits referral_reward_pending without generating a premature Available alert.
 */
export async function emitReferralRewardSettledNotifications(
  params: {
    referrerUserId: string;
    orderId: string;
    rewardId?: string | null;
    couponCode?: string | null;
    grossRewardPaise: number;
    netCreditedPaise: number;
    clawbackOffsetPaise: number;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<void> {
  const codeText = params.couponCode ? ` (${params.couponCode})` : "";
  await createUserNotification(
    {
      recipientUserId: params.referrerUserId,
      category: "referrals",
      notificationType: "referral_coupon_redeemed",
      title: "Friend redeemed your referral coupon",
      body: `Your referral checkout${codeText} was payment-verified.`,
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `referral_redeemed:${params.orderId}`,
      metadata: {
        order_id: params.orderId,
        ...(params.rewardId ? { reward_id: params.rewardId } : {}),
        gross_reward_paise: params.grossRewardPaise,
      },
    },
    writer,
  );

  const isReleasedToAvailable =
    params.netCreditedPaise > 0 || params.clawbackOffsetPaise > 0;

  if (!isReleasedToAvailable) {
    if (params.grossRewardPaise > 0) {
      await emitReferralRewardPendingNotification(
        {
          referrerUserId: params.referrerUserId,
          orderId: params.orderId,
          rewardId: params.rewardId ?? null,
          couponCode: params.couponCode ?? null,
          grossRewardPaise: params.grossRewardPaise,
        },
        writer,
      );
    }
    return;
  }

  await emitReferralRewardAvailableNotification(
    {
      referrerUserId: params.referrerUserId,
      rewardId: params.rewardId ?? params.orderId,
      orderId: params.orderId,
      grossRewardPaise: params.grossRewardPaise,
      netCreditedPaise: params.netCreditedPaise,
      clawbackOffsetPaise: params.clawbackOffsetPaise,
    },
    writer,
  );
}

/**
 * Emits student notification when a referral reward is reversed due to refund/dispute.
 */
export async function emitReferralRewardReversedNotification(
  params: {
    referrerUserId: string;
    orderId: string;
    recoveredPaise: number;
    deficitAddedPaise: number;
    grossRewardPaise?: number;
    wasPending?: boolean;
    reason?: string | null;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  const clawbackTotal = params.recoveredPaise + params.deficitAddedPaise;
  const displayAmount =
    clawbackTotal > 0 ? clawbackTotal : Math.max(0, params.grossRewardPaise ?? 0);
  const wasPendingReversal =
    params.wasPending === true || (clawbackTotal === 0 && displayAmount > 0);

  const detailNote = wasPendingReversal
    ? " The pending referral reward was cancelled before release (no available balance deducted)."
    : params.deficitAddedPaise > 0
      ? ` ${formatPaise(params.deficitAddedPaise)} recorded as clawback deficit to offset future rewards.`
      : "";

  return createUserNotification(
    {
      recipientUserId: params.referrerUserId,
      category: "referrals",
      notificationType: "referral_reward_reversed",
      title: `Referral reward reversed (${formatPaise(displayAmount)})`,
      body: `A referred subscription payment was refunded.${detailNote}`,
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `referral_reward_reversed:${params.orderId}`,
      metadata: {
        order_id: params.orderId,
        gross_reward_paise: displayAmount,
        recovered_paise: params.recoveredPaise,
        deficit_added_paise: params.deficitAddedPaise,
        was_pending: wasPendingReversal,
        reason: params.reason ?? "refund",
      },
    },
    writer,
  );
}

/**
 * Emits student notification when an Admin disables their referral coupon.
 */
export async function emitReferralCouponAdminDisabledNotification(
  params: {
    ownerUserId: string;
    couponId: string;
    code: string;
    reason?: string | null;
    eventNonce?: string;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  const suffix = params.eventNonce ?? new Date().toISOString().slice(0, 16);
  return createUserNotification(
    {
      recipientUserId: params.ownerUserId,
      category: "referrals",
      notificationType: "referral_coupon_disabled",
      title: `Referral coupon ${params.code} disabled`,
      body: params.reason?.trim()
        ? `An administrator disabled your coupon: ${params.reason.trim()}`
        : "An administrator disabled your referral coupon.",
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `referral_coupon_admin_disabled:${params.couponId}:${suffix}`,
      metadata: {
        coupon_id: params.couponId,
        coupon_code: params.code,
      },
    },
    writer,
  );
}

/**
 * Emits idempotent student notification when a withdrawal request is marked Paid & Settled.
 */
export async function emitWithdrawalSettledNotification(
  params: {
    userId: string;
    withdrawalId: string;
    amountPaise: number;
    paymentReference: string;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  return createUserNotification(
    {
      recipientUserId: params.userId,
      category: "referrals",
      notificationType: "referral_withdrawal_paid",
      title: `Withdrawal settled: ${formatPaise(params.amountPaise)}`,
      body: `Your withdrawal of ${formatPaise(params.amountPaise)} has been marked as paid (Ref: ${params.paymentReference}).`,
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `withdrawal_settled:${params.withdrawalId}`,
      metadata: {
        withdrawal_id: params.withdrawalId,
        amount_paise: params.amountPaise,
        payment_reference: params.paymentReference,
      },
    },
    writer,
  );
}

/**
 * Emits idempotent student and admin notifications when a withdrawal request
 * is created and its balance is atomically reserved.
 */
export async function emitWithdrawalRequestedNotification(
  params: {
    userId: string;
    withdrawalId: string;
    amountPaise: number;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  const studentRes = await createUserNotification(
    {
      recipientUserId: params.userId,
      category: "referrals",
      notificationType: "referral_withdrawal_requested",
      title: `Withdrawal request submitted (${formatPaise(params.amountPaise)})`,
      body: `${formatPaise(params.amountPaise)} has been reserved from your available wallet balance while your request is queued for review.`,
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `withdrawal_requested:${params.withdrawalId}`,
      metadata: {
        withdrawal_id: params.withdrawalId,
        amount_paise: params.amountPaise,
      },
    },
    writer,
  );

  await emitAdminReferralNotifications(
    {
      notificationType: "admin_withdrawal_review",
      title: `New withdrawal request (${formatPaise(params.amountPaise)})`,
      body: `A student submitted a withdrawal request for ${formatPaise(params.amountPaise)} for review.`,
      actionUrl: "/admin/referrals",
      sourceEventKey: `admin_withdrawal_requested:${params.withdrawalId}`,
      metadata: {
        withdrawal_id: params.withdrawalId,
        amount_paise: params.amountPaise,
      },
    },
    writer,
  );

  return studentRes;
}

/**
 * Emits idempotent student notification when the student cancels a withdrawal
 * request and the reserved amount returns to available balance.
 */
export async function emitWithdrawalCancelledNotification(
  params: {
    userId: string;
    withdrawalId: string;
    amountPaise: number;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  return createUserNotification(
    {
      recipientUserId: params.userId,
      category: "referrals",
      notificationType: "referral_withdrawal_cancelled",
      title: `Withdrawal cancelled (${formatPaise(params.amountPaise)})`,
      body: `Your withdrawal request was cancelled and ${formatPaise(params.amountPaise)} has been released back to your available balance.`,
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `withdrawal_cancelled:${params.withdrawalId}`,
      metadata: {
        withdrawal_id: params.withdrawalId,
        amount_paise: params.amountPaise,
      },
    },
    writer,
  );
}

/**
 * Emits idempotent student notification when an Admin reviews a withdrawal
 * request (e.g., approved, under review, or rejected with reservation release).
 */
export async function emitWithdrawalReviewedNotification(
  params: {
    userId: string;
    withdrawalId: string;
    amountPaise: number;
    status: string;
    reviewNote?: string | null;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; duplicate?: boolean }> {
  const cleanStatus = params.status.trim().toLowerCase();
  if (cleanStatus === "paid") {
    return { ok: true };
  }

  const isRejected = cleanStatus === "rejected";
  const statusLabel = cleanStatus.replace(/_/g, " ");
  const title = isRejected
    ? `Withdrawal request rejected (${formatPaise(params.amountPaise)})`
    : `Withdrawal request ${statusLabel} (${formatPaise(params.amountPaise)})`;
  const noteSuffix = params.reviewNote?.trim()
    ? ` Note: ${params.reviewNote.trim()}`
    : "";
  const body = isRejected
    ? `Your withdrawal request for ${formatPaise(params.amountPaise)} was rejected and the reserved amount has been released back to your available balance.${noteSuffix}`
    : `Your withdrawal request for ${formatPaise(params.amountPaise)} is now marked "${statusLabel}".${noteSuffix}`;

  return createUserNotification(
    {
      recipientUserId: params.userId,
      category: "referrals",
      notificationType: "referral_withdrawal_reviewed",
      title,
      body,
      actionUrl: "/dashboard/wallet",
      sourceEventKey: `withdrawal_reviewed:${params.withdrawalId}:${cleanStatus}`,
      metadata: {
        withdrawal_id: params.withdrawalId,
        amount_paise: params.amountPaise,
        status: cleanStatus,
      },
    },
    writer,
  );
}

async function listActiveAdminFinanceRecipients(): Promise<string[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("admin_roles")
      .select("user_id, role, is_active")
      .eq("is_active", true)
      .in("role", ["super_admin", "admin"])
      .limit(200);

    if (error || !Array.isArray(data)) return [];
    return [
      ...new Set(
        data
          .map((row) => row.user_id)
          .filter((id): id is string => isUuid(id)),
      ),
    ];
  } catch {
    return [];
  }
}

/**
 * Sends idempotent referral/compliance notifications to active Super Admins & Admins only.
 * Moderators remain strictly excluded from financial/referral alerts.
 */
export async function emitAdminReferralNotifications(
  params: {
    notificationType:
      | "admin_referral_success"
      | "admin_referral_suspicious"
      | "admin_referral_refund"
      | "admin_withdrawal_review";
    title: string;
    body: string;
    sourceEventKey: string;
    actionUrl?: string;
    metadata?: Record<string, unknown>;
  },
  writer: NotificationWriter = defaultWriter,
): Promise<{ ok: boolean; insertedCount: number }> {
  try {
    const recipients = await listActiveAdminFinanceRecipients();
    if (recipients.length === 0) return { ok: true, insertedCount: 0 };

    const { data: existingRows, error: existingError } =
      await writer.findExistingRecipientsForEvent(params.sourceEventKey, recipients);

    if (existingError) {
      return { ok: false, insertedCount: 0 };
    }

    const alreadyNotified = new Set(
      (existingRows ?? []).map((row) => row.recipient_user_id),
    );
    const rows = recipients
      .filter((uid) => !alreadyNotified.has(uid))
      .map((uid) =>
        buildNotificationInsertRow({
          recipientUserId: uid,
          category: "referrals",
          notificationType: params.notificationType,
          title: params.title,
          body: params.body,
          actionUrl: params.actionUrl ?? "/admin/referrals",
          sourceEventKey: params.sourceEventKey,
          metadata: params.metadata ?? {},
        }),
      )
      .filter((row): row is NotificationInsertRow => row !== null);

    if (rows.length === 0) return { ok: true, insertedCount: 0 };

    const { error } = await writer.insertNotificationBatch(rows);
    if (error) {
      if (isDuplicateNotificationError(error)) {
        return { ok: true, insertedCount: 0 };
      }
      return { ok: false, insertedCount: 0 };
    }
    return { ok: true, insertedCount: rows.length };
  } catch {
    return { ok: false, insertedCount: 0 };
  }
}
