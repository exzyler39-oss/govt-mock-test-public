import { NextResponse } from "next/server";
import {
  getSupportCategoryLabel,
  normalizeSupportCategory,
} from "@/lib/support";
import { requireAdminPermission } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase/admin";

type RouteContext = {
  params: Promise<{ studentId: string }>;
};

const responseHeaders = { "Cache-Control": "private, no-store" };
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PAGE_SIZE = 25;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function logModuleError(module: string, error: { code?: string | null }) {
  console.error(`Student 360 ${module} lookup failed.`, {
    code: error.code ?? "unknown",
  });
}

function getPagination(request: Request) {
  const searchParams = new URL(request.url).searchParams;
  const page = Number(searchParams.get("page") ?? "1");
  const pageSize = Number(searchParams.get("pageSize") ?? "20");
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > MAX_PAGE_SIZE
  ) {
    return null;
  }
  return { page, pageSize, from: (page - 1) * pageSize };
}

export async function GET(request: Request, { params }: RouteContext) {
  const authorization = await requireAdminPermission("students.view");
  if (!authorization.authorized) {
    return NextResponse.json(
      { error: authorization.error },
      { status: authorization.status, headers: responseHeaders },
    );
  }

  const { studentId } = await params;
  if (!uuidPattern.test(studentId)) {
    return NextResponse.json(
      { error: "Student not found." },
      { status: 404, headers: responseHeaders },
    );
  }
  const pagination = getPagination(request);
  if (!pagination) {
    return NextResponse.json(
      { error: "Invalid account-history page." },
      { status: 400, headers: responseHeaders },
    );
  }
  const { page, pageSize, from } = pagination;

  const [paymentsPermission, supportPermission, auditPermission] =
    await Promise.all([
      requireAdminPermission("payments.view"),
      requireAdminPermission("support.manage"),
      requireAdminPermission("audit.view"),
    ]);
  const permissionFailure = [
    paymentsPermission,
    supportPermission,
    auditPermission,
  ].find((result) => !result.authorized && result.status === 500);
  if (permissionFailure && !permissionFailure.authorized) {
    return NextResponse.json(
      { error: "Unable to verify account-history permissions." },
      { status: 500, headers: responseHeaders },
    );
  }

  const paymentsAvailable = paymentsPermission.authorized;
  const supportAvailable = supportPermission.authorized;
  const auditAvailable = auditPermission.authorized;

  const [
    paymentResult,
    subscriptionsResult,
    entitlementsResult,
    ticketsResult,
    auditResult,
  ] = await Promise.all([
    paymentsAvailable
      ? supabaseAdmin
          .from("payment_orders")
          .select(
            "id, user_id, subscription_id, plan_id, provider, amount, currency, status, created_at, paid_at",
            { count: "exact" },
          )
          .eq("user_id", studentId)
          .order("created_at", { ascending: false })
          .range(from, from + pageSize - 1)
      : Promise.resolve({ data: [], count: 0, error: null }),
    paymentsAvailable
      ? supabaseAdmin
          .from("subscriptions")
          .select(
            "id, user_id, plan_id, status, start_date, end_date, created_at, updated_at",
            { count: "exact" },
          )
          .eq("user_id", studentId)
          .order("created_at", { ascending: false })
          .range(from, from + pageSize - 1)
      : Promise.resolve({ data: [], count: 0, error: null }),
    paymentsAvailable
      ? supabaseAdmin
          .from("user_entitlements")
          .select(
            "id, user_id, entitlement_type, status, starts_at, expires_at, created_at, updated_at",
            { count: "exact" },
          )
          .eq("user_id", studentId)
          .order("created_at", { ascending: false })
          .range(from, from + pageSize - 1)
      : Promise.resolve({ data: [], count: 0, error: null }),
    supportAvailable
      ? supabaseAdmin
          .from("support_tickets")
          .select(
            "id, subject, category, status, priority, created_at, updated_at, last_message_at",
            { count: "exact" },
          )
          .eq("user_id", studentId)
          .order("last_message_at", { ascending: false })
          .range(from, from + pageSize - 1)
      : Promise.resolve({ data: [], count: 0, error: null }),
    auditAvailable
      ? supabaseAdmin.rpc("list_admin_audit_logs", {
          p_actor_id: authorization.userId,
          p_limit: 200,
        })
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (paymentResult.error) logModuleError("payment history", paymentResult.error);
  if (subscriptionsResult.error) {
    logModuleError("subscription history", subscriptionsResult.error);
  }
  if (entitlementsResult.error) {
    logModuleError("entitlement history", entitlementsResult.error);
  }
  if (ticketsResult.error) logModuleError("support history", ticketsResult.error);
  if (auditResult.error) logModuleError("audit history", auditResult.error);

  const planIds = [
    ...new Set(
      [
        ...(paymentResult.data ?? []).map((order) => order.plan_id),
        ...(subscriptionsResult.data ?? []).map((subscription) => subscription.plan_id),
      ].filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const { data: plans, error: plansError } =
    paymentsAvailable && planIds.length > 0
      ? await supabaseAdmin
          .from("plans")
          .select("id, name, code")
          .in("id", planIds)
      : { data: [], error: null };
  if (plansError) logModuleError("plan metadata", plansError);
  const planById = new Map((plans ?? []).map((plan) => [plan.id, plan]));

  const rawAuditLogs = Array.isArray(auditResult.data)
    ? auditResult.data
    : isRecord(auditResult.data) && Array.isArray(auditResult.data.logs)
      ? auditResult.data.logs
      : [];
  const studentAuditLogs = rawAuditLogs
    .filter(
      (item): item is Record<string, unknown> =>
        isRecord(item) &&
        String(item.target_id) === studentId &&
        item.target_type === "student",
    )
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : null,
      actorId:
        typeof item.admin_user_id === "string" ? item.admin_user_id : null,
      action: typeof item.action === "string" ? item.action : "Unknown action",
      targetType:
        typeof item.target_type === "string" ? item.target_type : null,
      metadata: isRecord(item.metadata) ? item.metadata : null,
      createdAt:
        typeof item.created_at === "string" ? item.created_at : null,
    }));

  return NextResponse.json(
    {
      page,
      pageSize,
      payments: {
        available: paymentsAvailable,
        error: Boolean(
          paymentResult.error ||
            subscriptionsResult.error ||
            entitlementsResult.error ||
            plansError,
        ),
        orders: (paymentResult.data ?? []).map((order) => ({
          id: String(order.id),
          planName:
            (order.plan_id && planById.get(order.plan_id)?.name) ?? null,
          provider: order.provider,
          amount: order.amount,
          currency: order.currency,
          status: order.status,
          createdAt: order.created_at,
          paidAt: order.paid_at,
        })),
        subscriptions: (subscriptionsResult.data ?? []).map((subscription) => ({
          id: String(subscription.id),
          planName:
            planById.get(subscription.plan_id)?.name ??
            planById.get(subscription.plan_id)?.code ??
            null,
          status: subscription.status,
          startDate: subscription.start_date,
          endDate: subscription.end_date,
          createdAt: subscription.created_at,
        })),
        entitlements: (entitlementsResult.data ?? []).map((entitlement) => ({
          id: String(entitlement.id),
          type: entitlement.entitlement_type,
          status: entitlement.status,
          startsAt: entitlement.starts_at,
          expiresAt: entitlement.expires_at,
          createdAt: entitlement.created_at,
        })),
        totals: {
          orders: paymentResult.count ?? 0,
          subscriptions: subscriptionsResult.count ?? 0,
          entitlements: entitlementsResult.count ?? 0,
        },
      },
      support: {
        available: supportAvailable,
        error: Boolean(ticketsResult.error),
        tickets: (ticketsResult.data ?? []).map((ticket) => {
          const category = normalizeSupportCategory(ticket.category);
          return {
            id: String(ticket.id),
            subject: ticket.subject,
            category: category
              ? getSupportCategoryLabel(category)
              : ticket.category,
            status: ticket.status,
            priority: ticket.priority,
            createdAt: ticket.created_at,
            updatedAt: ticket.updated_at,
            lastMessageAt: ticket.last_message_at,
          };
        }),
        total: ticketsResult.count ?? 0,
      },
      audit: {
        available: auditAvailable,
        error: Boolean(auditResult.error),
        limited: rawAuditLogs.length >= 200,
        scannedEvents: rawAuditLogs.length,
        events: studentAuditLogs,
      },
    },
    { headers: responseHeaders },
  );
}
