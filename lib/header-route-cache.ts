import type { NotificationItem } from "@/lib/notifications";
import { fetchNotificationsClient } from "@/lib/notifications-client";
import {
  isPremiumMembershipStatusResponse,
  type PremiumMembershipStatusResponse,
} from "@/lib/premium-status";
import { loadPublicExamCatalog } from "@/lib/public-exam-catalog-cache";
import type { StudentWalletSnapshot } from "@/lib/referrals/pricing";

const CACHE_TTL_MS = 120_000;

export type CachedSubscriptionSnapshot = {
  data: unknown;
  cachedAt: number;
};

export type CachedWalletEntry = {
  ownerUserId: string;
  snapshot: StudentWalletSnapshot;
  cachedAt: number;
};

export type CachedNotificationsEntry = {
  ownerKey: string;
  filter: "all" | "unread";
  notifications: NotificationItem[];
  unreadCount: number;
  cachedAt: number;
};

export type CachedProfileEntry = {
  userId: string;
  profile: unknown;
  testHistory: unknown;
  exams: Array<{ id: number; name: string; slug: string; groupName: string }>;
  selectedExamIds: number[];
  savedQuestions: unknown[];
  savedQuestionCount: number | null;
  membership: PremiumMembershipStatusResponse | null;
  fullName: string;
  displayName: string;
  cachedAt: number;
};

export type CachedDashboardAttemptsEntry = {
  ownerUserId: string;
  payload: Record<string, unknown>;
  cachedAt: number;
};

export type CachedDashboardExamsEntry = {
  ownerUserId: string;
  selectedExamIds: number[];
  primaryExamId: number | null;
  catalogExams: Array<{
    id: number;
    name: string;
    slug: string;
    groupName: string;
  }>;
  cachedAt: number;
};

let subscriptionSnapshotCache: CachedSubscriptionSnapshot | null = null;
let subscriptionMembershipCache: {
  membership: PremiumMembershipStatusResponse;
  cachedAt: number;
} | null = null;
let walletSnapshotCache: CachedWalletEntry | null = null;
let notificationsSnapshotCache: CachedNotificationsEntry | null = null;
let profileSnapshotCache: CachedProfileEntry | null = null;
let dashboardAttemptsCache: CachedDashboardAttemptsEntry | null = null;
let dashboardExamsCache: CachedDashboardExamsEntry | null = null;
let dashboardAnalyticsChunkPreloaded = false;
let appClientHydrated = false;

export function markAppClientHydrated() {
  appClientHydrated = true;
}

export function isAppClientHydrated(): boolean {
  return typeof window !== "undefined" && appClientHydrated;
}

const inFlightPrewarms = new Map<string, Promise<void>>();

export function getCachedSubscriptionSnapshot<T>(): T | null {
  if (!isAppClientHydrated() || !subscriptionSnapshotCache) return null;
  if (Date.now() - subscriptionSnapshotCache.cachedAt > CACHE_TTL_MS) {
    return null;
  }
  return subscriptionSnapshotCache.data as T;
}

export function setCachedSubscriptionSnapshot(data: unknown) {
  subscriptionSnapshotCache = { data, cachedAt: Date.now() };
}

export function getCachedSubscriptionMembership(): PremiumMembershipStatusResponse | null {
  if (!isAppClientHydrated() || !subscriptionMembershipCache) return null;
  if (Date.now() - subscriptionMembershipCache.cachedAt > CACHE_TTL_MS) {
    return null;
  }
  return subscriptionMembershipCache.membership;
}

export function setCachedSubscriptionMembership(
  membership: PremiumMembershipStatusResponse | null,
) {
  subscriptionMembershipCache = membership
    ? { membership, cachedAt: Date.now() }
    : null;
}

export function getCachedWalletSnapshot(
  userId: string | null | undefined,
): StudentWalletSnapshot | null {
  if (!isAppClientHydrated() || !userId || !walletSnapshotCache) return null;
  if (walletSnapshotCache.ownerUserId !== userId) return null;
  if (Date.now() - walletSnapshotCache.cachedAt > CACHE_TTL_MS) return null;
  return walletSnapshotCache.snapshot;
}

export function setCachedWalletSnapshot(
  userId: string | null | undefined,
  snapshot: StudentWalletSnapshot,
) {
  if (!userId) return;
  walletSnapshotCache = {
    ownerUserId: userId,
    snapshot,
    cachedAt: Date.now(),
  };
}

export function getCachedNotificationsSnapshot(
  userId: string | null | undefined,
  filter: "all" | "unread",
): { notifications: NotificationItem[]; unreadCount: number } | null {
  if (!isAppClientHydrated() || !userId || !notificationsSnapshotCache) {
    return null;
  }
  if (
    notificationsSnapshotCache.ownerKey !== userId ||
    notificationsSnapshotCache.filter !== filter
  ) {
    return null;
  }
  if (Date.now() - notificationsSnapshotCache.cachedAt > CACHE_TTL_MS) {
    return null;
  }
  return {
    notifications: notificationsSnapshotCache.notifications,
    unreadCount: notificationsSnapshotCache.unreadCount,
  };
}

export function setCachedNotificationsSnapshot(
  userId: string | null | undefined,
  filter: "all" | "unread",
  notifications: NotificationItem[],
  unreadCount: number,
) {
  if (!userId) return;
  notificationsSnapshotCache = {
    ownerKey: userId,
    filter,
    notifications,
    unreadCount,
    cachedAt: Date.now(),
  };
}

export function getCachedProfileSnapshot(
  userId?: string | null,
): CachedProfileEntry | null {
  if (!isAppClientHydrated() || !profileSnapshotCache) return null;
  if (userId && profileSnapshotCache.userId !== userId) return null;
  if (Date.now() - profileSnapshotCache.cachedAt > CACHE_TTL_MS) return null;
  return profileSnapshotCache;
}

export function setCachedProfileSnapshot(entry: Omit<CachedProfileEntry, "cachedAt">) {
  profileSnapshotCache = {
    ...entry,
    cachedAt: Date.now(),
  };
}

export function clearCachedProfileSnapshot() {
  profileSnapshotCache = null;
}

export function clearPrivateHeaderRouteCaches() {
  walletSnapshotCache = null;
  notificationsSnapshotCache = null;
  profileSnapshotCache = null;
  subscriptionMembershipCache = null;
}

export function prewarmHeaderRouteData(
  kind: "subscription" | "wallet" | "notifications" | "profile",
  userId?: string | null,
) {
  if (typeof window === "undefined") return;
  const key = `${kind}:${userId ?? "guest"}`;
  if (inFlightPrewarms.has(key)) return;

  const task = (async () => {
    try {
      if (kind === "subscription") {
        if (!getCachedSubscriptionSnapshot()) {
          const res = await fetch("/api/subscription", { cache: "no-store" });
          if (res.ok) {
            const json: unknown = await res.json();
            setCachedSubscriptionSnapshot(json);
          }
        }
        if (userId && !getCachedSubscriptionMembership()) {
          const res = await fetch("/api/profile/membership", {
            cache: "no-store",
          });
          if (res.ok) {
            const json: unknown = await res.json();
            if (isPremiumMembershipStatusResponse(json)) {
              setCachedSubscriptionMembership(json);
            }
          }
        }
      } else if (kind === "wallet" && userId) {
        if (!getCachedWalletSnapshot(userId)) {
          const res = await fetch("/api/wallet", { cache: "no-store" });
          if (res.ok) {
            const json = (await res.json().catch(() => null)) as {
              snapshot?: StudentWalletSnapshot;
            } | null;
            if (json?.snapshot) {
              setCachedWalletSnapshot(userId, json.snapshot);
            }
          }
        }
      } else if (kind === "notifications" && userId) {
        if (!getCachedNotificationsSnapshot(userId, "all")) {
          const res = await fetchNotificationsClient({
            unreadOnly: false,
            limit: 50,
          });
          if (res.ok) {
            setCachedNotificationsSnapshot(
              userId,
              "all",
              res.notifications,
              res.unreadCount,
            );
          }
        }
      } else if (kind === "profile" && userId) {
        if (!getCachedProfileSnapshot(userId)) {
          const [
            profileRes,
            examsRes,
            catalogRes,
            savedRes,
            membershipRes,
          ] = await Promise.allSettled([
            fetch("/api/profile", { cache: "no-store" }),
            fetch("/api/profile/exams", { cache: "no-store" }),
            loadPublicExamCatalog().catch(() => null),
            fetch("/api/profile/saved-questions", { cache: "no-store" }),
            fetch("/api/profile/membership", { cache: "no-store" }),
          ]);
          const profileJson =
            profileRes.status === "fulfilled" && profileRes.value.ok
              ? ((await profileRes.value.json().catch(() => null)) as {
                  profile?: Record<string, unknown>;
                  testHistory?: Record<string, unknown>;
                } | null)
              : null;
          const examsJson =
            examsRes.status === "fulfilled" && examsRes.value.ok
              ? ((await examsRes.value.json().catch(() => null)) as {
                  exams?: Array<{ examId: number }>;
                } | null)
              : null;
          const savedJson =
            savedRes.status === "fulfilled" && savedRes.value.ok
              ? ((await savedRes.value.json().catch(() => null)) as {
                  questions?: unknown[];
                  totalCount?: number | null;
                } | null)
              : null;
          const membershipJson =
            membershipRes.status === "fulfilled" && membershipRes.value.ok
              ? await membershipRes.value.json().catch(() => null)
              : null;

          const catalogGroups =
            catalogRes.status === "fulfilled" &&
            catalogRes.value &&
            typeof catalogRes.value === "object" &&
            "groups" in catalogRes.value &&
            Array.isArray((catalogRes.value as { groups?: unknown }).groups)
              ? ((catalogRes.value as { groups: Array<Record<string, unknown>> })
                  .groups ?? [])
              : [];
          const examsList: Array<{
            id: number;
            name: string;
            slug: string;
            groupName: string;
          }> = [];
          for (const group of catalogGroups) {
            if (!Array.isArray(group.exams)) continue;
            for (const exam of group.exams) {
              if (
                exam &&
                typeof exam === "object" &&
                typeof (exam as Record<string, unknown>).id === "number" &&
                typeof (exam as Record<string, unknown>).name === "string" &&
                typeof (exam as Record<string, unknown>).slug === "string"
              ) {
                const record = exam as Record<string, unknown>;
                examsList.push({
                  id: record.id as number,
                  name: record.name as string,
                  slug: record.slug as string,
                  groupName:
                    typeof group.name === "string" ? group.name : "Exam",
                });
              }
            }
          }

          if (profileJson?.profile) {
            const rawFullName =
              typeof profileJson.profile.fullName === "string"
                ? profileJson.profile.fullName
                : "Student";
            setCachedProfileSnapshot({
              userId,
              profile: profileJson.profile,
              testHistory: profileJson.testHistory ?? null,
              exams: examsList,
              selectedExamIds: Array.isArray(examsJson?.exams)
                ? examsJson.exams.map((item) => item.examId)
                : [],
              savedQuestions: Array.isArray(savedJson?.questions)
                ? savedJson.questions
                : [],
              savedQuestionCount:
                typeof savedJson?.totalCount === "number"
                  ? savedJson.totalCount
                  : null,
              membership: isPremiumMembershipStatusResponse(membershipJson)
                ? membershipJson
                : null,
              fullName: rawFullName,
              displayName: rawFullName.trim() || "Student",
            });
          }
        }
      }
    } catch {
      // Non-blocking warm-up
    } finally {
      inFlightPrewarms.delete(key);
    }
  })();

  inFlightPrewarms.set(key, task);
}

export function getCachedDashboardAttemptsSnapshot<T>(
  userId: string | null | undefined,
): T | null {
  if (!isAppClientHydrated() || !userId || !dashboardAttemptsCache) return null;
  if (dashboardAttemptsCache.ownerUserId !== userId) return null;
  if (Date.now() - dashboardAttemptsCache.cachedAt > CACHE_TTL_MS) return null;
  return dashboardAttemptsCache.payload as T;
}

export function setCachedDashboardAttemptsSnapshot(
  userId: string | null | undefined,
  payload: Record<string, unknown> | null,
) {
  if (!userId) {
    dashboardAttemptsCache = null;
    return;
  }
  dashboardAttemptsCache = payload
    ? { ownerUserId: userId, payload, cachedAt: Date.now() }
    : null;
}

export function getCachedDashboardExamsSnapshot(
  userId: string | null | undefined,
): CachedDashboardExamsEntry | null {
  if (!isAppClientHydrated() || !userId || !dashboardExamsCache) return null;
  if (dashboardExamsCache.ownerUserId !== userId) return null;
  if (Date.now() - dashboardExamsCache.cachedAt > CACHE_TTL_MS) return null;
  return dashboardExamsCache;
}

export function setCachedDashboardExamsSnapshot(
  entry: Omit<CachedDashboardExamsEntry, "cachedAt"> | null,
) {
  dashboardExamsCache = entry ? { ...entry, cachedAt: Date.now() } : null;
}

export function preloadDashboardAnalyticsChunk(): void {
  if (typeof window === "undefined" || dashboardAnalyticsChunkPreloaded) return;
  dashboardAnalyticsChunkPreloaded = true;
  void import("@/components/dashboard/DashboardAnalytics").catch(() => {
    dashboardAnalyticsChunkPreloaded = false;
  });
}

export function prewarmDashboardRouteData(userId?: string | null): void {
  if (typeof window === "undefined") return;
  preloadDashboardAnalyticsChunk();
  void loadPublicExamCatalog().catch(() => {
    // Non-blocking catalog warm-up
  });
  if (!userId) return;

  const key = `dashboard:${userId}`;
  if (inFlightPrewarms.has(key)) return;

  const task = (async () => {
    try {
      const [examsRes, catalogValue] = await Promise.allSettled([
        fetch("/api/profile/exams", { cache: "no-store" }),
        loadPublicExamCatalog(),
      ]);

      const catalogGroups =
        catalogValue.status === "fulfilled" &&
        catalogValue.value &&
        typeof catalogValue.value === "object" &&
        "groups" in catalogValue.value &&
        Array.isArray((catalogValue.value as { groups?: unknown }).groups)
          ? ((catalogValue.value as { groups: Array<Record<string, unknown>> })
              .groups ?? [])
          : [];
      const catalogExams: Array<{
        id: number;
        name: string;
        slug: string;
        groupName: string;
      }> = [];
      const visitedIds = new Set<number>();
      for (const group of catalogGroups) {
        if (!Array.isArray(group.exams)) continue;
        const groupName = typeof group.name === "string" ? group.name : "Exam";
        const visit = (nodes: unknown[]) => {
          for (const node of nodes) {
            if (!node || typeof node !== "object" || Array.isArray(node)) continue;
            const rec = node as Record<string, unknown>;
            if (
              typeof rec.id === "number" &&
              Number.isSafeInteger(rec.id) &&
              rec.id > 0 &&
              typeof rec.name === "string" &&
              typeof rec.slug === "string" &&
              !visitedIds.has(rec.id)
            ) {
              visitedIds.add(rec.id);
              catalogExams.push({
                id: rec.id,
                name: rec.name,
                slug: rec.slug,
                groupName,
              });
            }
            if (Array.isArray(rec.children)) visit(rec.children);
          }
        };
        visit(group.exams);
      }

      let selectedExamIds: number[] = [];
      let primaryExamId: number | null = null;
      if (examsRes.status === "fulfilled" && examsRes.value.ok) {
        const examsJson = (await examsRes.value.json().catch(() => null)) as {
          exams?: Array<{ examId?: number }>;
          primaryExamId?: number | null;
        } | null;
        if (examsJson && Array.isArray(examsJson.exams)) {
          selectedExamIds = examsJson.exams
            .map((item) => item.examId)
            .filter(
              (id): id is number =>
                typeof id === "number" && Number.isSafeInteger(id) && id > 0,
            );
          primaryExamId =
            typeof examsJson.primaryExamId === "number" &&
            selectedExamIds.includes(examsJson.primaryExamId)
              ? examsJson.primaryExamId
              : null;
          setCachedDashboardExamsSnapshot({
            ownerUserId: userId,
            selectedExamIds,
            primaryExamId,
            catalogExams,
          });
        }
      }

      const attemptsParams = new URLSearchParams({
        page: "1",
        pageSize: "20",
      });
      if (primaryExamId !== null) {
        attemptsParams.set("examId", String(primaryExamId));
      } else if (selectedExamIds.length > 0) {
        attemptsParams.set("examIds", selectedExamIds.join(","));
      }
      const attemptsRes = await fetch(
        `/api/dashboard/attempts?${attemptsParams.toString()}`,
        { cache: "no-store" },
      );
      if (attemptsRes.ok) {
        const attemptsJson = await attemptsRes.json().catch(() => null);
        if (
          attemptsJson &&
          typeof attemptsJson === "object" &&
          !Array.isArray(attemptsJson)
        ) {
          setCachedDashboardAttemptsSnapshot(
            userId,
            attemptsJson as Record<string, unknown>,
          );
        }
      }
    } catch {
      // Non-blocking warm-up
    } finally {
      inFlightPrewarms.delete(key);
    }
  })();

  inFlightPrewarms.set(key, task);
}
