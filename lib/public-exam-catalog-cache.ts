import { resilientFetch } from "@/lib/network-resilience";

const PUBLIC_CATALOG_CACHE_MS = 15 * 1000;
const PUBLIC_CATALOG_STALE_MS = 5 * 60 * 1000;
const PUBLIC_CATALOG_STORAGE_KEY = `govt-mock-test:public-exam-catalog:v3:${process.env.NEXT_PUBLIC_SUPABASE_URL ?? "default"}`;
const LEGACY_PUBLIC_CATALOG_STORAGE_KEY = "govt-mock-test:public-exam-catalog:v1";
const LEGACY_PUBLIC_CATALOG_STORAGE_KEY_V2 = `govt-mock-test:public-exam-catalog:v2:${process.env.NEXT_PUBLIC_SUPABASE_URL ?? "default"}`;

type CachedCatalog = {
  value: unknown;
  cachedAt: number;
};

type PublicCatalogCacheState = {
  cachedCatalog: CachedCatalog | null;
  catalogRequest: Promise<unknown> | null;
};

declare global {
  interface Window {
    __govtMockPublicCatalogCache?: PublicCatalogCacheState;
  }
}

function getCacheState(): PublicCatalogCacheState {
  if (typeof window === "undefined") {
    return { cachedCatalog: null, catalogRequest: null };
  }
  return (window.__govtMockPublicCatalogCache ??= {
    cachedCatalog: null,
    catalogRequest: null,
  });
}

function readStoredCatalog(): CachedCatalog | null {
  if (typeof window === "undefined") return null;
  try {
    window.localStorage.removeItem(LEGACY_PUBLIC_CATALOG_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_PUBLIC_CATALOG_STORAGE_KEY_V2);
    const raw = window.localStorage.getItem(PUBLIC_CATALOG_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      !("cachedAt" in parsed) ||
      !("value" in parsed) ||
      typeof parsed.cachedAt !== "number"
    ) {
      window.localStorage.removeItem(PUBLIC_CATALOG_STORAGE_KEY);
      return null;
    }
    if (Date.now() - parsed.cachedAt > PUBLIC_CATALOG_STALE_MS) {
      window.localStorage.removeItem(PUBLIC_CATALOG_STORAGE_KEY);
      return null;
    }
    return { value: parsed.value, cachedAt: parsed.cachedAt };
  } catch {
    return null;
  }
}

function persistStoredCatalog(entry: CachedCatalog) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      PUBLIC_CATALOG_STORAGE_KEY,
      JSON.stringify(entry),
    );
  } catch {
    // Ignore storage quota or private-mode restriction errors.
  }
}

function clearStoredCatalog() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PUBLIC_CATALOG_STORAGE_KEY);
  } catch {
    // Ignore storage access errors.
  }
}

function resolveCurrentEntry(state: PublicCatalogCacheState): CachedCatalog | null {
  if (state.cachedCatalog) {
    if (Date.now() - state.cachedCatalog.cachedAt > PUBLIC_CATALOG_STALE_MS) {
      state.cachedCatalog = null;
      clearStoredCatalog();
      return null;
    }
    return state.cachedCatalog;
  }
  const stored = readStoredCatalog();
  if (stored) {
    state.cachedCatalog = stored;
    return stored;
  }
  return null;
}

export function getCachedPublicExamCatalog(): unknown | null {
  const state = getCacheState();
  const entry = resolveCurrentEntry(state);
  if (!entry) return null;

  const age = Date.now() - entry.cachedAt;
  if (age > PUBLIC_CATALOG_CACHE_MS && !state.catalogRequest) {
    // Stale-while-revalidate quietly in the background without blocking UI.
    void fetchAndCachePublicCatalog(state).catch(() => undefined);
  }
  return entry.value;
}

export function invalidatePublicExamCatalogCache() {
  getCacheState().cachedCatalog = null;
  clearStoredCatalog();
}

function fetchAndCachePublicCatalog(
  state: PublicCatalogCacheState,
): Promise<unknown> {
  if (state.catalogRequest) return state.catalogRequest;

  const request = (async () => {
    const response = await resilientFetch("/api/exams/catalog", {
      cache: "no-cache",
      timeoutMs: 15_000,
      retry: { maxRetries: 2, baseDelayMs: 500, maxDelayMs: 3000 },
    });
    if (!response.ok) {
      throw new Error(`Catalogue request failed (${response.status}).`);
    }
    return (await response.json()) as unknown;
  })()
    .then((value) => {
      const entry: CachedCatalog = { value, cachedAt: Date.now() };
      state.cachedCatalog = entry;
      persistStoredCatalog(entry);
      return value;
    })
    .finally(() => {
      if (state.catalogRequest === request) state.catalogRequest = null;
    });

  state.catalogRequest = request;
  return request;
}

export function loadPublicExamCatalog(forceRefresh = false): Promise<unknown> {
  const state = getCacheState();
  if (!forceRefresh) {
    const entry = resolveCurrentEntry(state);
    if (entry) {
      const age = Date.now() - entry.cachedAt;
      if (age > PUBLIC_CATALOG_CACHE_MS && !state.catalogRequest) {
        void fetchAndCachePublicCatalog(state).catch(() => undefined);
      }
      return Promise.resolve(entry.value);
    }
  }

  return fetchAndCachePublicCatalog(state);
}
