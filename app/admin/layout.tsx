import type { ReactNode } from "react";
import AdminLayoutBoundary from "@/components/admin/AdminLayoutBoundary";
import type { AdminRole } from "@/components/admin/admin-types";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

function logAdminLookupFailure(
  operation: string,
  error: { code?: string | null },
) {
  console.error("Admin access lookup failed.", {
    operation,
    code: error.code ?? "unknown",
  });
}

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  let roleLoadError = false;
  if (authError && authError.name !== "AuthSessionMissingError") {
    logAdminLookupFailure("authenticated session", authError);
    roleLoadError = true;
  }

  let role: AdminRole | null = null;
  if (user && !roleLoadError) {
    const { data: isActiveStaff, error: staffError } = await supabaseAdmin.rpc(
      "is_active_staff",
      { p_user_id: user.id },
    );

    if (staffError) {
      logAdminLookupFailure("is_active_staff RPC", staffError);
      roleLoadError = true;
    }

    if (isActiveStaff === true && !roleLoadError) {
      const [superAdminPermission, adminPermission, dashboardPermission] =
        await Promise.all([
          supabaseAdmin.rpc("has_admin_permission", {
            p_user_id: user.id,
            p_permission: "admins.manage",
          }),
          supabaseAdmin.rpc("has_admin_permission", {
            p_user_id: user.id,
            p_permission: "audit.view",
          }),
          supabaseAdmin.rpc("has_admin_permission", {
            p_user_id: user.id,
            p_permission: "dashboard.view",
          }),
        ]);

      const failedLookup = superAdminPermission.error
        ? {
            permission: "admins.manage",
            error: superAdminPermission.error,
          }
        : adminPermission.error
          ? { permission: "audit.view", error: adminPermission.error }
          : dashboardPermission.error
            ? {
                permission: "dashboard.view",
                error: dashboardPermission.error,
              }
            : null;

      if (failedLookup) {
        logAdminLookupFailure(
          `has_admin_permission RPC (${failedLookup.permission})`,
          failedLookup.error,
        );
        roleLoadError = true;
      } else if (dashboardPermission.data === true) {
        if (superAdminPermission.data === true) {
          role = "super_admin";
        } else if (adminPermission.data === true) {
          role = "admin";
        } else {
          role = "moderator";
        }
      }
    }
  }

  return (
    <AdminLayoutBoundary
      email={user?.email ?? null}
      role={role}
      roleLoadError={roleLoadError}
      userId={user?.id ?? null}
    >
      {children}
    </AdminLayoutBoundary>
  );
}
