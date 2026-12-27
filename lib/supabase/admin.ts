import "server-only";

import { createClient } from "@supabase/supabase-js";
import { supabaseClockFetch } from "@/lib/supabase/clock";

export const supabaseAdmin = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: supabaseClockFetch,
    },
  }
);