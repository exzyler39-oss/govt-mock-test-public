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
  type MutableRefObject,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { getNavigationMotionPath } from "@/lib/navigation-motion";
import {
  computeCounterScaledMorphTransforms,
  getActiveHeaderSpringConfig,
  stepHarmonicSpring,
  type HeaderMorphBox,
} from "@/lib/spring-morph-engine";

export type HeaderSpringRouteKind =
  | "subscription"
  | "wallet"
  | "notifications"
  | "profile";

export type HeaderSpringOrigin = {
  kind: HeaderSpringRouteKind;
  triggerSelector: string;
  sourcePath: string;
  targetPath: string;
  rect: HeaderMorphBox;
};

type SpringPhase = "idle" | "opening" | "dragging" | "closing";

type OpenHeaderRouteInput = {
  kind: HeaderSpringRouteKind;
  anchorElement: HTMLElement | null;
  targetHref: string;
};

type HeaderControlSpringContextValue = {
  isSpringMorphActive: boolean;
  springOpenedPath: string | null;
  openFromHeaderTrigger: (input: OpenHeaderRouteInput) => void;
  registerSurfaceRefs: (
    outerRef: MutableRefObject<HTMLDivElement | null>,
    innerRef: MutableRefObject<HTMLDivElement | null>,
  ) => void;
};

const HeaderControlSpringContext =
  createContext<HeaderControlSpringContextValue | null>(null);

const HEADER_TRIGGER_SELECTORS: Record<HeaderSpringRouteKind, string> = {
  subscription: 'header a[href="/subscription"]',
  wallet:
    'header button[aria-label="Referral wallet"], header a[href="/wallet"]',
  notifications: 'header button[aria-label="Notifications"]',
  profile: 'header a[href="/profile"]',
};

function prefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function measureHeaderHeight(): number {
  if (typeof document === "undefined") return 77;
  const header = document.querySelector("header");
  if (!header) return 0;
  return Math.max(0, Math.round(header.getBoundingClientRect().height));
}

function readTriggerBox(
  element: HTMLElement | null,
  fallbackSelector: string,
): HeaderMorphBox | null {
  if (typeof document === "undefined") return null;
  const target =
    element && element.isConnected
      ? element
      : document.querySelector<HTMLElement>(fallbackSelector);
  if (!target) return null;
  const rect = target.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

function hasHigherPriorityActiveOverlay(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.tagName === "SELECT" ||
      active.isContentEditable)
  ) {
    return true;
  }
  return (
    document.querySelector(
      '[role="dialog"]:not([aria-hidden="true"]), [aria-modal="true"]:not([aria-hidden="true"]), [role="menu"]:not([aria-hidden="true"]), [role="listbox"]:not([aria-hidden="true"])',
    ) !== null
  );
}

export function HeaderControlSpringProvider({
  pathname: propPathname,
  children,
}: {
  pathname?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const routerPathname = usePathname() ?? "/";
  const pathname = propPathname ?? routerPathname;
  const outerSurfaceRef = useRef<HTMLDivElement | null>(null);
  const innerSurfaceRef = useRef<HTMLDivElement | null>(null);
  const originHistoryRef = useRef<HeaderSpringOrigin[]>([]);
  const pendingOpenOriginRef = useRef<HeaderSpringOrigin | null>(null);
  const pathnameRef = useRef(pathname);
  const phaseRef = useRef<SpringPhase>("idle");
  const sequenceRef = useRef(0);
  const backNavigationInFlightRef = useRef(false);
  const cancelPendingAfterCloseRef = useRef<(() => void) | null>(null);
  const springAnimRef = useRef<{
    rafId: number | null;
    waitRafId: number | null;
    safetyTimeoutId: number | null;
    progress: number;
    velocity: number;
  }>({
    rafId: null,
    waitRafId: null,
    safetyTimeoutId: null,
    progress: 1,
    velocity: 0,
  });

  const [isSpringMorphActive, setIsSpringMorphActive] = useState(false);
  const [springOpenedPath, setSpringOpenedPath] = useState<string | null>(null);

  const releaseGlobalLocks = useCallback(() => {
    if (typeof document === "undefined") return;
    if (document.body.style.overflow === "hidden") {
      document.body.style.overflow = "";
    }
    if (document.documentElement.style.overflow === "hidden") {
      document.documentElement.style.overflow = "";
    }
    document.body.style.pointerEvents = "";
    document.documentElement.style.pointerEvents = "";
  }, []);

  const stopSpringLoop = useCallback(() => {
    const anim = springAnimRef.current;
    if (anim.rafId !== null) {
      window.cancelAnimationFrame(anim.rafId);
      anim.rafId = null;
    }
    if (anim.waitRafId !== null) {
      window.cancelAnimationFrame(anim.waitRafId);
      anim.waitRafId = null;
    }
    if (anim.safetyTimeoutId !== null) {
      window.clearTimeout(anim.safetyTimeoutId);
      anim.safetyTimeoutId = null;
    }
    if (cancelPendingAfterCloseRef.current) {
      cancelPendingAfterCloseRef.current();
      cancelPendingAfterCloseRef.current = null;
    }
  }, []);

  const clearSurfaceDomOnly = useCallback(() => {
    const outer = outerSurfaceRef.current;
    const inner = innerSurfaceRef.current;
    if (outer) {
      outer.style.willChange = "auto";
      outer.style.transform = "none";
      outer.style.opacity = "1";
      outer.style.height = "";
      outer.style.overflow = "";
      outer.style.pointerEvents = "";
      outer.removeAttribute("data-header-spring-phase");
    }
    if (inner) {
      inner.style.willChange = "auto";
      inner.style.transform = "none";
      inner.style.pointerEvents = "";
    }
    phaseRef.current = "idle";
    releaseGlobalLocks();
  }, [releaseGlobalLocks]);

  useLayoutEffect(() => {
    const currentPath = pathname;
    const previousPath = pathnameRef.current;
    pathnameRef.current = currentPath;
    backNavigationInFlightRef.current = false;
    releaseGlobalLocks();

    if (
      previousPath !== currentPath &&
      pendingOpenOriginRef.current?.targetPath !== currentPath
    ) {
      sequenceRef.current += 1;
      stopSpringLoop();
      clearSurfaceDomOnly();
      queueMicrotask(() => {
        setIsSpringMorphActive(false);
        setSpringOpenedPath(currentPath);
      });
    }

    return () => {
      if (pendingOpenOriginRef.current?.targetPath !== window.location.pathname) {
        stopSpringLoop();
        clearSurfaceDomOnly();
      }
      releaseGlobalLocks();
    };
  }, [clearSurfaceDomOnly, pathname, releaseGlobalLocks, stopSpringLoop]);

  const registerSurfaceRefs = useCallback(
    (
      outerRef: MutableRefObject<HTMLDivElement | null>,
      innerRef: MutableRefObject<HTMLDivElement | null>,
    ) => {
      outerSurfaceRef.current = outerRef.current;
      innerSurfaceRef.current = innerRef.current;
    },
    [],
  );

  const clearSurfaceTransforms = useCallback(() => {
    clearSurfaceDomOnly();
    setIsSpringMorphActive(false);
  }, [clearSurfaceDomOnly]);

  const findOriginForPath = useCallback(
    (path: string): HeaderSpringOrigin | null => {
      const stack = originHistoryRef.current;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].targetPath === path) {
          return stack[i];
        }
      }
      return null;
    },
    [],
  );

  const popOriginByTarget = useCallback((targetPath: string) => {
    const stack = originHistoryRef.current;
    const index = stack.findLastIndex((entry) => entry.targetPath === targetPath);
    if (index >= 0) {
      stack.splice(index, 1);
    }
  }, []);

  const applyFrameTransform = useCallback(
    (rect: HeaderMorphBox, progress: number, mode: "open" | "close") => {
      const outer = outerSurfaceRef.current;
      const inner = innerSurfaceRef.current;
      if (!outer || !inner) return;
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      const restTop = measureHeaderHeight();
      const relativeBox: HeaderMorphBox = {
        left: rect.left,
        top: rect.top - restTop,
        width: rect.width,
        height: rect.height,
      };
      const { outerTransform, innerCounterTransform, opacity } =
        computeCounterScaledMorphTransforms(relativeBox, vw, vh, progress, mode);
      outer.style.transform = outerTransform;
      outer.style.opacity = String(opacity);
      inner.style.transform = innerCounterTransform;
    },
    [],
  );

  const runSpringLoop = useCallback(
    (
      origin: HeaderSpringOrigin,
      target: 0 | 1,
      initialProgress: number,
      initialVelocity: number,
      onSettled?: () => void,
    ) => {
      const outer = outerSurfaceRef.current;
      const inner = innerSurfaceRef.current;
      if (!outer || !inner) {
        onSettled?.();
        return;
      }

      stopSpringLoop();
      const seq = sequenceRef.current + 1;
      sequenceRef.current = seq;
      const config = getActiveHeaderSpringConfig();
      const anim = springAnimRef.current;
      anim.progress = Math.max(0, Math.min(1, initialProgress));
      anim.velocity = initialVelocity;

      phaseRef.current = target === 1 ? "opening" : "closing";
      outer.setAttribute("data-header-spring-phase", phaseRef.current);
      outer.style.transformOrigin = "top left";
      inner.style.transformOrigin = "top left";
      outer.style.willChange = "transform";
      inner.style.willChange = "transform";
      outer.style.height = "100vh";
      outer.style.overflow = "hidden";

      const mode = target === 1 ? "open" : "close";
      const startRect =
        target === 0
          ? (readTriggerBox(null, origin.triggerSelector) ?? origin.rect)
          : origin.rect;
      applyFrameTransform(startRect, anim.progress, mode);

      let cancelledAfterClose = false;
      cancelPendingAfterCloseRef.current = () => {
        cancelledAfterClose = true;
      };

      const finish = () => {
        if (sequenceRef.current !== seq) return;
        cancelPendingAfterCloseRef.current = null;
        clearSurfaceTransforms();
        if (!cancelledAfterClose) {
          onSettled?.();
        }
      };

      let lastTimestamp = performance.now();
      const tick = (now: number) => {
        if (sequenceRef.current !== seq) return;
        const dtSeconds = (now - lastTimestamp) / 1000;
        lastTimestamp = now;

        const stepResult = stepHarmonicSpring(
          { position: anim.progress, velocity: anim.velocity },
          target,
          config,
          dtSeconds,
        );
        anim.progress = stepResult.position;
        anim.velocity = stepResult.velocity;

        const liveRect =
          target === 0
            ? (readTriggerBox(null, origin.triggerSelector) ?? origin.rect)
            : origin.rect;
        applyFrameTransform(liveRect, anim.progress, mode);

        if (stepResult.settled) {
          anim.rafId = null;
          if (anim.safetyTimeoutId !== null) {
            window.clearTimeout(anim.safetyTimeoutId);
            anim.safetyTimeoutId = null;
          }
          if (target === 1) {
            anim.waitRafId = window.requestAnimationFrame(() => {
              anim.waitRafId = null;
              if (sequenceRef.current !== seq) return;
              anim.waitRafId = window.requestAnimationFrame(() => {
                anim.waitRafId = null;
                finish();
              });
            });
          } else {
            finish();
          }
          return;
        }

        anim.rafId = window.requestAnimationFrame(tick);
      };

      anim.rafId = window.requestAnimationFrame(tick);
      anim.safetyTimeoutId = window.setTimeout(
        () => {
          if (sequenceRef.current !== seq) return;
          stopSpringLoop();
          clearSurfaceTransforms();
          if (!cancelledAfterClose) {
            onSettled?.();
          }
        },
        target === 0 ? 280 : 1200,
      );
    },
    [applyFrameTransform, clearSurfaceTransforms, stopSpringLoop],
  );

  const openFromHeaderTrigger = useCallback(
    ({ kind, anchorElement, targetHref }: OpenHeaderRouteInput) => {
      if (typeof window === "undefined") return;
      const targetPath = getNavigationMotionPath(targetHref);
      if (!targetPath || targetPath === pathnameRef.current) return;

      const rect = readTriggerBox(
        anchorElement,
        HEADER_TRIGGER_SELECTORS[kind],
      );
      if (!rect || rect.top > 140) return;

      const origin: HeaderSpringOrigin = {
        kind,
        triggerSelector: HEADER_TRIGGER_SELECTORS[kind],
        sourcePath: pathnameRef.current,
        targetPath,
        rect,
      };

      popOriginByTarget(targetPath);
      originHistoryRef.current.push(origin);
      if (originHistoryRef.current.length > 12) {
        originHistoryRef.current.shift();
      }
      setSpringOpenedPath(targetPath);

      if (prefersReducedMotion()) {
        pendingOpenOriginRef.current = null;
        return;
      }

      pendingOpenOriginRef.current = origin;
      setIsSpringMorphActive(true);
    },
    [popOriginByTarget],
  );

  // Trigger single-mount harmonic spring synchronously on the first frame the destination page renders.
  useLayoutEffect(() => {
    const pending = pendingOpenOriginRef.current;
    if (!pending || pending.targetPath !== pathname) {
      return;
    }
    pendingOpenOriginRef.current = null;
    if (prefersReducedMotion()) {
      clearSurfaceDomOnly();
      return;
    }
    if (window.scrollY > 0) {
      window.scrollTo(0, 0);
    }
    runSpringLoop(pending, 1, 0, 0);
  }, [clearSurfaceDomOnly, pathname, runSpringLoop]);

  // Left-edge drag / swipe-to-dismiss handing off velocity into spring close.
  useEffect(() => {
    let dragState: {
      active: boolean;
      draggingStarted: boolean;
      origin: HeaderSpringOrigin;
      startX: number;
      startY: number;
      lastX: number;
      lastTime: number;
      velocityPxPerSec: number;
      pointerId: number;
    } | null = null;

    const handlePointerDown = (event: PointerEvent) => {
      if (prefersReducedMotion()) return;
      if (event.button !== 0 || event.clientX > 28) return;
      if (hasHigherPriorityActiveOverlay()) return;

      const origin = findOriginForPath(pathnameRef.current);
      if (!origin) return;

      dragState = {
        active: true,
        draggingStarted: false,
        origin,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastTime: performance.now(),
        velocityPxPerSec: 0,
        pointerId: event.pointerId,
      };
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!dragState || !dragState.active || event.pointerId !== dragState.pointerId) {
        return;
      }

      const dx = event.clientX - dragState.startX;
      const dy = event.clientY - dragState.startY;
      if (!dragState.draggingStarted) {
        if (Math.abs(dy) > Math.abs(dx) * 1.15 && Math.abs(dy) > 10) {
          dragState = null;
          return;
        }
        if (dx < 8) return;

        dragState.draggingStarted = true;
        stopSpringLoop();
        phaseRef.current = "dragging";
        const outer = outerSurfaceRef.current;
        const inner = innerSurfaceRef.current;
        if (outer && inner) {
          outer.setAttribute("data-header-spring-phase", "dragging");
          outer.style.transformOrigin = "top left";
          inner.style.transformOrigin = "top left";
          outer.style.willChange = "transform";
          inner.style.willChange = "transform";
          outer.style.height = "100vh";
          outer.style.overflow = "hidden";
        }
        setIsSpringMorphActive(true);
      }

      const now = performance.now();
      const dt = Math.max(0.008, (now - dragState.lastTime) / 1000);
      dragState.velocityPxPerSec = (event.clientX - dragState.lastX) / dt;
      dragState.lastX = event.clientX;
      dragState.lastTime = now;

      const vw = document.documentElement.clientWidth || window.innerWidth;
      const dragRange = Math.max(220, vw * 0.45);
      const progress = Math.max(0.08, Math.min(1, 1 - dx / dragRange));
      springAnimRef.current.progress = progress;
      const liveRect =
        readTriggerBox(null, dragState.origin.triggerSelector) ??
        dragState.origin.rect;
      applyFrameTransform(liveRect, progress, "close");
    };

    const finishDrag = (event: PointerEvent) => {
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      const completedDrag = dragState;
      dragState = null;
      if (!completedDrag.draggingStarted) return;

      const vw = document.documentElement.clientWidth || window.innerWidth;
      const dragRange = Math.max(220, vw * 0.45);
      const dx = event.clientX - completedDrag.startX;
      const releaseVelocity = -(completedDrag.velocityPxPerSec / dragRange);
      const shouldDismiss =
        dx > 88 || completedDrag.velocityPxPerSec > 320;

      if (shouldDismiss) {
        if (backNavigationInFlightRef.current) {
          stopSpringLoop();
          clearSurfaceTransforms();
          return;
        }
        backNavigationInFlightRef.current = true;
        popOriginByTarget(completedDrag.origin.targetPath);
        setSpringOpenedPath(completedDrag.origin.sourcePath);
        runSpringLoop(
          completedDrag.origin,
          0,
          springAnimRef.current.progress,
          releaseVelocity,
          () => {
            if (window.location.pathname === completedDrag.origin.targetPath) {
              if (window.history.length > 1) {
                router.back();
              } else {
                router.push(completedDrag.origin.sourcePath);
              }
            }
          },
        );
      } else {
        runSpringLoop(
          completedDrag.origin,
          1,
          springAnimRef.current.progress,
          releaseVelocity,
        );
      }
    };

    window.addEventListener("pointerdown", handlePointerDown, { passive: true });
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerup", finishDrag, { passive: true });
    window.addEventListener("pointercancel", finishDrag, { passive: true });
    return () => {
      dragState = null;
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
      releaseGlobalLocks();
    };
  }, [
    applyFrameTransform,
    clearSurfaceTransforms,
    findOriginForPath,
    popOriginByTarget,
    releaseGlobalLocks,
    router,
    runSpringLoop,
    stopSpringLoop,
  ]);

  // Escape dismissal without custom popstate hijacking; Next.js owns URL history.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (hasHigherPriorityActiveOverlay()) return;
      if (backNavigationInFlightRef.current) return;

      const origin = findOriginForPath(pathnameRef.current);
      if (!origin) return;

      event.preventDefault();
      backNavigationInFlightRef.current = true;
      popOriginByTarget(origin.targetPath);
      setSpringOpenedPath(origin.sourcePath);

      if (prefersReducedMotion()) {
        stopSpringLoop();
        clearSurfaceTransforms();
        router.back();
        return;
      }

      runSpringLoop(origin, 0, 1, 0, () => {
        if (window.location.pathname === origin.targetPath) {
          router.back();
        }
      });
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      stopSpringLoop();
      clearSurfaceDomOnly();
    };
  }, [
    clearSurfaceDomOnly,
    clearSurfaceTransforms,
    findOriginForPath,
    popOriginByTarget,
    router,
    runSpringLoop,
    stopSpringLoop,
  ]);

  useEffect(() => stopSpringLoop, [stopSpringLoop]);

  const contextValue = useMemo<HeaderControlSpringContextValue>(
    () => ({
      isSpringMorphActive,
      springOpenedPath,
      openFromHeaderTrigger,
      registerSurfaceRefs,
    }),
    [
      isSpringMorphActive,
      openFromHeaderTrigger,
      registerSurfaceRefs,
      springOpenedPath,
    ],
  );

  return (
    <HeaderControlSpringContext.Provider value={contextValue}>
      {children}
    </HeaderControlSpringContext.Provider>
  );
}

/**
 * Single persistent spring surface mounted once inside AppRouteChrome (never re-keyed).
 * Keeps sticky <SiteNavigation> outside the morphing layer and keeps inner layout unstretched.
 */
export function HeaderSpringSurface({ children }: { children: ReactNode }) {
  const springMorph = useOptionalHeaderSpringMorph();
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    springMorph?.registerSurfaceRefs(outerRef, innerRef);
  }, [springMorph]);

  return (
    <div
      ref={outerRef}
      key="header-spring-surface"
      className="header-spring-morph-surface box-border w-full"
      style={{ transformOrigin: "top left" }}
    >
      <div
        ref={innerRef}
        className="header-spring-morph-inner box-border w-full"
        style={{ transformOrigin: "top left" }}
      >
        {children}
      </div>
    </div>
  );
}

export function useOptionalHeaderSpringMorph():
  | HeaderControlSpringContextValue
  | null {
  return useContext(HeaderControlSpringContext);
}
