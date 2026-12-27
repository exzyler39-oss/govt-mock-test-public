"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import {
  activateNavigationProfile,
  clearNavigationProfile,
  getCachedNavigationProfile,
  invalidateNavigationProfile,
  loadNavigationProfile,
} from "@/lib/navigation-profile-cache";
import type { UserProfile } from "@/lib/user-profile";

type NavigationProfileContextValue = {
  user: User | null;
  authLoading: boolean;
  profile: UserProfile | null;
  profileUserId: string | null;
  avatarUrl: string | null;
  avatarUserId: string | null;
};

const NavigationProfileContext =
  createContext<NavigationProfileContextValue | null>(null);

export function NavigationProfileProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarUserId, setAvatarUserId] = useState<string | null>(null);
  const observedUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    let authStateReceived = false;
    let observedUserId: string | null = null;

    function applyUser(nextUser: User | null) {
      const nextUserId = nextUser?.id ?? null;
      if (observedUserId !== nextUserId) {
        if (observedUserId) clearNavigationProfile(observedUserId);
        observedUserId = nextUserId;
        observedUserIdRef.current = nextUserId;
        if (nextUserId) activateNavigationProfile(nextUserId);
        const cached = nextUserId
          ? getCachedNavigationProfile(nextUserId)
          : null;
        setProfile(cached?.profile ?? null);
        setProfileUserId(cached ? nextUserId : null);
        setAvatarUrl(cached?.avatarUrl ?? null);
        setAvatarUserId(cached ? nextUserId : null);
      }
      setUser((currentUser) => {
        if (
          currentUser?.id === nextUserId &&
          currentUser?.email === nextUser?.email &&
          currentUser?.user_metadata?.full_name ===
            nextUser?.user_metadata?.full_name &&
          currentUser?.user_metadata?.name === nextUser?.user_metadata?.name
        ) {
          return currentUser;
        }
        return nextUser;
      });
      setAuthLoading(false);
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      authStateReceived = true;
      const expiresAtMs =
        typeof session?.expires_at === "number"
          ? session.expires_at * 1000
          : null;
      if (session?.user && expiresAtMs !== null && expiresAtMs <= Date.now() + 5_000) {
        void supabase.auth
          .refreshSession()
          .then(({ data: refreshed }) => {
            if (!active) return;
            applyUser(refreshed.session?.user ?? null);
          })
          .catch(() => {
            if (!active) return;
            applyUser(null);
          });
        return;
      }
      applyUser(session?.user ?? null);
    });

    async function loadAuthState() {
      try {
        const { data, error } = await supabase.auth.getUser();
        if (!active || authStateReceived) return;
        if (error && error.name !== "AuthSessionMissingError") {
          console.error("Unable to load navigation auth state:", error);
        }
        applyUser(data.user);
      } catch (error) {
        if (!active || authStateReceived) return;
        console.error("Unable to load navigation auth state:", error);
        applyUser(null);
      }
    }

    void loadAuthState();

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void loadNavigationProfile(user)
      .then((result) => {
        if (!active) return;
        setProfile(result.profile);
        setProfileUserId(user.id);
        setAvatarUrl(result.avatarUrl);
        setAvatarUserId(user.id);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message =
          error instanceof Error ? error.message : String(error ?? "");
        if (message && message !== "[object Object]") {
          console.warn("Unable to load navigation profile:", message);
        }
        setProfile(null);
        setProfileUserId(user.id);
        setAvatarUrl(null);
        setAvatarUserId(user.id);
      });

    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    function refreshProfile(event: Event) {
      const detail = (
        event as CustomEvent<{ userId: string | null; fullName?: string }>
      ).detail;
      if (!user || detail?.userId !== user.id) return;

      const fullName = detail.fullName;
      if (typeof fullName === "string") {
        invalidateNavigationProfile(user.id);
        setProfile((current) => ({
          full_name: fullName,
          username: current?.username ?? null,
          avatar_url: current?.avatar_url ?? null,
        }));
        setProfileUserId(user.id);
        return;
      }

      invalidateNavigationProfile(user.id);
      setProfileUserId(null);
      void loadNavigationProfile(user)
        .then((result) => {
          if (observedUserIdRef.current !== user.id) return;
          setProfile(result.profile);
          setProfileUserId(user.id);
          setAvatarUrl(result.avatarUrl);
          setAvatarUserId(user.id);
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : String(error ?? "");
          if (message && message !== "[object Object]") {
            console.warn("Unable to refresh navigation profile:", message);
          }
          if (observedUserIdRef.current === user.id) {
            setProfile(null);
            setProfileUserId(user.id);
          }
        });
    }

    function updateAvatar(event: Event) {
      const detail = (
        event as CustomEvent<{ userId: string | null; avatarUrl: string | null }>
      ).detail;
      if (!user || detail?.userId !== user.id) return;
      setAvatarUrl(detail.avatarUrl);
      setAvatarUserId(user.id);
      invalidateNavigationProfile(user.id);
    }

    window.addEventListener("profile-updated", refreshProfile);
    window.addEventListener("profile-avatar-updated", updateAvatar);
    return () => {
      window.removeEventListener("profile-updated", refreshProfile);
      window.removeEventListener("profile-avatar-updated", updateAvatar);
    };
  }, [user]);

  const value = useMemo(
    () => ({
      user,
      authLoading,
      profile,
      profileUserId,
      avatarUrl,
      avatarUserId,
    }),
    [user, authLoading, profile, profileUserId, avatarUrl, avatarUserId],
  );

  return (
    <NavigationProfileContext.Provider value={value}>
      {children}
    </NavigationProfileContext.Provider>
  );
}

export function useNavigationProfile() {
  const context = useContext(NavigationProfileContext);
  if (!context) {
    throw new Error(
      "useNavigationProfile must be used inside NavigationProfileProvider",
    );
  }
  return context;
}

export function useOptionalNavigationProfile() {
  return useContext(NavigationProfileContext);
}
