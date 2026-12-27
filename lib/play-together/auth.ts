import "server-only";

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getPlayTogetherEligibility,
  resolveSafeStudentDisplayName,
} from "./service";

export const playTogetherResponseHeaders = {
  "Cache-Control": "private, no-store",
};

export async function requireAuthenticatedPlayTogetherUser() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      user: null,
      response: NextResponse.json(
        { error: "Sign in to access Play Together." },
        { status: 401, headers: playTogetherResponseHeaders },
      ),
    } as const;
  }

  return { user, response: null } as const;
}

export async function requireEligiblePlayTogetherUser() {
  const auth = await requireAuthenticatedPlayTogetherUser();
  if (!auth.user) return auth;

  const eligibility = await getPlayTogetherEligibility(auth.user.id);
  if (!eligibility.eligible) {
    return {
      user: null,
      response: NextResponse.json(
        {
          error: eligibility.message,
          eligibility,
        },
        {
          status: eligibility.reason === "schema_unavailable" ? 503 : 403,
          headers: playTogetherResponseHeaders,
        },
      ),
    } as const;
  }

  const displayName = await resolveSafeStudentDisplayName(
    auth.user.id,
    (auth.user.user_metadata as Record<string, unknown> | undefined) ?? null,
  );

  return {
    user: auth.user,
    eligibility,
    displayName,
    response: null,
  } as const;
}
