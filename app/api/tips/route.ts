import { NextResponse } from "next/server";
import { getRazorpayTestConfig } from "@/lib/payments/razorpay";
import { transitionPaymentOrderStatus } from "@/lib/payments/payment-order-state";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  authenticateSupportRequest,
  hasOnlyKeys,
  readJsonRecord,
  supportJson,
} from "@/lib/support-server";

const responseHeaders = { "Cache-Control": "private, no-store" };
const minimumTipAmount = 20;
const maximumTipAmount = 100_000;

export async function POST(request: Request) {
  const { user, error: authError } = await authenticateSupportRequest();
  if (authError) {
    console.error("Failed to authenticate tip order request.");
    return supportJson({ error: "Unable to authenticate request." }, 500);
  }
  if (!user) {
    return supportJson({ error: "Sign in before supporting the project." }, 401);
  }

  const body = await readJsonRecord(request);
  if (
    !body ||
    !hasOnlyKeys(body, ["amount"]) ||
    typeof body.amount !== "number" ||
    !Number.isSafeInteger(body.amount) ||
    body.amount < minimumTipAmount ||
    body.amount > maximumTipAmount
  ) {
    return supportJson(
      { error: `Tip amount must be a whole number between ₹${minimumTipAmount} and ₹${maximumTipAmount}.` },
      400,
    );
  }

  let razorpayConfig: ReturnType<typeof getRazorpayTestConfig>;
  try {
    razorpayConfig = getRazorpayTestConfig();
  } catch (configError) {
    console.error("Razorpay is unavailable for tip checkout.", configError);
    return NextResponse.json(
      { error: "Secure tip checkout is temporarily unavailable." },
      { status: 503, headers: responseHeaders },
    );
  }

  const amount = body.amount;
  const { data: paymentOrder, error: insertError } = await supabaseAdmin
    .from("payment_orders")
    .insert({
      user_id: user.id,
      provider: "razorpay",
      amount,
      currency: "INR",
      status: "pending",
      plan_id: null,
      subscription_id: null,
      metadata: {
        purpose: "tip",
        tip_amount_rupees: amount,
      },
    })
    .select("id")
    .single();

  if (insertError || !paymentOrder || typeof paymentOrder.id !== "string") {
    console.error("Failed to record pending tip payment order.", insertError);
    return NextResponse.json(
      { error: "Unable to start a tip payment. Please try again." },
      { status: 500, headers: responseHeaders },
    );
  }

  let providerOrder: {
    id: string;
    amount: number | string;
    currency: string;
    receipt?: string;
    status?: string;
  };
  try {
    providerOrder = await razorpayConfig.client.orders.create({
      amount: amount * 100,
      currency: "INR",
      receipt: paymentOrder.id,
      notes: {
        payment_order_id: paymentOrder.id,
        purpose: "tip",
      },
    });
  } catch (providerError) {
    console.error("Razorpay tip order creation failed.", providerError);
    try {
      await transitionPaymentOrderStatus(paymentOrder.id, "failed");
    } catch (transitionError) {
      console.error("Unable to mark the failed tip order.", transitionError);
    }
    return NextResponse.json(
      { error: "Unable to prepare tip checkout. Please try again." },
      { status: 502, headers: responseHeaders },
    );
  }

  if (
    !providerOrder.id ||
    !Number.isSafeInteger(Number(providerOrder.amount)) ||
    Number(providerOrder.amount) !== amount * 100 ||
    providerOrder.currency.toUpperCase() !== "INR" ||
    providerOrder.receipt !== paymentOrder.id
  ) {
    console.error("Razorpay returned an invalid tip order.");
    try {
      await transitionPaymentOrderStatus(paymentOrder.id, "failed");
    } catch (transitionError) {
      console.error("Unable to mark the invalid tip order.", transitionError);
    }
    return NextResponse.json(
      { error: "Unable to prepare tip checkout. Please try again." },
      { status: 502, headers: responseHeaders },
    );
  }

  const { data: updatedOrder, error: updateError } = await supabaseAdmin
    .from("payment_orders")
    .update({ provider_order_id: providerOrder.id })
    .eq("id", paymentOrder.id)
    .eq("user_id", user.id)
    .eq("provider", "razorpay")
    .eq("status", "pending")
    .is("provider_order_id", null)
    .select("id")
    .maybeSingle();

  if (updateError || !updatedOrder) {
    console.error("Failed to attach Razorpay order to tip payment order.", updateError);
    try {
      await transitionPaymentOrderStatus(paymentOrder.id, "failed");
    } catch (transitionError) {
      console.error("Unable to mark the unattached tip order as failed.", transitionError);
    }
    return NextResponse.json(
      { error: "Unable to prepare tip checkout. Please try again." },
      { status: 500, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    {
      orderId: providerOrder.id,
      amount: Number(providerOrder.amount),
      currency: "INR",
      keyId: razorpayConfig.keyId,
    },
    { headers: responseHeaders },
  );
}
