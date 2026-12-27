import Link from "next/link";
import { redirect } from "next/navigation";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import SupportLoginForm from "@/components/support-portal/SupportLoginForm";
import {
  getSupportSessionIdentity,
  getSupportStaffContext,
} from "@/lib/support-portal-auth";

export const dynamic = "force-dynamic";

export default async function SupportPortalLoginPage() {
  const result = await getSupportStaffContext();

  if (result.authorized) {
    redirect("/support-portal");
  }

  if (result.status === 500) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#061014] px-4 py-10 text-white">
        <SupportErrorState
          actions={
            <Link
              href="/"
              className="inline-flex items-center justify-center rounded-xl border border-white/15 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-white/5"
            >
              Back to student website
            </Link>
          }
          detail={
            result.unavailable
              ? "The Support Portal verification functions are not currently available on this database. Do not treat this as an invalid login; retry once migrations are active."
              : "Support Portal verification failed due to a server error. Please retry shortly."
          }
          showRetry
          status={500}
          title="Support Portal verification unavailable"
          unavailable={Boolean(result.unavailable)}
        />
      </main>
    );
  }

  let existingUnauthorizedEmail: string | null = null;
  if (result.status === 403) {
    const identity = await getSupportSessionIdentity();
    existingUnauthorizedEmail =
      identity.authenticated && identity.email
        ? identity.email
        : "Current signed-in account";
  }

  return (
    <SupportLoginForm existingUnauthorizedEmail={existingUnauthorizedEmail} />
  );
}
