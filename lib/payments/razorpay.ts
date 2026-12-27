import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";

export function getRazorpayTestConfig() {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();

  if (!keyId || !keySecret) {
    throw new Error(
      "Razorpay Test Mode is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server.",
    );
  }

  if (!keyId.startsWith("rzp_test_")) {
    throw new Error(
      "Razorpay Test Mode requires a test key ID beginning with rzp_test_.",
    );
  }

  return {
    client: new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    }),
    keyId,
    verifyCheckoutSignature(
      orderId: string,
      paymentId: string,
      signature: string,
    ) {
      if (!/^[\da-f]{64}$/i.test(signature)) return false;

      const expected = createHmac("sha256", keySecret)
        .update(`${orderId}|${paymentId}`)
        .digest();
      const provided = Buffer.from(signature, "hex");

      return (
        provided.length === expected.length &&
        timingSafeEqual(expected, provided)
      );
    },
  };
}

export function getRazorpayTestClient() {
  return getRazorpayTestConfig().client;
}

export function verifyRazorpayWebhookSignature(
  rawBody: Uint8Array,
  signature: string,
) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    throw new Error(
      "Razorpay webhook verification is not configured. Set RAZORPAY_WEBHOOK_SECRET on the server.",
    );
  }

  if (!/^[\da-f]{64}$/i.test(signature)) return false;

  const expected = createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest();
  const provided = Buffer.from(signature, "hex");

  return (
    provided.length === expected.length &&
    timingSafeEqual(expected, provided)
  );
}
