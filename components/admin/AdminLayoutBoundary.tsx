"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { AdminButton, AdminErrorState } from "@/components/admin/AdminUI";
import AdminWorkspaceShell from "@/components/admin/AdminWorkspaceShell";
import { useTheme } from "@/components/ThemeProvider";
import type { AdminRole } from "@/components/admin/admin-types";
import styles from "@/components/admin/AdminWorkspace.module.css";

export default function AdminLayoutBoundary({
  children,
  email,
  role,
  roleLoadError,
  userId = null,
}: {
  children: ReactNode;
  email: string | null;
  role: AdminRole | null;
  roleLoadError: boolean;
  userId?: string | null;
}) {
  const pathname = usePathname() ?? "";
  const { theme } = useTheme();

  if (pathname === "/admin/login") return children;

  if (roleLoadError) {
    return (
      <div className={styles.shell} data-admin-theme={theme}>
        <main
          className={styles.content}
          style={{
            display: "grid",
            minHeight: "100dvh",
            placeItems: "center",
          }}
        >
          <AdminErrorState
            action={
              <AdminButton onClick={() => window.location.reload()}>
                Retry
              </AdminButton>
            }
            detail="Your administrator access could not be verified. Refresh the page or contact your system administrator."
            title="Admin access unavailable"
          />
        </main>
      </div>
    );
  }

  return (
    <AdminWorkspaceShell email={email} role={role} userId={userId}>
      {children}
    </AdminWorkspaceShell>
  );
}
