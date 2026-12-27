import Link from "next/link";
import { redirect } from "next/navigation";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import SupportReportsClient from "@/components/support-portal/SupportReportsClient";
import { requireSupportPagePermission } from "@/lib/support-page-auth";
import { getSupportPortalReports } from "@/lib/support-portal-reports";

export const dynamic = "force-dynamic";

export default async function SupportPortalReportsPage() {
  const guard = await requireSupportPagePermission("support.reports.view");

  if (!guard.authorized) {
    if (guard.status === 500) {
      return (
        <SupportErrorState
          detail={
            guard.unavailable
              ? "Support performance reports are temporarily unavailable while database setup completes."
              : "Unable to verify reporting permissions right now."
          }
          showRetry
          status={500}
          title="Reports unavailable"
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
        detail="Support performance, workload, and SLA reports require the server-verified support.reports.view permission."
        status={403}
        title="Manager permission required"
      />
    );
  }

  const initialReports = await getSupportPortalReports({ period: "30d" });

  if (!initialReports.ok) {
    if (initialReports.status === 401) {
      redirect("/support-portal/login");
    }

    if (initialReports.status === 403) {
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
          detail={initialReports.error}
          status={403}
          title="Manager permission required"
        />
      );
    }

    return (
      <SupportErrorState
        detail={initialReports.error}
        showRetry
        status={500}
        title="Reports temporarily unavailable"
        unavailable={initialReports.unavailable}
      />
    );
  }

  return <SupportReportsClient initialData={initialReports} />;
}
