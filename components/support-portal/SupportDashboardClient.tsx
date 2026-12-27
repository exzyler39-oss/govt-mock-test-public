"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { SupportPermission, SupportStaffRole } from "@/lib/support";
import type {
  SupportDashboardMetrics,
  SupportTicketScope,
} from "@/lib/support-portal-tickets";
import { supportRoleLabel } from "@/lib/support-portal-navigation";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

type DashboardApiPayload = {
  scope?: SupportTicketScope;
  canViewUnassigned?: boolean;
  metrics?: SupportDashboardMetrics;
  error?: string;
  unavailable?: boolean;
};

type InitialDashboardState =
  | {
      ok: true;
      scope: SupportTicketScope;
      canViewUnassigned: boolean;
      metrics: SupportDashboardMetrics;
    }
  | {
      ok: false;
      status: 401 | 403 | 500;
      error: string;
      unavailable: boolean;
    };

export default function SupportDashboardClient({
  staff,
  initialDashboard,
}: {
  staff: {
    userId: string;
    role: SupportStaffRole;
    email: string | null;
    fullName: string | null;
    username: string | null;
    permissions: readonly SupportPermission[];
  };
  initialDashboard: InitialDashboardState;
}) {
  const router = useRouter();
  const [dashboard, setDashboard] =
    useState<InitialDashboardState>(initialDashboard);
  const [refreshing, setRefreshing] = useState(false);

  const canManageTeam = staff.permissions.includes("support.team.manage");

  async function handleRefresh() {
    if (refreshing) return;
    setRefreshing(true);

    try {
      const response = await fetch("/api/support-portal/dashboard", {
        method: "GET",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });

      const payload = (await response
        .json()
        .catch(() => null)) as DashboardApiPayload | null;

      if (response.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }

      if (!response.ok || !payload?.metrics || !payload.scope) {
        setDashboard({
          ok: false,
          status: response.status === 403 ? 403 : 500,
          error:
            payload?.error ||
            "Unable to refresh support metrics right now.",
          unavailable: Boolean(payload?.unavailable),
        });
        return;
      }

      setDashboard({
        ok: true,
        scope: payload.scope,
        canViewUnassigned: Boolean(payload.canViewUnassigned),
        metrics: payload.metrics,
      });
    } catch {
      setDashboard({
        ok: false,
        status: 500,
        error: "Unable to connect while refreshing support metrics.",
        unavailable: false,
      });
    } finally {
      setRefreshing(false);
    }
  }

  const metricCards =
    dashboard.ok
      ? [
          {
            label: "Total Visible Tickets",
            value: dashboard.metrics.total,
            href: "/support-portal/tickets",
            hint:
              dashboard.scope === "team"
                ? "Team queue and unassigned requests"
                : "Assigned strictly to your account",
          },
          {
            label: "Open",
            value: dashboard.metrics.open,
            href: "/support-portal/tickets?status=open",
            hint: "Newly opened or queued requests",
          },
          {
            label: "In Progress",
            value: dashboard.metrics.inProgress,
            href: "/support-portal/tickets?status=in_progress",
            hint: "Actively being investigated",
          },
          {
            label: "Waiting for User",
            value: dashboard.metrics.waitingForUser,
            href: "/support-portal/tickets?status=waiting_for_user",
            hint: "Awaiting student response",
          },
          {
            label: "Resolved",
            value: dashboard.metrics.resolved,
            href: "/support-portal/tickets?status=resolved",
            hint: "Marked resolved",
          },
          {
            label: "Closed",
            value: dashboard.metrics.closed,
            href: "/support-portal/tickets?status=closed",
            hint: "Completed and closed",
          },
          ...(dashboard.canViewUnassigned &&
          dashboard.metrics.unassigned !== null
            ? [
                {
                  label: "Unassigned",
                  value: dashboard.metrics.unassigned,
                  href: "/support-portal/tickets?assignment=unassigned",
                  hint: "Visible via manager queue permissions",
                },
              ]
            : []),
        ]
      : [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-400">
            Support Dashboard ·{" "}
            {staff.role === "support_manager"
              ? "Team Queue Scope"
              : "Assigned Tickets Scope"}
          </p>
          <h1 className="text-3xl font-extrabold tracking-tight">
            Support Operations Overview
          </h1>
          <p className="max-w-2xl text-sm leading-6 opacity-80">
            Signed in as{" "}
            <span className="font-semibold">
              {staff.fullName || staff.username || staff.email || "Support Staff"}
            </span>{" "}
            ({supportRoleLabel(staff.role)}). Dashboard counts match the exact
            server-enforced ticket visibility rules used by the Ticket Queue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            className="inline-flex items-center justify-center rounded-xl border border-slate-400/25 px-4 py-2 text-sm font-semibold transition hover:border-teal-300/40 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {refreshing ? "Refreshing…" : "Refresh metrics"}
          </button>
          <Link
            href="/support-portal/tickets"
            className="inline-flex items-center justify-center rounded-xl border border-teal-300/35 bg-teal-500/15 px-4 py-2 text-sm font-semibold text-teal-200 transition hover:bg-teal-500/25"
          >
            Open Ticket Queue →
          </Link>
        </div>
      </header>

      {!dashboard.ok ? (
        <section
          role="alert"
          className={`${styles.card} border-amber-400/30 bg-amber-500/10`}
        >
          <h2 className="text-base font-bold">
            {dashboard.unavailable
              ? "Support metrics temporarily unavailable"
              : "Unable to load support metrics"}
          </h2>
          <p className="mt-2 text-sm leading-6 opacity-85">{dashboard.error}</p>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            className="mt-4 inline-flex items-center justify-center rounded-xl border border-teal-300/35 bg-teal-500/20 px-4 py-2 text-sm font-semibold transition hover:bg-teal-500/30 disabled:opacity-60"
          >
            {refreshing ? "Retrying…" : "Retry"}
          </button>
        </section>
      ) : (
        <section
          aria-label="Ticket metrics"
          aria-busy={refreshing}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          {metricCards.map((card) => (
            <Link
              key={card.label}
              href={card.href}
              className={`${styles.card} block transition hover:border-teal-400/40`}
            >
              <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">
                {card.label}
              </p>
              <p className="mt-3 text-3xl font-black tracking-tight text-teal-300">
                {card.value}
              </p>
              <p className="mt-2 text-xs leading-5 opacity-70">{card.hint}</p>
            </Link>
          ))}
        </section>
      )}

      <section className="grid gap-4 lg:grid-cols-2">
        <article className={styles.card}>
          <h2 className="text-lg font-bold">Visibility & Role Boundary</h2>
          <p className="mt-2 text-sm leading-6 opacity-80">
            {staff.role === "support_manager"
              ? "As a Support Manager, your dashboard and Ticket Queue include team-wide and unassigned support requests, as well as assigned staff visibility."
              : "As a Support Agent, your dashboard and Ticket Queue include only tickets currently assigned to your own support staff membership. Unassigned and other agents' tickets are withheld by the server."}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {canManageTeam && (
              <Link
                href="/support-portal/manager"
                className="inline-flex items-center justify-center rounded-xl border border-teal-300/35 bg-teal-500/15 px-3.5 py-2 text-xs font-semibold text-teal-200 transition hover:bg-teal-500/25"
              >
                Manager Access Check →
              </Link>
            )}
          </div>
        </article>

        <article className={styles.card}>
          <h2 className="text-lg font-bold">Phase 2C Scope & Shared Auth</h2>
          <p className="mt-2 text-sm leading-6 opacity-80">
            Read-only dashboard metrics and ticket queue browsing are active.
            Ticket conversation threads, internal notes, attachments, status
            changes, assignment actions, and team management will be added in
            subsequent phases.
          </p>
          <p className="mt-3 text-xs opacity-70">
            Shared Supabase session active for{" "}
            <span className="font-semibold">
              {staff.email ?? staff.userId}
            </span>{" "}
            ({staff.permissions.length} verified capabilities).
          </p>
        </article>
      </section>
    </div>
  );
}
