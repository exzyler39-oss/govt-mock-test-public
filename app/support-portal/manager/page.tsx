import Link from "next/link";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import { requireSupportPagePermission } from "@/lib/support-page-auth";
import { supportRoleLabel } from "@/lib/support-portal-navigation";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

export const dynamic = "force-dynamic";

const MANAGER_ONLY_CAPABILITIES = [
  "support.tickets.view_team",
  "support.tickets.assign",
  "support.team.view",
  "support.team.manage",
  "support.reports.view",
] as const;

export default async function SupportPortalManagerPage() {
  const guard = await requireSupportPagePermission("support.team.manage");

  if (!guard.authorized) {
    if (guard.status === 500) {
      return (
        <SupportErrorState
          detail={
            guard.unavailable
              ? "Support Portal manager permissions could not be verified because the support schema functions are not currently available."
              : "Unable to verify manager permissions right now."
          }
          showRetry
          status={500}
          title="Manager permission check unavailable"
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
        detail="Access to this manager-only boundary requires the server-verified support.team.manage permission. Active Support Agents, Admins without support_staff membership, and Students receive 403."
        status={403}
        title="Manager permission required"
      />
    );
  }

  const { context } = guard;

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-400">
          403 Role Boundary Verified · Support Manager Only
        </p>
        <h1 className="text-3xl font-extrabold tracking-tight">
          Manager Access Check
        </h1>
        <p className="max-w-2xl text-sm leading-6 opacity-80">
          This protected section verified{" "}
          <code className="rounded bg-slate-800/70 px-1.5 py-0.5 text-xs">
            has_support_permission(..., &quot;support.team.manage&quot;)
          </code>{" "}
          on the server for{" "}
          <span className="font-semibold">
            {context.email ?? context.userId}
          </span>{" "}
          ({supportRoleLabel(context.role)}).
        </p>
      </header>

      <section className={styles.card}>
        <h2 className="text-lg font-bold">Manager-Exclusive Capabilities</h2>
        <p className="mt-1 text-xs opacity-75">
          Interactive team assignment, staffing management, and reporting UI
          belong to later phases; this view verifies strict server-side role
          separation in Phase 2B.
        </p>
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {MANAGER_ONLY_CAPABILITIES.map((capability) => {
            const granted = context.permissions.includes(capability);
            return (
              <li
                key={capability}
                className="flex items-center justify-between rounded-xl border border-teal-400/20 bg-teal-500/5 px-3.5 py-2.5 font-mono text-xs"
              >
                <span>{capability}</span>
                <span className="font-sans font-bold text-teal-300">
                  {granted ? "Granted" : "Missing"}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
