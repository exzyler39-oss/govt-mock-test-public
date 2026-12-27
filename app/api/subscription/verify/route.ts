import "server-only";

import { NextResponse } from "next/server";
import { getRazorpayTestConfig } from "@/lib/payments/razorpay";
import { emitPaymentStatusNotification } from "@/lib/notifications";
import { transitionPaymentOrderStatus } from "@/lib/payments/payment-order-state";
import { activateSubscriptionForPaidOrder } from "@/lib/payments/subscription-activation";
import {
  handleLateOrAnomalousOrderPayment,
  settlePaidOrderReferralSideEffects,
} from "@/lib/referrals/settlement-side-effects";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type PaymentOrderRow = {
  id: string;
  amount: number | string | null;
  currency: string | null;
  status: string;
  provider_payment_id: string | null;
  metadata: unknown;
};

type RazorpayOrderVerification = {
  id: string;
  amount: number | string;
  currency: string;
};

type RazorpayPaymentVerification = {
  id: string;
  order_id: string;
  status: string;
  captured: boolean;
  amount: number | string;
  currency: string;
  created_at: number;
};

const responseHeaders = { "Cache-Control": "private, no-store" };

async function revalidateMembershipRoutes() {
  try {
    const { revalidatePath } = await import("next/cache");
    revalidatePath("/");
    revalidatePath("/dashboard");
    revalidatePath("/subscription");
  } catch {
    // Ignore when called outside a Next.js request context (e.g. unit tests).
  }
}

function toMinorUnits(amount: number | string | null, currency: string) {
  const parsedAmount = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return null;

  try {
    const fractionDigits =
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2;
    const scaledAmount = parsedAmount * 10 ** fractionDigits;
    const minorUnits = Math.round(scaledAmount);

    if (
      !Number.isSafeInteger(minorUnits) ||
      Math.abs(scaledAmount - minorUnits) >
        Number.EPSILON * Math.max(1, Math.abs(scaledAmount)) * 4
    ) {
      return null;
    }

    return minorUnits;
  } catch {
    return null;
  }
}

function matchesMinorUnits(
  amount: number | string,
  expectedMinorUnits: number | null,
) {
  const numericAmount = typeof amount === "number" ? amount : Number(amount);
  return (
    expectedMinorUnits !== null &&
    Number.isSafeInteger(numericAmount) &&
    numericAmount === expectedMinorUnits
  );
}

function isValidIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[A-Za-z0-9_]+$/.test(value)
  );
}

function isAlreadyVerified(
  order: PaymentOrderRow,
  paymentId: string,
) {
  return (
    order.status.toLowerCase() === "paid" &&
    order.provider_payment_id === paymentId
  );
}

export async function POST(request: Request) {
  let userId: string;

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError && authError.name !== "AuthSessionMissingError") {
      console.error("Failed to authenticate payment verification request.");
      return NextResponse.json(
        { error: "Unable to authenticate request." },
        { status: 500, headers: responseHeaders },
      );
    }

    if (!user) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401, headers: responseHeaders },
      );
    }
    userId = user.id;
  } catch {
    console.error("Unexpected error authenticating payment verification request.");
    return NextResponse.json(
      { error: "Unable to authenticate request." },
      { status: 500, headers: responseHeaders },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid payment verification details." },
      { status: 400, headers: responseHeaders },
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).length !== 3
  ) {
    return NextResponse.json(
      { error: "Invalid payment verification details." },
      { status: 400, headers: responseHeaders },
    );
  }

  const verification = body as Record<string, unknown>;
  const orderId = verification.razorpay_order_id;
  const paymentId = verification.razorpay_payment_id;
  const signature = verification.razorpay_signature;
  if (
    Object.keys(verification).some(
      (key) =>
        key !== "razorpay_order_id" &&
        key !== "razorpay_payment_id" &&
        key !== "razorpay_signature",
    ) ||
    !isValidIdentifier(orderId) ||
    !isValidIdentifier(paymentId) ||
    typeof signature !== "string" ||
    !/^[\da-f]{64}$/i.test(signature)
  ) {
    return NextResponse.json(
      { error: "Invalid payment verification details." },
      { status: 400, headers: responseHeaders },
    );
  }

  let order: PaymentOrderRow | null;
  try {
    const { data, error } = await supabaseAdmin
      .from("payment_orders")
      .select("id, amount, currency, status, provider_payment_id, metadata")
      .eq("user_id", userId)
      .eq("provider", "razorpay")
      .eq("provider_order_id", orderId)
      .maybeSingle();

    if (error) {
      console.error("Failed to load the user's Razorpay payment order.");
      return NextResponse.json(
        { error: "Unable to verify payment." },
        { status: 500, headers: responseHeaders },
      );
    }

    order = data as PaymentOrderRow | null;
  } catch {
    console.error("Unexpected error loading the user's Razorpay payment order.");
    return NextResponse.json(
      { error: "Unable to verify payment." },
      { status: 500, headers: responseHeaders },
    );
  }

  if (!order) {
    return NextResponse.json(
      { error: "Payment order not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  if (
    typeof order.metadata === "object" &&
    order.metadata !== null &&
    !Array.isArray(order.metadata) &&
    "purpose" in order.metadata &&
    order.metadata.purpose === "tip"
  ) {
    return NextResponse.json(
      { error: "Tip payments must be verified through the tip checkout flow." },
      { status: 400, headers: responseHeaders },
    );
  }

  let razorpayConfig: ReturnType<typeof getRazorpayTestConfig>;
  try {
    razorpayConfig = getRazorpayTestConfig();
  } catch {
    console.error("Razorpay Test Mode configuration is unavailable.");
    return NextResponse.json(
      { error: "Payment verification is temporarily unavailable." },
      { status: 503, headers: responseHeaders },
    );
  }

  if (!razorpayConfig.verifyCheckoutSignature(orderId, paymentId, signature)) {
    return NextResponse.json(
      { error: "Payment verification failed." },
      { status: 400, headers: responseHeaders },
    );
  }

  let providerOrder: RazorpayOrderVerification;
  let providerPayment: RazorpayPaymentVerification;
  try {
    [providerOrder, providerPayment] = await Promise.all([
      razorpayConfig.client.orders.fetch(orderId),
      razorpayConfig.client.payments.fetch(paymentId),
    ]);
  } catch {
    console.error("Razorpay payment verification API request failed.");
    return NextResponse.json(
      { error: "Payment verification is temporarily unavailable." },
      { status: 502, headers: responseHeaders },
    );
  }

  const trustedCurrency = order.currency?.trim().toUpperCase();
  const trustedAmount = toMinorUnits(order.amount, trustedCurrency ?? "");
  if (
    providerOrder.id !== orderId ||
    !matchesMinorUnits(providerOrder.amount, trustedAmount) ||
    providerOrder.currency.toUpperCase() !== trustedCurrency ||
    providerPayment.id !== paymentId ||
    providerPayment.order_id !== orderId ||
    providerPayment.status !== "captured" ||
    providerPayment.captured !== true ||
    !matchesMinorUnits(providerPayment.amount, trustedAmount) ||
    providerPayment.currency.toUpperCase() !== trustedCurrency
  ) {
    if (
      providerPayment.id === paymentId &&
      providerPayment.order_id === orderId &&
      providerPayment.status.toLowerCase() === "failed"
    ) {
      await emitPaymentStatusNotification({
        userId,
        orderId: order.id,
        status: "failed",
        purpose: "subscription",
      });
    }
    if (
      providerOrder.id === orderId &&
      matchesMinorUnits(providerOrder.amount, trustedAmount) &&
      providerOrder.currency.toUpperCase() === trustedCurrency &&
      providerPayment.id === paymentId &&
      providerPayment.order_id === orderId &&
      providerPayment.status.toLowerCase() === "authorized" &&
      matchesMinorUnits(providerPayment.amount, trustedAmount) &&
      providerPayment.currency.toUpperCase() === trustedCurrency
    ) {
      return NextResponse.json(
        {
          error:
            "Payment is authorized and awaiting capture confirmation. Check status shortly.",
          paymentStatus: "authorized",
          pending: true,
        },
        { status: 409, headers: responseHeaders },
      );
    }
    return NextResponse.json(
      { error: "Payment could not be verified." },
      { status: 409, headers: responseHeaders },
    );
  }

  if (order.status.toLowerCase() === "paid") {
    if (isAlreadyVerified(order, paymentId)) {
      try {
        await activateSubscriptionForPaidOrder(order.id);
      } catch {
        console.error("Verified paid order could not complete account activation.");
        return NextResponse.json(
          {
            error: "Payment is verified, but access activation is pending.",
            verified: true,
            status: "paid",
            activated: false,
            pendingActivation: true,
          },
          { status: 503, headers: responseHeaders },
        );
      }

      await settlePaidOrderReferralSideEffects(order.id);
      await revalidateMembershipRoutes();

      await emitPaymentStatusNotification({
        userId,
        orderId: order.id,
        status: "paid",
        purpose: "subscription",
      });

      return NextResponse.json(
        { verified: true, status: "paid", activated: true },
        { headers: responseHeaders },
      );
    }

    return NextResponse.json(
      { error: "Payment order is already associated with another payment." },
      { status: 409, headers: responseHeaders },
    );
  }

  if (
    order.status.toLowerCase() !== "pending" ||
    order.provider_payment_id !== null
  ) {
    if (["cancelled", "failed"].includes(order.status.toLowerCase())) {
      await handleLateOrAnomalousOrderPayment(
        order.id,
        `verify_late_${order.status.toLowerCase()}`,
      );
    }
    return NextResponse.json(
      { error: "Payment order cannot be verified in its current state." },
      { status: 409, headers: responseHeaders },
    );
  }

  try {
    await transitionPaymentOrderStatus(order.id, "paid", providerPayment.id);
  } catch {
    const { data: currentOrder, error: currentOrderError } = await supabaseAdmin
      .from("payment_orders")
      .select("id, amount, currency, status, provider_payment_id, metadata")
      .eq("user_id", userId)
      .eq("provider", "razorpay")
      .eq("provider_order_id", orderId)
      .maybeSingle();

    if (currentOrderError) {
      console.error("Failed to confirm Razorpay payment status transition.");
      return NextResponse.json(
        { error: "Unable to confirm verified payment." },
        { status: 500, headers: responseHeaders },
      );
    }

    if (
      currentOrder &&
      isAlreadyVerified(currentOrder as PaymentOrderRow, paymentId)
    ) {
      order = currentOrder as PaymentOrderRow;
    } else {
      console.error("Razorpay payment order status transition was rejected.");
      return NextResponse.json(
        { error: "Payment order cannot be verified in its current state." },
        { status: 409, headers: responseHeaders },
      );
    }
  }

  try {
    await activateSubscriptionForPaidOrder(order.id);
  } catch {
    console.error("Verified paid order could not complete account activation.");
    return NextResponse.json(
      {
        error: "Payment is verified, but access activation is pending.",
        verified: true,
        status: "paid",
        activated: false,
        pendingActivation: true,
      },
      { status: 503, headers: responseHeaders },
    );
  }

  await settlePaidOrderReferralSideEffects(order.id);
  await revalidateMembershipRoutes();

  await emitPaymentStatusNotification({
    userId,
    orderId: order.id,
    status: "paid",
    purpose: "subscription",
  });

  return NextResponse.json(
    { verified: true, status: "paid", activated: true },
    { headers: responseHeaders },
  );
}
