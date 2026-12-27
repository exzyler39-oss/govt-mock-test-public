import "server-only";

import { redirect } from "next/navigation";
import {
  getSupportStaffContext,
  requireSupportPermission,
  type SupportAuthorization,
  type SupportContextResult,
  type SupportStaffContext,
} from "@/lib/support-portal-auth";
import type { SupportPermission } from "@/lib/support";

export type SupportPageAccessResult =
  | { authorized: true; context: SupportStaffContext }
  | {
      authorized: false;
      status: 403 | 500;
      error: string;
      unavailable: boolean;
    };

export type SupportPageAuthDeps = {
  getSupportStaffContext: () => Promise<SupportContextResult>;
  requireSupportPermission: (
    permission: SupportPermission,
  ) => Promise<SupportAuthorization>;
  redirectToLogin: () => never;
};

const defaultDeps: SupportPageAuthDeps = {
  getSupportStaffContext,
  requireSupportPermission,
  redirectToLogin: () => redirect("/support-portal/login"),
};

/**
 * Enforces an active support_staff session for Support Portal Server Component pages.
 * Redirects 401 unauthenticated requests to /support-portal/login while keeping
 * 403 (unauthorized / deactivated) and 500 (including PGRST202 unavailable) separate.
 */
export async function requireSupportPageContext(
  deps: SupportPageAuthDeps = defaultDeps,
): Promise<SupportPageAccessResult> {
  const contextResult = await deps.getSupportStaffContext();

  if (!contextResult.authorized) {
    if (contextResult.status === 401) {
      deps.redirectToLogin();
    }

    return {
      authorized: false,
      status: contextResult.status,
      error: contextResult.error,
      unavailable: Boolean(contextResult.unavailable),
    };
  }

  return {
    authorized: true,
    context: contextResult.context,
  };
}

/**
 * Independently enforces a specific Support Portal permission for a page via
 * server-side RPC authorization + context loading. Never trusts layout-only checks
 * or client-supplied role/permission claims.
 */
export async function requireSupportPagePermission(
  permission: SupportPermission,
  deps: SupportPageAuthDeps = defaultDeps,
): Promise<SupportPageAccessResult> {
  const permissionResult = await deps.requireSupportPermission(permission);

  if (!permissionResult.authorized) {
    if (permissionResult.status === 401) {
      deps.redirectToLogin();
    }

    return {
      authorized: false,
      status: permissionResult.status,
      error: permissionResult.error,
      unavailable: Boolean(permissionResult.unavailable),
    };
  }

  const contextResult = await deps.getSupportStaffContext();

  if (!contextResult.authorized) {
    if (contextResult.status === 401) {
      deps.redirectToLogin();
    }

    return {
      authorized: false,
      status: contextResult.status,
      error: contextResult.error,
      unavailable: Boolean(contextResult.unavailable),
    };
  }

  if (
    contextResult.context.userId !== permissionResult.userId ||
    !contextResult.context.permissions.includes(permission)
  ) {
    return {
      authorized: false,
      status: 403,
      error: "You do not have permission to view this support workspace section.",
      unavailable: false,
    };
  }

  return {
    authorized: true,
    context: contextResult.context,
  };
}
