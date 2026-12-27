import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";

type ActivationResult = {
  order_id: string;
  subscription_id: string;
  payment_status: string;
  subscription_status: string;
  start_date: string | null;
  end_date: string | null;
};

type EntitlementSyncResult = {
  entitlement_id: string;
};

function getActivationResult(data: unknown): ActivationResult | null {
  const result = Array.isArray(data) ? data[0] : data;
  if (typeof result !== "object" || result === null) return null;

  const row = result as Record<string, unknown>;
  if (
    typeof row.order_id !== "string" ||
    typeof row.subscription_id !== "string" ||
    typeof row.payment_status !== "string" ||
    typeof row.subscription_status !== "string" ||
    (typeof row.start_date !== "string" && row.start_date !== null) ||
    (typeof row.end_date !== "string" && row.end_date !== null)
  ) {
    return null;
  }

  return {
    order_id: row.order_id,
    subscription_id: row.subscription_id,
    payment_status: row.payment_status,
    subscription_status: row.subscription_status,
    start_date: row.start_date,
    end_date: row.end_date,
  };
}

function getEntitlementSyncResult(data: unknown): EntitlementSyncResult | null {
  const result = Array.isArray(data) ? data[0] : data;
  if (typeof result === "string" && result.trim()) {
    return { entitlement_id: result.trim() };
  }
  if (typeof result !== "object" || result === null) return null;

  const entitlementId = (result as Record<string, unknown>).entitlement_id;
  if (typeof entitlementId !== "string" || !entitlementId.trim()) return null;

  return { entitlement_id: entitlementId };
}

export async function activateSubscriptionForPaidOrder(orderId: string) {
  const { data, error } = await supabaseAdmin.rpc(
    "activate_subscription_for_paid_order",
    { p_order_id: orderId },
  );

  if (error) {
    throw new Error("Subscription activation was rejected.");
  }

  const result = getActivationResult(data);
  if (
    !result ||
    result.order_id !== orderId ||
    result.payment_status.toLowerCase() !== "paid" ||
    result.subscription_status.toLowerCase() !== "active"
  ) {
    throw new Error("Subscription activation returned an invalid result.");
  }

  const { data: entitlementData, error: entitlementError } =
    await supabaseAdmin.rpc(
      "sync_premium_entitlement_from_active_subscription",
      { p_subscription_id: result.subscription_id },
    );

  if (entitlementError) {
    throw new Error("Premium entitlement synchronization was rejected.");
  }

  const entitlementResult = getEntitlementSyncResult(entitlementData);
  if (!entitlementResult) {
    throw new Error("Premium entitlement synchronization returned an invalid result.");
  }

  return result;
}
