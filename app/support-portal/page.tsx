import { redirect } from "next/navigation";
import SupportAccessDeniedView from "@/components/support-portal/SupportAccessDeniedView";
import SupportDashboardClient from "@/components/support-portal/SupportDashboardClient";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import { requireSupportPagePermission } from "@/lib/support-page-auth";
import { getSupportSessionIdentity } from "@/lib/support-portal-auth";
import { getSupportDashboardMetrics } from "@/lib/support-portal-tickets";

export const dynamic = "force-dynamic";

export default async function SupportPortalPage() {
  const guard = await requireSupportPagePermission("support.dashboard.view");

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
          title="Support Portal unavailable"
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

  const dashboard = await getSupportDashboardMetrics();
  if (!dashboard.ok && dashboard.status === 401) {
    redirect("/support-portal/login");
  }
  if (!dashboard.ok && dashboard.status === 403) {
    return (
      <SupportAccessDeniedView
        detail={dashboard.error}
        signedInEmail={guard.context.email}
        title="Dashboard access restricted"
      />
    );
  }

  return (
    <SupportDashboardClient
      initialDashboard={dashboard}
      staff={{
        userId: guard.context.userId,
        role: guard.context.role,
        email: guard.context.email,
        fullName: guard.context.fullName,
        username: guard.context.username,
        permissions: guard.context.permissions,
      }}
    />
  );
}
