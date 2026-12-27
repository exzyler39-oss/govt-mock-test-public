"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import type { SupportStaffRole } from "@/lib/support";
import { supportRoleLabel } from "@/lib/support-portal-navigation";
import type {
  SupportTeamMemberItem,
  SupportTeamOverviewResult,
} from "@/lib/support-portal-team";
import { formatSupportDateTime } from "@/lib/support-portal-ui";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

type TeamApiOverview = Extract<SupportTeamOverviewResult, { ok: true }>;

type DeactivateDraft = {
  member: SupportTeamMemberItem;
  mode: "reassign" | "unassign";
  reassignTo: string;
};

function formatAuditAction(action: string): string {
  switch (action) {
    case "support_staff.created":
      return "Staff Added";
    case "support_staff.updated":
      return "Staff Updated";
    default:
      return action.replace(/[._]/g, " ");
  }
}

export default function SupportTeamClient({
  initialData,
}: {
  initialData: TeamApiOverview;
}) {
  const router = useRouter();
  const [data, setData] = useState<TeamApiOverview>(initialData);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] =
    useState<SupportStaffRole>("support_agent");
  const [deactivateDraft, setDeactivateDraft] =
    useState<DeactivateDraft | null>(null);

  const activeStaff = useMemo(
    () => data.staff.filter((member) => member.isActive),
    [data.staff],
  );
  const activeManagerCount = useMemo(
    () =>
      activeStaff.filter((member) => member.role === "support_manager").length,
    [activeStaff],
  );
  const totalActiveWorkload = useMemo(
    () =>
      data.staff.reduce((sum, member) => sum + member.activeTicketCount, 0),
    [data.staff],
  );

  async function reloadTeam() {
    setRefreshing(true);
    try {
      const response = await fetch("/api/support-portal/team", {
        method: "GET",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });

      if (response.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }

      const payload = (await response.json().catch(() => null)) as
        | (Partial<TeamApiOverview> & { error?: string })
        | null;

      if (!response.ok || !Array.isArray(payload?.staff)) {
        setError(payload?.error || "Unable to refresh team roster.");
        return;
      }

      setData({
        ok: true,
        currentUserId: payload.currentUserId ?? data.currentUserId,
        canManage: Boolean(payload.canManage),
        staff: payload.staff,
        auditLogs: Array.isArray(payload.auditLogs) ? payload.auditLogs : [],
      });
    } catch {
      setError("Network error while refreshing team details.");
    } finally {
      setRefreshing(false);
    }
  }

  async function handleAddStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data.canManage || submitting) return;

    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setError("Enter the exact email address of a registered user.");
      return;
    }

    setSubmitting(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/support-portal/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          role: inviteRole,
        }),
      });

      if (response.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }

      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;

      if (!response.ok) {
        setError(payload?.error || "Unable to add support team member.");
        return;
      }

      setInviteEmail("");
      setNotice(`Added ${cleanEmail} as ${supportRoleLabel(inviteRole)}.`);
      await reloadTeam();
    } catch {
      setError("Network error while adding support staff.");
    } finally {
      setSubmitting(false);
    }
  }

  async function submitStaffPatch(input: {
    targetUserId: string;
    role: SupportStaffRole;
    isActive: boolean;
    reassignTo?: string | null;
    unassignActiveTickets?: boolean;
    successMessage: string;
  }) {
    if (!data.canManage || submitting) return;

    setSubmitting(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/support-portal/team", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUserId: input.targetUserId,
          role: input.role,
          isActive: input.isActive,
          reassignTo: input.reassignTo ?? null,
          unassignActiveTickets: Boolean(input.unassignActiveTickets),
        }),
      });

      if (response.status === 401) {
        router.replace("/support-portal/login");
        router.refresh();
        return;
      }

      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        reassignedCount?: number;
        unassignedCount?: number;
      } | null;

      if (!response.ok) {
        setError(payload?.error || "Unable to update support staff member.");
        return;
      }

      const handoffNotes: string[] = [];
      if ((payload?.reassignedCount ?? 0) > 0) {
        handoffNotes.push(
          `${payload?.reassignedCount} active ticket(s) reassigned`,
        );
      }
      if ((payload?.unassignedCount ?? 0) > 0) {
        handoffNotes.push(
          `${payload?.unassignedCount} active ticket(s) returned to unassigned`,
        );
      }

      setDeactivateDraft(null);
      setNotice(
        handoffNotes.length > 0
          ? `${input.successMessage} (${handoffNotes.join(", ")}).`
          : input.successMessage,
      );
      await reloadTeam();
    } catch {
      setError("Network error while saving team update.");
    } finally {
      setSubmitting(false);
    }
  }

  function startDeactivate(member: SupportTeamMemberItem) {
    const replacementCandidates = activeStaff.filter(
      (candidate) => candidate.userId !== member.userId,
    );
    if (member.activeTicketCount === 0) {
      void submitStaffPatch({
        targetUserId: member.userId,
        role: member.role,
        isActive: false,
        successMessage: `Deactivated ${member.displayName}`,
      });
      return;
    }

    setError("");
    setNotice("");
    setDeactivateDraft({
      member,
      mode: replacementCandidates.length > 0 ? "reassign" : "unassign",
      reassignTo: replacementCandidates[0]?.userId ?? "",
    });
  }

  async function confirmDeactivate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deactivateDraft) return;

    const { member, mode, reassignTo } = deactivateDraft;
    if (mode === "reassign" && !reassignTo) {
      setError("Select an active replacement staff member.");
      return;
    }

    await submitStaffPatch({
      targetUserId: member.userId,
      role: member.role,
      isActive: false,
      reassignTo: mode === "reassign" ? reassignTo : null,
      unassignActiveTickets: mode === "unassign",
      successMessage: `Deactivated ${member.displayName}`,
    });
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-400">
            Support Governance · Server-Verified RBAC
          </p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">
            Team Management
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 opacity-80">
            Manage active and deactivated Support Managers and Support Agents,
            monitor ticket workload, and review team audit history.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link
            href="/support-portal/reports"
            className="inline-flex items-center justify-center rounded-xl border border-teal-300/30 bg-teal-500/15 px-4 py-2 text-sm font-semibold text-teal-200 transition hover:bg-teal-500/25"
          >
            Reports &amp; SLA →
          </Link>
          <button
            type="button"
            onClick={() => void reloadTeam()}
            disabled={refreshing}
            className="inline-flex items-center justify-center rounded-xl border border-slate-400/25 px-4 py-2 text-sm font-semibold transition hover:border-teal-400/40 disabled:opacity-60"
          >
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </header>

      {(error || notice) && (
        <section
          role={error ? "alert" : "status"}
          className={`${styles.card} ${
            error
              ? "border-rose-400/35 bg-rose-500/10 text-rose-200"
              : "border-teal-400/35 bg-teal-500/10 text-teal-100"
          }`}
        >
          <p className="text-sm font-medium">{error || notice}</p>
        </section>
      )}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className={styles.card}>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">
            Active Support Staff
          </p>
          <p className="mt-2 text-3xl font-black text-teal-300">
            {activeStaff.length}
          </p>
          <p className="mt-1 text-xs opacity-70">
            {data.staff.length - activeStaff.length} deactivated
          </p>
        </article>
        <article className={styles.card}>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">
            Active Managers
          </p>
          <p className="mt-2 text-3xl font-black text-teal-300">
            {activeManagerCount}
          </p>
          <p className="mt-1 text-xs opacity-70">Minimum 1 required</p>
        </article>
        <article className={styles.card}>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">
            Active Agents
          </p>
          <p className="mt-2 text-3xl font-black text-teal-300">
            {activeStaff.length - activeManagerCount}
          </p>
          <p className="mt-1 text-xs opacity-70">Assigned-ticket scope</p>
        </article>
        <article className={styles.card}>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">
            Assigned Active Load
          </p>
          <p className="mt-2 text-3xl font-black text-teal-300">
            {totalActiveWorkload}
          </p>
          <p className="mt-1 text-xs opacity-70">
            Open, in-progress &amp; waiting tickets
          </p>
        </article>
      </section>

      {data.canManage && (
        <section className={styles.card}>
          <h2 className="text-lg font-bold">Add Support Staff Member</h2>
          <p className="mt-1 text-xs leading-5 opacity-75">
            Enter an existing registered user&apos;s exact email address. Customer
            accounts are never browsed or listed.
          </p>
          <form
            onSubmit={handleAddStaff}
            className="mt-4 flex flex-wrap items-end gap-3"
          >
            <label className="flex min-w-[240px] flex-1 flex-col gap-1.5 text-xs font-semibold">
              <span>Account Email</span>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
                placeholder="staff.member@example.com"
                className="rounded-xl border border-slate-500/30 bg-black/20 px-3.5 py-2.5 text-sm font-normal outline-none focus:border-teal-400"
              />
            </label>
            <label className="flex min-w-[180px] flex-col gap-1.5 text-xs font-semibold">
              <span>Role</span>
              <select
                value={inviteRole}
                onChange={(event) =>
                  setInviteRole(event.target.value as SupportStaffRole)
                }
                className="rounded-xl border border-slate-500/30 bg-black/20 px-3.5 py-2.5 text-sm font-normal outline-none focus:border-teal-400"
              >
                <option value="support_agent">Support Agent</option>
                <option value="support_manager">Support Manager</option>
              </select>
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl border border-teal-300/35 bg-teal-500/20 px-5 py-2.5 text-sm font-semibold text-teal-100 transition hover:bg-teal-500/30 disabled:opacity-55"
            >
              {submitting ? "Saving…" : "Add Staff"}
            </button>
          </form>
        </section>
      )}

      {deactivateDraft && (
        <section
          aria-label="Deactivate staff confirmation"
          className={`${styles.card} border-amber-400/35 bg-amber-500/10`}
        >
          <h2 className="text-lg font-bold text-amber-200">
            Reassign or Unassign Active Tickets Before Deactivating{" "}
            {deactivateDraft.member.displayName}
          </h2>
          <p className="mt-1 text-sm opacity-85">
            This member currently owns {deactivateDraft.member.activeTicketCount}{" "}
            active ticket(s). Atomic deactivation requires transferring or
            explicitly unassigning those tickets.
          </p>
          <form onSubmit={confirmDeactivate} className="mt-4 space-y-4">
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="inline-flex items-center gap-2">
                <input
                  type="radio"
                  name="handoffMode"
                  checked={deactivateDraft.mode === "reassign"}
                  disabled={
                    activeStaff.filter(
                      (c) => c.userId !== deactivateDraft.member.userId,
                    ).length === 0
                  }
                  onChange={() =>
                    setDeactivateDraft((prev) =>
                      prev ? { ...prev, mode: "reassign" } : prev,
                    )
                  }
                />
                <span>Reassign active tickets to another staff member</span>
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="radio"
                  name="handoffMode"
                  checked={deactivateDraft.mode === "unassign"}
                  onChange={() =>
                    setDeactivateDraft((prev) =>
                      prev ? { ...prev, mode: "unassign" } : prev,
                    )
                  }
                />
                <span>Return active tickets to unassigned queue</span>
              </label>
            </div>

            {deactivateDraft.mode === "reassign" && (
              <label className="block max-w-md space-y-1.5 text-xs font-semibold">
                <span>Replacement Active Staff Member</span>
                <select
                  value={deactivateDraft.reassignTo}
                  onChange={(event) =>
                    setDeactivateDraft((prev) =>
                      prev ? { ...prev, reassignTo: event.target.value } : prev,
                    )
                  }
                  className="w-full rounded-xl border border-slate-500/30 bg-black/25 px-3.5 py-2.5 text-sm font-normal"
                >
                  {activeStaff
                    .filter((c) => c.userId !== deactivateDraft.member.userId)
                    .map((candidate) => (
                      <option key={candidate.userId} value={candidate.userId}>
                        {candidate.displayName} ({supportRoleLabel(candidate.role)} ·{" "}
                        {candidate.activeTicketCount} active)
                      </option>
                    ))}
                </select>
              </label>
            )}

            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl border border-rose-400/40 bg-rose-500/20 px-4 py-2 text-sm font-semibold text-rose-100 hover:bg-rose-500/30 disabled:opacity-55"
              >
                {submitting ? "Deactivating…" : "Confirm Deactivation"}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setDeactivateDraft(null)}
                className="rounded-xl border border-slate-400/30 px-4 py-2 text-sm font-semibold hover:bg-white/5"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      <section className={styles.card}>
        <h2 className="text-lg font-bold">Support Roster &amp; Workload</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-500/20 text-xs uppercase tracking-wider opacity-70">
                <th className="py-3 pr-4">Staff Member</th>
                <th className="py-3 pr-4">Role</th>
                <th className="py-3 pr-4">Status</th>
                <th className="py-3 pr-4">Active Load</th>
                <th className="py-3 pr-4">Escalated / Overdue</th>
                <th className="py-3 pr-4">Resolved / Total</th>
                {data.canManage && <th className="py-3">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-500/15">
              {data.staff.length === 0 ? (
                <tr>
                  <td
                    colSpan={data.canManage ? 7 : 6}
                    className="py-6 text-center opacity-70"
                  >
                    No support staff records found.
                  </td>
                </tr>
              ) : (
                data.staff.map((member) => {
                  const isLastActiveManager =
                    member.isActive &&
                    member.role === "support_manager" &&
                    activeManagerCount <= 1;

                  return (
                    <tr key={member.id}>
                      <td className="py-3.5 pr-4 align-top">
                        <div className="font-semibold">
                          {member.displayName}
                          {member.userId === data.currentUserId && (
                            <span className="ml-2 rounded-full border border-teal-400/30 bg-teal-500/15 px-2 py-0.5 text-[11px] font-bold text-teal-200">
                              You
                            </span>
                          )}
                        </div>
                        <div className="text-xs opacity-70">
                          {member.email ?? `ID ${member.userId.slice(0, 8)}`}
                        </div>
                      </td>
                      <td className="py-3.5 pr-4 align-top">
                        {data.canManage && member.isActive ? (
                          <select
                            aria-label={`Role for ${member.displayName}`}
                            value={member.role}
                            disabled={submitting || isLastActiveManager}
                            onChange={(event) =>
                              void submitStaffPatch({
                                targetUserId: member.userId,
                                role: event.target.value as SupportStaffRole,
                                isActive: true,
                                successMessage: `Updated role for ${member.displayName}`,
                              })
                            }
                            className="rounded-lg border border-slate-500/30 bg-black/20 px-2.5 py-1.5 text-xs font-semibold"
                          >
                            <option value="support_manager">
                              Support Manager
                            </option>
                            <option value="support_agent">Support Agent</option>
                          </select>
                        ) : (
                          <span className="inline-flex rounded-full border border-slate-400/30 px-2.5 py-0.5 text-xs font-semibold">
                            {supportRoleLabel(member.role)}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 pr-4 align-top">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                            member.isBanned
                              ? "border-rose-400/40 bg-rose-500/20 text-rose-200"
                              : member.isActive
                                ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-200"
                                : "border-slate-400/30 bg-slate-500/15 text-slate-300"
                          }`}
                        >
                          {member.isBanned
                            ? "Auth Banned"
                            : member.isActive
                              ? "Active"
                              : "Deactivated"}
                        </span>
                      </td>
                      <td className="py-3.5 pr-4 align-top font-semibold">
                        {member.activeTicketCount}
                      </td>
                      <td className="py-3.5 pr-4 align-top text-xs">
                        <span>{member.escalatedTicketCount} escalated</span>
                        <span className="mx-1.5 opacity-40">·</span>
                        <span
                          className={
                            member.overdueTicketCount > 0 ? "text-rose-300" : ""
                          }
                        >
                          {member.overdueTicketCount} overdue
                        </span>
                      </td>
                      <td className="py-3.5 pr-4 align-top text-xs">
                        {member.resolvedTicketCount} / {member.totalAssignedCount}
                      </td>
                      {data.canManage && (
                        <td className="py-3.5 align-top">
                          {member.isActive ? (
                            <button
                              type="button"
                              disabled={submitting || isLastActiveManager}
                              title={
                                isLastActiveManager
                                  ? "At least one active Support Manager must remain"
                                  : undefined
                              }
                              onClick={() => startDeactivate(member)}
                              className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              Deactivate
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={submitting || member.isBanned}
                              onClick={() =>
                                void submitStaffPatch({
                                  targetUserId: member.userId,
                                  role: member.role,
                                  isActive: true,
                                  successMessage: `Reactivated ${member.displayName}`,
                                })
                              }
                              className="rounded-lg border border-teal-400/35 bg-teal-500/15 px-3 py-1.5 text-xs font-semibold text-teal-200 hover:bg-teal-500/25 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              Reactivate
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.card}>
        <h2 className="text-lg font-bold">Recent Staff Audit Trail</h2>
        <p className="mt-1 text-xs opacity-75">
          Server-recorded role changes, activations, and ticket handoffs from{" "}
          <code>support_audit_logs</code>.
        </p>
        {data.auditLogs.length === 0 ? (
          <p className="mt-4 text-sm opacity-70">
            No support staff management audit events recorded yet.
          </p>
        ) : (
          <ul className="mt-4 space-y-2.5 text-sm">
            {data.auditLogs.map((log) => (
              <li
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-500/20 bg-black/15 px-4 py-3"
              >
                <div>
                  <span className="font-semibold">
                    {formatAuditAction(log.action)}
                  </span>{" "}
                  <span className="opacity-80">for {log.targetName}</span>
                  {log.role && (
                    <span className="ml-2 rounded-md border border-slate-500/30 px-2 py-0.5 text-xs">
                      {log.role} ({log.isActive ? "active" : "inactive"})
                    </span>
                  )}
                  {log.reassignedCount > 0 && (
                    <span className="ml-2 text-xs text-teal-300">
                      · {log.reassignedCount} reassigned
                    </span>
                  )}
                  {log.unassignedCount > 0 && (
                    <span className="ml-2 text-xs text-amber-300">
                      · {log.unassignedCount} unassigned
                    </span>
                  )}
                </div>
                <div className="text-xs opacity-70">
                  by {log.actorName} ({log.actorRole}) ·{" "}
                  {formatSupportDateTime(log.createdAt)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
