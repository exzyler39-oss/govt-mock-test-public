import "server-only";

import {
  isRecord,
  isSupportStaffRole,
  SUPPORT_PORTAL_PERMISSIONS,
  type SupportPermission,
  type SupportStaffRole,
} from "@/lib/support";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export type SupportStaffContext = {
  id: string;
  userId: string;
  role: SupportStaffRole;
  isActive: boolean;
  email: string | null;
  fullName: string | null;
  username: string | null;
  permissions: readonly SupportPermission[];
};

export type SupportAuthorization =
  | { authorized: true; userId: string }
  | {
      authorized: false;
      status: 401 | 403 | 500;
      error: string;
      unavailable?: boolean;
    };

export type SupportContextResult =
  | { authorized: true; context: SupportStaffContext }
  | {
      authorized: false;
      status: 401 | 403 | 500;
      error: string;
      unavailable?: boolean;
    };

export type SupportSessionIdentity =
  | { authenticated: true; userId: string; email: string | null }
  | { authenticated: false; status: 401 | 500; error: string };

const SUPPORT_SCHEMA_UNAVAILABLE_CODES = new Set([
  "PGRST202",
  "PGRST204",
  "PGRST205",
  "42703",
  "42883",
  "42P01",
]);

/**
 * Identifies PostgREST / PostgreSQL errors indicating the Phase 2A support schema
 * or RPCs have not yet been applied in the target database.
 */
export function isSupportSchemaUnavailableError(
  error: { code?: string | null } | null | undefined,
): boolean {
  return (
    typeof error?.code === "string" &&
    SUPPORT_SCHEMA_UNAVAILABLE_CODES.has(error.code)
  );
}

function buildRpcFailureResult(
  logLabel: string,
  error: { code?: string | null },
  fallbackError: string,
): {
  authorized: false;
  status: 500;
  error: string;
  unavailable: boolean;
} {
  const unavailable = isSupportSchemaUnavailableError(error);
  console.error(logLabel, {
    code: error.code ?? "unknown",
    unavailable,
  });

  return {
    authorized: false,
    status: 500,
    unavailable,
    error: unavailable
      ? "Support portal access is temporarily unavailable while database setup completes."
      : fallbackError,
  };
}

async function authenticateSupportSessionUser(): Promise<SupportSessionIdentity> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError && authError.name !== "AuthSessionMissingError") {
    console.error("Failed to authenticate support portal request.");
    return {
      authenticated: false,
      status: 500,
      error: "Unable to authenticate request.",
    };
  }

  if (!user) {
    return {
      authenticated: false,
      status: 401,
      error: "Authentication required.",
    };
  }

  return {
    authenticated: true,
    userId: user.id,
    email: typeof user.email === "string" ? user.email : null,
  };
}

/**
 * Returns only the authenticated Supabase Auth user ID and email without
 * querying support_staff; useful for safely displaying who is signed in when
 * support access is denied or temporarily unavailable.
 */
export async function getSupportSessionIdentity(): Promise<SupportSessionIdentity> {
  return authenticateSupportSessionUser();
}

function parseSupportStaffContext(
  value: unknown,
  expectedUserId: string,
): SupportStaffContext | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.user_id !== "string" ||
    value.user_id !== expectedUserId ||
    !isSupportStaffRole(value.role) ||
    value.is_active !== true
  ) {
    return null;
  }

  const rawPermissions = Array.isArray(value.permissions) ? value.permissions : [];
  const validPermissionSet = new Set<string>(SUPPORT_PORTAL_PERMISSIONS);
  const permissions = rawPermissions.filter(
    (item): item is SupportPermission =>
      typeof item === "string" && validPermissionSet.has(item),
  );
  if (permissions.length === 0) {
    return null;
  }

  return {
    id: value.id,
    userId: value.user_id,
    role: value.role,
    isActive: true,
    email: typeof value.email === "string" ? value.email : null,
    fullName: typeof value.full_name === "string" ? value.full_name : null,
    username: typeof value.username === "string" ? value.username : null,
    permissions,
  };
}

/**
 * Verifies live active support_staff membership using server-derived user.id.
 * Never trusts client-supplied role data or falls back to admin_roles.
 */
export async function requireActiveSupportStaff(): Promise<SupportAuthorization> {
  const session = await authenticateSupportSessionUser();
  if (!session.authenticated) {
    return { authorized: false, status: session.status, error: session.error };
  }

  const { data: isActiveStaff, error: checkError } = await supabaseAdmin.rpc(
    "is_active_support_staff",
    { p_user_id: session.userId },
  );

  if (checkError) {
    return buildRpcFailureResult(
      "Failed to verify support staff membership.",
      checkError,
      "Unable to verify support portal access.",
    );
  }

  if (isActiveStaff !== true) {
    return {
      authorized: false,
      status: 403,
      error: "Active support team access required.",
    };
  }

  return { authorized: true, userId: session.userId };
}

/**
 * Enforces an explicit support capability via has_support_permission(user.id, permission).
 */
export async function requireSupportPermission(
  permission: SupportPermission,
): Promise<SupportAuthorization> {
  const session = await authenticateSupportSessionUser();
  if (!session.authenticated) {
    return { authorized: false, status: session.status, error: session.error };
  }

  const { data: allowed, error: permissionError } = await supabaseAdmin.rpc(
    "has_support_permission",
    {
      p_user_id: session.userId,
      p_permission: permission,
    },
  );

  if (permissionError) {
    return buildRpcFailureResult(
      "Failed to verify support permission.",
      permissionError,
      "Unable to verify support access.",
    );
  }

  if (allowed !== true) {
    return {
      authorized: false,
      status: 403,
      error: "You do not have permission to perform this support action.",
    };
  }

  return { authorized: true, userId: session.userId };
}

/**
 * Loads the server-verified support staff profile and permission set for the
 * currently authenticated session user.
 */
export async function getSupportStaffContext(): Promise<SupportContextResult> {
  const session = await authenticateSupportSessionUser();
  if (!session.authenticated) {
    return { authorized: false, status: session.status, error: session.error };
  }

  const { data, error: contextError } = await supabaseAdmin.rpc(
    "get_support_staff_context",
    { p_user_id: session.userId },
  );

  if (contextError) {
    return buildRpcFailureResult(
      "Failed to load support staff context.",
      contextError,
      "Unable to load support portal access.",
    );
  }

  const context = parseSupportStaffContext(data, session.userId);
  if (!context) {
    if (data !== null && data !== undefined) {
      console.error("Support staff context failed identity or shape verification.");
    }
    return {
      authorized: false,
      status: 403,
      error: "Active support team access required.",
    };
  }

  return { authorized: true, context };
}

/**
 * Formats safe server-verified session payload fields for GET /api/support-portal/session.
 * Never includes service-role credentials or internal database errors.
 */
export function buildSupportSessionResponse(result: SupportContextResult) {
  if (!result.authorized) {
    return {
      status: result.status,
      body: {
        authenticated: false,
        error:
          result.status === 500
            ? result.unavailable
              ? "Support portal access verification is temporarily unavailable."
              : "Unable to verify support portal access."
            : result.error,
        ...(result.status === 500
          ? { unavailable: Boolean(result.unavailable) }
          : {}),
      },
    };
  }

  return {
    status: 200 as const,
    body: {
      authenticated: true,
      staff: {
        id: result.context.id,
        userId: result.context.userId,
        role: result.context.role,
        isActive: result.context.isActive,
        email: result.context.email,
        fullName: result.context.fullName,
        username: result.context.username,
        permissions: result.context.permissions,
      },
    },
  };
}
