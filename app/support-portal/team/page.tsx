import Link from "next/link";
import { redirect } from "next/navigation";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import SupportTeamClient from "@/components/support-portal/SupportTeamClient";
import { requireSupportPagePermission } from "@/lib/support-page-auth";
import { getSupportTeamOverview } from "@/lib/support-portal-team";

export const dynamic = "force-dynamic";

export default async function SupportPortalTeamPage() {
  const guard = await requireSupportPagePermission("support.team.view");

  if (!guard.authorized) {
    if (guard.status === 500) {
      return (
        <SupportErrorState
          detail={
            guard.unavailable
              ? "Support team controls are temporarily unavailable while database setup completes."
              : "Unable to verify team management permissions right now."
          }
          showRetry
          status={500}
          title="Team management unavailable"
          unavailable={guard.unavailable}
        />
      );
    }

    return (
      <SupportErrorState
        actions={
          <Link
            href="/support-portal"
            className="inline-flex items-center justify-center rounded-xl border border-teal-300/30 bg-teal-500/20 px-4 py-2.5 text-sm font-semibold transition hover:bg-teal-500/30"
          >
            Return to Workspace Overview
          </Link>
        }
        detail="Viewing and managing support team members requires the server-verified support.team.view permission."
        status={403}
        title="Manager permission required"
      />
    );
  }

  const overview = await getSupportTeamOverview();

  if (!overview.ok) {
    if (overview.status === 401) {
      redirect("/support-portal/login");
    }

    if (overview.status === 403) {
      return (
        <SupportErrorState
          actions={
            <Link
              href="/support-portal"
              className="inline-flex items-center justify-center rounded-xl border border-teal-300/30 bg-teal-500/20 px-4 py-2.5 text-sm font-semibold transition hover:bg-teal-500/30"
            >
              Return to Workspace Overview
            </Link>
          }
          detail={overview.error}
          status={403}
          title="Manager permission required"
        />
      );
    }

    return (
      <SupportErrorState
        detail={overview.error}
        showRetry
        status={500}
        title="Team roster temporarily unavailable"
        unavailable={overview.unavailable}
      />
    );
  }

  return <SupportTeamClient initialData={overview} />;
}
