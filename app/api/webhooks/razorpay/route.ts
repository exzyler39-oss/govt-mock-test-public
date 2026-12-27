import "server-only";

import { NextResponse } from "next/server";
import { getRazorpayTestClient, verifyRazorpayWebhookSignature } from "@/lib/payments/razorpay";
import { emitPaymentStatusNotification } from "@/lib/notifications";
import { transitionPaymentOrderStatus } from "@/lib/payments/payment-order-state";
import { activateSubscriptionForPaidOrder } from "@/lib/payments/subscription-activation";
import { releaseReferralAttributionForOrder } from "@/lib/referrals/service";
import {
  handleLateOrAnomalousOrderPayment,
  handleSubscriptionRefundSideEffects,
  settlePaidOrderReferralSideEffects,
} from "@/lib/referrals/settlement-side-effects";
import { supabaseAdmin } from "@/lib/supabase/admin";

type JsonObject = Record<string, unknown>;

type PaymentOrderRow = {
  id: string;
  user_id: string;
  amount: number | string | null;
  currency: string | null;
  status: string;
  provider_payment_id: string | null;
  metadata: unknown;
};

type ProviderOrder = {
  id: string;
  amount: number | string;
  currency: string;
  status: string;
};

type ProviderPayment = {
  id: string;
  order_id: string;
  status: string;
  captured: boolean;
  amount: number | string;
  currency: string;
};

type RazorpayClient = ReturnType<typeof getRazorpayTestClient>;

const responseHeaders = { "Cache-Control": "no-store" };

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getEntity(payload: JsonObject, type: string) {
  const eventPayload = payload.payload;
  if (!isJsonObject(eventPayload)) return null;
  const resource = eventPayload[type];
  if (!isJsonObject(resource) || !isJsonObject(resource.entity)) return null;
  return resource.entity;
}

function toMinorUnits(amount: number | string | null, currency: string) {
  const numericAmount = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) return null;

  try {
    const fractionDigits =
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2;
    const scaled = numericAmount * 10 ** fractionDigits;
    const minorUnits = Math.round(scaled);
    if (
      !Number.isSafeInteger(minorUnits) ||
      Math.abs(scaled - minorUnits) >
        Number.EPSILON * Math.max(1, Math.abs(scaled)) * 4
    ) {
      return null;
    }
    return minorUnits;
  } catch {
    return null;
  }
}

function amountsMatch(amount: number | string, expected: number | null) {
  const numericAmount = typeof amount === "number" ? amount : Number(amount);
  return expected !== null && Number.isSafeInteger(numericAmount) && numericAmount === expected;
}

function paymentOrderMatches(
  order: PaymentOrderRow,
  providerOrder: ProviderOrder,
  payment: ProviderPayment,
  expectedOrderId: string,
) {
  const currency = order.currency?.trim().toUpperCase();
  const amount = currency ? toMinorUnits(order.amount, currency) : null;
  return (
    providerOrder.id === expectedOrderId &&
    amountsMatch(providerOrder.amount, amount) &&
    providerOrder.currency.toUpperCase() === currency &&
    payment.order_id === expectedOrderId &&
    payment.status === "captured" &&
    payment.captured === true &&
    amountsMatch(payment.amount, amount) &&
    payment.currency.toUpperCase() === currency
  );
}

function getProviderPayment(entity: JsonObject | null): ProviderPayment | null {
  if (
    !entity ||
    typeof entity.id !== "string" ||
    typeof entity.order_id !== "string" ||
    typeof entity.status !== "string" ||
    typeof entity.captured !== "boolean" ||
    (typeof entity.amount !== "number" && typeof entity.amount !== "string") ||
    typeof entity.currency !== "string"
  ) {
    return null;
  }

  return entity as ProviderPayment;
}

async function markEventProcessed(eventId: string) {
  const { error } = await supabaseAdmin
    .from("payment_webhook_events")
    .update({
      processed: true,
      processed_at: new Date().toISOString(),
      error_message: null,
    })
    .eq("provider", "razorpay")
    .eq("event_id", eventId)
    .eq("processed", false);

  if (error) {
    console.error("Failed to mark Razorpay webhook event as processed.");
    throw new Error("Unable to finalize webhook event.");
  }
}

async function recordEventError(eventId: string, message: string) {
  const { error } = await supabaseAdmin
    .from("payment_webhook_events")
    .update({ error_message: message })
    .eq("provider", "razorpay")
    .eq("event_id", eventId)
    .eq("processed", false);

  if (error) {
    console.error("Failed to record Razorpay webhook processing error.");
  }
}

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

async function findOrCreateEvent(
  eventId: string,
  eventType: string,
  payload: JsonObject,
) {
  const { data: existing, error: lookupError } = await supabaseAdmin
    .from("payment_webhook_events")
    .select("processed")
    .eq("provider", "razorpay")
    .eq("event_id", eventId)
    .maybeSingle();

  if (lookupError) throw new Error("Unable to check webhook event.");
  if (existing) return { alreadyProcessed: existing.processed === true };

  const { error: insertError } = await supabaseAdmin
    .from("payment_webhook_events")
    .insert({
      provider: "razorpay",
      event_id: eventId,
      event_type: eventType,
      processed: false,
      payload,
    });

  if (!insertError) return { alreadyProcessed: false };
  if (insertError.code !== "23505") {
    throw new Error("Unable to store webhook event.");
  }

  const { data: duplicate, error: duplicateLookupError } = await supabaseAdmin
    .from("payment_webhook_events")
    .select("processed")
    .eq("provider", "razorpay")
    .eq("event_id", eventId)
    .maybeSingle();

  if (duplicateLookupError || !duplicate) {
    throw new Error("Unable to confirm duplicate webhook event.");
  }
  return { alreadyProcessed: duplicate.processed === true };
}

async function loadPaymentOrder(orderId: string) {
  const { data, error } = await supabaseAdmin
    .from("payment_orders")
    .select("id, user_id, amount, currency, status, provider_payment_id, metadata")
    .eq("provider", "razorpay")
    .eq("provider_order_id", orderId)
    .maybeSingle();

  if (error) throw new Error("Unable to load matching payment order.");
  if (!data) throw new Error("No matching payment order exists.");
  return data as PaymentOrderRow;
}

function isTipOrder(order: PaymentOrderRow) {
  return (
    typeof order.metadata === "object" &&
    order.metadata !== null &&
    !Array.isArray(order.metadata) &&
    "purpose" in order.metadata &&
    order.metadata.purpose === "tip"
  );
}

async function processCapturedPayment(
  payload: JsonObject,
  eventType: string,
  razorpay: RazorpayClient,
) {
  const paymentEntity = getProviderPayment(getEntity(payload, "payment"));
  const orderEntity = getEntity(payload, "order");
  const eventOrderId =
    typeof orderEntity?.id === "string" ? orderEntity.id : null;
  const orderId =
    paymentEntity?.order_id ??
    eventOrderId;
  if (!orderId) throw new Error("Webhook has no provider order identifier.");
  if (eventOrderId && eventOrderId !== orderId) {
    throw new Error("Webhook order identifiers do not match.");
  }

  const databaseOrder = await loadPaymentOrder(orderId);
  let providerOrder: ProviderOrder;
  let verifiedPayment: ProviderPayment;

  try {
    const [fetchedOrder, fetchedPayments] = await Promise.all([
      razorpay.orders.fetch(orderId),
      razorpay.orders.fetchPayments(orderId),
    ]);
    providerOrder = fetchedOrder;

    const capturedPayments = fetchedPayments.items.filter(
      (payment) =>
        payment.status === "captured" &&
        payment.captured === true &&
        payment.order_id === orderId,
    );
    if (paymentEntity) {
      const matching = capturedPayments.find(
        (payment) => payment.id === paymentEntity.id,
      );
      if (!matching) throw new Error("No matching captured payment exists.");
      verifiedPayment = matching;
    } else {
      const matching = capturedPayments.find((payment) =>
        paymentOrderMatches(
          databaseOrder,
          providerOrder,
          payment,
          orderId,
        ),
      );
      if (!matching) throw new Error("No matching captured payment exists.");
      verifiedPayment = matching;
    }
  } catch {
    throw new Error("Unable to verify provider payment.");
  }

  if (
    eventType === "payment.captured" &&
    paymentEntity?.status !== "captured"
  ) {
    throw new Error("Captured payment event has an invalid payment state.");
  }
  if (eventType === "order.paid" && providerOrder.status !== "paid") {
    throw new Error("Provider order is not paid.");
  }

  if (
    !paymentOrderMatches(
      databaseOrder,
      providerOrder,
      verifiedPayment,
      orderId,
    )
  ) {
    throw new Error("Provider payment does not match the pending payment order.");
  }

  if (databaseOrder.status.toLowerCase() === "paid") {
    if (databaseOrder.provider_payment_id === verifiedPayment.id) {
      if (!isTipOrder(databaseOrder)) {
        await activateSubscriptionForPaidOrder(databaseOrder.id);
        await settlePaidOrderReferralSideEffects(databaseOrder.id);
      }
      await emitPaymentStatusNotification({
        userId: databaseOrder.user_id,
        orderId: databaseOrder.id,
        status: "paid",
        purpose: isTipOrder(databaseOrder) ? "tip" : "subscription",
      });
      return;
    }
    throw new Error("Payment order is already associated with another payment.");
  }

  if (
    databaseOrder.status.toLowerCase() !== "pending" ||
    databaseOrder.provider_payment_id !== null
  ) {
    if (["cancelled", "failed"].includes(databaseOrder.status.toLowerCase())) {
      await handleLateOrAnomalousOrderPayment(
        databaseOrder.id,
        `webhook_late_${databaseOrder.status.toLowerCase()}`,
      );
    }
    throw new Error("Payment order is not pending.");
  }

  try {
    await transitionPaymentOrderStatus(
      databaseOrder.id,
      "paid",
      verifiedPayment.id,
    );
  } catch {
    const currentOrder = await loadPaymentOrder(orderId);
    if (
      currentOrder.status.toLowerCase() === "paid" &&
      currentOrder.provider_payment_id === verifiedPayment.id
    ) {
      if (!isTipOrder(currentOrder)) {
        await activateSubscriptionForPaidOrder(currentOrder.id);
        await settlePaidOrderReferralSideEffects(currentOrder.id);
        await revalidateMembershipRoutes();
      }
      await emitPaymentStatusNotification({
        userId: currentOrder.user_id,
        orderId: currentOrder.id,
        status: "paid",
        purpose: isTipOrder(currentOrder) ? "tip" : "subscription",
      });
      return;
    }
    throw new Error("Unable to record verified payment.");
  }

  if (!isTipOrder(databaseOrder)) {
    await activateSubscriptionForPaidOrder(databaseOrder.id);
    await settlePaidOrderReferralSideEffects(databaseOrder.id);
    await revalidateMembershipRoutes();
  }
  await emitPaymentStatusNotification({
    userId: databaseOrder.user_id,
    orderId: databaseOrder.id,
    status: "paid",
    purpose: isTipOrder(databaseOrder) ? "tip" : "subscription",
  });
}

async function processFailedPayment(payload: JsonObject) {
  const paymentEntity = getEntity(payload, "payment");
  const orderEntity = getEntity(payload, "order");
  const paymentId = paymentEntity?.id;
  const orderId = paymentEntity?.order_id;
  if (
    typeof paymentId !== "string" ||
    !paymentId ||
    typeof orderId !== "string" ||
    !orderId ||
    paymentEntity?.status !== "failed"
  ) {
    throw new Error("Failed payment event has invalid payment details.");
  }

  const paymentOrder = await loadPaymentOrder(orderId);
  const status = paymentOrder.status.toLowerCase();
  if (status === "failed" || status === "paid") return;
  if (status !== "created" && status !== "pending") {
    throw new Error("Payment order cannot transition to failed.");
  }

  let providerOrderStatus =
    typeof orderEntity?.status === "string"
      ? orderEntity.status.toLowerCase()
      : null;

  if (!providerOrderStatus) {
    try {
      const razorpay = getRazorpayTestClient();
      if (typeof razorpay?.orders?.fetch === "function") {
        const fetched = await razorpay.orders.fetch(orderId);
        if (typeof fetched?.status === "string") {
          providerOrderStatus = fetched.status.toLowerCase();
        }
      }
    } catch {
      providerOrderStatus = null;
    }
  }

  // Razorpay orders in "attempted" or "created" state remain open for customer retry.
  if (providerOrderStatus === "attempted" || providerOrderStatus === "created") {
    await emitPaymentStatusNotification({
      userId: paymentOrder.user_id,
      orderId: paymentOrder.id,
      status: "failed",
      purpose: isTipOrder(paymentOrder) ? "tip" : "subscription",
    });
    return;
  }

  try {
    await transitionPaymentOrderStatus(paymentOrder.id, "failed");
    if (!isTipOrder(paymentOrder)) {
      await releaseReferralAttributionForOrder(paymentOrder.id);
    }
    await emitPaymentStatusNotification({
      userId: paymentOrder.user_id,
      orderId: paymentOrder.id,
      status: "failed",
      purpose: isTipOrder(paymentOrder) ? "tip" : "subscription",
    });
  } catch {
    const currentOrder = await loadPaymentOrder(orderId);
    const currentStatus = currentOrder.status.toLowerCase();
    if (currentStatus === "failed") {
      if (!isTipOrder(currentOrder)) {
        await releaseReferralAttributionForOrder(currentOrder.id);
      }
      await emitPaymentStatusNotification({
        userId: currentOrder.user_id,
        orderId: currentOrder.id,
        status: "failed",
        purpose: isTipOrder(currentOrder) ? "tip" : "subscription",
      });
      return;
    }
    if (currentStatus === "paid") return;
    throw new Error("Unable to record failed payment.");
  }
}

async function loadPaymentOrderByPaymentId(paymentId: string) {
  const { data, error } = await supabaseAdmin
    .from("payment_orders")
    .select("id, user_id, amount, currency, status, provider_payment_id, metadata")
    .eq("provider", "razorpay")
    .eq("provider_payment_id", paymentId)
    .maybeSingle();

  if (error) throw new Error("Unable to load matching payment order.");
  return (data as PaymentOrderRow | null) ?? null;
}

async function processRefundOrDisputeEvent(
  payload: JsonObject,
  eventId: string,
  eventType: string,
) {
  const refundEntity = getEntity(payload, "refund");
  const disputeEntity = getEntity(payload, "dispute");
  const paymentEntity = getEntity(payload, "payment");

  if (
    (eventType === "refund.created" || eventType === "refund.processed") &&
    refundEntity?.status === "failed"
  ) {
    return;
  }

  const paymentId =
    (typeof refundEntity?.payment_id === "string" && refundEntity.payment_id) ||
    (typeof disputeEntity?.payment_id === "string" && disputeEntity.payment_id) ||
    (typeof paymentEntity?.id === "string" && paymentEntity.id) ||
    null;

  if (!paymentId) {
    throw new Error("Refund or dispute event is missing payment_id.");
  }

  const orderIdFromPayload =
    (typeof paymentEntity?.order_id === "string" && paymentEntity.order_id) || null;

  const paymentOrder =
    (await loadPaymentOrderByPaymentId(paymentId)) ??
    (orderIdFromPayload ? await loadPaymentOrder(orderIdFromPayload) : null);

  if (!paymentOrder) {
    throw new Error("No matching payment order exists for refund/dispute.");
  }

  const currency = paymentOrder.currency?.trim().toUpperCase() || "INR";
  const orderMinorUnits = toMinorUnits(paymentOrder.amount, currency);
  const refundAmountMinorUnits =
    typeof refundEntity?.amount === "number" && Number.isFinite(refundEntity.amount)
      ? Math.round(refundEntity.amount)
      : null;

  const requiresManualReview =
    eventType === "payment.dispute.created" ||
    (eventType !== "payment.dispute.lost" &&
      (refundAmountMinorUnits === null ||
        orderMinorUnits === null ||
        refundAmountMinorUnits <= 0 ||
        refundAmountMinorUnits < orderMinorUnits));

  await handleSubscriptionRefundSideEffects({
    paymentOrderId: paymentOrder.id,
    eventId,
    reason: eventType,
    isPartialRefund: requiresManualReview,
  });
}

export async function POST(request: Request) {
  let rawBody: Buffer;
  try {
    rawBody = Buffer.from(await request.arrayBuffer());
  } catch {
    return NextResponse.json(
      { error: "Invalid webhook request." },
      { status: 400, headers: responseHeaders },
    );
  }

  const signature = request.headers.get("x-razorpay-signature");
  const eventId = request.headers.get("x-razorpay-event-id");
  if (
    !signature ||
    !eventId ||
    !/^[A-Za-z0-9_-]{1,255}$/.test(eventId)
  ) {
    return NextResponse.json(
      { error: "Invalid webhook request." },
      { status: 400, headers: responseHeaders },
    );
  }

  let signatureValid: boolean;
  try {
    signatureValid = verifyRazorpayWebhookSignature(rawBody, signature);
  } catch {
    console.error("Razorpay webhook signature verification is not configured.");
    return NextResponse.json(
      { error: "Webhook verification is unavailable." },
      { status: 503, headers: responseHeaders },
    );
  }

  if (!signatureValid) {
    return NextResponse.json(
      { error: "Invalid webhook signature." },
      { status: 400, headers: responseHeaders },
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return NextResponse.json(
      { error: "Invalid webhook payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  if (!isJsonObject(payload) || typeof payload.event !== "string") {
    return NextResponse.json(
      { error: "Invalid webhook payload." },
      { status: 400, headers: responseHeaders },
    );
  }

  try {
    const eventResult = await findOrCreateEvent(
      eventId,
      payload.event,
      payload,
    );
    if (eventResult.alreadyProcessed) {
      return NextResponse.json({ received: true }, { headers: responseHeaders });
    }

    if (payload.event === "payment.failed") {
      try {
        await processFailedPayment(payload);
      } catch {
        await recordEventError(eventId, "Failed payment event could not be matched.");
        console.error(
          `Razorpay failed-payment event could not be matched: ${eventId}.`,
        );
        return NextResponse.json(
          { error: "Webhook processing failed." },
          { status: 500, headers: responseHeaders },
        );
      }
      await markEventProcessed(eventId);
      return NextResponse.json({ received: true }, { headers: responseHeaders });
    }

    if (payload.event === "payment.captured" || payload.event === "order.paid") {
      let razorpay: RazorpayClient;
      try {
        razorpay = getRazorpayTestClient();
      } catch {
        await recordEventError(eventId, "Provider verification is unavailable.");
        return NextResponse.json(
          { error: "Webhook processing is temporarily unavailable." },
          { status: 503, headers: responseHeaders },
        );
      }

      try {
        await processCapturedPayment(
          payload,
          payload.event,
          razorpay,
        );
      } catch {
        await recordEventError(eventId, "Verified payment processing failed.");
        console.error(
          `Razorpay webhook processing failed for event ${eventId}.`,
        );
        return NextResponse.json(
          { error: "Webhook processing failed." },
          { status: 500, headers: responseHeaders },
        );
      }
    }

    if (
      payload.event === "refund.created" ||
      payload.event === "refund.processed" ||
      payload.event === "payment.dispute.created" ||
      payload.event === "payment.dispute.lost"
    ) {
      try {
        await processRefundOrDisputeEvent(payload, eventId, payload.event);
      } catch {
        await recordEventError(eventId, "Refund or dispute processing failed.");
        console.error(
          `Razorpay refund/dispute webhook processing failed for event ${eventId}.`,
        );
        return NextResponse.json(
          { error: "Webhook processing failed." },
          { status: 500, headers: responseHeaders },
        );
      }
    }

    await markEventProcessed(eventId);
    return NextResponse.json({ received: true }, { headers: responseHeaders });
  } catch {
    try {
      await recordEventError(eventId, "Webhook processing failed.");
    } catch {
      console.error("Failed to record Razorpay webhook processing error.");
    }
    console.error(`Unable to persist Razorpay webhook event ${eventId}.`);
    return NextResponse.json(
      { error: "Webhook processing failed." },
      { status: 500, headers: responseHeaders },
    );
  }
}
