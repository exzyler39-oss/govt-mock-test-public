import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import {
  SUPPORT_ROLE_PERMISSIONS,
  type SupportPermission,
} from "@/lib/support";
import {
  getVisibleSupportNavigation,
  isSupportPortalRouteActive,
} from "@/lib/support-portal-navigation";

const repoRoot = path.resolve(import.meta.dirname, "..");

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
}

test("proxy matcher and AppRouteChrome isolate /support-portal routes", () => {
  const proxySource = readRepoFile("proxy.ts");
  assert.match(proxySource, /"\/support-portal\/:path\*"/);
  assert.match(proxySource, /"\/admin\/:path\*"/);

  const chromeSource = readRepoFile("components/AppRouteChrome.tsx");
  assert.match(chromeSource, /pathname === "\/support-portal"/);
  assert.match(chromeSource, /pathname\.startsWith\("\/support-portal\/"\)/);
  assert.match(chromeSource, /isAdminRoute \|\| isSupportPortalRoute/);
});

test("role-aware navigation hides manager-only route from support_agent", () => {
  const agentNav = getVisibleSupportNavigation(
    SUPPORT_ROLE_PERMISSIONS.support_agent,
  );
  const managerNav = getVisibleSupportNavigation(
    SUPPORT_ROLE_PERMISSIONS.support_manager,
  );

  assert.deepEqual(
    agentNav.map((item) => item.href),
    ["/support-portal", "/support-portal/tickets", "/support-portal/notifications"],
  );
  assert.deepEqual(
    managerNav.map((item) => item.href),
    [
      "/support-portal",
      "/support-portal/tickets",
      "/support-portal/notifications",
      "/support-portal/team",
      "/support-portal/reports",
      "/support-portal/manager",
    ],
  );

  assert.equal(isSupportPortalRouteActive("/support-portal", "/support-portal"), true);
  assert.equal(
    isSupportPortalRouteActive("/support-portal/manager", "/support-portal"),
    false,
  );
  assert.equal(
    isSupportPortalRouteActive("/support-portal/manager", "/support-portal/manager"),
    true,
  );
});

test("SupportLoginForm and login/page never auto-signout or silently wipe shared sessions", () => {
  const loginFormSource = readRepoFile(
    "components/support-portal/SupportLoginForm.tsx",
  );
  assert.equal(loginFormSource.includes("supabase.auth.signOut"), false);
  assert.match(loginFormSource, /Sign out and switch account/);
  assert.match(loginFormSource, /\/api\/support-portal\/session/);
  assert.equal(loginFormSource.includes("/signup"), false);

  const loginPageSource = readRepoFile("app/support-portal/login/page.tsx");
  assert.equal(loginPageSource.includes("signOut"), false);
  assert.match(loginPageSource, /if \(result\.authorized\) \{\s*redirect\("\/support-portal"\)/);
  assert.match(loginPageSource, /if \(result\.status === 500\)/);
});

test("server-side support auth, session API payload, and page guards handle all roles & DB failures", async () => {
  let currentUser: { id: string; email: string } | null = null;
  let currentAuthError: { name: string } | null = null;
  let rpcResults: Record<string, { data: unknown; error: { code?: string; message?: string } | null }> = {};
  const adminRpcCalls: string[] = [];

  mock.module("next/navigation", {
    namedExports: {
      redirect: (target: string) => {
        throw new Error(`NEXT_REDIRECT:${target}`);
      },
    },
  });

  mock.module("@/lib/supabase/server", {
    namedExports: {
      createClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: currentUser },
            error: currentAuthError,
          }),
        },
      }),
    },
  });

  mock.module("@/lib/supabase/admin", {
    namedExports: {
      supabaseAdmin: {
        rpc: async (fn: string) => {
          adminRpcCalls.push(fn);
          return rpcResults[fn] ?? { data: null, error: null };
        },
      },
    },
  });

  const authMod = await import("@/lib/support-portal-auth");
  const pageAuthMod = await import("@/lib/support-page-auth");
  const sessionRouteMod = await import("@/app/api/support-portal/session/route");

  const makePageDeps = () => ({
    getSupportStaffContext: authMod.getSupportStaffContext,
    requireSupportPermission: authMod.requireSupportPermission,
    redirectToLogin: (): never => {
      throw new Error("REDIRECT_TO_LOGIN");
    },
  });

  // 1. Unauthenticated user -> 401 + redirect to login (never leaks workspace)
  currentUser = null;
  currentAuthError = null;
  adminRpcCalls.length = 0;

  const unauthRes = await sessionRouteMod.GET();
  assert.equal(unauthRes.status, 401);
  assert.deepEqual(await unauthRes.json(), {
    authenticated: false,
    error: "Authentication required.",
  });
  await assert.rejects(
    () => pageAuthMod.requireSupportPageContext(makePageDeps()),
    /REDIRECT_TO_LOGIN/,
  );

  // 2. Ordinary student -> 403 (not 401, no admin RPC calls, no redirect loop)
  currentUser = { id: "11111111-1111-4111-8111-111111111111", email: "student@example.com" };
  rpcResults = {
    get_support_staff_context: { data: null, error: null },
    has_support_permission: { data: false, error: null },
    is_active_support_staff: { data: false, error: null },
  };
  const studentRes = await sessionRouteMod.GET();
  assert.equal(studentRes.status, 403);
  assert.equal(adminRpcCalls.includes("is_active_staff"), false);
  const studentPageResult = await pageAuthMod.requireSupportPageContext(makePageDeps());
  assert.equal(studentPageResult.authorized, false);
  if (!studentPageResult.authorized) {
    assert.equal(studentPageResult.status, 403);
    assert.equal(studentPageResult.unavailable, false);
  }

  // 3. Admin without support_staff membership -> 403 (admin access does not grant support access)
  currentUser = { id: "22222222-2222-4222-8222-222222222222", email: "admin-only@example.com" };
  rpcResults = {
    get_support_staff_context: { data: null, error: null },
    has_support_permission: { data: false, error: null },
    is_active_support_staff: { data: false, error: null },
  };
  const adminOnlyRes = await sessionRouteMod.GET();
  assert.equal(adminOnlyRes.status, 403);
  const adminOnlyManagerGuard = await pageAuthMod.requireSupportPagePermission(
    "support.team.manage",
    makePageDeps(),
  );
  assert.equal(adminOnlyManagerGuard.authorized, false);
  if (!adminOnlyManagerGuard.authorized) {
    assert.equal(adminOnlyManagerGuard.status, 403);
  }

  // 4. Deactivated support_staff -> immediately denied with 403 on next request
  currentUser = { id: "33333333-3333-4333-8333-333333333333", email: "inactive@example.com" };
  rpcResults = {
    get_support_staff_context: {
      data: {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        user_id: "33333333-3333-4333-8333-333333333333",
        role: "support_manager",
        is_active: false,
        email: "inactive@example.com",
        full_name: "Former Manager",
        username: "former",
        permissions: SUPPORT_ROLE_PERMISSIONS.support_manager,
      },
      error: null,
    },
    has_support_permission: { data: false, error: null },
    is_active_support_staff: { data: false, error: null },
  };
  const inactiveRes = await sessionRouteMod.GET();
  assert.equal(inactiveRes.status, 403);
  const inactivePage = await pageAuthMod.requireSupportPageContext(makePageDeps());
  assert.equal(inactivePage.authorized, false);
  if (!inactivePage.authorized) {
    assert.equal(inactivePage.status, 403);
  }

  // 5. Active support_agent -> allowed on overview, 403 on manager-only route
  currentUser = { id: "44444444-4444-4444-8444-444444444444", email: "agent@example.com" };
  const agentPermissions: readonly SupportPermission[] =
    SUPPORT_ROLE_PERMISSIONS.support_agent;
  rpcResults = {
    get_support_staff_context: {
      data: {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        user_id: "44444444-4444-4444-8444-444444444444",
        role: "support_agent",
        is_active: true,
        email: "agent@example.com",
        full_name: "Agent One",
        username: "agent1",
        permissions: agentPermissions,
      },
      error: null,
    },
    has_support_permission: { data: true, error: null },
  };
  const agentRes = await sessionRouteMod.GET();
  assert.equal(agentRes.status, 200);
  const agentJson = (await agentRes.json()) as {
    authenticated: boolean;
    staff: { role: string; permissions: SupportPermission[] };
  };
  assert.equal(agentJson.authenticated, true);
  assert.equal(agentJson.staff.role, "support_agent");

  const agentOverview = await pageAuthMod.requireSupportPagePermission(
    "support.dashboard.view",
    makePageDeps(),
  );
  assert.equal(agentOverview.authorized, true);

  // Simulate direct access to manager-only page by support_agent
  rpcResults.has_support_permission = { data: false, error: null };
  const agentManagerAttempt = await pageAuthMod.requireSupportPagePermission(
    "support.team.manage",
    makePageDeps(),
  );
  assert.equal(agentManagerAttempt.authorized, false);
  if (!agentManagerAttempt.authorized) {
    assert.equal(agentManagerAttempt.status, 403);
  }

  // Even if RPC wrongly returned true, server context check blocks mismatched permissions
  rpcResults.has_support_permission = { data: true, error: null };
  const agentContextMismatch = await pageAuthMod.requireSupportPagePermission(
    "support.team.manage",
    makePageDeps(),
  );
  assert.equal(agentContextMismatch.authorized, false);
  if (!agentContextMismatch.authorized) {
    assert.equal(agentContextMismatch.status, 403);
  }

  // 6. Active support_manager -> full context + manager-only permission granted
  currentUser = { id: "55555555-5555-4555-8555-555555555555", email: "manager@example.com" };
  rpcResults = {
    get_support_staff_context: {
      data: {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        user_id: "55555555-5555-4555-8555-555555555555",
        role: "support_manager",
        is_active: true,
        email: "manager@example.com",
        full_name: "Manager One",
        username: "manager1",
        permissions: SUPPORT_ROLE_PERMISSIONS.support_manager,
      },
      error: null,
    },
    has_support_permission: { data: true, error: null },
  };
  const managerRes = await sessionRouteMod.GET();
  assert.equal(managerRes.status, 200);
  const managerGuard = await pageAuthMod.requireSupportPagePermission(
    "support.team.manage",
    makePageDeps(),
  );
  assert.equal(managerGuard.authorized, true);
  if (managerGuard.authorized) {
    assert.equal(managerGuard.context.role, "support_manager");
  }

  // 7. PGRST202 (pending migration) -> 500 unavailable, NOT 401/403, no redirect
  rpcResults = {
    get_support_staff_context: {
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    },
    has_support_permission: {
      data: null,
      error: { code: "PGRST202", message: "Could not find the function" },
    },
  };
  const pgrstRes = await sessionRouteMod.GET();
  assert.equal(pgrstRes.status, 500);
  const pgrstJson = (await pgrstRes.json()) as {
    authenticated: boolean;
    error: string;
    unavailable?: boolean;
  };
  assert.equal(pgrstJson.authenticated, false);
  assert.equal(pgrstJson.unavailable, true);
  assert.equal(pgrstJson.error.includes("PGRST202"), false);

  const pgrstPage = await pageAuthMod.requireSupportPagePermission(
    "support.dashboard.view",
    makePageDeps(),
  );
  assert.equal(pgrstPage.authorized, false);
  if (!pgrstPage.authorized) {
    assert.equal(pgrstPage.status, 500);
    assert.equal(pgrstPage.unavailable, true);
  }

  // 8. Generic database error -> 500 (unavailable: false), no internal leak
  rpcResults = {
    get_support_staff_context: {
      data: null,
      error: { code: "XX000", message: "secret postgres internal detail" },
    },
    has_support_permission: {
      data: null,
      error: { code: "XX000", message: "secret postgres internal detail" },
    },
  };
  const dbErrRes = await sessionRouteMod.GET();
  assert.equal(dbErrRes.status, 500);
  const dbErrJson = (await dbErrRes.json()) as {
    authenticated: boolean;
    error: string;
    unavailable?: boolean;
  };
  assert.equal(dbErrJson.unavailable, false);
  assert.equal(dbErrJson.error.includes("secret postgres"), false);
});
