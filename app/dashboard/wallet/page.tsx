import type { Metadata } from "next";
import WalletDashboardClient from "@/components/wallet/WalletDashboardClient";

export const metadata: Metadata = {
  title: "Referral Wallet | Govt Mock Test",
  description:
    "Earn through referrals with an active ₹349 Pro Premium Plan, track Total Income and Available Balance, manage custom referral coupons, and view wallet ledger history.",
};

export default function WalletDashboardPage() {
  return <WalletDashboardClient />;
}
