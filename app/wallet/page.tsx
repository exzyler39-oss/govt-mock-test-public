import type { Metadata } from "next";
import WalletDashboardClient from "@/components/wallet/WalletDashboardClient";

export const metadata: Metadata = {
  title: "Earn Through Referrals & Wallet | Govt Mock Test",
  description:
    "Share your referral coupon with others and earn commission on eligible verified purchases with an active ₹349 Premium Plan.",
};

export default function PublicWalletPage() {
  return <WalletDashboardClient />;
}
