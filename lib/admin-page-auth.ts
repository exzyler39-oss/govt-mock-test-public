import "server-only";

import { redirect } from "next/navigation";
import {
  requireAdminPermission,
  type AdminPermission,
} from "@/lib/admin-auth";

export async function requireAdminPagePermission(
  permission: AdminPermission,
): Promise<void> {
  const authorization = await requireAdminPermission(permission);

  if (authorization.authorized) return;
  if (authorization.status === 500) {
    throw new Error(authorization.error);
  }

  redirect(authorization.status === 401 ? "/admin/login" : "/admin");
}
