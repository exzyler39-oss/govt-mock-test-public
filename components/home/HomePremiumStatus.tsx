"use client";

import Link from "@/components/MotionLink";
import { usePremiumStatus } from "@/components/PremiumStatusProvider";

export default function HomePremiumStatus() {
  const { status, refresh } = usePremiumStatus();
  const active = status === "active";
  const inactive = status === "inactive";
  const unavailable = status === "unavailable";

  if (active) {
    return null;
  }

  return (
    <div
      className={`mb-5 inline-flex max-w-2xl items-start gap-3 rounded-2xl border px-4 py-3 text-sm ${
        active
          ? "border-emerald-300/20 bg-emerald-300/[0.06] text-emerald-100"
          : inactive
            ? "border-amber-300/15 bg-amber-300/[0.04] text-amber-100"
            : "border-white/10 bg-white/[0.03] text-slate-300"
      }`}
      role="status"
    >
      <span aria-hidden="true" className="font-bold">
        {active ? "✓" : inactive ? "☆" : "•"}
      </span>
      <span>
        <span className="block font-semibold">
          {active
            ? "Premium Active"
            : inactive
              ? "Unlock Premium"
              : status === "unavailable"
                ? "Premium status unavailable"
                : "Checking Premium status"}
        </span>
        <span className="mt-0.5 block text-xs opacity-75">
          {active
            ? "Your Premium access is active."
            : inactive
              ? "Premium tests require an active Premium membership."
              : status === "unavailable"
                ? "Premium access could not be verified right now."
                : "Verifying your Premium access."}
        </span>
      </span>
      {inactive && (
        <Link
          href="/subscription"
          className="ml-auto shrink-0 font-semibold text-amber-100 underline decoration-amber-100/30 underline-offset-4 hover:decoration-amber-100"
        >
          Get Premium
        </Link>
      )}
      {unavailable && (
        <button
          type="button"
          onClick={refresh}
          className="ml-auto shrink-0 font-semibold text-slate-200 underline decoration-slate-200/30 underline-offset-4 hover:decoration-slate-100"
        >
          Retry
        </button>
      )}
    </div>
  );
}
