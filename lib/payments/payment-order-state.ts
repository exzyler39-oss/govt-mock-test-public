import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";

export type PaymentOrderStatus = "created" | "pending" | "paid" | "failed" | "cancelled" | "refunded";

type TransitionResult = {
  order_id: string;
  previous_status: string;
  status: string;
  provider_payment_id: string | null;
  paid_at: string | null;
};

function getTransitionResult(data: unknown): TransitionResult | null {
  const result = Array.isArray(data) ? data[0] : data;
  if (typeof result !== "object" || result === null) return null;

  const row = result as Record<string, unknown>;
  if (
    typeof row.order_id !== "string" ||
    typeof row.previous_status !== "string" ||
    typeof row.status !== "string" ||
    (typeof row.provider_payment_id !== "string" &&
      row.provider_payment_id !== null) ||
    (typeof row.paid_at !== "string" && row.paid_at !== null)
  ) {
    return null;
  }

  return {
    order_id: row.order_id,
    previous_status: row.previous_status,
    status: row.status,
    provider_payment_id: row.provider_payment_id,
    paid_at: row.paid_at,
  };
}

export async function transitionPaymentOrderStatus(
  orderId: string,
  targetStatus: PaymentOrderStatus,
  providerPaymentId: string | null = null,
) {
  const { data, error } = await supabaseAdmin.rpc(
    "transition_payment_order_status",
    {
      p_order_id: orderId,
      p_target_status: targetStatus,
      p_provider_payment_id: providerPaymentId,
    },
  );

  if (error) {
    throw new Error("Payment order status transition was rejected.");
  }

  const result = getTransitionResult(data);
  if (
    !result ||
    result.order_id !== orderId ||
    result.status.toLowerCase() !== targetStatus ||
    (targetStatus === "paid" &&
      result.provider_payment_id !== providerPaymentId)
  ) {
    throw new Error("Payment order status transition returned an invalid result.");
  }

  return result;
}
