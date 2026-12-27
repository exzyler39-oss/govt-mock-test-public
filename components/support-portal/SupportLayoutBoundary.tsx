"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useTheme } from "@/components/ThemeProvider";
import SupportErrorState from "@/components/support-portal/SupportErrorState";
import SupportWorkspaceShell, {
  type SupportShellStaff,
} from "@/components/support-portal/SupportWorkspaceShell";
import styles from "@/components/support-portal/SupportWorkspace.module.css";

export type SupportLayoutSessionState =
  | {
      authorized: true;
      staff: SupportShellStaff;
    }
  | {
      authorized: false;
      status: 401 | 403 | 500;
      unavailable: boolean;
    };

export default function SupportLayoutBoundary({
  children,
  sessionState,
}: {
  children: ReactNode;
  sessionState: SupportLayoutSessionState;
}) {
  const pathname = usePathname() ?? "";
  const { theme } = useTheme();

  if (pathname === "/support-portal/login") {
    return <>{children}</>;
  }

  if (!sessionState.authorized) {
    if (sessionState.status === 500) {
      return (
        <div className={styles.standaloneShell} data-support-theme={theme}>
          <main className={styles.standaloneCenter}>
            <SupportErrorState
              detail={
                sessionState.unavailable
                  ? "The Support Portal authorization database functions are not available yet or are temporarily unreachable. Try again shortly."
                  : "Support Portal access could not be verified right now. Refresh the page or contact a system administrator."
              }
              showRetry
              status={500}
              title="Support Portal unavailable"
              unavailable={sessionState.unavailable}
            />
          </main>
        </div>
      );
    }

    return (
      <div className={styles.standaloneShell} data-support-theme={theme}>
        <main className={styles.standaloneCenter}>{children}</main>
      </div>
    );
  }

  return (
    <SupportWorkspaceShell staff={sessionState.staff}>
      {children}
    </SupportWorkspaceShell>
  );
}
