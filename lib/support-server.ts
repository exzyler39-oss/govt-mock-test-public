import "server-only";

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function authenticateSupportRequest() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  return {
    supabase,
    user,
    error: error?.name === "AuthSessionMissingError" ? null : error,
  };
}

export async function readJsonRecord(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    if (
      typeof body !== "object" ||
      body === null ||
      Array.isArray(body)
    ) {
      return null;
    }

    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function supportJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export function hasOnlyKeys(
  value: Record<string, unknown>,
  acceptedKeys: readonly string[],
): boolean {
  return Object.keys(value).every((key) => acceptedKeys.includes(key));
}
