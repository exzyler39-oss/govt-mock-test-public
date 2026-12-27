import { NextResponse } from "next/server";
import {
  getAuthenticatedProfileUser,
  profileResponseHeaders,
} from "@/lib/profile-api";
import { type PremiumMembershipStatusResponse } from "@/lib/premium-status";
import { getAuthoritativePremiumMembership } from "@/lib/premium-status.server";

export const dynamic = "force-dynamic";

export async function GET() {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    if (authentication.status === 401) {
      const membershipResponse: PremiumMembershipStatusResponse = {
        authenticated: false,
        userId: null,
        status: "inactive",
        isPremium: false,
        expiresAt: null,
        planName: null,
        planCode: null,
        startsAt: null,
        subscriptionStatus: null,
        subscriptionId: null,
        planPrice: null,
        currency: null,
        durationDays: null,
      };
      return NextResponse.json(
        membershipResponse,
        { headers: profileResponseHeaders },
      );
    }

    return NextResponse.json(
      { error: "Unable to verify Premium status." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  try {
    const membershipResponse = await getAuthoritativePremiumMembership(
      authentication.user.id,
    );

    return NextResponse.json(
      membershipResponse,
      { headers: profileResponseHeaders },
    );
  } catch {
    console.error("Unexpected error verifying Premium membership.");
    return NextResponse.json(
      { error: "Unable to verify Premium status." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
}
