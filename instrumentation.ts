import { runStartupSupabaseEnvCheck } from "@/lib/supabase/env-check";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    runStartupSupabaseEnvCheck();
  }
}
