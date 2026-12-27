let latestClockOffsetMs = 0;

/**
 * Tracks the offset between Supabase's authoritative HTTP `Date` header and local
 * `Date.now()` so start/expiry comparisons remain aligned even under OS clock skew.
 */
export function updateSupabaseClockOffsetFromHeaders(headers: Headers): void {
  const dateHeader = headers.get("date");
  if (!dateHeader) return;
  const serverMs = Date.parse(dateHeader);
  if (!Number.isFinite(serverMs)) return;
  latestClockOffsetMs = serverMs - Date.now();
}

export function getSupabaseServerNowMs(): number {
  return Date.now() + latestClockOffsetMs;
}

export const supabaseClockFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  updateSupabaseClockOffsetFromHeaders(response.headers);
  return response;
};
