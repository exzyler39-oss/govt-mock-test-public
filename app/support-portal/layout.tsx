import type { ReactNode } from "react";
import SupportLayoutBoundary, {
  type SupportLayoutSessionState,
} from "@/components/support-portal/SupportLayoutBoundary";
import { getSupportStaffContext } from "@/lib/support-portal-auth";

export const dynamic = "force-dynamic";

export default async function SupportPortalLayout({
  children,
}: {
  children: ReactNode;
}) {
  const result = await getSupportStaffContext();

  const sessionState: SupportLayoutSessionState = result.authorized
    ? {
        authorized: true,
        staff: {
          email: result.context.email,
          fullName: result.context.fullName,
          role: result.context.role,
          permissions: result.context.permissions,
        },
      }
    : {
        authorized: false,
        status: result.status,
        unavailable: Boolean(result.unavailable),
      };

  return (
    <SupportLayoutBoundary sessionState={sessionState}>
      {children}
    </SupportLayoutBoundary>
  );
}
