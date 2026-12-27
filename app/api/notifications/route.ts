import { NextResponse } from "next/server";
import {
  listUserNotifications,
  markUserNotificationsRead,
} from "@/lib/notifications";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const unreadOnlyParam = url.searchParams.get("unreadOnly");
  if (
    unreadOnlyParam !== null &&
    unreadOnlyParam !== "true" &&
    unreadOnlyParam !== "false"
  ) {
    return NextResponse.json(
      { error: "Invalid unreadOnly filter value." },
      { status: 400, headers: responseHeaders },
    );
  }

  const unreadOnly = unreadOnlyParam === "true";
  const limit = url.searchParams.get("limit");

  const result = await listUserNotifications({ unreadOnly, limit });
  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        ...(result.status === 500 ? { unavailable: result.unavailable } : {}),
      },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    {
      notifications: result.notifications,
      unreadCount: result.unreadCount,
    },
    { status: 200, headers: responseHeaders },
  );
}

export async function PATCH(request: Request) {
  const body = await readJsonRecord(request);
  if (
    !body ||
    Object.keys(body).length === 0 ||
    !hasOnlyKeys(body, ["notificationId", "markAll"])
  ) {
    return NextResponse.json(
      { error: "Enter a valid notification update request." },
      { status: 400, headers: responseHeaders },
    );
  }

  const result = await markUserNotificationsRead({
    notificationId: body.notificationId,
    markAll: body.markAll,
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        ...(result.status === 500 ? { unavailable: result.unavailable } : {}),
      },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    {
      updatedCount: result.updatedCount,
      unreadCount: result.unreadCount,
    },
    { status: 200, headers: responseHeaders },
  );
}
