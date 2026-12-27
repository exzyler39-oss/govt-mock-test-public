import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

export type UserProfile = {
  full_name: string | null;
  username: string | null;
  avatar_url: string | null;
};

export async function getUserProfile(user: User) {
  const supabase = createClient();
  return supabase
    .from("profiles")
    .select("full_name, username, avatar_url")
    .eq("id", user.id)
    .maybeSingle();
}

export function resolveUserDisplayName(
  user: User,
  profile?: Pick<UserProfile, "full_name" | "username"> | null,
) {
  const candidates = [
    profile?.full_name,
    profile?.username,
    user.user_metadata?.full_name,
    user.user_metadata?.name,
    user.email?.split("@")[0],
  ];

  return (
    candidates.find(
      (candidate): candidate is string =>
        typeof candidate === "string" && candidate.trim().length > 0,
    )?.trim() ?? "Student"
  );
}
