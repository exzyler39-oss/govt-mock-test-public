"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createClient } from "@/lib/supabase/client";
import { useOptionalNavigationProfile } from "@/components/NavigationProfileProvider";
import {
  NETWORK_RECONNECTED_EVENT,
  resilientFetch,
} from "@/lib/network-resilience";
import { isPremiumMembershipStatusResponse } from "@/lib/premium-status";

export type PremiumStatus =
  | "loading"
  | "active"
  | "inactive"
  | "unavailable";

type PremiumStatusContextValue = {
  status: PremiumStatus;
  refresh: () => void;
};

const PremiumStatusContext =
  createContext<PremiumStatusContextValue | null>(null);

type CachedPremiumStatus = {
  status: "active" | "inactive";
  expiresAt: string | null;
};

export type MembershipUpdateSnapshot = {
  userId?: string | null;
  status?: string;
  isPremium?: boolean;
  expiresAt?: string | null;
};

const premiumStatusCacheKey = "govt-mock-test:premium-status";
const premiumSyncChannelName = "govt-mock-test:membership-sync";
const premiumStatusCache = new Map<string, CachedPremiumStatus>();
const premiumStatusRequests = new Map<
  string,
  { epoch: number; promise: Promise<CachedPremiumStatus> }
>();
let currentPremiumUserId: string | null = null;
let cacheEpoch = 0;

function readCachedActivePremiumStatus(
  userId: string,
): CachedPremiumStatus | null {
  const cached = premiumStatusCache.get(userId);
  if (cached) {
    if (
      cached.status !== "active" ||
      (cached.expiresAt !== null && Date.parse(cached.expiresAt) <= Date.now())
    ) {
      premiumStatusCache.delete(userId);
    } else {
      return cached;
    }
  }

  try {
    const stored = sessionStorage.getItem(`${premiumStatusCacheKey}:${userId}`);
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      !("status" in parsed) ||
      !("expiresAt" in parsed) ||
      parsed.status !== "active" ||
      (parsed.expiresAt !== null && typeof parsed.expiresAt !== "string")
    ) {
      sessionStorage.removeItem(`${premiumStatusCacheKey}:${userId}`);
      return null;
    }

    const cachedStatus = parsed as CachedPremiumStatus;
    if (
      cachedStatus.expiresAt !== null &&
      (!Number.isFinite(Date.parse(cachedStatus.expiresAt)) ||
        Date.parse(cachedStatus.expiresAt) <= Date.now())
    ) {
      sessionStorage.removeItem(`${premiumStatusCacheKey}:${userId}`);
      return null;
    }

    premiumStatusCache.set(userId, cachedStatus);
    return cachedStatus;
  } catch (error) {
    console.warn("Unable to read cached Premium status.", error);
    return null;
  }
}

function clearCachedPremiumStatus(userId?: string) {
  if (userId) {
    premiumStatusCache.delete(userId);
    premiumStatusRequests.delete(userId);
    try {
      sessionStorage.removeItem(`${premiumStatusCacheKey}:${userId}`);
    } catch (error) {
      console.warn("Unable to clear cached Premium status.", error);
    }
    return;
  }

  premiumStatusCache.clear();
  premiumStatusRequests.clear();
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (key && key.startsWith(`${premiumStatusCacheKey}:`)) {
        keysToDelete.push(key);
      }
    }
    keysToDelete.forEach((key) => sessionStorage.removeItem(key));
  } catch (error) {
    console.warn("Unable to clear cached Premium status.", error);
  }
}

export const MEMBERSHIP_UPDATED_EVENT = "govt-mock-test:membership-updated";

export function invalidatePremiumStatusCache() {
  cacheEpoch += 1;
  clearCachedPremiumStatus(currentPremiumUserId ?? undefined);
  if (currentPremiumUserId) {
    clearCachedPremiumStatus();
  }
}

export function dispatchMembershipUpdated(
  verifiedSnapshot?: MembershipUpdateSnapshot | null,
) {
  const snapshotUserId =
    typeof verifiedSnapshot?.userId === "string" && verifiedSnapshot.userId
      ? verifiedSnapshot.userId
      : currentPremiumUserId;
  if (snapshotUserId && !currentPremiumUserId) {
    currentPremiumUserId = snapshotUserId;
  }
  invalidatePremiumStatusCache();
  if (snapshotUserId) {
    currentPremiumUserId = snapshotUserId;
  }
  const isVerifiedActive =
    verifiedSnapshot?.isPremium === true ||
    verifiedSnapshot?.status === "active";
  const normalizedSnapshot: CachedPremiumStatus | null = isVerifiedActive
    ? {
        status: "active",
        expiresAt:
          typeof verifiedSnapshot?.expiresAt === "string"
            ? verifiedSnapshot.expiresAt
            : null,
      }
    : null;
  if (normalizedSnapshot && snapshotUserId) {
    cachePremiumStatus(snapshotUserId, normalizedSnapshot);
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(MEMBERSHIP_UPDATED_EVENT, {
        detail: normalizedSnapshot
          ? { ...normalizedSnapshot, userId: snapshotUserId ?? null }
          : null,
      }),
    );
    try {
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel(premiumSyncChannelName);
        channel.postMessage({
          type: MEMBERSHIP_UPDATED_EVENT,
          ts: Date.now(),
          snapshot: normalizedSnapshot
            ? { ...normalizedSnapshot, userId: snapshotUserId ?? null }
            : null,
        });
        channel.close();
      }
    } catch {
      // Ignore BroadcastChannel unavailability in restricted browser contexts.
    }
  }
}

function cachePremiumStatus(userId: string, value: CachedPremiumStatus) {
  if (value.status !== "active") {
    clearCachedPremiumStatus(userId);
    return;
  }
  premiumStatusCache.set(userId, value);
  try {
    sessionStorage.setItem(
      `${premiumStatusCacheKey}:${userId}`,
      JSON.stringify(value),
    );
  } catch (error) {
    console.warn("Unable to persist cached Premium status.", error);
  }
}

async function fetchServerMembershipPayload(
  supabaseClient: ReturnType<typeof createClient>,
  allowSessionRefreshRetry: boolean,
): Promise<Response> {
  const fetchMembership = () =>
    resilientFetch("/api/profile/membership", {
      cache: "no-store",
      credentials: "same-origin",
      timeoutMs: 12_000,
      retry: { maxRetries: 1, baseDelayMs: 450, maxDelayMs: 2000 },
      headers: {
        "Cache-Control": "no-cache, no-store",
        Pragma: "no-cache",
      },
    });

  let response = await fetchMembership();
  if (response.status === 401 && allowSessionRefreshRetry) {
    try {
      await supabaseClient.auth.refreshSession();
    } catch {
      // Fall back to getUser session check if refresh fails.
      await supabaseClient.auth.getUser().catch(() => null);
    }
    response = await fetchMembership();
  }
  return response;
}

type ResolvedMembershipState = CachedPremiumStatus & {
  userId?: string | null;
  authenticated?: boolean;
};

function loadPremiumStatus(
  userId: string | null,
  forceRefresh = false,
): Promise<ResolvedMembershipState> {
  const requestKey = userId ?? "__cookie_session__";
  if (userId && !forceRefresh) {
    const cached = readCachedActivePremiumStatus(userId);
    if (cached) return Promise.resolve({ ...cached, userId, authenticated: true });
  }

  const existingEntry = premiumStatusRequests.get(requestKey);
  const existingInFlight = existingEntry?.promise;
  if (!forceRefresh && existingInFlight) {
    return existingInFlight;
  }
  if (forceRefresh && existingEntry && existingEntry.epoch === cacheEpoch) {
    return existingEntry.promise;
  }

  const requestEpoch = cacheEpoch;
  const supabase = createClient();
  const request = (async (): Promise<ResolvedMembershipState> => {
    const response = await fetchServerMembershipPayload(supabase, Boolean(userId));
    if (response.status === 401) {
      if (userId) clearCachedPremiumStatus(userId);
      return { status: "inactive", expiresAt: null, userId: null, authenticated: false };
    }
    if (!response.ok) {
      if (userId) clearCachedPremiumStatus(userId);
      throw new Error(`Premium status request failed (${response.status}).`);
    }

    const rawResult: unknown = await response.json();
    if (!isPremiumMembershipStatusResponse(rawResult)) {
      if (userId) clearCachedPremiumStatus(userId);
      throw new Error("Premium status response was invalid.");
    }

    let result = rawResult;
    if (!result.authenticated && userId) {
      try {
        await supabase.auth.refreshSession();
      } catch {
        // Ignore refresh failures and fall back cleanly to inactive state.
      }
      const retryResponse = await fetchServerMembershipPayload(supabase, false);
      if (retryResponse.ok) {
        const retryJson: unknown = await retryResponse.json();
        if (isPremiumMembershipStatusResponse(retryJson)) {
          result = retryJson;
        }
      }
    }
    const resolvedUserId =
      typeof result.userId === "string" && result.userId
        ? result.userId
        : userId;
    const value: CachedPremiumStatus = {
      status: result.isPremium ? "active" : "inactive",
      expiresAt: result.expiresAt,
    };
    if (
      resolvedUserId &&
      requestEpoch === cacheEpoch &&
      (!currentPremiumUserId || currentPremiumUserId === resolvedUserId)
    ) {
      currentPremiumUserId = resolvedUserId;
      cachePremiumStatus(resolvedUserId, value);
    }
    return {
      ...value,
      userId: resolvedUserId ?? null,
      authenticated: result.authenticated,
    };
  })();

  premiumStatusRequests.set(requestKey, { epoch: requestEpoch, promise: request });
  const removeRequest = () => {
    if (premiumStatusRequests.get(requestKey)?.promise === request) {
      premiumStatusRequests.delete(requestKey);
    }
  };
  void request.then(removeRequest, removeRequest);
  return request;
}

export function PremiumStatusProvider({
  children,
}: {
  children: ReactNode;
}) {
  const navProfile = useOptionalNavigationProfile();
  const navUserId = navProfile?.user?.id ?? null;
  const navAuthLoading = navProfile?.authLoading ?? false;
  const [status, setStatus] = useState<PremiumStatus>("loading");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const userIdRef = useRef<string | null>(null);
  const statusRef = useRef<PremiumStatus>("loading");
  const syncSeqRef = useRef(0);
  const lastFocusSyncAtRef = useRef(0);

  const commitStatus = useCallback(
    (nextStatus: PremiumStatus, nextExpiresAt: string | null) => {
      statusRef.current = nextStatus;
      setStatus(nextStatus);
      setExpiresAt(nextExpiresAt);
    },
    [],
  );

  const verifyServerMembership = useCallback(
    (options?: {
      showLoading?: boolean;
      forceRefresh?: boolean;
      allowCookieSession?: boolean;
    }) => {
      const userId = userIdRef.current;
      const allowCookieSession = options?.allowCookieSession ?? true;
      if (!userId && !allowCookieSession) {
        commitStatus("inactive", null);
        return;
      }

      const showLoading = options?.showLoading ?? true;
      const forceRefresh = options?.forceRefresh ?? true;
      const requestEpoch = cacheEpoch;
      const requestSeq = ++syncSeqRef.current;

      if (showLoading) {
        commitStatus("loading", null);
      }

      void loadPremiumStatus(userId, forceRefresh)
        .then((result) => {
          const targetUserId = result.userId ?? userId;
          if (targetUserId && !userIdRef.current) {
            userIdRef.current = targetUserId;
            currentPremiumUserId = targetUserId;
          }
          if (
            (userId && userIdRef.current && userIdRef.current !== userId) ||
            (syncSeqRef.current !== requestSeq && requestEpoch !== cacheEpoch)
          ) {
            return;
          }
          commitStatus(result.status, result.expiresAt);
        })
        .catch((error: unknown) => {
          console.error("Unable to verify Premium status.", error);
          if (
            syncSeqRef.current === requestSeq &&
            statusRef.current !== "active"
          ) {
            if (userId) clearCachedPremiumStatus(userId);
            commitStatus("unavailable", null);
          }
        });
    },
    [commitStatus],
  );

  const refresh = useCallback(() => {
    verifyServerMembership({
      showLoading: statusRef.current !== "active",
      forceRefresh: true,
      allowCookieSession: true,
    });
  }, [verifyServerMembership]);

  const applyAuthenticatedUser = useCallback(
    (nextUserId: string | null, shouldFetchWhenPresent: boolean) => {
      const previousUserId = userIdRef.current;
      if (previousUserId && previousUserId !== nextUserId) {
        clearCachedPremiumStatus(previousUserId);
      }
      userIdRef.current = nextUserId;
      currentPremiumUserId = nextUserId;

      if (!nextUserId) {
        // Verify via SSR cookies once instead of blindly committing inactive when browser auth lags.
        verifyServerMembership({
          showLoading: statusRef.current === "loading",
          forceRefresh: true,
          allowCookieSession: true,
        });
        return;
      }

      if (shouldFetchWhenPresent) {
        const cachedActive = readCachedActivePremiumStatus(nextUserId);
        if (cachedActive) {
          commitStatus("active", cachedActive.expiresAt);
          // Revalidate quietly against authoritative server status in case subscription expired or was cancelled.
          verifyServerMembership({ showLoading: false, forceRefresh: true });
          return;
        }
        verifyServerMembership({
          showLoading: statusRef.current !== "active",
          forceRefresh: true,
        });
      }
    },
    [commitStatus, verifyServerMembership],
  );

  useEffect(() => {
    if (navAuthLoading) return;
    if (navUserId) {
      applyAuthenticatedUser(navUserId, true);
    } else if (userIdRef.current) {
      applyAuthenticatedUser(null, false);
    }
  }, [navAuthLoading, navUserId, applyAuthenticatedUser]);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    let authStateReceived = false;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      authStateReceived = true;
      const nextUserId = session?.user.id ?? null;
      const shouldFetch =
        event === "INITIAL_SESSION" ||
        event === "SIGNED_IN" ||
        event === "USER_UPDATED" ||
        event === "TOKEN_REFRESHED";
      if (!nextUserId && event === "SIGNED_OUT") {
        userIdRef.current = null;
        currentPremiumUserId = null;
        syncSeqRef.current += 1;
        clearCachedPremiumStatus();
        commitStatus("inactive", null);
        return;
      }
      applyAuthenticatedUser(nextUserId, shouldFetch || !nextUserId);
    });

    async function loadInitialAuthState() {
      try {
        const { data } = await supabase.auth.getSession();
        if (!active || authStateReceived) return;
        if (data.session?.user.id) {
          applyAuthenticatedUser(data.session.user.id, true);
          return;
        }
        const { data: userData } = await supabase.auth.getUser();
        if (!active || authStateReceived) return;
        applyAuthenticatedUser(userData.user?.id ?? null, true);
      } catch {
        if (!active || authStateReceived) return;
        applyAuthenticatedUser(null, true);
      }
    }

    void loadInitialAuthState();

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [applyAuthenticatedUser, commitStatus]);

  useEffect(() => {
    function handleMembershipUpdated(event?: Event) {
      const customEvent = event as
        | CustomEvent<(CachedPremiumStatus & { userId?: string | null }) | null>
        | undefined;
      const snapshot = customEvent?.detail;
      if (snapshot?.status === "active") {
        const targetUserId = snapshot.userId ?? userIdRef.current;
        if (targetUserId) {
          userIdRef.current = targetUserId;
          currentPremiumUserId = targetUserId;
          cachePremiumStatus(targetUserId, {
            status: "active",
            expiresAt: snapshot.expiresAt ?? null,
          });
        }
        commitStatus("active", snapshot.expiresAt ?? null);
        verifyServerMembership({
          showLoading: false,
          forceRefresh: true,
          allowCookieSession: true,
        });
        return;
      }

      verifyServerMembership({
        showLoading: statusRef.current !== "active",
        forceRefresh: true,
        allowCookieSession: true,
      });
    }

    function handleFocusOrVisible() {
      if (typeof document !== "undefined" && document.hidden) return;
      if (
        !userIdRef.current &&
        statusRef.current === "inactive" &&
        typeof document !== "undefined" &&
        !document.cookie.includes("sb-")
      ) {
        return;
      }
      const now = Date.now();
      if (now - lastFocusSyncAtRef.current < 4000) return;
      lastFocusSyncAtRef.current = now;
      verifyServerMembership({
        showLoading: statusRef.current === "unavailable",
        forceRefresh: true,
        allowCookieSession: true,
      });
    }

    function handleNetworkReconnected() {
      if (
        statusRef.current === "unavailable" ||
        statusRef.current === "loading"
      ) {
        verifyServerMembership({
          showLoading: statusRef.current === "loading",
          forceRefresh: true,
          allowCookieSession: true,
        });
      }
    }

    function handlePageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      verifyServerMembership({
        showLoading: false,
        forceRefresh: true,
        allowCookieSession: true,
      });
    }

    window.addEventListener(MEMBERSHIP_UPDATED_EVENT, handleMembershipUpdated);
    window.addEventListener(NETWORK_RECONNECTED_EVENT, handleNetworkReconnected);
    window.addEventListener("focus", handleFocusOrVisible);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleFocusOrVisible);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(premiumSyncChannelName);
        channel.onmessage = (
          message: MessageEvent<{
            snapshot?: (CachedPremiumStatus & { userId?: string | null }) | null;
          }>,
        ) => {
          const snapshot = message.data?.snapshot;
          if (snapshot?.status === "active") {
            const targetUserId = snapshot.userId ?? userIdRef.current;
            if (targetUserId) {
              userIdRef.current = targetUserId;
              currentPremiumUserId = targetUserId;
              cachePremiumStatus(targetUserId, {
                status: "active",
                expiresAt: snapshot.expiresAt ?? null,
              });
            }
            commitStatus("active", snapshot.expiresAt ?? null);
            verifyServerMembership({
              showLoading: false,
              forceRefresh: true,
              allowCookieSession: true,
            });
            return;
          }
          handleMembershipUpdated();
        };
      }
    } catch {
      channel = null;
    }

    return () => {
      window.removeEventListener(
        MEMBERSHIP_UPDATED_EVENT,
        handleMembershipUpdated,
      );
      window.removeEventListener(
        NETWORK_RECONNECTED_EVENT,
        handleNetworkReconnected,
      );
      window.removeEventListener("focus", handleFocusOrVisible);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleFocusOrVisible);
      channel?.close();
    };
  }, [commitStatus, verifyServerMembership]);

  useEffect(() => {
    if (status !== "active" || !expiresAt) return;
    const expiryTime = Date.parse(expiresAt);
    if (!Number.isFinite(expiryTime)) return;
    const delay = Math.min(
      Math.max(expiryTime - Date.now() + 1000, 1000),
      2_147_000_000,
    );
    const timeoutId = window.setTimeout(refresh, delay);
    return () => window.clearTimeout(timeoutId);
  }, [expiresAt, refresh, status]);

  return (
    <PremiumStatusContext.Provider value={{ status, refresh }}>
      {children}
    </PremiumStatusContext.Provider>
  );
}

export function usePremiumStatus() {
  const context = useContext(PremiumStatusContext);
  if (!context) {
    throw new Error("usePremiumStatus must be used inside PremiumStatusProvider");
  }
  return context;
}

export function useOptionalPremiumStatus() {
  return useContext(PremiumStatusContext);
}
