import { redirect } from "next/navigation";
import SupportAccessDeniedView from "@/components/support-portal/SupportAccessDeniedView";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import SupportNotificationsClient from "@/components/support-portal/SupportNotificationsClient";
import { requireSupportPagePermission } from "@/lib/support-page-auth";
import { getSupportSessionIdentity } from "@/lib/support-portal-auth";
import { listSupportNotifications } from "@/lib/support-portal-operations";

export const dynamic = "force-dynamic";

export default async function SupportPortalNotificationsPage() {
  const guard = await requireSupportPagePermission("support.dashboard.view");

  if (!guard.authorized) {
    if (guard.status === 500) {
      return (
        <SupportErrorState
          detail={
            guard.unavailable
              ? "The Support Portal authorization functions are unavailable right now. Please try again once the database migration is active."
              : "Support Portal notifications encountered a server error."
          }
          showRetry
          status={500}
          title="Notifications unavailable"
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

  const result = await listSupportNotifications({ limit: 50 });

  if (!result.ok) {
    if (result.status === 401) {
      redirect("/support-portal/login");
    }

    if (result.status === 403) {
      const identity = await getSupportSessionIdentity();
      return (
        <SupportAccessDeniedView
          signedInEmail={identity.authenticated ? identity.email : null}
        />
      );
    }

    return (
      <SupportErrorState
        detail={result.error}
        showRetry
        status={500}
        title="Notifications temporarily unavailable"
        unavailable={result.unavailable}
      />
    );
  }

  return <SupportNotificationsClient initialData={result} />;
}
