"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { LinkProps } from "next/link";
import { LayoutGroup, MotionConfig } from "framer-motion";
import { usePathname, useRouter } from "next/navigation";
import {
  getNavigationMotionPath,
  resolveCenterNavTransition,
} from "@/lib/navigation-motion";
import { getNetworkProfile } from "@/lib/network-resilience";
import { spatialSpring } from "@/lib/spatial-motion";
import { ExamCardFlipProvider } from "@/components/motion/ExamCardFlipMorph";
import { HeaderControlSpringProvider } from "@/components/motion/HeaderControlSpringMorph";
import { markAppClientHydrated } from "@/lib/header-route-cache";

export type NavigationDirection = "forward" | "backward";
export type NavigationKind = "route" | "nav" | "shared";
export type NavigationOrigin = {
  x: number;
  y: number;
};

type NavigationMotionContextValue = {
  prefetchAllowed: boolean;
  priorityPrefetchAllowed: boolean;
  lowDataMode: boolean;
  prefetchRoute: (href: string, priority?: boolean) => void;
  navigate: (
    event: NavigationEvent,
    href: LinkProps["href"],
    options: NavigateOptions,
  ) => void;
  markNavigation: (
    direction: NavigationDirection,
    hasSharedSource?: boolean,
    kind?: NavigationKind,
    origin?: NavigationOrigin | null,
  ) => void;
};

type NavigationRouteTransitionValue = {
  direction: NavigationDirection;
  hasSharedSource: boolean;
  navigationKind: NavigationKind;
  navigationOrigin: NavigationOrigin | null;
  exitingDirection: NavigationDirection | null;
  exitingKind: NavigationKind | null;
};

const prefetchedRoutesBySourcePath = new Map<string, Set<string>>();

type NavigateOptions = {
  replace?: boolean;
  scroll?: boolean;
};

type NavigationEvent = {
  preventDefault: () => void;
};

type NetworkConnection = EventTarget & {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
};

type NavigatorWithConnection = Navigator & {
  connection?: NetworkConnection;
};

function shouldAllowPrefetch() {
  const profile = getNetworkProfile();
  return !profile.isSlowConnection;
}

function shouldAllowPriorityPrefetch() {
  const profile = getNetworkProfile();
  return !profile.isVerySlowConnection;
}

function isLowDataEnvironment() {
  return getNetworkProfile().isSlowConnection;
}

const NavigationMotionContext =
  createContext<NavigationMotionContextValue | null>(null);
const NavigationRouteTransitionContext =
  createContext<NavigationRouteTransitionValue | null>(null);

export function NavigationMotionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [prefetchAllowed, setPrefetchAllowed] = useState(() =>
    typeof navigator !== "undefined" && shouldAllowPrefetch(),
  );
  const [priorityPrefetchAllowed, setPriorityPrefetchAllowed] = useState(() =>
    typeof navigator !== "undefined" && shouldAllowPriorityPrefetch(),
  );
  const [lowDataMode, setLowDataMode] = useState(() =>
    typeof navigator !== "undefined" && isLowDataEnvironment(),
  );
  const [direction, setDirection] = useState<NavigationDirection>("forward");
  const [hasSharedSource, setHasSharedSource] = useState(false);
  const [navigationKind, setNavigationKind] = useState<NavigationKind>("route");
  const [navigationOrigin, setNavigationOrigin] =
    useState<NavigationOrigin | null>(null);
  const [exitingState, setExitingState] = useState<{
    sourcePath: string;
    direction: NavigationDirection;
    kind: NavigationKind;
  } | null>(null);
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const exitClearTimeoutRef = useRef<number | null>(null);
  const pendingDirectionRef = useRef<{
    direction: NavigationDirection;
    hasSharedSource: boolean;
    kind: NavigationKind;
    origin: NavigationOrigin | null;
    expiresAt: number;
  } | null>(null);
  const prefetchScope = useRef(pathname);

  useLayoutEffect(() => {
    if (prefetchScope.current !== pathname) {
      const previousPath = prefetchScope.current;
      prefetchedRoutesBySourcePath.delete(previousPath);
      prefetchScope.current = pathname;

      const pending = pendingDirectionRef.current;
      const validPending = pending && pending.expiresAt >= Date.now() ? pending : null;
      pendingDirectionRef.current = null;
      const navFallback =
        !validPending ? resolveCenterNavTransition(previousPath, pathname) : null;
      queueMicrotask(() => {
        setExitingState(null);
        if (validPending) {
          setDirection(validPending.direction);
          setHasSharedSource(validPending.hasSharedSource);
          setNavigationKind(validPending.kind);
          setNavigationOrigin(validPending.origin);
        } else if (navFallback) {
          setDirection(navFallback.direction);
          setHasSharedSource(false);
          setNavigationKind("nav");
          setNavigationOrigin(null);
        } else {
          setDirection("backward");
          setHasSharedSource(false);
          setNavigationKind("route");
          setNavigationOrigin(null);
        }
      });
    }
    if (exitClearTimeoutRef.current !== null) {
      window.clearTimeout(exitClearTimeoutRef.current);
      exitClearTimeoutRef.current = null;
    }
  }, [pathname]);

  const markNavigation = useCallback(
    (
      nextDirection: NavigationDirection,
      nextHasSharedSource = false,
      nextKind?: NavigationKind,
      nextOrigin: NavigationOrigin | null = null,
    ) => {
      const resolvedKind: NavigationKind =
        nextKind ?? (nextHasSharedSource ? "shared" : "route");
      pendingDirectionRef.current = {
        direction: nextDirection,
        hasSharedSource: nextHasSharedSource,
        kind: resolvedKind,
        origin: nextOrigin,
        expiresAt: Date.now() + 8000,
      };
      if (exitClearTimeoutRef.current !== null) {
        window.clearTimeout(exitClearTimeoutRef.current);
      }
      if (
        !lowDataMode &&
        resolvedKind !== "shared" &&
        typeof window !== "undefined" &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        setExitingState({
          sourcePath: pathname,
          direction: nextDirection,
          kind: resolvedKind,
        });
        exitClearTimeoutRef.current = window.setTimeout(() => {
          exitClearTimeoutRef.current = null;
          setExitingState(null);
        }, 480);
      }
    },
    [lowDataMode, pathname],
  );

  const prefetchRoute = useCallback(
    (href: string, priority = false) => {
      if (
        (!prefetchAllowed && !(priority && priorityPrefetchAllowed)) ||
        !getNavigationMotionPath(href)
      ) {
        return;
      }

      let prefetchedRoutes = prefetchedRoutesBySourcePath.get(pathname);
      if (!prefetchedRoutes) {
        prefetchedRoutes = new Set<string>();
        prefetchedRoutesBySourcePath.set(pathname, prefetchedRoutes);
      }
      if (prefetchedRoutes.has(href)) return;

      prefetchedRoutes.add(href);
      router.prefetch(href);
    },
    [pathname, prefetchAllowed, priorityPrefetchAllowed, router],
  );

  const navigate = useCallback<NavigationMotionContextValue["navigate"]>(
    (event, href, options) => {
      // Allow Next.js Link to execute non-blocking client navigation immediately on first click
      // without cancelling the event or gating rapid route switches behind startViewTransition.
      void event;
      void href;
      void options;
    },
    [],
  );

  useEffect(() => {
    markAppClientHydrated();
    const connection = (navigator as NavigatorWithConnection).connection;
    const updatePrefetch = () => {
      const nextLowData = isLowDataEnvironment();
      setPrefetchAllowed(shouldAllowPrefetch());
      setPriorityPrefetchAllowed(shouldAllowPriorityPrefetch());
      setLowDataMode(nextLowData);
      if (typeof document !== "undefined") {
        document.documentElement.dataset.lowData = nextLowData ? "true" : "false";
      }
    };

    updatePrefetch();
    window.addEventListener("online", updatePrefetch);
    window.addEventListener("offline", updatePrefetch);
    connection?.addEventListener("change", updatePrefetch);

    return () => {
      window.removeEventListener("online", updatePrefetch);
      window.removeEventListener("offline", updatePrefetch);
      connection?.removeEventListener("change", updatePrefetch);
    };
  }, []);

  const contextValue = useMemo(
    () => ({
      prefetchAllowed,
      priorityPrefetchAllowed,
      lowDataMode,
      prefetchRoute,
      markNavigation,
      navigate,
    }),
    [
      prefetchAllowed,
      priorityPrefetchAllowed,
      lowDataMode,
      prefetchRoute,
      markNavigation,
      navigate,
    ],
  );
  const exitingDirection =
    exitingState && exitingState.sourcePath === pathname
      ? exitingState.direction
      : null;
  const exitingKind =
    exitingState && exitingState.sourcePath === pathname
      ? exitingState.kind
      : null;

  const routeTransitionValue = useMemo(
    () => ({
      direction,
      hasSharedSource,
      navigationKind,
      navigationOrigin,
      exitingDirection,
      exitingKind,
    }),
    [
      direction,
      hasSharedSource,
      navigationKind,
      navigationOrigin,
      exitingDirection,
      exitingKind,
    ],
  );

  return (
    <NavigationMotionContext.Provider value={contextValue}>
      <NavigationRouteTransitionContext.Provider value={routeTransitionValue}>
        <MotionConfig transition={spatialSpring} reducedMotion="user">
          <LayoutGroup id="app-spatial">
            <ExamCardFlipProvider pathname={pathname}>
              <HeaderControlSpringProvider pathname={pathname}>
                {children}
              </HeaderControlSpringProvider>
            </ExamCardFlipProvider>
          </LayoutGroup>
        </MotionConfig>
      </NavigationRouteTransitionContext.Provider>
    </NavigationMotionContext.Provider>
  );
}

export function useNavigationMotion() {
  const context = useContext(NavigationMotionContext);
  if (!context) {
    throw new Error(
      "useNavigationMotion must be used inside NavigationMotionProvider",
    );
  }
  return context;
}

export function useNavigationRouteTransition() {
  const context = useContext(NavigationRouteTransitionContext);
  if (!context) {
    throw new Error(
      "useNavigationRouteTransition must be used inside NavigationMotionProvider",
    );
  }
  return context;
}
