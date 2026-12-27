import Link from "next/link";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import SupportSignOutButton from "@/components/support-portal/SupportSignOutButton";

export default function SupportAccessDeniedView({
  signedInEmail,
  detail = "Your Supabase account is authenticated, but it does not hold an active support_staff membership. Admin and Student accounts do not automatically inherit Support Portal access.",
  title = "Support Portal access required",
}: {
  signedInEmail?: string | null;
  detail?: string;
  title?: string;
}) {
  return (
    <SupportErrorState
      actions={
        <>
          <Link
            href="/support-portal/login"
            className="inline-flex items-center justify-center rounded-xl border border-teal-300/30 bg-teal-500/20 px-4 py-2.5 text-sm font-semibold transition hover:bg-teal-500/30"
          >
            Go to Support Login
          </Link>
          <SupportSignOutButton
            label="Sign out and switch account"
            redirectTo="/support-portal/login"
          />
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-xl border border-slate-400/25 px-4 py-2.5 text-sm font-semibold transition hover:bg-slate-400/10"
          >
            Back to student website
          </Link>
        </>
      }
      detail={detail}
      sharedSessionNote="Shared authentication notice: your existing Student or Admin session has not been logged out automatically. Click 'Sign out and switch account' only if you want to sign out across portals in this browser."
      signedInEmail={signedInEmail}
      status={403}
      title={title}
    />
  );
}
