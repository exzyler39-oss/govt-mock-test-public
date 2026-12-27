import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  computeBackoffDelayMs,
  isAbortError,
  isRetryableHttpStatus,
  isTimeoutError,
  resilientFetch,
} from "../lib/network-resilience";

function readRepoFile(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("isRetryableHttpStatus retries transient codes and skips auth/validation 4xx errors", () => {
  for (const status of [408, 429, 500, 502, 503, 504]) {
    assert.equal(isRetryableHttpStatus(status), true, `Expected ${status} retryable`);
  }
  for (const status of [200, 400, 401, 403, 404, 409, 422]) {
    assert.equal(isRetryableHttpStatus(status), false, `Expected ${status} non-retryable`);
  }
});

test("computeBackoffDelayMs enforces exponential ceiling and jitter bounds", () => {
  const minDelay = computeBackoffDelayMs(2, 500, 3000, () => 0);
  const maxDelay = computeBackoffDelayMs(2, 500, 3000, () => 1);
  assert.equal(minDelay, 1300);
  assert.equal(maxDelay, 2000);
  assert.ok(computeBackoffDelayMs(10, 500, 2500, () => 1) <= 2500);
});

test("resilientFetch retries GET on 503 and never retries 401/400/non-idempotent POST", async () => {
  let getAttempts = 0;
  const okAfterTransient = await resilientFetch("/api/test", {
    retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 },
    fetchImpl: async () => {
      getAttempts += 1;
      return new Response(JSON.stringify({ ok: getAttempts > 1 }), {
        status: getAttempts === 1 ? 503 : 200,
      });
    },
  });
  assert.equal(okAfterTransient.status, 200);
  assert.equal(getAttempts, 2);

  let authAttempts = 0;
  const unauthorized = await resilientFetch("/api/test", {
    retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 },
    fetchImpl: async () => {
      authAttempts += 1;
      return new Response("{}", { status: 401 });
    },
  });
  assert.equal(unauthorized.status, 401);
  assert.equal(authAttempts, 1);

  let postAttempts = 0;
  const nonIdempotentPost = await resilientFetch("/api/mutation", {
    method: "POST",
    retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 },
    fetchImpl: async () => {
      postAttempts += 1;
      return new Response("{}", { status: 500 });
    },
  });
  assert.equal(nonIdempotentPost.status, 500);
  assert.equal(postAttempts, 1);

  let idempotentPostAttempts = 0;
  const idempotentPost = await resilientFetch("/api/draft", {
    method: "POST",
    retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 5, idempotent: true },
    fetchImpl: async () => {
      idempotentPostAttempts += 1;
      return new Response("{}", { status: idempotentPostAttempts === 1 ? 502 : 200 });
    },
  });
  assert.equal(idempotentPost.status, 200);
  assert.equal(idempotentPostAttempts, 2);
});

test("resilientFetch times out hung requests and respects caller AbortSignal", async () => {
  await assert.rejects(
    resilientFetch("/api/slow", {
      timeoutMs: 25,
      retry: false,
      fetchImpl: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    }),
    (err) => isTimeoutError(err),
  );

  const callerController = new AbortController();
  callerController.abort();
  await assert.rejects(
    resilientFetch("/api/cancelled", {
      signal: callerController.signal,
      retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 },
      fetchImpl: async () => new Response("{}", { status: 500 }),
    }),
    (err) => isAbortError(err),
  );
});

test("Slow-internet architecture optimizes layout fonts, public caches, deduplication, mock test sync, and Play Together", () => {
  const rootLayout = readRepoFile("app/layout.tsx");
  const nextConfig = readRepoFile("next.config.ts");
  const globalSearchApi = readRepoFile("app/api/global-search/route.ts");
  const testsApi = readRepoFile("app/api/tests/[examSlug]/route.ts");
  const dashboardPage = readRepoFile("app/dashboard/page.tsx");
  const switcher = readRepoFile("components/dashboard/DashboardExamSwitcher.tsx");
  const motionProvider = readRepoFile("components/NavigationMotionProvider.tsx");
  const mockEngine = readRepoFile("components/MockTestEngine.tsx");
  const roomClient = readRepoFile("components/play-together/PlayTogetherRoomClient.tsx");

  assert.match(rootLayout, /display:\s*"swap"/);
  assert.match(nextConfig, /"image\/avif",\s*"image\/webp"/);
  assert.match(globalSearchApi, /export const revalidate\s*=\s*120/);
  assert.match(testsApi, /publicExamTestsCache/);
  assert.match(testsApi, /premium_access_granted:\s*false/);
  assert.match(dashboardPage, /dynamic\(\s*\(\)\s*=>\s*import\("@\/components\/dashboard\/DashboardAnalytics"\)/);
  assert.match(switcher, /loadPublicExamCatalog\(/);
  assert.match(motionProvider, /dataset\.lowData/);
  assert.match(motionProvider, /lowDataMode/);
  assert.match(mockEngine, /data-exam-draft-sync-status/);
  assert.match(mockEngine, /NETWORK_RECONNECTED_EVENT/);
  assert.match(roomClient, /data-play-together-sync-state/);
  assert.match(roomClient, /snapshotInFlightRef/);
});
