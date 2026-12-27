import { NextResponse } from "next/server";
import { getRazorpayTestConfig } from "@/lib/payments/razorpay";
import { emitPaymentStatusNotification } from "@/lib/notifications";
import { transitionPaymentOrderStatus } from "@/lib/payments/payment-order-state";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type TipPaymentOrder = {
  id: string;
  amount: number | string;
  currency: string;
  status: string;
  provider_payment_id: string | null;
  metadata: unknown;
};

type RazorpayPaymentResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type ProviderOrder = {
  id: string;
  amount: number | string;
  currency: string;
};

type ProviderPayment = {
  id: string;
  order_id: string;
  status: string;
  captured: boolean;
  amount: number | string;
  currency: string;
};

const responseHeaders = { "Cache-Control": "private, no-store" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPaymentIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[A-Za-z0-9_]+$/.test(value)
  );
}

function isTipPaymentVerification(
  value: unknown,
): value is RazorpayPaymentResponse {
  return (
    isRecord(value) &&
    Object.keys(value).length === 3 &&
    Object.keys(value).every(
      (key) =>
        key === "razorpay_order_id" ||
        key === "razorpay_payment_id" ||
        key === "razorpay_signature",
    ) &&
    isPaymentIdentifier(value.razorpay_order_id) &&
    isPaymentIdentifier(value.razorpay_payment_id) &&
    typeof value.razorpay_signature === "string" &&
    /^[\da-f]{64}$/i.test(value.razorpay_signature)
  );
}

function isTipOrder(order: TipPaymentOrder) {
  return isRecord(order.metadata) && order.metadata.purpose === "tip";
}

function matchesRupeeAmount(value: number | string, expectedRupees: number) {
  const numericValue = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(numericValue) && numericValue === expectedRupees * 100;
}

export async function POST(request: Request) {
  let userId: string;
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error && error.name !== "AuthSessionMissingError") {
      console.error("Failed to authenticate tip payment verification.");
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
  } catch (error) {
    console.error("Unexpected error authenticating tip verification.", error);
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
      { error: "Invalid tip payment verification details." },
      { status: 400, headers: responseHeaders },
    );
  }

  if (!isTipPaymentVerification(body)) {
    return NextResponse.json(
      { error: "Invalid tip payment verification details." },
      { status: 400, headers: responseHeaders },
    );
  }

  const payment = body;
  const { data, error: orderError } = await supabaseAdmin
    .from("payment_orders")
    .select("id, amount, currency, status, provider_payment_id, metadata")
    .eq("user_id", userId)
    .eq("provider", "razorpay")
    .eq("provider_order_id", payment.razorpay_order_id)
    .maybeSingle();

  if (orderError) {
    console.error("Failed to load tip payment order.", orderError);
    return NextResponse.json(
      { error: "Unable to verify this tip payment." },
      { status: 500, headers: responseHeaders },
    );
  }

  const order = data as TipPaymentOrder | null;
  if (!order || !isTipOrder(order)) {
    return NextResponse.json(
      { error: "Tip payment order not found." },
      { status: 404, headers: responseHeaders },
    );
  }

  if (
    order.currency.trim().toUpperCase() !== "INR" ||
    !Number.isSafeInteger(Number(order.amount)) ||
    Number(order.amount) < 20 ||
    Number(order.amount) > 100_000
  ) {
    console.error("Stored tip order has an invalid amount or currency.");
    return NextResponse.json(
      { error: "Tip payment order is invalid." },
      { status: 409, headers: responseHeaders },
    );
  }

  let razorpayConfig: ReturnType<typeof getRazorpayTestConfig>;
  try {
    razorpayConfig = getRazorpayTestConfig();
  } catch (error) {
    console.error("Razorpay configuration unavailable for tip verification.", error);
    return NextResponse.json(
      { error: "Payment verification is temporarily unavailable." },
      { status: 503, headers: responseHeaders },
    );
  }

  if (
    !razorpayConfig.verifyCheckoutSignature(
      payment.razorpay_order_id,
      payment.razorpay_payment_id,
      payment.razorpay_signature,
    )
  ) {
    return NextResponse.json(
      { error: "Payment verification failed." },
      { status: 400, headers: responseHeaders },
    );
  }

  let providerOrder: ProviderOrder;
  let providerPayment: ProviderPayment;
  try {
    [providerOrder, providerPayment] = await Promise.all([
      razorpayConfig.client.orders.fetch(payment.razorpay_order_id),
      razorpayConfig.client.payments.fetch(payment.razorpay_payment_id),
    ]);
  } catch (error) {
    console.error("Razorpay tip payment verification request failed.", error);
    return NextResponse.json(
      { error: "Payment verification is temporarily unavailable." },
      { status: 502, headers: responseHeaders },
    );
  }

  if (
    providerOrder.id !== payment.razorpay_order_id ||
    !matchesRupeeAmount(providerOrder.amount, Number(order.amount)) ||
    providerOrder.currency.toUpperCase() !== "INR" ||
    providerPayment.id !== payment.razorpay_payment_id ||
    providerPayment.order_id !== payment.razorpay_order_id ||
    providerPayment.status !== "captured" ||
    providerPayment.captured !== true ||
    !matchesRupeeAmount(providerPayment.amount, Number(order.amount)) ||
    providerPayment.currency.toUpperCase() !== "INR"
  ) {
    return NextResponse.json(
      { error: "Payment could not be verified." },
      { status: 409, headers: responseHeaders },
    );
  }

  if (order.status.toLowerCase() === "paid") {
    if (order.provider_payment_id === payment.razorpay_payment_id) {
      return NextResponse.json(
        { verified: true, status: "paid" },
        { headers: responseHeaders },
      );
    }
    return NextResponse.json(
      { error: "Tip payment order is already associated with another payment." },
      { status: 409, headers: responseHeaders },
    );
  }

  if (
    !["pending", "created"].includes(order.status.toLowerCase()) ||
    order.provider_payment_id !== null
  ) {
    return NextResponse.json(
      { error: "Tip payment order cannot be verified in its current state." },
      { status: 409, headers: responseHeaders },
    );
  }

  try {
    await transitionPaymentOrderStatus(
      order.id,
      "paid",
      payment.razorpay_payment_id,
    );
  } catch (transitionError) {
    console.error("Unable to record verified tip payment.", transitionError);
    const { data: currentOrder, error: reloadError } = await supabaseAdmin
      .from("payment_orders")
      .select("status, provider_payment_id, metadata")
      .eq("id", order.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (
      reloadError ||
      !currentOrder ||
      !isRecord(currentOrder.metadata) ||
      currentOrder.metadata.purpose !== "tip" ||
      String(currentOrder.status).toLowerCase() !== "paid" ||
      currentOrder.provider_payment_id !== payment.razorpay_payment_id
    ) {
      return NextResponse.json(
        { error: "Unable to confirm the verified tip payment." },
        { status: 409, headers: responseHeaders },
      );
    }
  }

  await emitPaymentStatusNotification({
    userId,
    orderId: order.id,
    status: "paid",
    purpose: "tip",
  });

  return NextResponse.json(
    { verified: true, status: "paid" },
    { headers: responseHeaders },
  );
}
