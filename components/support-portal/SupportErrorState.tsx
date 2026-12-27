"use client";

import type { ReactNode } from "react";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

export default function SupportErrorState({
  status = 500,
  unavailable = false,
  title,
  detail,
  signedInEmail,
  sharedSessionNote,
  showRetry = false,
  actions,
}: {
  status?: 403 | 404 | 500;
  unavailable?: boolean;
  title: string;
  detail: string;
  signedInEmail?: string | null;
  sharedSessionNote?: string;
  showRetry?: boolean;
  actions?: ReactNode;
}) {
  const badgeText =
    status === 403
      ? "403 · Access Restricted"
      : status === 404
        ? "404 · Ticket Not Found"
        : unavailable
          ? "500 · Support Schema Unavailable"
          : "500 · Support Verification Unavailable";

  const badgeToneClass =
    status === 403
      ? "border-rose-400/30 bg-rose-500/10 text-rose-200"
      : status === 404
        ? "border-slate-400/30 bg-slate-500/15 text-slate-200"
        : "border-amber-400/30 bg-amber-500/10 text-amber-200";

  return (
    <section
      aria-live="polite"
      className={styles.errorCard}
      data-support-status={status}
      data-support-unavailable={unavailable ? "true" : "false"}
    >
      <span
        className={`inline-flex items-center rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] ${badgeToneClass}`}
      >
        {badgeText}
      </span>

      <h1 className="mt-4 text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-3 text-sm leading-6 opacity-85">{detail}</p>

      {signedInEmail && (
        <p className="mt-4 rounded-xl border border-slate-400/20 bg-slate-900/40 px-3.5 py-2.5 text-xs">
          Currently signed in as{" "}
          <span className="font-semibold text-teal-300">{signedInEmail}</span>
        </p>
      )}

      {sharedSessionNote && (
        <p className="mt-3 rounded-xl border border-amber-400/20 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-5">
          {sharedSessionNote}
        </p>
      )}

      {(showRetry || actions) && (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {showRetry && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center rounded-xl border border-teal-300/30 bg-teal-500/20 px-4 py-2.5 text-sm font-semibold transition hover:bg-teal-500/30"
            >
              Retry verification
            </button>
          )}
          {actions}
        </div>
      )}
    </section>
  );
}
