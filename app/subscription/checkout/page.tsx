import type { Metadata } from "next";
import { Suspense } from "react";
import SubscriptionCheckoutClient from "@/components/subscription/SubscriptionCheckoutClient";

export const metadata: Metadata = {
  title: "Subscription Checkout | Govt Mock Test",
  description:
    "Complete your Premium subscription checkout safely with server-verified pricing and Razorpay.",
};

function CheckoutLoadingFallback() {
  return (
    <main className="min-h-screen bg-[#050914] px-4 py-12 text-white sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="h-10 w-44 animate-pulse rounded-xl bg-white/[0.06]" />
        <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="h-96 animate-pulse rounded-3xl border border-white/[0.08] bg-white/[0.035]" />
          <div className="h-96 animate-pulse rounded-3xl border border-white/[0.08] bg-white/[0.035]" />
        </div>
      </div>
    </main>
  );
}

export default function SubscriptionCheckoutPage() {
  return (
    <Suspense fallback={<CheckoutLoadingFallback />}>
      <SubscriptionCheckoutClient />
    </Suspense>
  );
}
