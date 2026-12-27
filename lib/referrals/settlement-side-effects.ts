import "server-only";

import {
  emitAdminReferralNotifications,
  emitReferralRewardReversedNotification,
  emitReferralRewardSettledNotifications,
} from "@/lib/notifications";
import { formatPaise } from "@/lib/referrals/pricing";
import {
  flagReferralOrderForAdminReview,
  processRefundedSubscriptionOrder,
  settleReferralRewardForPaidOrder,
} from "@/lib/referrals/service";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isRecord } from "@/lib/support";

/**
 * Settles any reserved referral attribution for a verified paid subscription order
 * and emits idempotent student + admin notifications.
 */
export async function settlePaidOrderReferralSideEffects(orderId: string) {
  try {
    const settlement = await settleReferralRewardForPaidOrder(orderId);
    if (!settlement || !settlement.settled || !settlement.referrerUserId) {
      return settlement;
    }

    const { data: attrRow } = await supabaseAdmin
      .from("referral_attributions")
      .select("discount_paise, reward_paise, coupon_id, referral_coupons(code)")
      .eq("payment_order_id", orderId)
      .maybeSingle();

    const couponObj =
      isRecord(attrRow) && isRecord(attrRow.referral_coupons)
        ? attrRow.referral_coupons
        : null;
    const couponCode =
      typeof couponObj?.code === "string" ? couponObj.code : null;
    const discountPaise =
      isRecord(attrRow) && typeof attrRow.discount_paise === "number"
        ? attrRow.discount_paise
        : 0;

    const isReleasedNow =
      settlement.netCreditedPaise > 0 || settlement.clawbackOffsetPaise > 0;

    await emitReferralRewardSettledNotifications({
      referrerUserId: settlement.referrerUserId,
      orderId,
      rewardId: settlement.rewardId,
      couponCode,
      grossRewardPaise: settlement.grossRewardPaise,
      netCreditedPaise: settlement.netCreditedPaise,
      clawbackOffsetPaise: settlement.clawbackOffsetPaise,
    });

    await emitAdminReferralNotifications({
      notificationType: "admin_referral_success",
      title: `Referral verified${couponCode ? `: ${couponCode}` : ""}`,
      body: isReleasedNow
        ? `Reward ${formatPaise(settlement.grossRewardPaise)} credited directly to available wallet balance with ${formatPaise(discountPaise)} buyer discount.`
        : `Pending reward ${formatPaise(settlement.grossRewardPaise)} recorded under hold review with ${formatPaise(discountPaise)} buyer discount.`,
      sourceEventKey: `admin_referral_success:${orderId}`,
      actionUrl: "/admin/referrals",
      metadata: {
        order_id: orderId,
        reward_id: settlement.rewardId,
        coupon_code: couponCode,
        gross_reward_paise: settlement.grossRewardPaise,
        net_credited_paise: settlement.netCreditedPaise,
        discount_paise: discountPaise,
        state: isReleasedNow ? "available" : "pending",
      },
    });

    return settlement;
  } catch (err) {
    console.error("[referrals] failed settling referral side effects.", {
      orderId,
      message: err instanceof Error ? err.message : "unknown",
    });
    return null;
  }
}

/**
 * Handles late payment on a cancelled/failed order safely by flagging for admin review
 * and alerting active super_admin/admin operators.
 */
export async function handleLateOrAnomalousOrderPayment(
  orderId: string,
  reason: string,
) {
  await flagReferralOrderForAdminReview(orderId, reason);
  await emitAdminReferralNotifications({
    notificationType: "admin_referral_suspicious",
    title: "Late or anomalous payment requires review",
    body: `Payment order ${orderId} received payment activity while non-pending (${reason}).`,
    sourceEventKey: `admin_late_payment:${orderId}:${reason}`,
    actionUrl: "/admin/referrals",
    metadata: {
      order_id: orderId,
      reason,
    },
  });
}

/**
 * Processes a full refund/dispute reversal or flags partial refunds for admin review.
 */
export async function handleSubscriptionRefundSideEffects(params: {
  paymentOrderId: string;
  eventId: string;
  reason: string;
  isPartialRefund: boolean;
}) {
  if (params.isPartialRefund) {
    await flagReferralOrderForAdminReview(params.paymentOrderId, params.reason);
    await emitAdminReferralNotifications({
      notificationType: "admin_referral_refund",
      title: "Partial refund flagged for review",
      body: `Order ${params.paymentOrderId} received a partial refund; referral reversal requires manual review.`,
      sourceEventKey: `admin_partial_refund:${params.paymentOrderId}:${params.eventId}`,
      actionUrl: "/admin/referrals",
      metadata: {
        order_id: params.paymentOrderId,
        reason: params.reason,
        partial_refund: true,
      },
    });
    return;
  }

  let priorRewardRow: Record<string, unknown> | null = null;
  try {
    const { data } = await supabaseAdmin
      .from("referral_rewards")
      .select("gross_reward_paise, available_at")
      .eq("payment_order_id", params.paymentOrderId)
      .maybeSingle();
    if (isRecord(data)) {
      priorRewardRow = data;
    }
  } catch {
    priorRewardRow = null;
  }

  const outcome = await processRefundedSubscriptionOrder(
    params.paymentOrderId,
    params.reason,
  );
  const grossRewardPaise =
    typeof priorRewardRow?.gross_reward_paise === "number"
      ? priorRewardRow.gross_reward_paise
      : (outcome?.recoveredPaise ?? 0) + (outcome?.deficitAddedPaise ?? 0);
  const wasPendingReversal =
    priorRewardRow !== null && priorRewardRow.available_at === null;

  if (outcome?.rewardReversed && outcome.referrerUserId) {
    await emitReferralRewardReversedNotification({
      referrerUserId: outcome.referrerUserId,
      orderId: params.paymentOrderId,
      recoveredPaise: outcome.recoveredPaise,
      deficitAddedPaise: outcome.deficitAddedPaise,
      grossRewardPaise,
      wasPending: wasPendingReversal,
      reason: params.reason,
    });
  }

  if (outcome?.orderRefunded) {
    const recoveredTotal = (outcome.recoveredPaise ?? 0) + (outcome.deficitAddedPaise ?? 0);
    await emitAdminReferralNotifications({
      notificationType: "admin_referral_refund",
      title: outcome.rewardReversed
        ? `Referral reward reversed (${formatPaise(recoveredTotal > 0 ? recoveredTotal : grossRewardPaise)})`
        : "Subscription refund processed",
      body: outcome.rewardReversed
        ? wasPendingReversal && recoveredTotal === 0
          ? `Refund event (${params.reason}) cancelled ${formatPaise(grossRewardPaise)} pending reward before release.`
          : `Refund event (${params.reason}) reversed ${formatPaise(outcome.recoveredPaise)} cash and ${formatPaise(outcome.deficitAddedPaise)} deficit.`
        : `Subscription order ${params.paymentOrderId} was refunded (${params.reason}).`,
      sourceEventKey: `admin_refund:${params.paymentOrderId}:${params.reason}`,
      actionUrl: "/admin/referrals",
      metadata: {
        order_id: params.paymentOrderId,
        reason: params.reason,
        reward_reversed: outcome.rewardReversed,
        gross_reward_paise: grossRewardPaise,
        was_pending: wasPendingReversal,
        recovered_paise: outcome.recoveredPaise,
        deficit_added_paise: outcome.deficitAddedPaise,
      },
    });
  }
}
