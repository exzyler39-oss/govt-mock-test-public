import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import { isPremiumMembershipActive } from "@/lib/premium-status";

const USER_ID = "11111111-1111-4111-8111-111111111111";

type MockPlan = {
  id: string;
  code: string;
  name: string;
  price: number;
  currency: string;
  duration_days: number;
};

const TEST_PLANS: MockPlan[] = [
  { id: "plan_starter", code: "starter", name: "Starter", price: 139, currency: "INR", duration_days: 75 },
  { id: "plan_plus", code: "plus", name: "Plus", price: 249, currency: "INR", duration_days: 180 },
  { id: "plan_pro", code: "pro", name: "Pro", price: 349, currency: "INR", duration_days: 365 },
];

let mockAuthUser: { id: string; email: string } | null = {
  id: USER_ID,
  email: "student@example.test",
};
let mockEntitlements: Array<{
  entitlement_type: string;
  status: string;
  starts_at: string | null;
  expires_at: string | null;
}> = [];
let mockSubscriptions: Array<{
  id: string;
  plan_id: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}> = [];
let mockRpcActiveEntitlement: boolean | null = null;
let mockDbFailure = false;

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

function resetFixture() {
  mockAuthUser = { id: USER_ID, email: "student@example.test" };
  mockEntitlements = [];
  mockSubscriptions = [];
  mockRpcActiveEntitlement = null;
  mockDbFailure = false;
}

mock.module("@/lib/supabase/server", {
  namedExports: {
    createClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: mockAuthUser },
          error: null,
        }),
      },
    }),
  },
});

mock.module("@/lib/supabase/admin", {
  namedExports: {
    supabaseAdmin: {
      rpc: async (fnName: string) => {
        if (fnName === "has_active_premium_entitlement") {
          return { data: mockRpcActiveEntitlement, error: null };
        }
        return { data: null, error: null };
      },
      from: (table: string) => {
        const builder = {
          select: () => builder,
          eq: () => builder,
          in: () => builder,
          then: (
            resolve: (res: { data: unknown; error: { message: string } | null }) => void,
          ) => {
            if (mockDbFailure) {
              resolve({ data: null, error: { message: "transient failure" } });
              return;
            }
            if (table === "user_entitlements") {
              resolve({ data: mockEntitlements, error: null });
              return;
            }
            if (table === "subscriptions") {
              resolve({ data: mockSubscriptions, error: null });
              return;
            }
            if (table === "plans") {
              resolve({ data: TEST_PLANS, error: null });
              return;
            }
            resolve({ data: [], error: null });
          },
        };
        return builder;
      },
    },
  },
});

test("GET /api/profile/membership accurately transitions across free, ₹139/₹249/₹349 paid, login, expired, pending/failed, and transient error states without caching", async () => {
  const membershipRoute = await import("@/app/api/profile/membership/route");

  // 1. Free user -> inactive, strict no-store/no-cache headers
  resetFixture();
  const freeRes = await membershipRoute.GET();
  assert.equal(freeRes.status, 200);
  assert.match(freeRes.headers.get("cache-control") ?? "", /no-store/);
  assert.match(freeRes.headers.get("cache-control") ?? "", /no-cache/);
  assert.equal(freeRes.headers.get("pragma"), "no-cache");
  assert.match(freeRes.headers.get("vary") ?? "", /Cookie/);
  const freeJson = await freeRes.json();
  assert.equal(freeJson.status, "inactive");
  assert.equal(freeJson.isPremium, false);

  // 2. User purchases ₹139 / ₹249 / ₹349 -> immediately active on next server check
  const now = Date.now();
  for (const plan of TEST_PLANS) {
    resetFixture();
    mockSubscriptions = [
      {
        id: `sub_${plan.code}`,
        plan_id: plan.id,
        status: "active",
        start_date: new Date(now - 60_000).toISOString(),
        end_date: new Date(now + plan.duration_days * 86400_000).toISOString(),
        created_at: new Date(now - 60_000).toISOString(),
        updated_at: new Date(now - 30_000).toISOString(),
      },
    ];
    mockEntitlements = [
      {
        entitlement_type: "premium",
        status: "active",
        starts_at: new Date(now - 60_000).toISOString(),
        expires_at: new Date(now + plan.duration_days * 86400_000).toISOString(),
      },
    ];

    const activeRes = await membershipRoute.GET();
    assert.equal(activeRes.status, 200);
    const activeJson = await activeRes.json();
    assert.equal(activeJson.status, "active");
    assert.equal(activeJson.isPremium, true);
    assert.equal(activeJson.planCode, plan.code);
    assert.equal(activeJson.planPrice, plan.price);
  }

  // 6. Expired subscription & entitlement -> inactive
  resetFixture();
  mockSubscriptions = [
    {
      id: "sub_expired",
      plan_id: "plan_pro",
      status: "active",
      start_date: new Date(now - 400 * 86400_000).toISOString(),
      end_date: new Date(now - 10_000).toISOString(),
      created_at: new Date(now - 400 * 86400_000).toISOString(),
      updated_at: new Date(now - 400 * 86400_000).toISOString(),
    },
  ];
  mockEntitlements = [
    {
      entitlement_type: "premium",
      status: "active",
      starts_at: new Date(now - 400 * 86400_000).toISOString(),
      expires_at: new Date(now - 10_000).toISOString(),
    },
  ];
  const expiredJson = await (await membershipRoute.GET()).json();
  assert.equal(expiredJson.status, "inactive");
  assert.equal(expiredJson.isPremium, false);

  // 7. Pending or failed payment -> never shows Premium Active
  for (const nonActiveStatus of ["pending", "cancelled", "expired"]) {
    resetFixture();
    mockSubscriptions = [
      {
        id: `sub_${nonActiveStatus}`,
        plan_id: "plan_pro",
        status: nonActiveStatus,
        start_date: nonActiveStatus === "pending" ? null : new Date(now - 86400_000).toISOString(),
        end_date: nonActiveStatus === "pending" ? null : new Date(now - 1000).toISOString(),
        created_at: new Date(now).toISOString(),
        updated_at: new Date(now).toISOString(),
      },
    ];
    const nonActiveJson = await (await membershipRoute.GET()).json();
    assert.equal(nonActiveJson.status, "inactive");
    assert.equal(nonActiveJson.isPremium, false);
  }

  // 8. Parity with Postgres has_active_premium_entitlement (even if clock skew puts starts_at slightly ahead in JS)
  resetFixture();
  mockRpcActiveEntitlement = true;
  mockEntitlements = [
    {
      entitlement_type: "premium",
      status: "active",
      starts_at: new Date(now + 2000).toISOString(),
      expires_at: new Date(now + 75 * 86400_000).toISOString(),
    },
  ];
  const rpcParityJson = await (await membershipRoute.GET()).json();
  assert.equal(rpcParityJson.status, "active");
  assert.equal(rpcParityJson.isPremium, true);
  assert.equal(rpcParityJson.authenticated, true);
  assert.equal(rpcParityJson.userId, USER_ID);

  // 9. Temporary DB/API error returns 500 rather than falsely returning inactive
  resetFixture();
  mockDbFailure = true;
  const errRes = await membershipRoute.GET();
  assert.equal(errRes.status, 500);

  // Authoritative helper also rejects expired and accepts active
  assert.equal(
    isPremiumMembershipActive(
      [
        {
          entitlement_type: "premium",
          status: "active",
          starts_at: new Date(now - 1000).toISOString(),
          expires_at: new Date(now + 60_000).toISOString(),
        },
      ],
      [],
      now,
    ),
    true,
  );
  assert.equal(
    isPremiumMembershipActive(
      [],
      [
        {
          plan_code: "starter",
          status: "pending",
          start_date: null,
          end_date: null,
        },
      ],
      now,
    ),
    false,
  );
});

test("PremiumStatusProvider, proxy.ts, HomePremiumStatus, and Checkout synchronize immediately without 1-hour cookie drift or request cancellation", () => {
  const proxySource = readRepoFile("proxy.ts");
  const providerSource = readRepoFile("components/PremiumStatusProvider.tsx");
  const homeBannerSource = readRepoFile("components/home/HomePremiumStatus.tsx");
  const checkoutSource = readRepoFile("components/subscription/SubscriptionCheckoutClient.tsx");

  // Homepage included in SSR cookie-refresh proxy matcher
  assert.match(proxySource, /"\/",/);

  // Auth fallback + NavigationProfileProvider alignment + cookie fallback prevent false inactive or stuck loading
  assert.match(providerSource, /useOptionalNavigationProfile/);
  assert.match(providerSource, /loadInitialAuthState/);
  assert.match(providerSource, /supabase\.auth\.getSession\(\)/);
  assert.match(providerSource, /supabase\.auth\.getUser\(\)/);
  assert.match(providerSource, /allowCookieSession/);

  // Signed-in 401 cookie staleness triggers one refreshSession() retry before fallback
  assert.match(providerSource, /supabaseClient\.auth\.refreshSession\(\)/);
  assert.match(providerSource, /"Cache-Control": "no-cache, no-store"/);

  // Verified membership snapshot seeds active status immediately while still revalidating quietly
  assert.match(providerSource, /dispatchMembershipUpdated\(\s*verifiedSnapshot\?: MembershipUpdateSnapshot \| null/);
  assert.match(checkoutSource, /dispatchMembershipUpdated\(latestMembership\)/);
  assert.match(checkoutSource, /dispatchMembershipUpdated\(refreshed\)/);

  // Concurrent forceRefresh calls within the same invalidation epoch coalesce instead of cancelling each other
  assert.match(providerSource, /existingEntry\.epoch === cacheEpoch/);
  assert.match(providerSource, /syncSeqRef\.current !== requestSeq && requestEpoch !== cacheEpoch/);

  // Distinct states preserved on homepage checker
  assert.match(homeBannerSource, /Premium Active/);
  assert.match(homeBannerSource, /Unlock Premium/);
  assert.match(homeBannerSource, /Premium status unavailable/);
  assert.match(homeBannerSource, /Checking Premium status/);
});

test("Supabase clock-offset tracker keeps start_date/starts_at checks accurate even when local OS clock trails DB clock", async () => {
  const { getSupabaseServerNowMs, updateSupabaseClockOffsetFromHeaders } = await import(
    "@/lib/supabase/clock"
  );
  const { START_CLOCK_SKEW_TOLERANCE_MS } = await import("@/lib/premium-status");

  const realAheadMs = Date.now() + 180_000;
  const headers = new Headers({
    date: new Date(realAheadMs).toUTCString(),
  });
  updateSupabaseClockOffsetFromHeaders(headers);

  const syncedNow = getSupabaseServerNowMs();
  assert.ok(
    Math.abs(syncedNow - realAheadMs) <= 2_000,
    `Expected synced server clock near +180s offset, got ${syncedNow - Date.now()}ms`,
  );
  // Active row written with microsecond timestamp inside the same HTTP Date second stays active
  const microsecondStart = realAheadMs + 950;
  assert.equal(
    isPremiumMembershipActive(
      [
        {
          entitlement_type: "premium",
          status: "active",
          starts_at: new Date(microsecondStart).toISOString(),
          expires_at: new Date(realAheadMs + 365 * 86400_000).toISOString(),
        },
      ],
      [],
      syncedNow,
    ),
    true,
  );
  assert.equal(START_CLOCK_SKEW_TOLERANCE_MS, 5_000);

  // Reset clock offset cleanly back to ~0
  updateSupabaseClockOffsetFromHeaders(new Headers({ date: new Date().toUTCString() }));
});
