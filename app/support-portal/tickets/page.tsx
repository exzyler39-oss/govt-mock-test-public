import { redirect } from "next/navigation";
import SupportAccessDeniedView from "@/components/support-portal/SupportAccessDeniedView";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import SupportTicketQueueClient from "@/components/support-portal/SupportTicketQueueClient";
import { requireSupportPagePermission } from "@/lib/support-page-auth";
import { getSupportSessionIdentity } from "@/lib/support-portal-auth";
import { getSupportTicketQueue } from "@/lib/support-portal-tickets";
import { parseSupportQueueUrlState } from "@/lib/support-portal-ui";

export const dynamic = "force-dynamic";

const KNOWN_QUEUE_PARAMS = new Set([
  "page",
  "status",
  "category",
  "search",
  "assignment",
  "assignedTo",
]);

function readParam(value: string | string[] | undefined): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return null;
}

export default async function SupportPortalTicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const guard = await requireSupportPagePermission(
    "support.tickets.view_assigned",
  );

  if (!guard.authorized) {
    if (guard.status === 500) {
      return (
        <SupportErrorState
          detail={
            guard.unavailable
              ? "The Support Portal authorization functions are unavailable right now. Please try again once the database migration is active."
              : "Support Portal ticket verification encountered a server error."
          }
          showRetry
          status={500}
          title="Ticket Queue unavailable"
          unavailable={guard.unavailable}
        />
      );
    }

    const identity = await getSupportSessionIdentity();
    return (
      <SupportAccessDeniedView
        signedInEmail={identity.authenticated ? identity.email : null}
      />
    );
  }

  const resolvedParams = await searchParams;
  const pageParam = readParam(resolvedParams.page);
  const statusParam = readParam(resolvedParams.status) ?? "all";
  const categoryParam = readParam(resolvedParams.category) ?? "all";
  const searchParam = readParam(resolvedParams.search) ?? "";
  const assignmentParam = readParam(resolvedParams.assignment) ?? "all";
  const assignedToParam = readParam(resolvedParams.assignedTo);

  const queueResult = await getSupportTicketQueue({
    page: pageParam,
    pageSize: "20",
    status: statusParam,
    category: categoryParam,
    search: searchParam,
    assignment: assignmentParam,
    assignedTo: assignedToParam,
  });

  if (!queueResult.ok && queueResult.status === 401) {
    redirect("/support-portal/login");
  }

  if (!queueResult.ok && queueResult.status === 500 && queueResult.unavailable) {
    return (
      <SupportErrorState
        detail={queueResult.error}
        showRetry
        status={500}
        title="Ticket Queue temporarily unavailable"
        unavailable
      />
    );
  }

  const hasExtraParams = Object.keys(resolvedParams).some(
    (key) => !KNOWN_QUEUE_PARAMS.has(key),
  );

  const initialFilters = parseSupportQueueUrlState({
    page: pageParam,
    status: statusParam,
    category: categoryParam,
    search: searchParam,
    assignment: assignmentParam,
    assignedTo: assignedToParam,
    hasExtraParams,
  });

  if (queueResult.ok) {
    initialFilters.page = queueResult.page;
  }

  return (
    <SupportTicketQueueClient
      initialFilters={initialFilters}
      initialQueue={queueResult}
    />
  );
}
