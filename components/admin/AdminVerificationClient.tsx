"use client";

import Link from "@/components/MotionLink";
import { useEffect, useState } from "react";

type VerificationData = {
  paymentOrders: Record<string, unknown>[];
  subscriptions: Record<string, unknown>[];
  entitlements: Record<string, unknown>[];
  verification: Record<string, unknown>[];
};

type StatusKind = "payment" | "subscription" | "entitlement";

function displayValue(value: unknown, statusKind?: StatusKind): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (typeof value === "string" || typeof value === "number") {
    if (typeof value === "string" && statusKind) {
      const normalized = value.trim().toLowerCase();
      if (statusKind === "payment") {
        if (["paid", "succeeded", "successful", "verified", "completed"].includes(normalized)) {
          return "Payment verified";
        }
        if (normalized === "pending") return "Pending";
        if (normalized === "failed") return "Failed";
        if (normalized === "refunded") return "Refunded";
      }
      if (statusKind === "subscription") {
        if (normalized === "active") return "Active";
        if (normalized === "pending") return "Pending";
        if (normalized === "cancelled" || normalized === "canceled") {
          return "Cancelled";
        }
        if (normalized === "expired") return "Expired";
      }
      if (statusKind === "entitlement") {
        if (normalized === "active") return "Active";
        if (normalized === "pending") return "Pending";
        if (normalized === "expired") return "Expired";
        if (normalized === "revoked" || normalized === "cancelled") {
          return "Revoked";
        }
      }
    }
    return String(value);
  }

  return JSON.stringify(value);
}

function DataTable({
  title,
  rows,
  statusKind,
}: {
  title: string;
  rows: Record<string, unknown>[];
  statusKind?: StatusKind;
}) {
  const columns = Array.from(
    new Set(rows.flatMap((row) => Object.keys(row))),
  );

  return (
    <section className="mt-8 rounded-2xl border border-white/10 bg-slate-900/70 p-5 sm:p-6">
      <h2 className="text-xl font-bold text-white">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-slate-400">No records found.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs uppercase tracking-wide text-slate-400">
                {columns.map((column) => (
                  <th key={column} className="px-3 py-3 font-semibold">
                    {column.replaceAll("_", " ")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr
                  key={displayValue(row.id) === "—" ? index : displayValue(row.id)}
                  className="border-b border-white/[0.06] text-slate-200 last:border-0"
                >
                  {columns.map((column) => (
                    <td key={column} className="max-w-xs break-all px-3 py-3">
                      {displayValue(
                        row[column],
                        column === "status" ? statusKind : undefined,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function AdminVerificationClient() {
  const [data, setData] = useState<VerificationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadVerificationData() {
      try {
        const response = await fetch("/api/admin/verification", {
          cache: "no-store",
        });
        setStatus(response.status);

        if (!response.ok) {
          const result = await response.json();
          setError(
            typeof result.error === "string"
              ? result.error
              : "Unable to load admin verification data.",
          );
          return;
        }

        const result = await response.json();
        setData(result as VerificationData);
      } catch {
        setError("Unable to load admin verification data.");
      } finally {
        setLoading(false);
      }
    }

    loadVerificationData();
  }, []);

  return (
    <main className="min-h-screen bg-[#020617] px-4 py-10 text-white sm:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-300">
              Admin
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-tight">
              Payment & Entitlement Verification
            </h1>
          </div>
          <Link
            href="/admin"
            className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-white/[0.06]"
          >
            Back to Overview
          </Link>
        </header>

        <p className="mt-4 max-w-3xl text-sm leading-6 text-slate-400">
          Read-only review of recorded payment, subscription, and entitlement
          states and their links. Payment status reflects the stored order state;
          this page does not perform provider-side verification or grant access.
        </p>

        {loading ? (
          <p className="mt-10 text-sm text-slate-400">Checking admin access…</p>
        ) : error ? (
          <div
            role="alert"
            className="mt-8 rounded-2xl border border-red-400/20 bg-red-500/10 p-5"
          >
            <h2 className="font-bold text-red-200">
              {status === 401
                ? "Sign in required"
                : status === 403
                  ? "Admin access required"
                  : "Unable to load verification data"}
            </h2>
            <p className="mt-2 text-sm text-red-100/80">{error}</p>
            {status === 401 && (
              <Link
                href="/admin/login"
                className="mt-4 inline-flex rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/15"
              >
                Sign in
              </Link>
            )}
          </div>
        ) : data ? (
          <>
            <DataTable
              title="Payment Orders"
              rows={data.paymentOrders}
              statusKind="payment"
            />
            <DataTable
              title="Subscriptions"
              rows={data.subscriptions}
              statusKind="subscription"
            />
            <DataTable
              title="User Entitlements"
              rows={data.entitlements}
              statusKind="entitlement"
            />
            <DataTable
              title="Payment → Subscription → Entitlement Consistency"
              rows={data.verification}
            />
          </>
        ) : null}
      </div>
    </main>
  );
}
