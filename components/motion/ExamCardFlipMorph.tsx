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
  type ComponentProps,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import MotionLink from "@/components/MotionLink";
import {
  CatalogCardIcon,
  type CatalogCardIconVariant,
} from "@/components/ExamCatalogIcon";
import { getNavigationMotionPath } from "@/lib/navigation-motion";
import { loadPublicExamCatalog } from "@/lib/public-exam-catalog-cache";
import {
  EXAM_FLIP_DURATION_MS,
  EXAM_FLIP_EASING,
  computeExamFlipInverseTransform,
  prefersExamFlipReducedMotion,
  type ExamFlipRect,
} from "@/lib/exam-flip-morph";

export {
  EXAM_FLIP_DURATION_MS,
  EXAM_FLIP_EASING,
  computeExamFlipInverseTransform,
  prefersExamFlipReducedMotion,
  type ExamFlipRect,
};

export type ExamFlipPreviewCardItem = {
  id: string | number;
  eyebrow: string;
  title: string;
  description: string;
  ctaLabel: string;
  iconVariant?: CatalogCardIconVariant;
  accentTone?: "violet" | "cyan";
};

export type ExamFlipPreviewPayload = {
  backLabel: string;
  eyebrow: string;
  title: string;
  description: string;
  directorySubtitle?: string;
  sectionEyebrow?: string;
  sectionTitle?: string;
  sectionDescription?: string;
  gridVariant: "exams" | "paths" | "categories" | "placeholders";
  isStateSelector?: boolean;
  cards: ExamFlipPreviewCardItem[];
};

export type ExamFlipCardOrigin = {
  cardId: string;
  sourcePath: string;
  targetPath: string;
  rect: ExamFlipRect;
  scrollY: number;
  headerHeight: number;
  preview: ExamFlipPreviewPayload;
};

type FlipMorphPhase = "hidden" | "opening" | "closing";

type FlipMorphViewState = {
  phase: FlipMorphPhase;
  origin: ExamFlipCardOrigin | null;
  sequence: number;
};

type OpenCardInput = {
  element: HTMLElement;
  cardId: string;
  targetHref: string;
  preview: ExamFlipPreviewPayload;
};

type ExamCardFlipContextValue = {
  isMorphActive: boolean;
  flipOpenedPath: string | null;
  openFromCard: (input: OpenCardInput) => void;
  notifyBackNavigation: (targetHref?: string) => void;
};

const ExamCardFlipContext = createContext<ExamCardFlipContextValue | null>(
  null,
);

function measureHeaderHeight(): number {
  if (typeof document === "undefined") return 77;
  const header = document.querySelector("header");
  if (!header) return 0;
  return Math.max(0, Math.round(header.getBoundingClientRect().height));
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

function findLiveFlipCard(cardId: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const safeSelectorId =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(cardId)
      : cardId.replace(/["\\]/g, "\\$&");
  return document.querySelector<HTMLElement>(
    `[data-exam-flip-id="${safeSelectorId}"]`,
  );
}

function queryLiveCardRect(
  cardId: string,
  fallbackRect: ExamFlipRect,
  expectedScrollY: number,
): ExamFlipRect {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return fallbackRect;
  }
  const candidate = findLiveFlipCard(cardId);
  if (!candidate) {
    return fallbackRect;
  }

  const rect = candidate.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return fallbackRect;
  }

  const scrollSettled = Math.abs(window.scrollY - expectedScrollY) <= 56;
  const inViewport = rect.bottom > 0 && rect.top < window.innerHeight;
  if (scrollSettled || inViewport) {
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    };
  }
  return fallbackRect;
}

function isDestinationContentReady(targetPath: string): boolean {
  if (typeof document === "undefined") return true;
  if (targetPath.startsWith("/exams/catalog")) {
    return (
      document.querySelector('[data-exam-catalog-content-ready="true"]') !==
      null
    );
  }
  return (
    document.querySelector(
      '[data-route-flip="true"] main:not([aria-busy="true"])',
    ) !== null
  );
}

function ExamFlipContextHeader({
  preview,
  hiddenSpacer = false,
}: {
  preview: ExamFlipPreviewPayload;
  hiddenSpacer?: boolean;
}) {
  const isContextPage = preview.gridVariant !== "placeholders";
  return (
    <div
      aria-hidden={hiddenSpacer || undefined}
      className={`mb-6 ${hiddenSpacer ? "invisible" : ""} ${
        isContextPage
          ? "relative isolate overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0a1426] p-5 sm:p-7 lg:p-8"
          : ""
      }`}
    >
      {isContextPage && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 opacity-70"
          style={{
            background:
              "radial-gradient(ellipse at 86% 8%, rgba(34, 211, 238, .10), transparent 38%), linear-gradient(115deg, rgba(15, 23, 42, .15), transparent 62%)",
          }}
        />
      )}
      <div
        className={
          isContextPage
            ? "relative z-10 flex min-w-0 items-center justify-between gap-6"
            : ""
        }
      >
        <div className={isContextPage ? "min-w-0 flex-1" : ""}>
          <span className="text-sm font-semibold text-cyan-200">
            ← {preview.backLabel}
          </span>
          <p className="mt-5 text-[10px] font-bold tracking-[0.24em] text-cyan-300">
            {preview.eyebrow}
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-white sm:text-4xl">
            {preview.title}
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">
            {preview.description}
          </p>
        </div>
        {isContextPage && preview.directorySubtitle && (
          <div className="hidden w-56 shrink-0 items-center gap-4 rounded-2xl border border-white/[0.07] bg-slate-950/25 p-4 sm:flex">
            <span
              aria-hidden="true"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-cyan-300/15 bg-cyan-300/[0.06] text-cyan-200"
            >
              <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6">
                <path
                  d="M5 6.5h5.5v5.5H5zM13.5 12h5.5v5.5h-5.5zM10.5 9.25h3m-1.5 0V12"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx="18"
                  cy="6"
                  r="2"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <path
                  d="M10.5 15h3"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <span className="min-w-0">
              <span className="block text-[10px] font-bold tracking-[0.16em] text-cyan-200">
                EXAM DIRECTORY
              </span>
              <span className="mt-1 block text-xs leading-5 text-slate-400">
                {preview.directorySubtitle}
              </span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function ExamFlipDirectoryOverlayBody({
  origin,
  pinHeaderExternally,
}: {
  origin: ExamFlipCardOrigin;
  pinHeaderExternally: boolean;
}) {
  const { preview, headerHeight } = origin;

  return (
    <div style={{ paddingTop: `${headerHeight}px` }}>
      <main className="min-h-screen bg-[#020617] px-4 py-10 text-white sm:px-8 sm:py-14">
        <div className="mx-auto w-full max-w-7xl">
          <ExamFlipContextHeader
            preview={preview}
            hiddenSpacer={pinHeaderExternally}
          />

          {preview.isStateSelector ? (
            <>
              <section className="mb-6 rounded-3xl border border-amber-200/15 bg-amber-200/[0.04] p-5 sm:p-6">
                <span className="block text-sm font-bold text-amber-100">
                  Select your state
                </span>
                <div className="mt-3 flex min-h-12 w-full max-w-md items-center rounded-xl border border-white/10 bg-[#0b1629] px-4 text-sm text-white">
                  Choose a state
                </div>
                <p className="mt-2 text-sm text-slate-400">
                  Choose a state to browse its exam families and available exams.
                </p>
              </section>
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-8 text-sm text-slate-300">
                Select a state to view its configured exam families.
              </div>
            </>
          ) : preview.gridVariant === "placeholders" ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }, (_, index) => (
                <div
                  key={index}
                  className="min-h-44 rounded-3xl border border-white/[0.08] bg-white/[0.03] p-5"
                >
                  <div className="h-5 w-36 rounded bg-white/[0.07]" />
                  <div className="mt-3 h-4 w-24 rounded bg-white/[0.05]" />
                  <div className="mt-8 h-9 w-28 rounded-xl bg-white/[0.07]" />
                </div>
              ))}
            </div>
          ) : (
            <section className="relative isolate overflow-hidden rounded-3xl border border-white/[0.08] bg-[#081224] p-4 sm:p-6 lg:p-7">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-200/30 to-transparent"
              />
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.07] pb-4 sm:mb-6 sm:pb-5">
                <div>
                  <p className="text-[10px] font-bold tracking-[0.18em] text-cyan-200">
                    {preview.sectionEyebrow}
                  </p>
                  <h2 className="mt-1 text-lg font-bold text-white sm:text-xl">
                    {preview.sectionTitle}
                  </h2>
                </div>
                <p className="max-w-md text-xs leading-5 text-slate-400 sm:text-sm">
                  {preview.sectionDescription}
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {preview.cards.map((card, index) => {
                  const isCyan = card.accentTone === "cyan";
                  return (
                    <div
                      key={card.id}
                      className={`flex ${
                        preview.gridVariant === "categories"
                          ? "min-h-[215px] p-5 sm:p-6"
                          : "min-h-[200px] p-5"
                      } flex-col rounded-2xl border border-white/[0.09] bg-[#0b1629]`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span
                          className={`inline-flex items-center gap-2 text-[10px] font-bold tracking-[0.16em] ${
                            isCyan ? "text-cyan-200" : "text-violet-200"
                          }`}
                        >
                          {preview.gridVariant === "categories" && (
                            <span className="font-mono text-slate-500">
                              {String(index + 1).padStart(2, "0")}
                            </span>
                          )}
                          {card.eyebrow}
                        </span>
                        {card.iconVariant && (
                          <CatalogCardIcon variant={card.iconVariant} />
                        )}
                      </div>
                      <h3
                        className={
                          preview.gridVariant === "categories"
                            ? "mt-5 text-xl font-bold leading-tight text-white"
                            : preview.gridVariant === "paths"
                              ? "mt-4 text-2xl font-bold text-white"
                              : "mt-3 text-xl font-bold leading-tight text-white sm:text-2xl"
                        }
                      >
                        {card.title}
                      </h3>
                      <p
                        className={`mt-2 text-sm text-slate-400 ${
                          preview.gridVariant === "exams"
                            ? "leading-5"
                            : preview.gridVariant === "paths"
                              ? "min-h-10 leading-6"
                              : "leading-6"
                        }`}
                      >
                        {card.description}
                      </p>
                      <span
                        className={`${
                          preview.gridVariant === "paths"
                            ? "mt-5 inline-flex border-t-0 pt-0"
                            : "mt-auto flex items-center justify-between border-t border-white/[0.07] pt-4"
                        } text-sm font-semibold ${
                          isCyan ? "text-cyan-200" : "text-violet-200"
                        }`}
                      >
                        {card.ctaLabel}
                        <span aria-hidden="true" className={preview.gridVariant === "paths" ? "ml-2" : ""}>→</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

export function ExamCardFlipProvider({
  pathname: propPathname,
  children,
}: {
  pathname?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const routerPathname = usePathname() ?? "/";
  const pathname = propPathname ?? routerPathname;
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const originHistoryRef = useRef<ExamFlipCardOrigin[]>([]);
  const pathnameRef = useRef(pathname);
  const sequenceRef = useRef(0);
  const viewPhaseRef = useRef<FlipMorphPhase>("hidden");
  const activeOriginTargetRef = useRef<string | null>(null);
  const hasReachedTargetRef = useRef(false);
  const backNavigationInFlightRef = useRef(false);
  const activeTimersRef = useRef<{
    raf1: number | null;
    raf2: number | null;
    fallbackTimeout: number | null;
    waitFrames: number | null;
    waitFramesInner: number | null;
    removeTransitionListener: (() => void) | null;
  }>({
    raf1: null,
    raf2: null,
    fallbackTimeout: null,
    waitFrames: null,
    waitFramesInner: null,
    removeTransitionListener: null,
  });

  const [viewState, setViewState] = useState<FlipMorphViewState>({
    phase: "hidden",
    origin: null,
    sequence: 0,
  });
  const [flipOpenedPath, setFlipOpenedPath] = useState<string | null>(null);

  const releaseGlobalLocks = useCallback((preserveMorphingFlag = false) => {
    if (typeof document === "undefined") return;
    document.body.style.overflow = "";
    document.documentElement.style.overflow = "";
    document.body.style.pointerEvents = "";
    document.documentElement.style.pointerEvents = "";
    if (!preserveMorphingFlag) {
      delete document.documentElement.dataset.examFlipMorphing;
    }
  }, []);

  const cancelScheduled = useCallback(() => {
    const timers = activeTimersRef.current;
    if (timers.raf1 !== null) {
      window.cancelAnimationFrame(timers.raf1);
      timers.raf1 = null;
    }
    if (timers.raf2 !== null) {
      window.cancelAnimationFrame(timers.raf2);
      timers.raf2 = null;
    }
    if (timers.fallbackTimeout !== null) {
      window.clearTimeout(timers.fallbackTimeout);
      timers.fallbackTimeout = null;
    }
    if (timers.waitFrames !== null) {
      window.cancelAnimationFrame(timers.waitFrames);
      timers.waitFrames = null;
    }
    if (timers.waitFramesInner !== null) {
      window.cancelAnimationFrame(timers.waitFramesInner);
      timers.waitFramesInner = null;
    }
    if (timers.removeTransitionListener) {
      timers.removeTransitionListener();
      timers.removeTransitionListener = null;
    }
  }, []);

  const resetOverlayDomOnly = useCallback(() => {
    cancelScheduled();
    const el = overlayRef.current;
    if (el) {
      el.style.transition = "none";
      el.style.willChange = "auto";
      el.style.transform = "none";
    }
    viewPhaseRef.current = "hidden";
    activeOriginTargetRef.current = null;
    hasReachedTargetRef.current = false;
    releaseGlobalLocks();
  }, [cancelScheduled, releaseGlobalLocks]);

  const resetOverlayAndHide = useCallback(
    (seq?: number) => {
      if (seq !== undefined && sequenceRef.current !== seq) return;
      resetOverlayDomOnly();
      setViewState((prev) =>
        seq === undefined || prev.sequence === seq
          ? { phase: "hidden", origin: null, sequence: prev.sequence }
          : prev,
      );
    },
    [resetOverlayDomOnly],
  );

  // Single source of truth: the moment usePathname() changes away from the active
  // exam target/source (e.g. Back to /), cancel all rAF/listeners and force-unmount.
  useLayoutEffect(() => {
    const previousPath = pathnameRef.current;
    pathnameRef.current = pathname;
    backNavigationInFlightRef.current = false;
    const movingIntoOpenedTarget =
      viewPhaseRef.current === "opening" &&
      pathname === activeOriginTargetRef.current;
    releaseGlobalLocks(movingIntoOpenedTarget);

    if (
      activeOriginTargetRef.current &&
      pathname === activeOriginTargetRef.current
    ) {
      hasReachedTargetRef.current = true;
    }

    if (previousPath !== pathname && viewPhaseRef.current !== "hidden") {
      if (!movingIntoOpenedTarget) {
        sequenceRef.current += 1;
        resetOverlayDomOnly();
        queueMicrotask(() => {
          setViewState((prev) =>
            prev.phase === "hidden"
              ? prev
              : { phase: "hidden", origin: null, sequence: sequenceRef.current },
          );
        });
      }
    }

    return () => {
      if (
        activeOriginTargetRef.current !== null &&
        window.location.pathname !== activeOriginTargetRef.current
      ) {
        cancelScheduled();
      }
    };
  }, [cancelScheduled, pathname, releaseGlobalLocks, resetOverlayDomOnly]);

  const findOriginForPath = useCallback((path: string): ExamFlipCardOrigin | null => {
    const stack = originHistoryRef.current;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].targetPath === path) {
        return stack[i];
      }
    }
    return null;
  }, []);

  const popOriginByTarget = useCallback((targetPath: string) => {
    const stack = originHistoryRef.current;
    const index = stack.findLastIndex((entry) => entry.targetPath === targetPath);
    if (index >= 0) {
      stack.splice(index, 1);
    }
  }, []);

  const openFromCard = useCallback(
    ({ element, cardId, targetHref, preview }: OpenCardInput) => {
      if (typeof window === "undefined") return;
      const targetPath = getNavigationMotionPath(targetHref);
      if (!targetPath || targetPath === pathnameRef.current) return;

      const rawRect = element.getBoundingClientRect();
      if (rawRect.width <= 0 || rawRect.height <= 0) return;

      const origin: ExamFlipCardOrigin = {
        cardId,
        sourcePath: pathnameRef.current,
        targetPath,
        rect: {
          left: rawRect.left,
          top: rawRect.top,
          width: rawRect.width,
          height: rawRect.height,
        },
        scrollY: window.scrollY,
        headerHeight: measureHeaderHeight(),
        preview,
      };

      popOriginByTarget(targetPath);
      originHistoryRef.current.push(origin);
      if (originHistoryRef.current.length > 16) {
        originHistoryRef.current.shift();
      }
      if (prefersExamFlipReducedMotion()) {
        setFlipOpenedPath((prev) => (prev === targetPath ? prev : targetPath));
        return;
      }

      cancelScheduled();
      const nextSeq = sequenceRef.current + 1;
      sequenceRef.current = nextSeq;
      viewPhaseRef.current = "opening";
      activeOriginTargetRef.current = targetPath;
      hasReachedTargetRef.current = false;
      backNavigationInFlightRef.current = false;
      if (typeof document !== "undefined") {
        document.documentElement.dataset.examFlipMorphing = "true";
      }
      setFlipOpenedPath((prev) => (prev === targetPath ? prev : targetPath));
      setViewState({
        phase: "opening",
        origin,
        sequence: nextSeq,
      });
    },
    [cancelScheduled, popOriginByTarget],
  );

  const notifyBackNavigation = useCallback(
    (targetHref?: string) => {
      if (typeof window === "undefined") return;
      const origin = findOriginForPath(pathnameRef.current);
      if (origin) {
        popOriginByTarget(origin.targetPath);
      }
      const destinationPath = targetHref
        ? getNavigationMotionPath(targetHref)
        : origin?.sourcePath;
      if (destinationPath) {
        setFlipOpenedPath(destinationPath);
      }
      resetOverlayAndHide();
    },
    [findOriginForPath, popOriginByTarget, resetOverlayAndHide],
  );

  // Trigger open / close GPU FLIP animations via double requestAnimationFrame.
  useLayoutEffect(() => {
    const el = overlayRef.current;
    const { phase, origin, sequence } = viewState;
    if (!el || !origin || phase === "hidden") {
      return;
    }

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;

    if (phase === "opening") {
      el.style.transition = "none";
      el.style.willChange = "transform";
      el.style.transformOrigin = "top left";
      el.style.transform = computeExamFlipInverseTransform(origin.rect, vw, vh);
      el.style.opacity = "1";

      let settled = false;
      const waitForPaintedDestination = () => {
        if (sequenceRef.current !== sequence) return;
        const routeMounted = pathnameRef.current === origin.targetPath;
        const contentReady =
          routeMounted && isDestinationContentReady(origin.targetPath);

        if (contentReady) {
          // Wait a full double-rAF after pathname commit & DOM paint before unmounting overlay
          // so production chunk/RSC delivery never drops onto an unpainted frame.
          activeTimersRef.current.waitFrames = window.requestAnimationFrame(() => {
            activeTimersRef.current.waitFrames = null;
            if (sequenceRef.current !== sequence) return;
            activeTimersRef.current.waitFramesInner =
              window.requestAnimationFrame(() => {
                activeTimersRef.current.waitFramesInner = null;
                resetOverlayAndHide(sequence);
              });
          });
          return;
        }

        activeTimersRef.current.waitFrames = window.requestAnimationFrame(
          waitForPaintedDestination,
        );
      };

      const finishOpen = () => {
        if (settled || sequenceRef.current !== sequence) return;
        settled = true;
        el.removeEventListener("transitionend", handleTransitionEnd);
        if (activeTimersRef.current.fallbackTimeout !== null) {
          window.clearTimeout(activeTimersRef.current.fallbackTimeout);
          activeTimersRef.current.fallbackTimeout = null;
        }

        // Keep GPU layer locked at crisp 1:1 translateZ(0) while overlay waits for
        // production RSC paint so Chrome never drops & re-composites textures.
        el.style.transition = "none";
        el.style.willChange = "auto";
        el.style.transform = "translateZ(0)";
        el.style.opacity = "1";

        // Generous fail-safe only for network/offline errors; normal handoff exits on double-rAF.
        activeTimersRef.current.fallbackTimeout = window.setTimeout(() => {
          resetOverlayAndHide(sequence);
        }, 3500);

        waitForPaintedDestination();
      };

      const handleTransitionEnd = (event: TransitionEvent) => {
        if (event.target === el && event.propertyName === "transform") {
          finishOpen();
        }
      };
      el.addEventListener("transitionend", handleTransitionEnd);
      activeTimersRef.current.removeTransitionListener = () => {
        el.removeEventListener("transitionend", handleTransitionEnd);
      };

      activeTimersRef.current.raf1 = window.requestAnimationFrame(() => {
        activeTimersRef.current.raf1 = null;
        if (sequenceRef.current !== sequence) return;
        activeTimersRef.current.raf2 = window.requestAnimationFrame(() => {
          activeTimersRef.current.raf2 = null;
          if (sequenceRef.current !== sequence) return;
          el.style.transition = `transform ${EXAM_FLIP_DURATION_MS}ms ${EXAM_FLIP_EASING}`;
          el.style.transform = "translate3d(0px, 0px, 0) scale(1, 1)";
          el.style.opacity = "1";
          activeTimersRef.current.fallbackTimeout = window.setTimeout(
            finishOpen,
            EXAM_FLIP_DURATION_MS + 60,
          );
        });
      });

      return () => {
        el.removeEventListener("transitionend", handleTransitionEnd);
      };
    }

    if (phase === "closing") {
      el.style.transition = "none";
      el.style.willChange = "transform";
      el.style.transformOrigin = "top left";
      el.style.transform = "translate3d(0px, 0px, 0) scale(1, 1)";
      el.style.opacity = "1";

      let settled = false;
      const finishClose = () => {
        if (settled || sequenceRef.current !== sequence) return;
        settled = true;
        el.removeEventListener("transitionend", handleTransitionEnd);
        resetOverlayAndHide(sequence);
      };

      const handleTransitionEnd = (event: TransitionEvent) => {
        if (event.target === el && event.propertyName === "transform") {
          finishClose();
        }
      };
      el.addEventListener("transitionend", handleTransitionEnd);
      activeTimersRef.current.removeTransitionListener = () => {
        el.removeEventListener("transitionend", handleTransitionEnd);
      };

      const startedAt = performance.now();
      const awaitSourceRouteAndMorph = () => {
        if (sequenceRef.current !== sequence) return;
        const routeReady = pathnameRef.current === origin.sourcePath;
        const liveCardReady = findLiveFlipCard(origin.cardId) !== null;
        const timedOutWaiting = performance.now() - startedAt > 180;

        if ((!routeReady || !liveCardReady) && !timedOutWaiting) {
          activeTimersRef.current.waitFrames = window.requestAnimationFrame(
            awaitSourceRouteAndMorph,
          );
          return;
        }
        activeTimersRef.current.waitFrames = null;

        const targetRect = queryLiveCardRect(
          origin.cardId,
          origin.rect,
          origin.scrollY,
        );

        activeTimersRef.current.raf1 = window.requestAnimationFrame(() => {
          activeTimersRef.current.raf1 = null;
          if (sequenceRef.current !== sequence) return;
          activeTimersRef.current.raf2 = window.requestAnimationFrame(() => {
            activeTimersRef.current.raf2 = null;
            if (sequenceRef.current !== sequence) return;
            el.style.transition = `transform ${EXAM_FLIP_DURATION_MS}ms ${EXAM_FLIP_EASING}, opacity ${EXAM_FLIP_DURATION_MS}ms ${EXAM_FLIP_EASING}`;
            el.style.transform = computeExamFlipInverseTransform(
              targetRect,
              document.documentElement.clientWidth || window.innerWidth,
              document.documentElement.clientHeight || window.innerHeight,
            );
            el.style.opacity = "0";
            activeTimersRef.current.fallbackTimeout = window.setTimeout(
              finishClose,
              EXAM_FLIP_DURATION_MS + 60,
            );
          });
        });
      };

      activeTimersRef.current.waitFrames = window.requestAnimationFrame(
        awaitSourceRouteAndMorph,
      );

      return () => {
        el.removeEventListener("transitionend", handleTransitionEnd);
      };
    }
  }, [resetOverlayAndHide, viewState]);

  // Optional Escape key dismissal without popstate hijacking; Next.js owns URL history.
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
      setFlipOpenedPath(origin.sourcePath);
      resetOverlayAndHide();
      router.back();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      cancelScheduled();
      releaseGlobalLocks();
    };
  }, [
    cancelScheduled,
    findOriginForPath,
    popOriginByTarget,
    releaseGlobalLocks,
    resetOverlayAndHide,
    router,
  ]);

  useEffect(() => cancelScheduled, [cancelScheduled]);

  const contextValue = useMemo<ExamCardFlipContextValue>(
    () => ({
      isMorphActive: viewState.phase !== "hidden",
      flipOpenedPath,
      openFromCard,
      notifyBackNavigation,
    }),
    [flipOpenedPath, notifyBackNavigation, openFromCard, viewState.phase],
  );

  const activeOrigin = viewState.origin;
  const isRouteAligned =
    Boolean(activeOrigin) &&
    (pathname === activeOrigin!.targetPath ||
      (viewState.phase === "opening" &&
        pathname === activeOrigin!.sourcePath));

  return (
    <ExamCardFlipContext.Provider value={contextValue}>
      {children}
      {viewState.phase !== "hidden" && activeOrigin && isRouteAligned && (
        <>
          <div
            ref={overlayRef}
            aria-hidden="true"
            data-exam-flip-overlay={viewState.phase}
            className="exam-card-flip-overlay fixed inset-0 z-[75] box-border h-full w-full overflow-hidden bg-[#020617] text-white pointer-events-none select-none"
            style={{
              transformOrigin: "top left",
              opacity: 1,
            }}
          >
            <ExamFlipDirectoryOverlayBody
              origin={activeOrigin}
              pinHeaderExternally={viewState.phase === "opening"}
            />
          </div>
          {viewState.phase === "opening" && (
            <div
              aria-hidden="true"
              data-exam-flip-pinned-header
              className="fixed left-0 right-0 top-0 z-[76] box-border w-full pointer-events-none select-none text-white"
              style={{ paddingTop: `${activeOrigin.headerHeight}px` }}
            >
              <div className="px-4 pt-10 sm:px-8 sm:pt-14">
                <div className="mx-auto w-full max-w-7xl">
                  <ExamFlipContextHeader preview={activeOrigin.preview} />
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </ExamCardFlipContext.Provider>
  );
}

export function useOptionalExamCardFlipMorph(): ExamCardFlipContextValue | null {
  return useContext(ExamCardFlipContext);
}

type ExamFlipLinkProps = ComponentProps<typeof MotionLink> & {
  flipCardId: string;
  flipPreview: ExamFlipPreviewPayload;
};

export function ExamFlipLink({
  flipCardId,
  flipPreview,
  onClick,
  onPointerEnter,
  onFocus,
  href,
  prefetch = true,
  ...props
}: ExamFlipLinkProps) {
  const flipMorph = useOptionalExamCardFlipMorph();

  function warmCatalogData() {
    void loadPublicExamCatalog().catch(() => {
      // Non-blocking catalog preload
    });
  }

  function handlePointerEnter(event: ReactPointerEvent<HTMLAnchorElement>) {
    onPointerEnter?.(event);
    warmCatalogData();
  }

  function handleFocus(event: ReactFocusEvent<HTMLAnchorElement>) {
    onFocus?.(event);
    warmCatalogData();
  }

  function handleClick(event: ReactMouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const targetHref =
      typeof href === "string" ? href : (href.pathname ?? "");
    if (targetHref && flipMorph) {
      flipMorph.openFromCard({
        element: event.currentTarget,
        cardId: flipCardId,
        targetHref,
        preview: flipPreview,
      });
    }
  }

  return (
    <MotionLink
      href={href}
      prefetch={prefetch}
      data-exam-flip-id={flipCardId}
      onPointerEnter={handlePointerEnter}
      onFocus={handleFocus}
      onClick={handleClick}
      {...props}
    />
  );
}
