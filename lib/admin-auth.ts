import "server-only";

import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

type AdminAuthorization =
  | { authorized: true; userId: string }
  | {
      authorized: false;
      status: 401 | 403 | 500;
      error: string;
    };

export async function requireActiveStaff(): Promise<AdminAuthorization> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError && authError.name !== "AuthSessionMissingError") {
    console.error("Failed to authenticate admin request.");
    return {
      authorized: false,
      status: 500,
      error: "Unable to authenticate request.",
    };
  }

  if (!user) {
    return {
      authorized: false,
      status: 401,
      error: "Authentication required.",
    };
  }

  const { data: isActiveStaff, error: adminCheckError } =
    await supabaseAdmin.rpc("is_active_staff", {
      p_user_id: user.id,
    });

  if (adminCheckError) {
    console.error("Failed to verify admin access.");
    return {
      authorized: false,
      status: 500,
      error: "Unable to verify admin access.",
    };
  }

  if (isActiveStaff !== true) {
    return {
      authorized: false,
      status: 403,
      error: "Active admin staff access required.",
    };
  }

  return { authorized: true, userId: user.id };
}

export type AdminPermission =
  | "dashboard.view"
  | "students.view"
  | "students.manage"
  | "exam.manage"
  | "tests.manage"
  | "questions.manage"
  | "results.view"
  | "answers.review"
  | "payments.view"
  | "payments.manage"
  | "referrals.view"
  | "referrals.manage"
  | "verification.manage"
  | "support.manage"
  | "admins.manage"
  | "audit.view"
  | "settings.manage";

/**
 * Checks a narrowly-scoped capability for the signed-in user.
 * Use active-staff checks only for the login redirect; APIs must use an
 * explicit permission so role access cannot be widened accidentally.
 */
export async function requireAdminPermission(
  permission: AdminPermission,
): Promise<AdminAuthorization> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError && authError.name !== "AuthSessionMissingError") {
    console.error("Failed to authenticate admin permission request.");
    return {
      authorized: false,
      status: 500,
      error: "Unable to authenticate request.",
    };
  }

  if (!user) {
    return {
      authorized: false,
      status: 401,
      error: "Authentication required.",
    };
  }

  const { data: allowed, error: permissionError } = await supabaseAdmin.rpc(
    "has_admin_permission",
    {
      p_user_id: user.id,
      p_permission: permission,
    },
  );

  if (permissionError) {
    console.error("Failed to verify admin permission.");
    return {
      authorized: false,
      status: 500,
      error: "Unable to verify access.",
    };
  }

  if (allowed !== true) {
    return {
      authorized: false,
      status: 403,
      error: "You do not have permission to perform this action.",
    };
  }

  return { authorized: true, userId: user.id };
}
