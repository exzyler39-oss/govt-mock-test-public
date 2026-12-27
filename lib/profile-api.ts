import "server-only";

import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

type AuthenticatedProfileUser =
  | { user: User; status: null }
  | { user: null; status: 401 | 500 };

function isUnauthenticatedSessionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as {
    name?: unknown;
    code?: unknown;
    status?: unknown;
    message?: unknown;
  };
  const name = typeof record.name === "string" ? record.name : "";
  if (name === "AuthSessionMissingError") return true;

  const code = typeof record.code === "string" ? record.code : "";
  if (
    code === "bad_jwt" ||
    code === "session_not_found" ||
    code === "session_expired" ||
    code === "refresh_token_not_found"
  ) {
    return true;
  }

  const status = typeof record.status === "number" ? record.status : null;
  const message = typeof record.message === "string" ? record.message : "";
  if (status === 401 || status === 403 || name === "AuthApiError") {
    return /invalid jwt|token is expired|jwt expired|session.*does not exist|session.*not found|refresh token/i.test(
      message,
    );
  }
  return false;
}

export async function getAuthenticatedProfileUser(): Promise<AuthenticatedProfileUser> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error) {
      if (isUnauthenticatedSessionError(error)) {
        return { user: null, status: 401 };
      }
      console.error("Failed to authenticate profile request:", error);
      return { user: null, status: 500 };
    }

    if (!user) return { user: null, status: 401 };
    return { user, status: null };
  } catch (error) {
    if (isUnauthenticatedSessionError(error)) {
      return { user: null, status: 401 };
    }

    console.error("Failed to authenticate profile request:", error);
    return { user: null, status: 500 };
  }
}

export const profileResponseHeaders = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Vary: "Cookie",
};
