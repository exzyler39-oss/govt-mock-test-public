"use client";

import Link from "@/components/MotionLink";
import { useCallback, useEffect, useRef, useState } from "react";
import { UiIcon } from "@/components/icons/UiIcons";
import {
  formatNetworkErrorMessage,
  isAbortError,
  NETWORK_RECONNECTED_EVENT,
  resilientFetch,
} from "@/lib/network-resilience";
import {
  dispatchMembershipUpdated,
  MEMBERSHIP_UPDATED_EVENT,
} from "@/components/PremiumStatusProvider";
import UpgradeToPremiumCard from "@/components/subscription/UpgradeToPremiumCard";
import { dispatchWalletUpdated } from "@/components/wallet/WalletNavbarControl";
import {
  buildCheckoutHref,
  formatCurrencyMajorAmount,
  getPaidPlanRank,
  getPlanCopyInEnglish,
  getPlanDurationLabel,
  isLegacyUpgradePlanCode,
  isPurchasablePlanCode,
  type SubscriptionPlanSummary,
  type UpgradeQuoteSummary,
} from "@/lib/payments/checkout-helpers";
import { normalizeCouponCode } from "@/lib/referrals/pricing";
import {
  isPremiumMembershipStatusResponse,
  type PremiumMembershipStatusResponse,
} from "@/lib/premium-status";
import {
  getCachedSubscriptionMembership,
  getCachedSubscriptionSnapshot,
  setCachedSubscriptionMembership,
  setCachedSubscriptionSnapshot,
} from "@/lib/header-route-cache";

type Subscription = {
  id: string;
  planCode: string | null;
  status: "pending" | "active" | "cancelled" | "expired" | "unknown";
  planName: string | null;
  startDate: string | null;
  endDate: string | null;
  price: number | null;
  currency: string | null;
  durationDays: number | null;
  features: string[];
  targetAudience: string | null;
};

type SubscriptionResponse = {
  authenticated: boolean;
  plans: SubscriptionPlanSummary[];
  subscription: Subscription | null;
  upgradeOption?: UpgradeQuoteSummary | null;
  error?: string;
};

const statusLabels: Record<Subscription["status"], string> = {
  pending: "Pending",
  active: "Active",
  cancelled: "Cancelled",
  expired: "Subscription expired",
  unknown: "Status unavailable",
};

function isCancelledSubscription(status: string | null) {
  return ["cancelled", "canceled"].includes(status?.toLowerCase() ?? "");
}

function formatDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
}

const SUBSCRIPTION_CARD_PRESENTATION: Record<
  "starter" | "pro" | "plus",
  {
    badge: string;
    headline: string;
    description: string;
    benefits: string[];
    playTogetherTag: {
      included: boolean;
      label: string;
    };
    closingLine?: string;
    referralSection?: {
      eyebrow: string;
      heading: string;
      benefits: string[];
      disclaimer: string;
    };
  }
> = {
  starter: {
    badge: "FOCUSED PREPARATION",
    headline: "Your First Step Towards Exam Success.",
    description:
      "Everything you need to prepare seriously for one target exam with mock tests and clear performance tracking.",
    benefits: [
      "1 target exam",
      "1 Mock Test Series",
      "General Mock Tests",
      "Previous Year Questions",
      "Most Expected Questions",
      "Performance Analysis",
      "Full Dashboard Access",
      "1 Device Login",
    ],
    playTogetherTag: {
      included: false,
      label: "Play Together: Not Included (Plus & Pro)",
    },
    closingLine: "Stay focused. Practice consistently. Prepare smarter.",
  },
  pro: {
    badge: "BEST VALUE",
    headline: "Your Complete Exam Preparation & Earning Opportunity.",
    description:
      "Unlock every available exam series, Play Together (2–3 students), and eligible referral earning opportunities.",
    benefits: [
      "All available exams",
      "All Mock Test Series",
      "Play Together (2–3 Students)",
      "4 Device Logins",
      "General Mock Tests",
      "Previous Year Questions",
      "Most Expected Questions",
      "Performance & Full Dashboard",
    ],
    playTogetherTag: {
      included: true,
      label: "Play Together Included — Create & Join Private Rooms (2–3 Students)",
    },
    referralSection: {
      eyebrow: "REFERRAL EARNING OPPORTUNITY",
      heading: "Share Pro & earn on verified buys",
      benefits: [
        "Create eligible referral coupons",
        "Share coupons with others",
        "Earn commission on qualifying verified purchases",
        "Track referral activity",
        "View wallet balance and transaction history",
      ],
      disclaimer:
        "Commissions apply to eligible verified purchases; earnings are not guaranteed.",
    },
  },
  plus: {
    badge: "TWO-EXAM PREPARATION",
    headline: "Prepare for Two Exam Targets with Confidence.",
    description:
      "Expanded mock test series and clear performance tracking to keep you sharp across two exam targets.",
    benefits: [
      "2 target exams",
      "2 Mock Test Series",
      "General Mock Tests",
      "Previous Year Questions",
      "Most Expected Questions",
      "Performance Analysis",
      "Full Dashboard Access",
      "2 Device Logins",
    ],
    playTogetherTag: {
      included: true,
      label: "Play Together Included (2–3 Students)",
    },
    closingLine: "Two exam targets. One focused preparation system.",
  },
};

const PLAY_TOGETHER_COMPARISON_ROWS = [
  {
    feature: "Play Together",
    starter: "Not Included",
    plus: "Included",
    pro: "Included",
  },
  {
    feature: "Create Private Room",
    starter: "Locked",
    plus: "Included",
    pro: "Included",
  },
  {
    feature: "Join Private Room",
    starter: "Locked",
    plus: "Included",
    pro: "Included",
  },
  {
    feature: "Play with 2–3 Students",
    starter: "Locked",
    plus: "Included",
    pro: "Included",
  },
  {
    feature: "Compare Results",
    starter: "Locked",
    plus: "Included",
    pro: "Included",
  },
] as const;

const DISPLAY_PLAN_ORDER: Record<string, number> = {
  starter: 0,
  pro: 1,
  plus: 2,
};

function getPlanPrice(plan: SubscriptionPlanSummary) {
  if (plan.code.toLowerCase() !== "free" && plan.price <= 0) {
    return "Pricing coming soon";
  }
  if (plan.price === 0) return "Free";
  return formatCurrencyMajorAmount(plan.price, plan.currency);
}

export default function SubscriptionPage() {
  const [data, setData] = useState<SubscriptionResponse | null>(() =>
    getCachedSubscriptionSnapshot<SubscriptionResponse>(),
  );
  const [loading, setLoading] = useState(
    () => getCachedSubscriptionSnapshot<SubscriptionResponse>() === null,
  );
  const [error, setError] = useState("");
  const [membership, setMembership] =
    useState<PremiumMembershipStatusResponse | null>(() =>
      getCachedSubscriptionMembership(),
    );
  const [membershipLoading, setMembershipLoading] = useState(false);
  const [membershipError, setMembershipError] = useState(false);
  const [managementExpanded, setManagementExpanded] = useState(false);
  const [showCancelConfirmation, setShowCancelConfirmation] = useState(false);
  const [cancellationProcessing, setCancellationProcessing] = useState(false);
  const [cancellationFeedback, setCancellationFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [sharedCoupon, setSharedCoupon] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const raw = new URLSearchParams(window.location.search).get("coupon");
    const normalized = raw ? normalizeCouponCode(raw) : "";
    if (!normalized) return;
    const timerId = window.setTimeout(() => {
      setSharedCoupon(normalized);
    }, 0);
    return () => {
      window.clearTimeout(timerId);
    };
  }, []);

  const subscriptionLoadRef = useRef<AbortController | null>(null);
  const membershipLoadRef = useRef<AbortController | null>(null);
  const hasHydratedSubscriptionRef = useRef(data !== null);
  const hasHydratedMembershipRef = useRef(membership !== null);

  const loadSubscriptionInfo = useCallback(async () => {
    subscriptionLoadRef.current?.abort();
    const controller = new AbortController();
    subscriptionLoadRef.current = controller;
    if (!hasHydratedSubscriptionRef.current) {
      setLoading(true);
    }
    setError("");
    try {
      const response = await resilientFetch("/api/subscription", {
        cache: "no-store",
        signal: controller.signal,
        timeoutMs: 15_000,
        retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2500 },
      });
      const result = (await response.json()) as SubscriptionResponse;

      if (!response.ok) {
        throw new Error(
          result.error ?? "Unable to load subscription information.",
        );
      }
      hasHydratedSubscriptionRef.current = true;
      setCachedSubscriptionSnapshot(result);
      setData(result);
    } catch (loadError) {
      if (controller.signal.aborted || isAbortError(loadError)) return;
      if (!hasHydratedSubscriptionRef.current) {
        setError(
          formatNetworkErrorMessage(
            loadError,
            "Unable to load subscription information.",
          ),
        );
      }
    } finally {
      if (subscriptionLoadRef.current === controller) {
        subscriptionLoadRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  const loadMembership = useCallback(async () => {
    membershipLoadRef.current?.abort();
    const controller = new AbortController();
    membershipLoadRef.current = controller;
    if (!hasHydratedMembershipRef.current) {
      setMembershipLoading(true);
    }
    setMembershipError(false);
    try {
      const response = await resilientFetch("/api/profile/membership", {
        cache: "no-store",
        signal: controller.signal,
        timeoutMs: 12_000,
        retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2000 },
      });
      const result: unknown = await response.json();
      if (!response.ok || !isPremiumMembershipStatusResponse(result)) {
        throw new Error("Premium status response could not be verified.");
      }
      hasHydratedMembershipRef.current = true;
      setCachedSubscriptionMembership(result);
      setMembership(result);
    } catch (membershipLoadError) {
      if (controller.signal.aborted || isAbortError(membershipLoadError)) return;
      console.error(
        "Unable to load subscription membership status.",
        membershipLoadError,
      );
      if (!hasHydratedMembershipRef.current) {
        setMembershipError(true);
        setMembership(null);
      }
    } finally {
      if (membershipLoadRef.current === controller) {
        membershipLoadRef.current = null;
        setMembershipLoading(false);
      }
    }
  }, []);

  const isAuthenticated = data?.authenticated;

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadSubscriptionInfo();
    }, 0);
    return () => {
      window.clearTimeout(timeoutId);
      subscriptionLoadRef.current?.abort();
    };
  }, [loadSubscriptionInfo]);

  useEffect(() => {
    if (isAuthenticated === undefined) return;
    const timeoutId = window.setTimeout(() => {
      if (isAuthenticated) {
        void loadMembership();
        return;
      }
      membershipLoadRef.current?.abort();
      membershipLoadRef.current = null;
      setMembership(null);
      setMembershipError(false);
      setMembershipLoading(false);
    }, 0);
    return () => {
      window.clearTimeout(timeoutId);
      membershipLoadRef.current?.abort();
    };
  }, [isAuthenticated, loadMembership]);

  useEffect(() => {
    function handleMembershipUpdated() {
      if (!isAuthenticated) return;
      void loadSubscriptionInfo();
      void loadMembership();
    }

    function handleReconnected() {
      if (!data) {
        void loadSubscriptionInfo();
      } else if (isAuthenticated && membershipError) {
        void loadMembership();
      }
    }

    window.addEventListener(MEMBERSHIP_UPDATED_EVENT, handleMembershipUpdated);
    window.addEventListener(NETWORK_RECONNECTED_EVENT, handleReconnected);
    return () => {
      window.removeEventListener(
        MEMBERSHIP_UPDATED_EVENT,
        handleMembershipUpdated,
      );
      window.removeEventListener(NETWORK_RECONNECTED_EVENT, handleReconnected);
    };
  }, [data, isAuthenticated, loadMembership, loadSubscriptionInfo, membershipError]);

  async function cancelSubscription() {
    const subscription = data?.subscription;
    if (!subscription) return;

    setCancellationProcessing(true);
    setCancellationFeedback(null);
    let cancellationCompleted = false;

    try {
      const response = await fetch("/api/subscription", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptionId: subscription.id }),
      });
      const result = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(result.error ?? "Unable to cancel subscription.");
      }
      cancellationCompleted = true;
      dispatchMembershipUpdated();
      dispatchWalletUpdated();
      setData((currentData) =>
        currentData?.subscription
          ? {
              ...currentData,
              subscription: {
                ...currentData.subscription,
                status: "cancelled",
              },
            }
          : currentData,
      );
      setShowCancelConfirmation(false);

      const refreshResponse = await fetch("/api/subscription", {
        cache: "no-store",
      });
      const refreshedData =
        (await refreshResponse.json()) as SubscriptionResponse;
      if (!refreshResponse.ok) {
        throw new Error(
          refreshedData.error ??
            "Subscription cancelled, but its status could not be refreshed.",
        );
      }

      setData(refreshedData);
      setShowCancelConfirmation(false);
      await loadMembership();
      setCancellationFeedback({
        type: "success",
        message:
          "Subscription cancellation was recorded. Check the Premium status above for current access.",
      });
    } catch (cancelError) {
      setCancellationFeedback({
        type: "error",
        message: cancellationCompleted
          ? "Subscription cancelled, but its status could not be refreshed. Reload the page to see the latest status."
          : cancelError instanceof Error
            ? cancelError.message
            : "Unable to cancel subscription.",
      });
    } finally {
      setCancellationProcessing(false);
    }
  }

  const plans = [...(data?.plans ?? [])].sort(
    (left, right) => left.displayOrder - right.displayOrder,
  );
  const paidPlans = plans
    .filter((plan) => isPurchasablePlanCode(plan.code))
    .sort((left, right) => {
      const leftRank =
        DISPLAY_PLAN_ORDER[left.code.trim().toLowerCase()] ?? 99;
      const rightRank =
        DISPLAY_PLAN_ORDER[right.code.trim().toLowerCase()] ?? 99;
      return leftRank - rightRank || left.displayOrder - right.displayOrder;
    });
  const activePlanCode =
    membership?.isPremium === true
      ? (membership.planCode ?? data?.subscription?.planCode ?? null)
      : null;
  const activePlanRank = getPaidPlanRank(activePlanCode);
  const isLegacyUpgradeEligible =
    membership?.isPremium === true && isLegacyUpgradePlanCode(activePlanCode);
  const membershipUnknown =
    data?.authenticated === true &&
    (membershipLoading || (!membership && !membershipError));
  const showPlanOptions = Boolean(data);
  const canCancelCurrentSubscription =
    membership?.isPremium === true &&
    !isCancelledSubscription(membership.subscriptionStatus) &&
    data?.subscription?.status === "active" &&
    data.subscription.planCode !== null &&
    data.subscription.planCode.toLowerCase() !== "free";

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#050914] text-white">
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-0 h-[34rem] overflow-hidden">
        <div className="absolute left-[8%] top-12 h-72 w-72 rounded-full bg-cyan-500/[0.11] blur-[110px]" />
        <div className="absolute right-[5%] top-24 h-80 w-80 rounded-full bg-violet-500/[0.10] blur-[120px]" />
      </div>
      <div className="relative mx-auto w-full max-w-[1380px] px-4 pb-12 pt-5 sm:px-6 lg:px-8 lg:pt-6">
        <section className="relative overflow-hidden rounded-2xl border border-white/[0.10] bg-gradient-to-br from-[#101b30]/95 via-[#0b1425]/95 to-[#101026]/95 p-5 shadow-[0_20px_60px_rgba(0,0,0,0.24)] sm:px-7 sm:py-6">
          <div className="pointer-events-none absolute -right-12 -top-16 h-56 w-56 rounded-full bg-cyan-400/[0.10] blur-[75px]" />
          <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-3xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-cyan-200/20 bg-cyan-300/[0.08] px-3 py-1 text-xs font-bold uppercase tracking-[0.12em] text-cyan-100">
                <span aria-hidden="true">✦</span>
                Premium Membership
              </span>
              <h1 className="mt-3 text-2xl font-black leading-tight tracking-tight sm:text-3xl lg:text-[2.15rem]">
                Premium plans built around your exam goals
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
                Compare plans transparently and continue to server-verified Razorpay checkout.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <a
                href={
                  membership?.isPremium || membershipUnknown
                    ? "#your-subscription"
                    : "#plans"
                }
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-gradient-to-r from-cyan-300 to-sky-400 px-5 py-2.5 text-sm font-extrabold text-slate-950 shadow-md shadow-cyan-950/20 transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200"
              >
                {membership?.isPremium
                  ? "Review Subscription"
                  : membershipUnknown
                    ? "Checking membership..."
                    : "Compare Plans"}
              </a>
              <Link
                href="/dashboard"
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60"
              >
                Back to Dashboard
              </Link>
            </div>
          </div>
        </section>

        {loading ? (
          <section
            aria-label="Loading Premium plans"
            aria-busy="true"
            className="mt-8 grid gap-5 md:grid-cols-2 xl:grid-cols-3"
          >
            {Array.from({ length: 3 }, (_, index) => (
              <div
                key={index}
                className="h-72 rounded-3xl border border-white/[0.07] bg-white/[0.035]"
              />
            ))}
          </section>
        ) : error ? (
          <section
            role="alert"
            className="mt-8 rounded-3xl border border-red-300/15 bg-red-500/[0.07] p-5 sm:p-6"
          >
            <p className="font-semibold text-red-100">
              Plans could not be loaded
            </p>
            <p className="mt-2 text-sm leading-6 text-red-100/75">{error}</p>
            <button
              type="button"
              onClick={() => void loadSubscriptionInfo()}
              className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl border border-red-200/20 bg-red-200/[0.07] px-4 py-2 text-sm font-semibold text-red-50 transition hover:bg-red-200/[0.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-200"
            >
              Retry
            </button>
          </section>
        ) : (
          <>
            {data?.authenticated && (
              <section
                id="your-subscription"
                aria-labelledby="subscription-status-heading"
                className="mt-8 scroll-mt-24"
              >
                {membershipLoading || (!membership && !membershipError) ? (
                  <div
                    aria-label="Loading your Premium membership"
                    aria-busy="true"
                    className="h-52 rounded-3xl border border-white/[0.08] bg-white/[0.035]"
                  />
                ) : membershipError ? (
                  <div
                    role="alert"
                    className="rounded-3xl border border-amber-200/15 bg-amber-300/[0.05] p-5 sm:p-7"
                  >
                    <p className="font-semibold text-amber-100">
                      Premium status could not be verified
                    </p>
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
                      We can’t confirm whether you currently have Premium
                      access. Checkout links are paused until your status can
                      be checked.
                    </p>
                    <button
                      type="button"
                      onClick={() => void loadMembership()}
                      className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl border border-amber-100/20 bg-amber-100/[0.06] px-4 py-2 text-sm font-semibold text-amber-50 transition hover:bg-amber-100/[0.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100"
                    >
                      Retry membership check
                    </button>
                  </div>
                ) : membership?.isPremium ? (
                  <div className="overflow-hidden rounded-3xl border border-emerald-200/20 bg-gradient-to-br from-emerald-300/[0.08] via-white/[0.035] to-cyan-300/[0.06] shadow-[0_20px_65px_rgba(16,185,129,0.07)]">
                    <div className="flex flex-col gap-6 p-5 sm:p-8 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200/20 bg-emerald-200/[0.09] px-3 py-1.5 text-xs font-bold uppercase tracking-[0.12em] text-emerald-100">
                            <span aria-hidden="true">✓</span>
                            Premium Active
                          </span>
                          {membership.subscriptionStatus && (
                            <span className="rounded-full border border-white/10 bg-slate-950/30 px-3 py-1.5 text-xs font-semibold capitalize text-slate-300">
                              {membership.subscriptionStatus}
                            </span>
                          )}
                        </div>
                        <h2
                          id="subscription-status-heading"
                          className="mt-4 text-2xl font-black tracking-tight sm:text-3xl"
                        >
                          Your Subscription
                        </h2>
                        <p className="mt-2 text-sm leading-6 text-slate-300">
                          {isCancelledSubscription(
                            membership.subscriptionStatus,
                          )
                            ? membership.expiresAt
                              ? `Cancelled · Premium access remains active until ${formatDate(membership.expiresAt)}.`
                              : "Cancelled · Premium access is still active."
                            : "Your Premium access is active and verified."}
                        </p>
                        <p className="mt-3 text-sm font-semibold text-emerald-100">
                          {isLegacyUpgradeEligible
                            ? `Current plan: ${membership.planName ?? "Legacy subscription"} (legacy)`
                            : (membership.planName ?? "Premium plan")}
                          {membership.planPrice !== null &&
                            membership.currency &&
                            ` · ${formatCurrencyMajorAmount(membership.planPrice, membership.currency)}`}
                          {membership.durationDays !== null &&
                            ` · ${membership.durationDays} days`}
                        </p>
                      </div>
                      <div className="flex w-full flex-col gap-3 sm:flex-row lg:w-auto lg:flex-col">
                        <button
                          type="button"
                          aria-expanded={managementExpanded}
                          onClick={() =>
                            setManagementExpanded((expanded) => !expanded)
                          }
                          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-emerald-200 px-5 py-3 text-sm font-extrabold text-emerald-950 transition hover:bg-emerald-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-100"
                        >
                          {managementExpanded
                            ? "Close subscription management"
                            : "Manage subscription"}
                        </button>
                        <a
                          href="#premium-benefits"
                          className="inline-flex min-h-12 items-center justify-center rounded-xl border border-white/10 bg-slate-950/25 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60"
                        >
                          Review Premium access
                        </a>
                      </div>
                    </div>
                    <dl className="grid gap-px border-t border-white/[0.08] bg-white/[0.06] sm:grid-cols-2 lg:grid-cols-4">
                      <div className="bg-[#0a1422]/80 px-5 py-4 sm:px-8">
                        <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
                          Plan
                        </dt>
                        <dd className="mt-1 break-words text-sm font-bold text-white">
                          {membership.planName ?? "Plan details unavailable"}
                        </dd>
                      </div>
                      <div className="bg-[#0a1422]/80 px-5 py-4 sm:px-8">
                        <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
                          Started
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-white">
                          {formatDate(
                            membership.startsAt ??
                              data.subscription?.startDate ??
                              null,
                          ) ?? "Not provided"}
                        </dd>
                      </div>
                      <div className="bg-[#0a1422]/80 px-5 py-4 sm:px-8">
                        <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
                          Access until
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-white">
                          {formatDate(
                            membership.expiresAt ??
                              data.subscription?.endDate ??
                              null,
                          ) ?? "No expiry date provided"}
                        </dd>
                      </div>
                      <div className="bg-[#0a1422]/80 px-5 py-4 sm:px-8">
                        <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
                          Plan duration
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-white">
                          {membership.durationDays
                            ? `${membership.durationDays} days`
                            : "Not provided"}
                        </dd>
                      </div>
                    </dl>
                    {managementExpanded && (
                      <div
                        id="subscription-management-actions"
                        className="border-t border-white/[0.08] bg-slate-950/25 p-5 sm:px-8 sm:py-6"
                      >
                        {canCancelCurrentSubscription ? (
                          <>
                            <h3 className="text-sm font-bold text-slate-100">
                              Subscription actions
                            </h3>
                            {!showCancelConfirmation ? (
                              <button
                                type="button"
                                disabled={cancellationProcessing}
                                onClick={() => {
                                  setCancellationFeedback(null);
                                  setShowCancelConfirmation(true);
                                }}
                                className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-red-200/20 bg-red-300/[0.06] px-4 py-2 text-sm font-semibold text-red-100 transition hover:bg-red-300/[0.12] disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Cancel subscription
                              </button>
                            ) : (
                              <div className="mt-3 rounded-2xl border border-red-200/15 bg-red-400/[0.05] p-4">
                                <p className="text-sm leading-6 text-slate-200">
                                  Are you sure you want to cancel? Cancellation
                                  removes Premium access immediately.
                                </p>
                                <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                                  <button
                                    type="button"
                                    disabled={cancellationProcessing}
                                    onClick={() => void cancelSubscription()}
                                    className="inline-flex min-h-11 items-center justify-center rounded-xl bg-red-400/20 px-4 py-2 text-sm font-semibold text-red-50 transition hover:bg-red-400/30 disabled:cursor-not-allowed disabled:opacity-60"
                                  >
                                    {cancellationProcessing
                                      ? "Cancelling..."
                                      : "Confirm cancellation"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={cancellationProcessing}
                                    onClick={() =>
                                      setShowCancelConfirmation(false)
                                    }
                                    className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-60"
                                  >
                                    Keep subscription
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        ) : (
                          <p className="text-sm leading-6 text-slate-300">
                            No cancellation action is available for this
                            subscription state.
                          </p>
                        )}
                        <p className="mt-4 text-xs leading-5 text-slate-500">
                          Premium test access continues to be verified
                          separately by the server.
                        </p>
                      </div>
                    )}
                  </div>
                ) : data.subscription ? (
                  <section className="rounded-3xl border border-white/[0.09] bg-white/[0.035] p-5 sm:p-7">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-400">
                          Subscription history
                        </p>
                        <h2
                          id="subscription-status-heading"
                          className="mt-2 text-xl font-black"
                        >
                          Premium access is not active
                        </h2>
                      </div>
                      <span className="rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-slate-300">
                        Premium access inactive
                      </span>
                    </div>
                    <dl className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <dt className="text-xs font-semibold uppercase tracking-[0.1em] text-slate-500">
                          Plan
                        </dt>
                        <dd className="mt-1 break-words text-sm font-semibold text-white">
                          {data.subscription.planName ??
                            "Plan details unavailable"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-semibold uppercase tracking-[0.1em] text-slate-500">
                          Subscription status
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-white">
                          {statusLabels[data.subscription.status]}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-semibold uppercase tracking-[0.1em] text-slate-500">
                          Started
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-white">
                          {formatDate(data.subscription.startDate) ??
                            "Not provided"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-semibold uppercase tracking-[0.1em] text-slate-500">
                          Ended / access until
                        </dt>
                        <dd className="mt-1 text-sm font-semibold text-white">
                          {formatDate(data.subscription.endDate) ??
                            "Not provided"}
                        </dd>
                      </div>
                    </dl>
                  </section>
                ) : null}
                {cancellationFeedback && (
                  <p
                    role={
                      cancellationFeedback.type === "error" ? "alert" : "status"
                    }
                    className={`mt-4 rounded-2xl border px-4 py-3 text-sm ${
                      cancellationFeedback.type === "error"
                        ? "border-red-300/15 bg-red-400/[0.05] text-red-100"
                        : "border-emerald-200/15 bg-emerald-300/[0.05] text-emerald-100"
                    }`}
                  >
                    {cancellationFeedback.message}
                  </p>
                )}
                {membership?.isPremium && !membershipError && (
                  <UpgradeToPremiumCard
                    upgradeOption={data.upgradeOption}
                    variant="subscription"
                  />
                )}
              </section>
            )}

            {showPlanOptions && plans.length === 0 ? (
              <p className="mt-8 rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-sm text-slate-400">
                No active plans are available right now.
              </p>
            ) : showPlanOptions && plans.length > 0 ? (
              <section
                id="plans"
                aria-labelledby="available-plans-heading"
                className="scroll-mt-20"
              >
                <div className="mb-5 mt-7 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2
                      id="available-plans-heading"
                      className="text-xl font-black tracking-tight sm:text-2xl"
                    >
                      {membership?.isPremium
                        ? "Choose your next tier or renew"
                        : data?.authenticated
                          ? "Choose Your Plan"
                          : "Simple, Transparent Pricing"}
                    </h2>
                    <p className="mt-1 text-sm text-slate-400">
                      {membershipError
                        ? "Checkout links are paused until your current access is verified."
                        : membership?.isPremium
                          ? "Your current plan stays active while you upgrade or renew on checkout."
                          : "Pick the plan that matches your exam preparation scope."}
                    </p>
                  </div>
                  {!data?.authenticated && (
                    <Link
                      href="/login"
                      className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2 text-sm font-semibold text-slate-100 transition hover:bg-white/[0.1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200"
                    >
                      Sign in
                    </Link>
                  )}
                </div>

                {membershipUnknown && (
                  <p
                    role="status"
                    className="mb-4 rounded-2xl border border-white/[0.08] bg-white/[0.035] px-4 py-3 text-sm text-slate-300"
                  >
                    Checking your current Premium access before enabling
                    checkout...
                  </p>
                )}
                {membershipError && (
                  <p className="mb-4 rounded-2xl border border-amber-200/15 bg-amber-300/[0.05] px-4 py-3 text-sm text-amber-100">
                    Checkout is paused until your Premium status is verified.
                    Retry the membership check above.
                  </p>
                )}
                {membership?.isPremium && activePlanRank === 3 && (
                  <p
                    role="status"
                    className="mb-4 rounded-2xl border border-emerald-200/15 bg-emerald-300/[0.05] px-4 py-3 text-sm font-semibold text-emerald-100"
                  >
                    You&apos;re on the highest plan — you can renew anytime with eligible referral coupons.
                  </p>
                )}
                {isLegacyUpgradeEligible && (
                  <p
                    role="status"
                    className="mb-4 rounded-2xl border border-cyan-200/15 bg-cyan-300/[0.05] px-4 py-3 text-sm text-cyan-100"
                  >
                    <span className="font-semibold">
                      Current plan:{" "}
                      {membership.planName ?? "Legacy subscription"}
                    </span>
                    <span className="mt-1 block">
                      Upgrade available. Your existing subscription remains
                      unchanged while the server prepares the new plan quote on
                      the checkout page.
                    </span>
                  </p>
                )}
                {sharedCoupon && (
                  <p
                    role="status"
                    className="mb-4 rounded-2xl border border-cyan-200/20 bg-cyan-300/[0.06] px-4 py-3 text-sm text-cyan-100"
                  >
                    Referral code <span className="font-bold">{sharedCoupon}</span> selected — choose a plan below to validate and apply your discount on the checkout page.
                  </p>
                )}

                <div
                  aria-label="Starter, Pro, and Plus plans"
                  className="motion-stagger-grid mx-auto grid grid-cols-1 items-stretch gap-5 md:max-w-2xl lg:my-2 lg:max-w-none lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.28fr)_minmax(0,0.92fr)] lg:items-center lg:gap-5 xl:gap-6 lg:py-3"
                >
                  {paidPlans.map((plan) => {
                    const normalizedCode = plan.code.trim().toLowerCase() as
                      | "starter"
                      | "pro"
                      | "plus";
                    const presentation =
                      SUBSCRIPTION_CARD_PRESENTATION[normalizedCode];
                    const cardBenefits =
                      presentation?.benefits ??
                      plan.features.map(getPlanCopyInEnglish);
                    const hasConfiguredPrice =
                      Number.isFinite(plan.price) && plan.price > 0;
                    const rank = getPaidPlanRank(plan.code);
                    const isCurrentPlan =
                      activePlanCode?.toLowerCase() === normalizedCode;
                    const isHighestPlan = normalizedCode === "pro";
                    const isUpgrade =
                      membership?.isPremium === true &&
                      ((data?.upgradeOption != null &&
                        (data.upgradeOption.targetPlanCode?.toLowerCase() ?? "pro") ===
                          normalizedCode) ||
                        isLegacyUpgradeEligible);
                    const isHigherTierWithoutUpgradeDiscount =
                      membership?.isPremium === true &&
                      activePlanRank > 0 &&
                      rank > activePlanRank &&
                      !isUpgrade;
                    const isRenewal =
                      membership?.isPremium === true && isCurrentPlan;
                    const canCheckoutPlan =
                      !data?.authenticated ||
                      membership?.isPremium === false ||
                      isUpgrade ||
                      isHigherTierWithoutUpgradeDiscount ||
                      isRenewal;
                    const planPriceLabel = getPlanPrice(plan);

                    return (
                      <article
                        key={plan.code}
                        data-plan-card={normalizedCode}
                        className={`group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isHighestPlan
                            ? `p-4 sm:p-5 lg:z-10 lg:px-5 lg:py-6 lg:scale-[1.02] hover:-translate-y-1 hover:lg:scale-[1.03] ${
                                isCurrentPlan
                                  ? "border-emerald-300/65 bg-gradient-to-b from-emerald-400/[0.15] via-[#0c1d33]/95 to-[#08101f] shadow-[0_26px_70px_-12px_rgba(16,185,129,0.28)] ring-1 ring-emerald-300/30"
                                  : "border-cyan-300/70 bg-gradient-to-b from-cyan-400/[0.16] via-[#0d1c36]/95 to-[#080f1f] shadow-[0_28px_75px_-12px_rgba(34,211,238,0.28)] ring-1 ring-cyan-200/30 hover:border-cyan-200/90"
                              }`
                            : `p-4 sm:p-5 lg:p-5 hover:-translate-y-0.5 ${
                                isCurrentPlan
                                  ? "border-emerald-200/35 bg-gradient-to-b from-emerald-300/[0.09] to-slate-900/75 shadow-[0_14px_40px_rgba(0,0,0,0.22)]"
                                  : "border-white/[0.10] bg-gradient-to-b from-white/[0.05] to-white/[0.02] shadow-[0_14px_38px_rgba(0,0,0,0.22)] hover:border-white/20"
                              }`
                        }`}
                      >
                        {isHighestPlan && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cyan-300 via-sky-300 to-violet-400"
                          />
                        )}

                        <div className="relative flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isHighestPlan ? (
                              <>
                                <span className="inline-flex items-center gap-1 rounded-full border border-cyan-200/40 bg-gradient-to-r from-cyan-300/25 via-sky-300/20 to-violet-400/25 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-[0.09em] text-cyan-50">
                                  <UiIcon name="star" className="h-3 w-3 text-cyan-200" />
                                  RECOMMENDED
                                </span>
                                <span className="rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-cyan-100">
                                  {presentation.badge}
                                </span>
                              </>
                            ) : (
                              <span className="rounded-full border border-cyan-200/15 bg-cyan-200/[0.07] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.09em] text-cyan-100">
                                {presentation?.badge ?? "Premium"}
                              </span>
                            )}
                          </div>
                          {isCurrentPlan && (
                            <span className="rounded-full border border-emerald-300/30 bg-emerald-400/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-200">
                              Current plan
                            </span>
                          )}
                        </div>

                        <div className="relative mt-3 flex items-baseline justify-between gap-3">
                          <div className="flex items-baseline gap-2.5">
                            <h3
                              className={`break-words font-black tracking-tight text-white ${
                                isHighestPlan ? "text-2xl lg:text-[1.7rem]" : "text-xl lg:text-2xl"
                              }`}
                            >
                              {plan.name}
                            </h3>
                            <span className="text-xs font-medium text-slate-400">
                              {getPlanDurationLabel(plan.durationDays)}
                            </span>
                          </div>
                          <div className="flex items-baseline gap-1 shrink-0">
                            <span
                              className={`font-black tracking-tight text-white ${
                                isHighestPlan ? "text-3xl lg:text-[2.15rem]" : "text-2xl lg:text-3xl"
                              }`}
                            >
                              {planPriceLabel}
                            </span>
                          </div>
                        </div>

                        <p
                          className={`relative mt-1.5 text-sm font-bold leading-5 ${
                            isHighestPlan ? "text-cyan-100" : "text-white"
                          }`}
                        >
                          {presentation?.headline ??
                            (plan.targetAudience
                              ? getPlanCopyInEnglish(plan.targetAudience)
                              : "")}
                        </p>

                        {presentation?.description && (
                          <p
                            className={`relative mt-1.5 text-[13px] leading-[1.4] ${
                              isHighestPlan ? "text-slate-200" : "text-slate-300"
                            }`}
                          >
                            {presentation.description}
                          </p>
                        )}

                        {isHighestPlan ? (
                          <div className="relative mt-3 grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                            {/* Left Section: Complete Exam Preparation */}
                            <section
                              aria-label="Complete Exam Preparation"
                              className="flex flex-col rounded-xl border border-cyan-200/20 bg-slate-950/55 p-3"
                            >
                              <div className="flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.09em] text-cyan-200">
                                <svg
                                  aria-hidden="true"
                                  className="h-3.5 w-3.5 shrink-0"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2.2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                                </svg>
                                COMPLETE EXAM PREPARATION
                              </div>
                              <ul className="mt-2.5 space-y-1.5 text-[12px] leading-[1.35] text-slate-100">
                                {cardBenefits.map((benefit) => (
                                  <li key={benefit} className="flex items-start gap-2">
                                    <span
                                      aria-hidden="true"
                                      className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-cyan-300/15 text-cyan-200"
                                    >
                                      <svg className="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M2.5 6.2 5 8.7 9.5 3.5" />
                                      </svg>
                                    </span>
                                    <span>{benefit}</span>
                                  </li>
                                ))}
                              </ul>
                            </section>

                            {/* Right Section: Referral Earning Opportunity */}
                            {presentation?.referralSection && (
                              <section
                                aria-label="Referral Earning Opportunity"
                                className="flex flex-col rounded-xl border border-emerald-300/40 bg-gradient-to-br from-emerald-400/[0.15] via-teal-400/[0.08] to-slate-950/65 p-3 shadow-[inset_0_1px_0_rgba(110,231,183,0.16)]"
                              >
                                <div className="flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.09em] text-emerald-200">
                                  <svg
                                    aria-hidden="true"
                                    className="h-3.5 w-3.5 shrink-0"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2.2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  >
                                    <path d="M19 7V5.5A2.5 2.5 0 0 0 16.5 3h-11A2.5 2.5 0 0 0 3 5.5v13A2.5 2.5 0 0 0 5.5 21H19a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2H5.5A2.5 2.5 0 0 1 3 4.5" />
                                    <path d="M17 14h.01" />
                                  </svg>
                                  {presentation.referralSection.eyebrow}
                                </div>
                                <p className="mt-1 text-[11.5px] font-semibold leading-[1.35] text-emerald-100">
                                  {presentation.referralSection.heading}
                                </p>
                                <ul className="mt-2 flex-1 space-y-1.5 text-[12px] leading-[1.35] text-emerald-50">
                                  {presentation.referralSection.benefits.map((item) => (
                                    <li key={item} className="flex items-start gap-2">
                                      <span
                                        aria-hidden="true"
                                        className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-300/20 text-emerald-200"
                                      >
                                        <svg className="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                          <path d="M2.5 6.2 5 8.7 9.5 3.5" />
                                        </svg>
                                      </span>
                                      <span>{item}</span>
                                    </li>
                                  ))}
                                </ul>
                                <p className="mt-2 border-t border-emerald-200/15 pt-1.5 text-[10.5px] leading-[1.35] text-emerald-100/75">
                                  {presentation.referralSection.disclaimer}
                                </p>
                              </section>
                            )}
                          </div>
                        ) : (
                          <>
                            {cardBenefits.length > 0 && (
                              <ul className="relative mt-3 grid grid-cols-1 gap-2 border-t border-white/[0.08] pt-3 text-[12px] leading-[1.35] text-slate-100 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                                {cardBenefits.map((benefit) => (
                                  <li
                                    key={benefit}
                                    className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2.5 py-2"
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-cyan-300/15 text-cyan-200"
                                    >
                                      <svg className="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M2.5 6.2 5 8.7 9.5 3.5" />
                                      </svg>
                                    </span>
                                    <span>{benefit}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {presentation?.playTogetherTag && (
                              <p
                                className={`relative mt-2.5 flex items-center gap-2 rounded-lg border px-2.5 py-2 text-[11.5px] font-semibold leading-[1.3] ${
                                  presentation.playTogetherTag.included
                                    ? "border-cyan-300/30 bg-cyan-400/[0.08] text-cyan-100"
                                    : "border-white/[0.08] bg-slate-950/50 text-slate-400"
                                }`}
                              >
                                <span aria-hidden="true" className="shrink-0">
                                  <UiIcon
                                    name={presentation.playTogetherTag.included ? "check" : "lock"}
                                    className="h-3.5 w-3.5"
                                  />
                                </span>
                                <span>{presentation.playTogetherTag.label}</span>
                              </p>
                            )}
                            {presentation?.closingLine && (
                              <p className="relative mt-2.5 border-t border-white/[0.07] pt-2 text-xs font-semibold italic text-cyan-100/90">
                                {presentation.closingLine}
                              </p>
                            )}
                          </>
                        )}

                        {hasConfiguredPrice &&
                        canCheckoutPlan &&
                        !membershipUnknown &&
                        !membershipError ? (
                          <Link
                            href={buildCheckoutHref(
                              plan.code,
                              isUpgrade ? null : sharedCoupon,
                            )}
                            aria-label={
                              isUpgrade
                                ? `Continue to upgrade checkout for ${plan.name}`
                                : isRenewal
                                  ? `Continue to renewal checkout for ${plan.name}`
                                  : isHighestPlan
                                    ? `Get Complete ${plan.name} Access for ${planPriceLabel}`
                                    : `Continue to checkout for ${plan.name}`
                            }
                            className={`relative mt-4 inline-flex w-full items-center justify-center rounded-xl px-4 text-sm font-extrabold transition duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 ${
                              isHighestPlan
                                ? "min-h-12 py-3 text-[15px] bg-gradient-to-r from-cyan-200 via-cyan-300 to-sky-400 text-slate-950 shadow-[0_12px_30px_rgba(34,211,238,0.24)] hover:brightness-105"
                                : "min-h-11 py-2.5 bg-gradient-to-r from-cyan-300 to-sky-400 text-slate-950 hover:brightness-105"
                            }`}
                          >
                            {isUpgrade
                              ? `Upgrade to ${plan.name}`
                              : isRenewal
                                ? `Renew ${plan.name}`
                                : isHighestPlan
                                  ? `Get Complete ${plan.name} Access – ${planPriceLabel}`
                                  : `Choose ${plan.name}`}
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled
                            className="relative mt-4 inline-flex min-h-11 w-full cursor-not-allowed items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] px-4 py-2.5 text-sm font-extrabold text-slate-400"
                          >
                            {isCurrentPlan
                              ? "Current Plan"
                              : membershipUnknown
                                ? "Checking Premium status..."
                                : membershipError
                                  ? "Checkout paused"
                                  : membership?.isPremium
                                    ? "Unavailable for this subscription"
                                    : "Pricing coming soon"}
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            <section
              id="play-together-comparison"
              aria-label="Play Together plan comparison"
              className="mt-7 overflow-hidden rounded-2xl border border-white/[0.10] bg-gradient-to-b from-white/[0.04] to-white/[0.015] shadow-[0_16px_45px_rgba(0,0,0,0.2)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3.5 sm:px-6">
                <div>
                  <p className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-cyan-200">
                    PLAY TOGETHER ACCESS MATRIX
                  </p>
                  <h2 className="mt-0.5 text-base font-extrabold text-white sm:text-lg">
                    Take the Same Mock Test Together with 2–3 Students
                  </h2>
                </div>
                <span className="rounded-full border border-cyan-300/30 bg-cyan-400/10 px-3 py-1 text-[11px] font-bold text-cyan-100">
                  Included in Plus &amp; Pro
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-left text-xs sm:text-[13px]">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-slate-950/50 text-[11px] font-extrabold uppercase tracking-[0.09em] text-slate-300">
                      <th className="px-4 py-3 sm:px-6">Feature</th>
                      <th className="px-4 py-3 text-center">Starter</th>
                      <th className="px-4 py-3 text-center text-cyan-100">Plus</th>
                      <th className="px-4 py-3 text-center text-emerald-200">Pro</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {PLAY_TOGETHER_COMPARISON_ROWS.map((row) => (
                      <tr key={row.feature} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-semibold text-white sm:px-6">
                          {row.feature}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-semibold text-slate-400">
                            <UiIcon name="lock" className="h-3 w-3" />
                            {row.starter}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span className="inline-flex items-center gap-1 rounded-full border border-cyan-300/30 bg-cyan-400/10 px-2.5 py-0.5 text-[11px] font-bold text-cyan-100">
                            <span aria-hidden="true">✓</span>
                            {row.plus}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/35 bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-100">
                            <span aria-hidden="true">✓</span>
                            {row.pro}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section
              id="premium-benefits"
              aria-label="Subscription verification guarantees"
              className="mt-7 grid gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 text-xs text-slate-300 sm:grid-cols-3 sm:px-6"
            >
              <p className="flex items-center gap-2 font-medium">
                <span aria-hidden="true" className="text-cyan-200">✓</span>
                Server-authoritative pricing &amp; Razorpay verification
              </p>
              <p className="flex items-center gap-2 font-medium">
                <span aria-hidden="true" className="text-cyan-200">✓</span>
                Instant entitlement unlock after payment confirmation
              </p>
              <p className="flex items-center gap-2 font-medium">
                <span aria-hidden="true" className="text-cyan-200">✓</span>
                Eligible Pro referrals earn on verified purchases (not guaranteed)
              </p>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
