import type { User } from "@supabase/supabase-js";
import {
  getUserProfile,
  type UserProfile,
} from "@/lib/user-profile";
import { createClient } from "@/lib/supabase/client";

export type NavigationProfile = {
  profile: UserProfile | null;
  avatarUrl: string | null;
};

const profileCache = new Map<string, NavigationProfile>();
const profileRequests = new Map<
  string,
  { version: number; promise: Promise<NavigationProfile> }
>();
const profileVersions = new Map<string, number>();
const clearedProfileUsers = new Set<string>();

export function getCachedNavigationProfile(userId: string) {
  return profileCache.get(userId) ?? null;
}

export function invalidateNavigationProfile(userId: string) {
  profileVersions.set(userId, (profileVersions.get(userId) ?? 0) + 1);
  profileCache.delete(userId);
}

export function clearNavigationProfile(userId: string) {
  invalidateNavigationProfile(userId);
  clearedProfileUsers.add(userId);
}

export function activateNavigationProfile(userId: string) {
  clearedProfileUsers.delete(userId);
}

function isJwtOrAuthProfileError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as {
    code?: unknown;
    status?: unknown;
    message?: unknown;
  };
  const code = typeof record.code === "string" ? record.code : "";
  const status = typeof record.status === "number" ? record.status : null;
  const message = typeof record.message === "string" ? record.message : "";
  return (
    code === "PGRST301" ||
    code === "PGRST302" ||
    status === 401 ||
    status === 403 ||
    /jwt expired|invalid jwt|token is expired|unauthorized/i.test(message)
  );
}

function toReadableProfileError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (error && typeof error === "object") {
    const record = error as {
      message?: unknown;
      details?: unknown;
      code?: unknown;
    };
    const parts = [record.code, record.message, record.details].filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
    if (parts.length > 0) {
      return new Error(parts.join(": "));
    }
  }
  return new Error("Profile query failed.");
}

export async function loadNavigationProfile(
  user: User,
): Promise<NavigationProfile> {
  const cached = profileCache.get(user.id);
  if (cached) return cached;

  const existingRequest = profileRequests.get(user.id);
  if (existingRequest) {
    await existingRequest.promise;
    if (existingRequest.version !== (profileVersions.get(user.id) ?? 0)) {
      if (clearedProfileUsers.has(user.id)) {
        return existingRequest.promise;
      }
      if (profileRequests.get(user.id) === existingRequest) {
        profileRequests.delete(user.id);
      }
      return loadNavigationProfile(user);
    }
    return profileCache.get(user.id) ?? existingRequest.promise;
  }

  const requestVersion = profileVersions.get(user.id) ?? 0;
  const request = {
    version: requestVersion,
    promise: (async () => {
      let { data, error } = await getUserProfile(user);
      if (error && isJwtOrAuthProfileError(error)) {
        const { data: refreshed, error: refreshError } =
          await createClient().auth.refreshSession().catch(() => ({
            data: { session: null },
            error: null,
          }));
        if (!refreshError && refreshed?.session?.user?.id === user.id) {
          ({ data, error } = await getUserProfile(user));
        } else {
          return { profile: null, avatarUrl: null };
        }
      }
      if (error) {
        if (isJwtOrAuthProfileError(error)) {
          return { profile: null, avatarUrl: null };
        }
        throw toReadableProfileError(error);
      }

      let avatarUrl: string | null = null;
      const avatarPath = data?.avatar_url;
      if (avatarPath?.startsWith(`${user.id}/`)) {
        const { data: signedAvatar, error: signedUrlError } =
          await createClient()
            .storage.from("avatars")
            .createSignedUrl(avatarPath, 60 * 60);
        if (signedUrlError) {
          console.error(
            "Unable to load navigation profile avatar:",
            signedUrlError,
          );
        } else {
          avatarUrl = signedAvatar.signedUrl;
        }
      }

      const result = { profile: data, avatarUrl };
      if (
        requestVersion === (profileVersions.get(user.id) ?? 0) &&
        !clearedProfileUsers.has(user.id)
      ) {
        profileCache.set(user.id, result);
      }
      return result;
    })(),
  };

  profileRequests.set(user.id, request);
  let result: NavigationProfile;
  try {
    result = await request.promise;
  } finally {
    if (profileRequests.get(user.id) === request) {
      profileRequests.delete(user.id);
    }
  }
  if (requestVersion !== (profileVersions.get(user.id) ?? 0)) {
    if (clearedProfileUsers.has(user.id)) return result;
    return loadNavigationProfile(user);
  }
  return result;
}
