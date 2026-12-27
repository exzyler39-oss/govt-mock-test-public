import Link from "@/components/MotionLink";
import {
  buildCheckoutHref,
  formatCurrencyMajorAmount,
  type UpgradeQuoteSummary,
} from "@/lib/payments/checkout-helpers";

type UpgradeToPremiumCardProps = {
  upgradeOption: UpgradeQuoteSummary | null | undefined;
  variant?: "dashboard" | "subscription";
};

export default function UpgradeToPremiumCard({
  upgradeOption,
  variant = "subscription",
}: UpgradeToPremiumCardProps) {
  if (!upgradeOption) {
    return null;
  }

  const alreadyPaidAmount =
    upgradeOption.verifiedPaidAmount ?? upgradeOption.unusedValueCredit;
  const targetPlanCode = upgradeOption.targetPlanCode?.trim() || "pro";
  const checkoutHref = buildCheckoutHref(targetPlanCode);

  if (variant === "dashboard") {
    return (
      <section
        aria-labelledby="dashboard-upgrade-premium-heading"
        className="mt-6 overflow-hidden rounded-[28px] border border-cyan-200/80 bg-gradient-to-br from-cyan-50 via-white to-sky-50 p-6 shadow-[0_14px_45px_rgba(8,145,178,0.08)] dark:border-cyan-300/25 dark:from-cyan-400/[0.09] dark:via-[#0c1220] dark:to-sky-400/[0.07] dark:shadow-[0_20px_60px_rgba(8,145,178,0.12)] sm:p-8"
      >
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-300/70 bg-cyan-100/80 px-3 py-1 text-xs font-bold uppercase tracking-[0.12em] text-cyan-800 dark:border-cyan-300/25 dark:bg-cyan-300/[0.1] dark:text-cyan-200">
              <span aria-hidden="true">✦</span>
              Verified Upgrade Credit Available
            </div>

            <h2
              id="dashboard-upgrade-premium-heading"
              className="mt-3 text-2xl font-black tracking-tight text-slate-950 dark:text-white sm:text-[28px]"
            >
              Upgrade to Premium
            </h2>

            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-slate-600 dark:text-slate-300">
              Move from {upgradeOption.currentPlanName} to{" "}
              {upgradeOption.targetPlanName} with 100% of your verified purchase
              amount deducted automatically on the server.
            </p>

            <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white/85 px-4 py-3 dark:border-white/[0.08] dark:bg-slate-950/45">
                <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
                  Current Plan
                </dt>
                <dd className="mt-1 text-sm font-bold text-slate-950 dark:text-white">
                  {upgradeOption.currentPlanName} (
                  {formatCurrencyMajorAmount(
                    upgradeOption.currentPlanPrice,
                    upgradeOption.currency,
                  )}
                  )
                </dd>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white/85 px-4 py-3 dark:border-white/[0.08] dark:bg-slate-950/45">
                <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
                  Premium Plan
                </dt>
                <dd className="mt-1 text-sm font-bold text-slate-950 dark:text-white">
                  {upgradeOption.targetPlanName} ·{" "}
                  {formatCurrencyMajorAmount(
                    upgradeOption.targetPrice,
                    upgradeOption.currency,
                  )}
                </dd>
              </div>

              <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/75 px-4 py-3 dark:border-emerald-300/20 dark:bg-emerald-400/[0.07]">
                <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-emerald-700 dark:text-emerald-200">
                  Already Paid Discount
                </dt>
                <dd className="mt-1 text-sm font-extrabold text-emerald-700 dark:text-emerald-200">
                  −
                  {formatCurrencyMajorAmount(
                    alreadyPaidAmount,
                    upgradeOption.currency,
                  )}
                </dd>
              </div>

              <div className="rounded-2xl border border-cyan-300/70 bg-cyan-50/90 px-4 py-3 dark:border-cyan-300/30 dark:bg-cyan-300/[0.1]">
                <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-cyan-800 dark:text-cyan-200">
                  Final Amount to Pay
                </dt>
                <dd className="mt-1 text-lg font-black text-cyan-950 dark:text-cyan-100">
                  {formatCurrencyMajorAmount(
                    upgradeOption.amountDue,
                    upgradeOption.currency,
                  )}
                </dd>
              </div>
            </dl>
          </div>

          <div className="flex shrink-0 flex-col items-stretch gap-2 lg:min-w-48">
            <Link
              href={checkoutHref}
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-gradient-to-r from-cyan-500 to-sky-600 px-6 py-3 text-sm font-extrabold text-white shadow-lg shadow-cyan-700/20 transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 dark:from-cyan-300 dark:to-sky-400 dark:text-slate-950 dark:shadow-cyan-950/30"
            >
              Upgrade Now
            </Link>
            <span className="text-center text-[11px] font-medium text-slate-500 dark:text-slate-400">
              All exams &amp; referral coupons unlocked
            </span>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="subscription-upgrade-premium-heading"
      className="mt-6 overflow-hidden rounded-3xl border border-cyan-200/30 bg-gradient-to-br from-cyan-300/[0.12] via-[#0b1526]/90 to-sky-400/[0.08] p-5 shadow-[0_22px_65px_rgba(8,145,178,0.14)] sm:p-7"
    >
      <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-2 rounded-full border border-cyan-200/25 bg-cyan-300/[0.12] px-3 py-1 text-xs font-bold uppercase tracking-[0.12em] text-cyan-100">
              <span aria-hidden="true">✦</span>
              Upgrade Offer
            </span>
            <span className="rounded-full border border-emerald-200/25 bg-emerald-400/10 px-3 py-1 text-xs font-semibold text-emerald-100">
              Full verified payment credited
            </span>
          </div>

          <h3
            id="subscription-upgrade-premium-heading"
            className="mt-3 text-2xl font-black tracking-tight text-white sm:text-[28px]"
          >
            Upgrade to Premium
          </h3>

          <p className="mt-1.5 max-w-2xl text-sm leading-6 text-slate-300">
            Upgrade directly from {upgradeOption.currentPlanName} to{" "}
            {upgradeOption.targetPlanName} and pay only the verified price
            difference. Your existing subscription remains active if payment is
            not completed.
          </p>

          <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-white/[0.08] bg-slate-950/45 px-4 py-3">
              <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-400">
                Current Plan
              </dt>
              <dd className="mt-1 text-sm font-bold text-white">
                {upgradeOption.currentPlanName} (
                {formatCurrencyMajorAmount(
                  upgradeOption.currentPlanPrice,
                  upgradeOption.currency,
                )}
                )
              </dd>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-slate-950/45 px-4 py-3">
              <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-400">
                Premium Plan
              </dt>
              <dd className="mt-1 text-sm font-bold text-white">
                {upgradeOption.targetPlanName}:{" "}
                {formatCurrencyMajorAmount(
                  upgradeOption.targetPrice,
                  upgradeOption.currency,
                )}
              </dd>
            </div>

            <div className="rounded-2xl border border-emerald-300/20 bg-emerald-400/[0.07] px-4 py-3">
              <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-emerald-200">
                Upgrade Discount / Already Paid Amount
              </dt>
              <dd className="mt-1 text-sm font-extrabold text-emerald-200">
                −
                {formatCurrencyMajorAmount(
                  alreadyPaidAmount,
                  upgradeOption.currency,
                )}
              </dd>
            </div>

            <div className="rounded-2xl border border-cyan-200/35 bg-cyan-300/[0.12] px-4 py-3">
              <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-cyan-100">
                Final Amount to Pay
              </dt>
              <dd className="mt-1 text-xl font-black text-cyan-100">
                {formatCurrencyMajorAmount(
                  upgradeOption.amountDue,
                  upgradeOption.currency,
                )}
              </dd>
            </div>
          </dl>
        </div>

        <div className="flex shrink-0 flex-col gap-2 lg:min-w-52">
          <Link
            href={checkoutHref}
            className="inline-flex min-h-12 items-center justify-center rounded-xl bg-gradient-to-r from-cyan-200 via-cyan-300 to-sky-400 px-6 py-3 text-sm font-extrabold text-slate-950 shadow-lg shadow-cyan-950/30 transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200"
          >
            Upgrade Now
          </Link>
          <span className="text-center text-xs text-slate-400">
            Unlock all exams &amp; referral coupons
          </span>
        </div>
      </div>
    </section>
  );
}
