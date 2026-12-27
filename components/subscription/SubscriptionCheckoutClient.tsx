"use client";

import Link from "@/components/MotionLink";
import { useRouter, useSearchParams } from "next/navigation";
import Script from "next/script";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dispatchMembershipUpdated } from "@/components/PremiumStatusProvider";
import { dispatchWalletUpdated } from "@/components/wallet/WalletNavbarControl";
import { dispatchNotificationsUpdated } from "@/lib/notifications-client";
import {
  type AppliedCheckoutCoupon,
  buildCheckoutHref,
  type CheckoutResultState,
  computeCheckoutPriceSummary,
  formatCurrencyMajorAmount,
  formatMinorUnitAmount,
  getDisplayedPlanBenefits,
  getPaidPlanRank,
  getPlanCopyInEnglish,
  getPlanDurationLabel,
  getPlanPeriodLabel,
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

type SubscriptionInfoResponse = {
  authenticated: boolean;
  plans: SubscriptionPlanSummary[];
  subscription: {
    id: string;
    planCode: string | null;
    status: string;
    planName: string | null;
    startDate: string | null;
    endDate: string | null;
  } | null;
  upgradeOption?: UpgradeQuoteSummary | null;
  error?: string;
};

type PurchaseOrderReferralSummary = {
  couponCode: string;
  originalAmountPaise: number;
  discountPaise: number;
  finalAmountPaise: number;
};

type PurchaseOrderApiResponse = {
  orderId?: string;
  amount?: number;
  currency?: string;
  keyId?: string;
  paymentOrderId?: string;
  subscriptionId?: string;
  planCode?: string;
  orderStatus?: string;
  upgradeSummary?: UpgradeQuoteSummary;
  referralSummary?: PurchaseOrderReferralSummary;
  error?: string;
};

type VerifyPaymentApiResponse = {
  verified?: boolean;
  status?: string;
  activated?: boolean;
  pendingActivation?: boolean;
  pending?: boolean;
  paymentStatus?: string;
  error?: string;
};

type ActiveCheckoutOrder = {
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
  planName: string;
  planCode: string;
  purchaseType: "purchase" | "upgrade";
  couponCode?: string | null;
  upgradeSummary?: UpgradeQuoteSummary;
  referralSummary?: PurchaseOrderReferralSummary;
};

type ValidateCouponApiResponse = {
  valid?: boolean;
  couponCode?: string;
  planCode?: string;
  originalAmountPaise?: number;
  discountPaise?: number;
  finalAmountPaise?: number;
  currency?: string;
  reason?: string;
  error?: string;
};

type RazorpayPaymentPayload = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type RazorpayCheckoutOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (payment: RazorpayPaymentPayload) => void;
  modal: {
    ondismiss: () => void;
  };
  theme: {
    color: string;
  };
};

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => {
      open: () => void;
      on: (event: "payment.failed", handler: () => void) => void;
    };
  }
}

const MAX_PENDING_STATUS_POLLS = 3;
const PENDING_POLL_INTERVAL_MS = 2500;

function formatExpiryDate(value: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export default function SubscriptionCheckoutClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedPlanParam = searchParams.get("plan")?.trim().toLowerCase() ?? "";
  const requestedCouponParam = normalizeCouponCode(
    searchParams.get("coupon") ?? "",
  );

  const [data, setData] = useState<SubscriptionInfoResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [membership, setMembership] =
    useState<PremiumMembershipStatusResponse | null>(null);
  const [membershipLoading, setMembershipLoading] = useState(false);
  const [membershipError, setMembershipError] = useState(false);

  const [couponInput, setCouponInput] = useState(requestedCouponParam);
  const [appliedCoupon, setAppliedCoupon] = useState<
    (AppliedCheckoutCoupon & { planCode: string }) | null
  >(null);
  const [couponValidating, setCouponValidating] = useState(false);
  const [couponErrorState, setCouponErrorState] = useState<{
    planCode: string;
    message: string;
  } | null>(null);

  const [checkoutScriptReady, setCheckoutScriptReady] = useState(false);
  const [checkoutScriptFailed, setCheckoutScriptFailed] = useState(false);
  const [checkoutOrder, setCheckoutOrder] =
    useState<ActiveCheckoutOrder | null>(null);
  const [resultState, setResultState] = useState<CheckoutResultState>("idle");
  const [resultMessage, setResultMessage] = useState("");
  const [verificationPayment, setVerificationPayment] =
    useState<RazorpayPaymentPayload | null>(null);
  const [statusChecking, setStatusChecking] = useState(false);
  const [pendingPollAttempts, setPendingPollAttempts] = useState(0);

  const checkoutRequestInProgress = useRef(false);
  const verificationRequestInProgress = useRef(false);
  const paymentSubmittedRef = useRef(false);
  const paymentFailedRef = useRef(false);
  const subscriptionLoadRef = useRef<AbortController | null>(null);
  const membershipLoadRef = useRef<AbortController | null>(null);
  const couponValidationRef = useRef<AbortController | null>(null);
  const autoValidatedKeyRef = useRef<string | null>(null);

  const loadSubscriptionInfo = useCallback(async () => {
    subscriptionLoadRef.current?.abort();
    const controller = new AbortController();
    subscriptionLoadRef.current = controller;
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/subscription", {
        cache: "no-store",
        signal: controller.signal,
      });
      const result = (await response.json()) as SubscriptionInfoResponse;
      if (!response.ok) {
        throw new Error(
          result.error ?? "Unable to load subscription checkout details.",
        );
      }
      setData(result);
    } catch (err) {
      if (controller.signal.aborted) return;
      setLoadError(
        err instanceof Error
          ? err.message
          : "Unable to load subscription checkout details.",
      );
    } finally {
      if (subscriptionLoadRef.current === controller) {
        subscriptionLoadRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  const fetchMembershipSnapshot = useCallback(async () => {
    membershipLoadRef.current?.abort();
    const controller = new AbortController();
    membershipLoadRef.current = controller;
    setMembershipLoading(true);
    setMembershipError(false);
    try {
      const response = await fetch("/api/profile/membership", {
        cache: "no-store",
        signal: controller.signal,
      });
      const result: unknown = await response.json();
      if (!response.ok || !isPremiumMembershipStatusResponse(result)) {
        throw new Error("Premium status could not be verified.");
      }
      setMembership(result);
      return result;
    } catch {
      if (!controller.signal.aborted) {
        setMembershipError(true);
        setMembership(null);
      }
      return null;
    } finally {
      if (membershipLoadRef.current === controller) {
        membershipLoadRef.current = null;
        setMembershipLoading(false);
      }
    }
  }, []);

  const isAuthenticated = data?.authenticated;

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadSubscriptionInfo();
    }, 0);
    return () => {
      window.clearTimeout(id);
      subscriptionLoadRef.current?.abort();
    };
  }, [loadSubscriptionInfo]);

  useEffect(() => {
    if (isAuthenticated === undefined) return;
    const id = window.setTimeout(() => {
      if (isAuthenticated) {
        void fetchMembershipSnapshot();
      } else {
        membershipLoadRef.current?.abort();
        membershipLoadRef.current = null;
        setMembership(null);
        setMembershipError(false);
        setMembershipLoading(false);
      }
    }, 0);
    return () => {
      window.clearTimeout(id);
      membershipLoadRef.current?.abort();
    };
  }, [isAuthenticated, fetchMembershipSnapshot]);

  const paidPlans = useMemo(
    () =>
      [...(data?.plans ?? [])]
        .filter((plan) => isPurchasablePlanCode(plan.code))
        .sort((left, right) => left.displayOrder - right.displayOrder),
    [data?.plans],
  );

  const selectedPlan = useMemo(
    () =>
      isPurchasablePlanCode(requestedPlanParam)
        ? (paidPlans.find(
            (plan) => plan.code.toLowerCase() === requestedPlanParam,
          ) ?? null)
        : null,
    [paidPlans, requestedPlanParam],
  );

  const activePlanCode =
    membership?.isPremium === true
      ? (membership.planCode ?? data?.subscription?.planCode ?? null)
      : null;
  const activePlanRank = getPaidPlanRank(activePlanCode);
  const selectedPlanRank = getPaidPlanRank(selectedPlan?.code);
  const isLegacyUpgradeEligible =
    membership?.isPremium === true && isLegacyUpgradePlanCode(activePlanCode);
  const matchingServerUpgradeQuote =
    selectedPlan !== null &&
    data?.upgradeOption != null &&
    (data.upgradeOption.targetPlanCode?.toLowerCase() ?? "pro") ===
      selectedPlan.code.toLowerCase()
      ? data.upgradeOption
      : null;
  const isUpgradePurchase =
    membership?.isPremium === true &&
    selectedPlan !== null &&
    (matchingServerUpgradeQuote !== null || isLegacyUpgradeEligible);
  const isHigherTierFullPurchase =
    membership?.isPremium === true &&
    selectedPlan !== null &&
    !isUpgradePurchase &&
    activePlanRank > 0 &&
    selectedPlanRank > activePlanRank;
  const isRenewalPurchase =
    membership?.isPremium === true &&
    selectedPlan !== null &&
    !isUpgradePurchase &&
    activePlanRank > 0 &&
    selectedPlanRank === activePlanRank;
  const isLowerTierWhileActive =
    membership?.isPremium === true &&
    selectedPlan !== null &&
    !isUpgradePurchase &&
    !isHigherTierFullPurchase &&
    !isRenewalPurchase;

  const effectiveAppliedCoupon =
    selectedPlan &&
    !isUpgradePurchase &&
    !isLowerTierWhileActive &&
    appliedCoupon?.planCode === selectedPlan.code.toLowerCase()
      ? appliedCoupon
      : null;

  const couponError =
    selectedPlan &&
    couponErrorState?.planCode === selectedPlan.code.toLowerCase()
      ? couponErrorState.message
      : "";

  const activeOrderForSelectedPlan =
    selectedPlan &&
    checkoutOrder?.planCode === selectedPlan.code.toLowerCase() &&
    checkoutOrder.purchaseType === (isUpgradePurchase ? "upgrade" : "purchase") &&
    (checkoutOrder.couponCode ?? null) ===
      (isUpgradePurchase ? null : (effectiveAppliedCoupon?.couponCode ?? null))
      ? checkoutOrder
      : null;

  const priceSummary = useMemo(() => {
    if (!selectedPlan) return null;
    return computeCheckoutPriceSummary({
      planPrice: selectedPlan.price,
      currency: selectedPlan.currency,
      appliedCoupon: effectiveAppliedCoupon,
      upgradeSummary:
        activeOrderForSelectedPlan?.upgradeSummary ??
        matchingServerUpgradeQuote ??
        null,
    });
  }, [
    selectedPlan,
    effectiveAppliedCoupon,
    activeOrderForSelectedPlan,
    matchingServerUpgradeQuote,
  ]);

  const validateAndApplyCoupon = useCallback(
    async (rawCode: string) => {
      if (!selectedPlan || !data?.authenticated || isUpgradePurchase) {
        return;
      }

      const planCode = selectedPlan.code.toLowerCase();
      const normalized = normalizeCouponCode(rawCode);
      if (!normalized) {
        setAppliedCoupon(null);
        setCouponErrorState({
          planCode,
          message: "Enter a referral coupon code before applying.",
        });
        return;
      }

      couponValidationRef.current?.abort();
      const controller = new AbortController();
      couponValidationRef.current = controller;
      setCouponValidating(true);
      setCouponErrorState(null);

      try {
        const response = await fetch("/api/referrals/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            planCode,
            couponCode: normalized,
          }),
        });
        const result = (await response.json().catch(() => null)) as
          | ValidateCouponApiResponse
          | null;

        if (controller.signal.aborted) return;

        if (
          response.ok &&
          result?.valid === true &&
          typeof result.couponCode === "string" &&
          typeof result.originalAmountPaise === "number" &&
          Number.isSafeInteger(result.originalAmountPaise) &&
          typeof result.discountPaise === "number" &&
          Number.isSafeInteger(result.discountPaise) &&
          result.discountPaise >= 0 &&
          typeof result.finalAmountPaise === "number" &&
          Number.isSafeInteger(result.finalAmountPaise) &&
          result.finalAmountPaise > 0
        ) {
          setAppliedCoupon({
            planCode,
            couponCode: result.couponCode,
            originalAmountPaise: result.originalAmountPaise,
            discountPaise: result.discountPaise,
            finalAmountPaise: result.finalAmountPaise,
          });
          setCouponInput(result.couponCode);
          setCouponErrorState(null);
          if (checkoutOrder && checkoutOrder.couponCode !== result.couponCode) {
            setCheckoutOrder(null);
          }
          return;
        }

        setAppliedCoupon(null);
        setCouponErrorState({
          planCode,
          message:
            result?.reason ??
            result?.error ??
            "This referral coupon cannot be applied to your purchase.",
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        setAppliedCoupon(null);
        setCouponErrorState({
          planCode,
          message:
            err instanceof Error
              ? err.message
              : "Unable to validate this coupon right now. Please try again.",
        });
      } finally {
        if (couponValidationRef.current === controller) {
          couponValidationRef.current = null;
          setCouponValidating(false);
        }
      }
    },
    [selectedPlan, data?.authenticated, isUpgradePurchase, checkoutOrder],
  );

  function handleRemoveCoupon() {
    couponValidationRef.current?.abort();
    setAppliedCoupon(null);
    setCouponErrorState(null);
    setCouponInput("");
    if (checkoutOrder?.couponCode) {
      setCheckoutOrder(null);
    }
  }

  useEffect(() => {
    return () => {
      couponValidationRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (
      !requestedCouponParam ||
      !selectedPlan ||
      !data?.authenticated ||
      membershipLoading ||
      membershipError ||
      isUpgradePurchase ||
      isLowerTierWhileActive
    ) {
      return;
    }

    const autoKey = `${selectedPlan.code.toLowerCase()}:${requestedCouponParam}`;
    if (autoValidatedKeyRef.current === autoKey) {
      return;
    }
    autoValidatedKeyRef.current = autoKey;

    const timerId = window.setTimeout(() => {
      void validateAndApplyCoupon(requestedCouponParam);
    }, 0);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [
    requestedCouponParam,
    selectedPlan,
    data?.authenticated,
    membershipLoading,
    membershipError,
    isUpgradePurchase,
    isLowerTierWhileActive,
    validateAndApplyCoupon,
  ]);

  const broadcastVerifiedRefresh = useCallback(async () => {
    const [latestMembership, latestSubscriptionRes] = await Promise.all([
      fetchMembershipSnapshot(),
      fetch("/api/subscription", { cache: "no-store" })
        .then((res) =>
          res.ok ? (res.json() as Promise<SubscriptionInfoResponse>) : null,
        )
        .catch(() => null),
    ]);
    dispatchMembershipUpdated(latestMembership);
    dispatchWalletUpdated();
    dispatchNotificationsUpdated();
    if (latestSubscriptionRes) {
      setData(latestSubscriptionRes);
    }
    router.refresh();
    return latestMembership;
  }, [fetchMembershipSnapshot, router]);

  const verifyCheckoutPayment = useCallback(
    async (
      payment: RazorpayPaymentPayload,
      targetPlanCode: string,
      wasUpgrade: boolean,
    ) => {
      if (verificationRequestInProgress.current) return;
      verificationRequestInProgress.current = true;
      setResultState("verifying");
      setResultMessage(
        "Verifying your payment signature and confirming membership activation with the server...",
      );

      try {
        const response = await fetch("/api/subscription/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payment),
        });
        const result = (await response.json().catch(() => null)) as
          | VerifyPaymentApiResponse
          | null;

        if (response.ok && result?.verified === true && result.status === "paid") {
          const refreshedMembership = await broadcastVerifiedRefresh();
          const hasConfirmedTier =
            result.activated === true ||
            (refreshedMembership?.isPremium === true &&
              (!wasUpgrade ||
                refreshedMembership.planCode?.toLowerCase() ===
                  targetPlanCode.toLowerCase()));

          if (hasConfirmedTier) {
            setResultState("success");
            setResultMessage(
              "Your payment has been verified and your Premium membership is now active.",
            );
          } else {
            setPendingPollAttempts(0);
            setResultState("pending_activation");
            setResultMessage(
              "Your payment is verified. Membership activation is being finalized and will reflect automatically within a few seconds.",
            );
          }
          return;
        }

        if (response.status === 503 && result?.pendingActivation) {
          await broadcastVerifiedRefresh();
          setPendingPollAttempts(0);
          setResultState("pending_activation");
          setResultMessage(
            result.error ??
              "Payment verified, but membership activation is still processing.",
          );
          return;
        }

        if (response.status === 409 && result?.pending) {
          setPendingPollAttempts(0);
          setResultState("pending_activation");
          setResultMessage(
            result.error ??
              "Payment is authorized and awaiting capture confirmation. Check status again shortly.",
          );
          return;
        }

        if (response.status >= 500 || response.status === 502) {
          setResultState("verification_error");
          setResultMessage(
            result?.error ??
              "The server could not complete verification right now. Your payment can safely be re-verified below.",
          );
          return;
        }

        setResultState("verification_error");
        setResultMessage(
          result?.error ??
            "Payment verification failed. Premium access remains inactive until verification succeeds.",
        );
      } catch {
        setResultState("verification_error");
        setResultMessage(
          "Network error during verification. No access has been changed—you can safely retry verification.",
        );
      } finally {
        verificationRequestInProgress.current = false;
      }
    },
    [broadcastVerifiedRefresh],
  );

  // Bounded status check while waiting for delayed webhook / activation sync.
  useEffect(() => {
    if (
      resultState !== "pending_activation" ||
      pendingPollAttempts >= MAX_PENDING_STATUS_POLLS ||
      !selectedPlan
    ) {
      return;
    }

    const timerId = window.setTimeout(async () => {
      setPendingPollAttempts((count) => count + 1);
      if (verificationPayment) {
        await verifyCheckoutPayment(
          verificationPayment,
          selectedPlan.code,
          isUpgradePurchase,
        );
        return;
      }
      const refreshed = await fetchMembershipSnapshot();
      if (
        refreshed?.isPremium === true &&
        (!isUpgradePurchase ||
          refreshed.planCode?.toLowerCase() === selectedPlan.code.toLowerCase())
      ) {
        dispatchMembershipUpdated(refreshed);
        dispatchNotificationsUpdated();
        setResultState("success");
        setResultMessage(
          "Your payment confirmation completed and your Premium membership is now active.",
        );
        router.refresh();
      }
    }, PENDING_POLL_INTERVAL_MS);

    return () => window.clearTimeout(timerId);
  }, [
    resultState,
    pendingPollAttempts,
    selectedPlan,
    verificationPayment,
    isUpgradePurchase,
    verifyCheckoutPayment,
    fetchMembershipSnapshot,
    router,
  ]);

  function openRazorpayModal(order: ActiveCheckoutOrder) {
    if (!window.Razorpay) {
      throw new Error(
        "Secure Razorpay checkout script is unavailable. Refresh the page and try again.",
      );
    }

    paymentSubmittedRef.current = false;
    paymentFailedRef.current = false;
    setVerificationPayment(null);
    setResultState("razorpay_open");
    setResultMessage("Complete payment inside the secure Razorpay window.");

    const checkout = new window.Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: "Govt Mock Test",
      description: `${order.planName} subscription`,
      order_id: order.orderId,
      handler: (payment) => {
        paymentSubmittedRef.current = true;
        setVerificationPayment(payment);
        void verifyCheckoutPayment(
          payment,
          order.planCode,
          order.purchaseType === "upgrade",
        );
      },
      modal: {
        ondismiss: () => {
          if (!paymentSubmittedRef.current && !paymentFailedRef.current) {
            setResultState("cancelled");
            setResultMessage(
              "Razorpay checkout was closed before payment was submitted. No charge was applied and your membership has not changed.",
            );
          }
        },
      },
      theme: {
        color: "#06b6d4",
      },
    });

    checkout.on("payment.failed", () => {
      paymentFailedRef.current = true;
      setResultState("failed");
      setResultMessage(
        "Payment did not go through. Your membership remains unchanged and you can safely retry payment.",
      );
    });

    checkout.open();
  }

  async function handlePayNow() {
    if (
      !selectedPlan ||
      !data?.authenticated ||
      membershipLoading ||
      membershipError ||
      isLowerTierWhileActive ||
      couponValidating ||
      checkoutRequestInProgress.current ||
      !checkoutScriptReady ||
      !window.Razorpay ||
      resultState === "verifying" ||
      resultState === "success"
    ) {
      return;
    }

    const desiredPurchaseType: "purchase" | "upgrade" = isUpgradePurchase
      ? "upgrade"
      : "purchase";
    const appliedCouponCode =
      desiredPurchaseType === "purchase"
        ? (effectiveAppliedCoupon?.couponCode ?? null)
        : null;

    // Reuse existing pending order when dismissed cleanly without payment failure.
    if (
      resultState === "cancelled" &&
      checkoutOrder &&
      checkoutOrder.planCode === selectedPlan.code.toLowerCase() &&
      checkoutOrder.purchaseType === desiredPurchaseType &&
      (checkoutOrder.couponCode ?? null) === appliedCouponCode
    ) {
      try {
        openRazorpayModal(checkoutOrder);
      } catch (openErr) {
        setResultState("verification_error");
        setResultMessage(
          openErr instanceof Error
            ? openErr.message
            : "Unable to open Razorpay checkout.",
        );
      }
      return;
    }

    checkoutRequestInProgress.current = true;
    setResultState("creating_order");
    setResultMessage(
      appliedCouponCode
        ? `Validating ${appliedCouponCode} and preparing your discounted Razorpay order...`
        : "Validating selected plan price with the server and preparing your Razorpay order...",
    );

    try {
      const response = await fetch("/api/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planCode: selectedPlan.code,
          ...(desiredPurchaseType === "upgrade"
            ? { purchaseType: "upgrade" }
            : appliedCouponCode
              ? { couponCode: appliedCouponCode }
              : {}),
        }),
      });
      const result = (await response.json()) as PurchaseOrderApiResponse;

      if (!response.ok) {
        const message =
          typeof result.error === "string" && result.error.trim()
            ? result.error
            : `Checkout order could not be created (HTTP ${response.status}).`;

        if (
          appliedCouponCode &&
          (response.status === 400 || response.status === 409)
        ) {
          setAppliedCoupon(null);
          setCouponErrorState({
            planCode: selectedPlan.code.toLowerCase(),
            message,
          });
        }

        throw new Error(message);
      }

      if (
        typeof result.orderId !== "string" ||
        result.orderStatus !== "pending" ||
        typeof result.amount !== "number" ||
        !Number.isSafeInteger(result.amount) ||
        result.amount <= 0 ||
        typeof result.currency !== "string" ||
        !/^[A-Z]{3}$/.test(result.currency) ||
        typeof result.keyId !== "string" ||
        !result.keyId.startsWith("rzp_test_") ||
        typeof result.planCode !== "string" ||
        result.planCode.toLowerCase() !== selectedPlan.code.toLowerCase()
      ) {
        throw new Error(
          "The server returned incomplete checkout order details. Please try again.",
        );
      }

      const nextOrder: ActiveCheckoutOrder = {
        orderId: result.orderId,
        amount: result.amount,
        currency: result.currency,
        keyId: result.keyId,
        planName: selectedPlan.name,
        planCode: selectedPlan.code.toLowerCase(),
        purchaseType: desiredPurchaseType,
        couponCode: result.referralSummary?.couponCode ?? null,
        ...(desiredPurchaseType === "upgrade" && result.upgradeSummary
          ? { upgradeSummary: result.upgradeSummary }
          : {}),
        ...(result.referralSummary
          ? { referralSummary: result.referralSummary }
          : {}),
      };

      setCheckoutOrder(nextOrder);
      openRazorpayModal(nextOrder);
    } catch (err) {
      setResultState("verification_error");
      setResultMessage(
        err instanceof Error
          ? err.message
          : "Checkout order could not be created.",
      );
    } finally {
      checkoutRequestInProgress.current = false;
    }
  }

  async function handleManualStatusCheck() {
    if (!selectedPlan || statusChecking) return;
    setStatusChecking(true);
    try {
      if (verificationPayment) {
        await verifyCheckoutPayment(
          verificationPayment,
          selectedPlan.code,
          isUpgradePurchase,
        );
        return;
      }

      const refreshed = await broadcastVerifiedRefresh();
      if (
        refreshed?.isPremium === true &&
        (!isUpgradePurchase ||
          refreshed.planCode?.toLowerCase() === selectedPlan.code.toLowerCase())
      ) {
        setResultState("success");
        setResultMessage(
          "Server confirmation received and your Premium membership is active.",
        );
      } else {
        setResultState("pending_activation");
        setResultMessage(
          "Payment confirmation is still processing on the server. Try checking again in a few seconds.",
        );
      }
    } finally {
      setStatusChecking(false);
    }
  }

  const membershipUnknown =
    data?.authenticated === true &&
    (membershipLoading || (!membership && !membershipError));
  const displayedBenefits = selectedPlan
    ? getDisplayedPlanBenefits(selectedPlan)
    : [];
  const isPayButtonDisabled =
    !selectedPlan ||
    !priceSummary ||
    !data?.authenticated ||
    membershipUnknown ||
    membershipError ||
    isLowerTierWhileActive ||
    couponValidating ||
    !checkoutScriptReady ||
    checkoutScriptFailed ||
    resultState === "creating_order" ||
    resultState === "verifying" ||
    resultState === "success";

  const payButtonLabel =
    resultState === "creating_order"
      ? "Preparing Secure Order..."
      : resultState === "verifying"
        ? "Verifying Payment..."
        : resultState === "cancelled"
          ? "Reopen Razorpay Checkout"
          : resultState === "failed"
            ? "Retry Payment"
            : checkoutScriptFailed
              ? "Checkout Unavailable"
              : !checkoutScriptReady
                ? "Loading Secure Checkout..."
                : isUpgradePurchase
                  ? `Upgrade & Pay ${priceSummary ? formatMinorUnitAmount(priceSummary.finalMinorUnits, priceSummary.currency) : ""}`
                  : isRenewalPurchase
                    ? `Renew ${selectedPlan?.name ?? "Plan"} · ${priceSummary ? formatMinorUnitAmount(priceSummary.finalMinorUnits, priceSummary.currency) : ""}`
                    : `Pay Now · ${priceSummary ? formatMinorUnitAmount(priceSummary.finalMinorUnits, priceSummary.currency) : ""}`;

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#050914] text-white">
      <Script
        src="https://checkout.razorpay.com/v1/checkout.js"
        strategy="afterInteractive"
        onReady={() => {
          setCheckoutScriptReady(true);
          setCheckoutScriptFailed(false);
        }}
        onError={() => {
          setCheckoutScriptFailed(true);
          setCheckoutScriptReady(false);
        }}
      />

      <div className="pointer-events-none absolute inset-x-0 top-0 -z-0 h-[28rem] overflow-hidden">
        <div className="absolute left-[10%] top-12 h-64 w-64 rounded-full bg-cyan-500/[0.11] blur-[110px]" />
        <div className="absolute right-[8%] top-20 h-72 w-72 rounded-full bg-violet-500/[0.10] blur-[120px]" />
      </div>

      <div className="relative mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6 sm:pb-20 sm:pt-12">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/subscription"
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.08] sm:text-sm"
          >
            <span aria-hidden="true">←</span>
            Back to Plans
          </Link>
          <span className="rounded-full border border-cyan-200/20 bg-cyan-300/[0.08] px-3 py-1 text-xs font-bold uppercase tracking-[0.12em] text-cyan-100">
            Secure Server-Verified Checkout
          </span>
        </div>

        <header className="mb-8">
          <h1 className="text-2xl font-black tracking-tight sm:text-4xl">
            Complete your subscription checkout
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
            Review your selected plan, check the server-calculated price summary, and complete payment safely with Razorpay.
          </p>
        </header>

        {loading ? (
          <div
            aria-label="Loading checkout summary"
            aria-busy="true"
            className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]"
          >
            <div className="h-96 animate-pulse rounded-3xl border border-white/[0.08] bg-white/[0.035]" />
            <div className="h-96 animate-pulse rounded-3xl border border-white/[0.08] bg-white/[0.035]" />
          </div>
        ) : loadError ? (
          <section
            role="alert"
            className="rounded-3xl border border-red-300/20 bg-red-500/[0.08] p-6"
          >
            <p className="text-base font-bold text-red-100">
              Checkout details could not be loaded
            </p>
            <p className="mt-2 text-sm text-red-200">{loadError}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void loadSubscriptionInfo()}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-red-200/25 bg-red-200/[0.08] px-4 py-2 text-sm font-semibold text-red-50 transition hover:bg-red-200/[0.15]"
              >
                Retry
              </button>
              <Link
                href="/subscription"
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/15 bg-white/[0.05] px-4 py-2 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.1]"
              >
                Return to Plans
              </Link>
            </div>
          </section>
        ) : !selectedPlan || !priceSummary ? (
          <section className="rounded-3xl border border-white/[0.1] bg-white/[0.035] p-6 sm:p-8">
            <h2 className="text-xl font-black">Select a plan to continue</h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-400">
              {requestedPlanParam
                ? `The selected plan "${requestedPlanParam}" is unavailable for checkout.`
                : "Choose one of the active Premium plans below to review its checkout summary."}
            </p>
            {paidPlans.length > 0 && (
              <div className="mt-6 grid gap-4 sm:grid-cols-3">
                {paidPlans.map((plan) => (
                  <Link
                    key={plan.code}
                    href={buildCheckoutHref(
                      plan.code,
                      requestedCouponParam || null,
                    )}
                    className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition hover:border-cyan-200/40 hover:bg-cyan-300/[0.06]"
                  >
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.12em] text-cyan-200">
                        {plan.code}
                      </p>
                      <p className="mt-1 text-lg font-extrabold text-white">
                        {plan.name}
                      </p>
                    </div>
                    <p className="mt-3 text-base font-black text-cyan-100">
                      {formatCurrencyMajorAmount(plan.price, plan.currency)} →
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </section>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[1.15fr_0.85fr]">
            {/* LEFT COLUMN: PLAN SUMMARY + REFERRAL COUPON SECTION */}
            <div className="space-y-6">
              <section
                aria-labelledby="checkout-plan-heading"
                className="rounded-3xl border border-white/[0.1] bg-gradient-to-br from-white/[0.055] to-white/[0.025] p-6 sm:p-7"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-full border border-cyan-200/20 bg-cyan-300/[0.08] px-3 py-1 text-xs font-bold uppercase tracking-[0.12em] text-cyan-100">
                    {isUpgradePurchase
                      ? "Plan Upgrade"
                      : selectedPlan.code.toLowerCase() === "pro"
                        ? "Complete Access"
                        : "Selected Plan"}
                  </span>
                  <span className="text-xs font-semibold text-slate-400">
                    {selectedPlan.currency} · {getPlanDurationLabel(selectedPlan.durationDays)}
                  </span>
                </div>

                <h2
                  id="checkout-plan-heading"
                  className="mt-4 text-2xl font-black tracking-tight sm:text-3xl"
                >
                  {selectedPlan.name}
                </h2>
                <p className="mt-2 text-sm leading-6 text-slate-300">
                  {selectedPlan.targetAudience
                    ? getPlanCopyInEnglish(selectedPlan.targetAudience)
                    : `Full access to ${selectedPlan.name} test series and analytics ${getPlanPeriodLabel(selectedPlan.durationDays)}.`}
                </p>

                {isUpgradePurchase && membership?.planName && (
                  <div className="mt-4 rounded-2xl border border-cyan-200/20 bg-cyan-300/[0.06] px-4 py-3 text-xs leading-5 text-cyan-100 sm:text-sm">
                    Upgrading from <span className="font-bold">{membership.planName}</span>. Your current subscription stays active until payment verification succeeds, and your verified purchase amount is deducted automatically on the server.
                  </div>
                )}

                {displayedBenefits.length > 0 && (
                  <ul className="mt-6 grid gap-2.5 border-t border-white/[0.08] pt-5 text-sm text-slate-200 sm:grid-cols-2">
                    {displayedBenefits.map((benefit) => (
                      <li key={benefit} className="flex items-start gap-2.5">
                        <span aria-hidden="true" className="font-bold text-cyan-200">
                          ✓
                        </span>
                        <span>{benefit}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* REFERRAL COUPON SECTION */}
              <section
                aria-labelledby="checkout-coupon-heading"
                className="rounded-3xl border border-white/[0.1] bg-white/[0.03] p-6 sm:p-7"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3
                      id="checkout-coupon-heading"
                      className="text-base font-extrabold text-white"
                    >
                      Have a Referral Coupon?
                    </h3>
                    <p className="mt-1 text-xs leading-5 text-slate-400">
                      Apply any eligible referral code on new purchases, renewals, or repeat subscriptions for an instant server-verified discount.
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-[0.1em] ${
                      effectiveAppliedCoupon
                        ? "border-emerald-300/30 bg-emerald-400/15 text-emerald-100"
                        : isUpgradePurchase
                          ? "border-white/15 bg-white/[0.05] text-slate-300"
                          : "border-cyan-300/25 bg-cyan-300/[0.08] text-cyan-100"
                    }`}
                  >
                    {effectiveAppliedCoupon
                      ? "Applied"
                      : isUpgradePurchase
                        ? "Not on Upgrades"
                        : isRenewalPurchase
                          ? "Renewal Benefit"
                          : "Referral Benefit"}
                  </span>
                </div>

                {isUpgradePurchase ? (
                  <p className="mt-4 rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 text-xs leading-5 text-slate-300">
                    Referral coupons cannot be combined with discounted plan upgrades. You can apply eligible referral coupons on any new purchase or subscription renewal.
                  </p>
                ) : (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void validateAndApplyCoupon(couponInput);
                    }}
                    className="mt-4 space-y-3"
                  >
                    <div className="flex flex-col gap-2.5 sm:flex-row">
                      <label htmlFor="checkout-coupon-input" className="sr-only">
                        Referral coupon code
                      </label>
                      <input
                        id="checkout-coupon-input"
                        type="text"
                        value={couponInput}
                        onChange={(event) =>
                          setCouponInput(normalizeCouponCode(event.target.value))
                        }
                        disabled={
                          couponValidating ||
                          !data?.authenticated ||
                          isLowerTierWhileActive ||
                          resultState === "creating_order" ||
                          resultState === "verifying" ||
                          resultState === "success"
                        }
                        maxLength={24}
                        autoCapitalize="characters"
                        autoComplete="off"
                        placeholder="Enter referral code (e.g. ARJUN50)"
                        className="min-h-11 flex-1 rounded-xl border border-white/15 bg-slate-950/60 px-3.5 text-sm font-semibold tracking-wide text-white placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-500 focus:border-cyan-300/60 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                      />
                      <button
                        type="submit"
                        disabled={
                          couponValidating ||
                          !couponInput.trim() ||
                          !data?.authenticated ||
                          isLowerTierWhileActive ||
                          resultState === "creating_order" ||
                          resultState === "verifying" ||
                          resultState === "success"
                        }
                        aria-busy={couponValidating}
                        className="min-h-11 shrink-0 rounded-xl border border-cyan-300/35 bg-cyan-300/15 px-4 py-2.5 text-sm font-bold text-cyan-100 transition hover:bg-cyan-300/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-55"
                      >
                        {couponValidating ? "Validating..." : "Apply Coupon"}
                      </button>
                    </div>

                    {data && !data.authenticated && (
                      <p className="text-xs text-slate-400">
                        Sign in with your student account to validate and apply a referral coupon.
                      </p>
                    )}

                    {effectiveAppliedCoupon && (
                      <div
                        role="status"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-300/25 bg-emerald-400/[0.08] px-4 py-3 text-xs text-emerald-100"
                      >
                        <span>
                          Coupon{" "}
                          <span className="font-mono font-bold">
                            {effectiveAppliedCoupon.couponCode}
                          </span>{" "}
                          applied — saving{" "}
                          <span className="font-bold">
                            {formatMinorUnitAmount(
                              effectiveAppliedCoupon.discountPaise,
                              selectedPlan.currency,
                            )}
                          </span>
                          .
                        </span>
                        <button
                          type="button"
                          onClick={handleRemoveCoupon}
                          disabled={
                            resultState === "creating_order" ||
                            resultState === "verifying" ||
                            resultState === "success"
                          }
                          className="rounded-lg border border-emerald-200/30 bg-emerald-300/10 px-2.5 py-1 text-xs font-bold text-emerald-50 transition hover:bg-emerald-300/20 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    )}

                    {couponError && (
                      <p
                        role="alert"
                        className="rounded-2xl border border-red-300/25 bg-red-500/[0.08] px-4 py-3 text-xs leading-5 text-red-200"
                      >
                        {couponError}
                      </p>
                    )}
                  </form>
                )}
              </section>
            </div>

            {/* RIGHT COLUMN: PRICE SUMMARY + PAY NOW + PAYMENT RESULT STATES */}
            <aside className="space-y-6">
              <section
                aria-labelledby="checkout-price-summary-heading"
                className="rounded-3xl border border-cyan-200/25 bg-gradient-to-b from-cyan-300/[0.08] via-white/[0.03] to-white/[0.02] p-6 shadow-[0_24px_65px_rgba(8,145,178,0.12)] sm:p-7"
              >
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-cyan-200">
                  Order Summary
                </p>
                <h2
                  id="checkout-price-summary-heading"
                  className="mt-1 text-xl font-black"
                >
                  Price Breakdown
                </h2>

                <dl className="mt-5 space-y-3.5 border-y border-white/[0.08] py-4 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-slate-300">
                      Original Price ({selectedPlan.name})
                    </dt>
                    <dd className="font-semibold text-white">
                      {formatMinorUnitAmount(
                        priceSummary.originalMinorUnits,
                        priceSummary.currency,
                      )}
                    </dd>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-slate-400">
                      Referral Discount{" "}
                      {effectiveAppliedCoupon ? (
                        <span className="ml-1 rounded-md border border-emerald-300/25 bg-emerald-400/10 px-1.5 py-0.5 font-mono text-[11px] font-bold text-emerald-200">
                          {effectiveAppliedCoupon.couponCode}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">(None)</span>
                      )}
                    </dt>
                    <dd
                      className={`font-semibold ${
                        priceSummary.discountMinorUnits > 0
                          ? "text-emerald-200"
                          : "text-slate-300"
                      }`}
                    >
                      {priceSummary.discountMinorUnits > 0 ? "−" : ""}
                      {formatMinorUnitAmount(
                        priceSummary.discountMinorUnits,
                        priceSummary.currency,
                      )}
                    </dd>
                  </div>

                  {priceSummary.unusedCreditMinorUnits > 0 && (
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-slate-300">
                        Upgrade Discount (Already Paid)
                      </dt>
                      <dd className="font-semibold text-emerald-200">
                        −
                        {formatMinorUnitAmount(
                          priceSummary.unusedCreditMinorUnits,
                          priceSummary.currency,
                        )}
                      </dd>
                    </div>
                  )}

                  <div className="flex items-baseline justify-between gap-4 border-t border-white/[0.08] pt-3.5">
                    <dt className="text-base font-bold text-white">
                      Final Payable Amount
                    </dt>
                    <dd className="text-2xl font-black tracking-tight text-cyan-100">
                      {formatMinorUnitAmount(
                        priceSummary.finalMinorUnits,
                        priceSummary.currency,
                      )}
                    </dd>
                  </div>
                </dl>

                <p className="mt-3 text-xs leading-5 text-slate-400">
                  All amounts are verified and locked by the server before Razorpay opens.
                </p>

                {membershipUnknown && (
                  <p
                    role="status"
                    className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-xs font-medium text-slate-300"
                  >
                    Checking your current Premium status before enabling payment...
                  </p>
                )}

                {membershipError && (
                  <div
                    role="alert"
                    className="mt-4 rounded-xl border border-amber-300/25 bg-amber-300/[0.08] p-4"
                  >
                    <p className="text-xs font-bold text-amber-100">
                      Current membership status could not be checked
                    </p>
                    <button
                      type="button"
                      onClick={() => void fetchMembershipSnapshot()}
                      className="mt-2 inline-flex min-h-9 items-center justify-center rounded-lg border border-amber-200/25 bg-amber-200/[0.08] px-3 py-1.5 text-xs font-semibold text-amber-50 transition hover:bg-amber-200/[0.15]"
                    >
                      Retry membership check
                    </button>
                  </div>
                )}

                {data && !data.authenticated ? (
                  <div className="mt-5 space-y-3">
                    <Link
                      href="/login"
                      className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-gradient-to-r from-cyan-300 to-sky-400 px-5 py-3 text-sm font-extrabold text-slate-950 shadow-lg shadow-cyan-950/25 transition hover:brightness-105"
                    >
                      Sign in to pay{" "}
                      {formatMinorUnitAmount(
                        priceSummary.finalMinorUnits,
                        priceSummary.currency,
                      )}
                    </Link>
                    <p className="text-center text-xs text-slate-400">
                      Sign in with your student account so access activates immediately after verification.
                    </p>
                  </div>
                ) : isLowerTierWhileActive && resultState !== "success" ? (
                  <div className="mt-5 space-y-3">
                    <div
                      role="status"
                      className="rounded-xl border border-emerald-300/20 bg-emerald-400/[0.07] p-4 text-xs leading-5 text-emerald-100"
                    >
                      You already hold{" "}
                      <span className="font-bold">
                        {membership?.planName ?? "an active Premium plan"}
                      </span>
                      , which outranks this lower tier. You can renew your current plan or upgrade to a higher tier.
                    </div>
                    <Link
                      href="/subscription"
                      className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2.5 text-sm font-semibold text-slate-100 transition hover:bg-white/[0.1]"
                    >
                      Manage Current Subscription
                    </Link>
                  </div>
                ) : resultState !== "success" ? (
                  <button
                    type="button"
                    disabled={isPayButtonDisabled}
                    aria-busy={
                      resultState === "creating_order" ||
                      resultState === "verifying"
                    }
                    onClick={() => void handlePayNow()}
                    className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-gradient-to-r from-cyan-300 via-cyan-300 to-sky-400 px-5 py-3 text-sm font-extrabold text-slate-950 shadow-lg shadow-cyan-950/25 transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200 disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {payButtonLabel}
                  </button>
                ) : null}

                {checkoutScriptFailed && (
                  <p
                    role="alert"
                    className="mt-4 rounded-xl border border-red-400/25 bg-red-500/10 p-3.5 text-xs leading-5 text-red-200"
                  >
                    Razorpay checkout script failed to load. Please refresh this page and try again.
                  </p>
                )}
              </section>

              {/* DEDICATED PAYMENT RESULT / RETURN PANEL (TASKS 6 & 7) */}
              {resultState !== "idle" && (
                <section
                  aria-live="polite"
                  aria-labelledby="payment-result-heading"
                  className={`rounded-3xl border p-6 ${
                    resultState === "success"
                      ? "border-emerald-300/30 bg-emerald-500/[0.09]"
                      : resultState === "failed" ||
                          resultState === "verification_error"
                        ? "border-red-300/25 bg-red-500/[0.09]"
                        : resultState === "pending_activation" ||
                            resultState === "verifying" ||
                            resultState === "creating_order" ||
                            resultState === "razorpay_open"
                          ? "border-amber-300/25 bg-amber-500/[0.07]"
                          : "border-white/15 bg-white/[0.04]"
                  }`}
                >
                  <p
                    className={`text-xs font-bold uppercase tracking-[0.12em] ${
                      resultState === "success"
                        ? "text-emerald-200"
                        : resultState === "failed" ||
                            resultState === "verification_error"
                          ? "text-red-200"
                          : resultState === "cancelled"
                            ? "text-slate-300"
                            : "text-amber-100"
                    }`}
                  >
                    {resultState === "success"
                      ? "✓ Payment Verified"
                      : resultState === "pending_activation"
                        ? "Processing Activation"
                        : resultState === "verifying"
                          ? "Server Verification In Progress"
                          : resultState === "failed"
                            ? "Payment Failed"
                            : resultState === "verification_error"
                              ? "Verification Error"
                              : resultState === "cancelled"
                                ? "Payment Cancelled"
                                : resultState === "razorpay_open"
                                  ? "Razorpay Checkout Open"
                                  : "Creating Order"}
                  </p>

                  <h3
                    id="payment-result-heading"
                    className="mt-1.5 text-lg font-black text-white"
                  >
                    {resultState === "success"
                      ? "Payment successful & membership active"
                      : resultState === "pending_activation"
                        ? "Payment submitted — activation processing"
                        : resultState === "verifying"
                          ? "Confirming payment on the server..."
                          : resultState === "failed"
                            ? "Payment could not be completed"
                            : resultState === "verification_error"
                              ? "Unable to verify payment yet"
                              : resultState === "cancelled"
                                ? "Checkout cancelled"
                                : resultState === "razorpay_open"
                                  ? "Awaiting payment completion"
                                  : "Contacting payment gateway"}
                  </h3>

                  <p
                    role={
                      resultState === "failed" ||
                      resultState === "verification_error"
                        ? "alert"
                        : "status"
                    }
                    className="mt-2 text-sm leading-6 text-slate-200"
                  >
                    {resultMessage}
                  </p>

                  {resultState === "success" && (
                    <div className="mt-4 space-y-4">
                      <div className="rounded-2xl border border-emerald-200/20 bg-slate-950/35 p-4 text-xs leading-5 text-emerald-100">
                        <p className="font-bold">
                          Active Plan: {membership?.planName ?? selectedPlan.name}
                        </p>
                        {membership?.expiresAt && (
                          <p className="mt-1">
                            Valid until: {formatExpiryDate(membership.expiresAt)}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
                        <Link
                          href="/dashboard"
                          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-200 px-4 py-2.5 text-sm font-extrabold text-emerald-950 transition hover:bg-emerald-100"
                        >
                          Go to Dashboard
                        </Link>
                        <Link
                          href="/exams"
                          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/[0.12]"
                        >
                          Explore Mock Tests
                        </Link>
                      </div>
                    </div>
                  )}

                  {(resultState === "pending_activation" ||
                    resultState === "verification_error") && (
                    <div className="mt-4 flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        disabled={statusChecking}
                        aria-busy={statusChecking}
                        onClick={() => void handleManualStatusCheck()}
                        className="inline-flex min-h-10 items-center justify-center rounded-xl border border-amber-200/30 bg-amber-200/[0.12] px-4 py-2 text-xs font-bold text-amber-100 transition hover:bg-amber-200/[0.2] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {statusChecking
                          ? "Checking server..."
                          : verificationPayment
                            ? "Retry Verification"
                            : "Check Payment Status"}
                      </button>
                      {resultState === "verification_error" && (
                        <button
                          type="button"
                          onClick={() => void handlePayNow()}
                          disabled={isPayButtonDisabled}
                          className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.1]"
                        >
                          Retry Checkout
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}
            </aside>
          </div>
        )}
      </div>
    </main>
  );
}
