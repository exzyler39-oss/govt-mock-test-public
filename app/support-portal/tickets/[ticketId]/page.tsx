import Link from "next/link";
import { redirect } from "next/navigation";
import SupportAccessDeniedView from "@/components/support-portal/SupportAccessDeniedView";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import SupportTicketDetailClient from "@/components/support-portal/SupportTicketDetailClient";
import { requireSupportPagePermission } from "@/lib/support-page-auth";
import { getSupportSessionIdentity } from "@/lib/support-portal-auth";
import { getSupportTicketDetail } from "@/lib/support-portal-ticket-detail";
import { SUPPORT_TICKET_QUEUE_PATH } from "@/lib/support-portal-ui";

export const dynamic = "force-dynamic";

export default async function SupportPortalTicketDetailPage({
  params,
}: {
  params: Promise<{ ticketId: string }>;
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
              : "Support Portal verification encountered a server error."
          }
          showRetry
          status={500}
          title="Ticket Detail unavailable"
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

  const { ticketId } = await params;
  const detail = await getSupportTicketDetail(ticketId);

  if (!detail.ok) {
    if (detail.status === 401) {
      redirect("/support-portal/login");
    }

    return (
      <SupportErrorState
        actions={
          <Link
            href={SUPPORT_TICKET_QUEUE_PATH}
            className="inline-flex items-center justify-center rounded-xl border border-teal-300/30 bg-teal-500/20 px-4 py-2.5 text-sm font-semibold transition hover:bg-teal-500/30"
          >
            Back to Ticket Queue
          </Link>
        }
        detail={detail.error}
        showRetry={detail.status === 500}
        status={detail.status}
        title={
          detail.status === 404
            ? "Support ticket not found"
            : detail.status === 403
              ? "Ticket access restricted"
              : "Unable to load ticket detail"
        }
        unavailable={detail.unavailable}
      />
    );
  }

  return (
    <SupportTicketDetailClient
      initialDetail={{
        scope: detail.scope,
        staffRole: detail.staffRole,
        canViewAssignedStaff: detail.canViewAssignedStaff,
        canReplyPublic: detail.canReplyPublic,
        canAddInternalNote: detail.canAddInternalNote,
        canAssignTicket: detail.canAssignTicket,
        canChangeStatus: detail.canChangeStatus,
        canEscalate: detail.canEscalate,
        canClearEscalation: detail.canClearEscalation,
        ticket: detail.ticket,
        messages: detail.messages,
        attachments: detail.attachments,
        events: detail.events,
      }}
    />
  );
}
