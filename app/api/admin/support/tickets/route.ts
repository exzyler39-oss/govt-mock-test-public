import { requireAdminPermission } from "@/lib/admin-auth";
import {
  getSupportCategoryLabel,
  normalizeSupportCategory,
  isSupportStatus,
  isUuid,
} from "@/lib/support";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supportJson } from "@/lib/support-server";

const ticketFields =
  "id, user_id, subject, category, status, priority, assigned_to, last_message_at, created_at, updated_at";

export async function GET(request: Request) {
  const authorization = await requireAdminPermission("support.manage");
  if (!authorization.authorized) {
    return supportJson({ error: authorization.error }, authorization.status);
  }

  const url = new URL(request.url);
  const pageValue = url.searchParams.get("page") ?? "1";
  const pageSizeValue = url.searchParams.get("pageSize") ?? "25";
  const page = Number(pageValue);
  const pageSize = Number(pageSizeValue);
  const status = url.searchParams.get("status");
  const category = url.searchParams.get("category");
  const normalizedCategory =
    category && category !== "all"
      ? normalizeSupportCategory(category)
      : null;
  const search = url.searchParams.get("search")?.trim() ?? "";

  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100 ||
    search.length > 120 ||
    (status !== null && status !== "all" && !isSupportStatus(status)) ||
    (category !== null &&
      category !== "all" &&
      normalizedCategory === null)
  ) {
    return supportJson({ error: "Invalid ticket filters." }, 400);
  }

  const from = (page - 1) * pageSize;
  let query = supabaseAdmin
    .from("support_tickets")
    .select(ticketFields, { count: "exact" })
    .order("last_message_at", { ascending: false })
    .range(from, from + pageSize - 1);
  if (status && status !== "all") query = query.eq("status", status);
  if (normalizedCategory) {
    query = query.in("category", [
      normalizedCategory,
      getSupportCategoryLabel(normalizedCategory),
    ]);
  }
  if (search) {
    if (isUuid(search)) {
      query = query.eq("id", search);
    } else if (/^[0-9a-f]{8}$/i.test(search)) {
      const lower = `${search}-0000-0000-0000-000000000000`;
      const upper = `${search}-ffff-ffff-ffff-ffffffffffff`;
      query = query.gte("id", lower).lte("id", upper);
    } else {
      const escapedSearch = search.replace(/[\\%_]/g, "\\$&");
      query = query.ilike("subject", `%${escapedSearch}%`);
    }
  }

  const { data: tickets, count, error } = await query;
  if (error) {
    console.error("Failed to load admin support tickets.", error);
    return supportJson({ error: "Unable to load support tickets." }, 500);
  }

  const userIds = [...new Set((tickets ?? []).map((ticket) => ticket.user_id))];
  const { data: profiles, error: profilesError } = userIds.length
    ? await supabaseAdmin
        .from("profiles")
        .select("id, full_name, username")
        .in("id", userIds)
    : { data: [], error: null };

  if (profilesError) {
    console.error("Failed to load basic support customer profiles.", profilesError);
    return supportJson({ error: "Unable to load support tickets." }, 500);
  }

  const profilesById = new Map(
    (profiles ?? []).map((profile) => [
      profile.id,
      { full_name: profile.full_name, username: profile.username },
    ]),
  );

  return supportJson({
    tickets: (tickets ?? []).map((ticket) => ({
      ...ticket,
      customer: profilesById.get(ticket.user_id) ?? null,
    })),
    page,
    pageSize,
    total: count ?? 0,
  });
}
