"use client";

import { useEffect, useRef } from "react";

export function easeInOutCubic(progress: number): number {
  const t = Math.max(0, Math.min(1, progress));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function computeHomeCatalogScrollTarget(params: {
  currentScrollY: number;
  containerTop: number;
  headerHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  documentHeight: number;
}): number | null {
  const topGap = params.viewportWidth < 640 ? 12 : 16;
  const rawTargetY =
    params.currentScrollY + params.containerTop - params.headerHeight - topGap;
  const maxScrollY = Math.max(0, params.documentHeight - params.viewportHeight);
  const destinationY = Math.max(0, Math.min(rawTargetY, maxScrollY));
  return destinationY > params.currentScrollY + 8 ? Math.round(destinationY) : null;
}

export default function HomeMotionEffects() {
  const autoScrollCompletedRef = useRef(false);

  useEffect(() => {
    const hero = document.querySelector<HTMLElement>(
      '[data-home-parallax="hero"]',
    );
    const grid = document.querySelector<HTMLElement>(
      '[data-home-parallax="grid"]',
    );
    const entrance = document.querySelector<HTMLElement>(
      "[data-home-entrance]",
    );
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    const pointerParallax = window.matchMedia(
      "(hover: hover) and (pointer: fine)",
    );
    const cardContainer = document.querySelector<HTMLElement>(
      "[data-home-card-container]",
    );
    let cards = cardContainer
      ? Array.from(
          cardContainer.querySelectorAll<HTMLElement>("[data-home-card-tilt]"),
        )
      : [];
    let frameId: number | null = null;
    let pointerX = 0;
    let pointerMoved = false;
    const entranceFrame = window.requestAnimationFrame(() => {
      entrance?.setAttribute("data-home-loaded", "true");
    });

    function updateMotion() {
      frameId = null;
      const isLowData = document.documentElement.dataset.lowData === "true";
      if (reducedMotion.matches || isLowData) {
        if (hero) hero.style.transform = "translate3d(0, 0, 0) scale(1)";
        if (grid) {
          grid.style.transform =
            "perspective(900px) rotateX(62deg) scale(1.25)";
        }
        cards.forEach((card) => card.style.setProperty("rotate", "none"));
        return;
      }

      const scrollY = window.scrollY;
      if (hero) {
        const pointerOffsetX =
          pointerMoved && pointerParallax.matches
            ? (pointerX / window.innerWidth - 0.5) * 18
            : 0;
        const scale = 1 - Math.min(scrollY / 900, 0.08);
        hero.style.transform = `translate3d(${pointerOffsetX}px, ${scrollY * -0.12}px, 0) scale(${scale})`;
      }
      if (grid) {
        grid.style.transform = `perspective(900px) rotateX(62deg) translateY(${scrollY * 0.05}px) scale(1.25)`;
      }
      const cardTilt =
        pointerMoved
          ? (pointerX / window.innerWidth - 0.5) * 3
          : 0;
      cards.forEach((card) => {
        const direction = Number(card.dataset.homeCardTilt) || 1;
        card.style.setProperty("rotate", `y ${cardTilt * direction}deg`);
      });
    }

    function scheduleUpdate() {
      if (frameId === null) {
        frameId = window.requestAnimationFrame(updateMotion);
      }
    }

    function handlePointerMove(event: PointerEvent) {
      if (event.pointerType !== "mouse") return;
      pointerX = event.clientX;
      pointerMoved = true;
      scheduleUpdate();
    }

    const cardObserver = cardContainer
      ? new MutationObserver(() => {
          cards = Array.from(
            cardContainer.querySelectorAll<HTMLElement>(
              "[data-home-card-tilt]",
            ),
          );
          scheduleUpdate();
        })
      : null;
    if (cardContainer && cardObserver) {
      cardObserver.observe(cardContainer, { childList: true, subtree: true });
    }

    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("pointermove", handlePointerMove, {
      passive: true,
    });
    reducedMotion.addEventListener("change", scheduleUpdate);
    pointerParallax.addEventListener("change", scheduleUpdate);
    scheduleUpdate();

    return () => {
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("pointermove", handlePointerMove);
      cardObserver?.disconnect();
      reducedMotion.removeEventListener("change", scheduleUpdate);
      pointerParallax.removeEventListener("change", scheduleUpdate);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      window.cancelAnimationFrame(entranceFrame);
      if (entrance) entrance.removeAttribute("data-home-loaded");
      if (hero) hero.style.removeProperty("transform");
      if (grid) grid.style.removeProperty("transform");
      cards.forEach((card) => card.style.removeProperty("rotate"));
    };
  }, []);

  useEffect(() => {
    if (autoScrollCompletedRef.current) return;
    if (window.location.hash) {
      autoScrollCompletedRef.current = true;
      return;
    }

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    if (reducedMotion.matches) {
      autoScrollCompletedRef.current = true;
      return;
    }

    const navEntry = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    const isReload = navEntry?.type === "reload";
    if (navEntry?.type === "back_forward" && window.scrollY > 12) {
      autoScrollCompletedRef.current = true;
      return;
    }

    const previousScrollRestoration =
      "scrollRestoration" in window.history
        ? window.history.scrollRestoration
        : null;
    if (previousScrollRestoration === "auto") {
      window.history.scrollRestoration = "manual";
    }

    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }

    let delayTimerId: number | null = null;
    let rafId: number | null = null;
    let active = true;
    let animating = false;
    let userInterrupted = false;
    let lastProgrammaticY = 0;

    function detachListeners() {
      window.removeEventListener("wheel", handleUserInterruption);
      window.removeEventListener("touchstart", handleUserInterruption);
      window.removeEventListener("touchmove", handleUserInterruption);
      window.removeEventListener("pointerdown", handleUserInterruption);
      window.removeEventListener("keydown", handleUserInterruption);
      window.removeEventListener("scroll", handleManualScroll);
      reducedMotion.removeEventListener("change", handleReducedMotionChange);
    }

    function cancelAnimation(markDone: boolean) {
      if (!active) return;
      active = false;
      animating = false;
      if (markDone) {
        autoScrollCompletedRef.current = true;
      }
      if (delayTimerId !== null) {
        window.clearTimeout(delayTimerId);
        delayTimerId = null;
      }
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      detachListeners();
    }

    function handleUserInterruption() {
      userInterrupted = true;
      cancelAnimation(true);
    }

    function handleManualScroll() {
      if (!animating) {
        if (!isReload && window.scrollY > 12) {
          userInterrupted = true;
          cancelAnimation(true);
        }
        return;
      }
      if (Math.abs(window.scrollY - lastProgrammaticY) > 6) {
        userInterrupted = true;
        cancelAnimation(true);
      }
    }

    function handleReducedMotionChange() {
      if (reducedMotion.matches) {
        cancelAnimation(true);
      }
    }

    window.addEventListener("wheel", handleUserInterruption, { passive: true });
    window.addEventListener("touchstart", handleUserInterruption, { passive: true });
    window.addEventListener("touchmove", handleUserInterruption, { passive: true });
    window.addEventListener("pointerdown", handleUserInterruption, { passive: true });
    window.addEventListener("keydown", handleUserInterruption, { passive: true });
    window.addEventListener("scroll", handleManualScroll, { passive: true });
    reducedMotion.addEventListener("change", handleReducedMotionChange);

    delayTimerId = window.setTimeout(() => {
      delayTimerId = null;
      if (!active || userInterrupted || reducedMotion.matches) {
        cancelAnimation(true);
        return;
      }
      if (isReload && window.scrollY > 0) {
        lastProgrammaticY = 0;
        window.scrollTo({ top: 0, behavior: "instant" });
      } else if (!isReload && window.scrollY > 12) {
        cancelAnimation(true);
        return;
      }

      const targetContainer = document.querySelector<HTMLElement>(
        "[data-home-card-container]",
      );
      if (!targetContainer) {
        cancelAnimation(true);
        return;
      }

      const siteHeader = document.querySelector<HTMLElement>(
        "header[data-site-navigation]",
      );
      const headerHeight = siteHeader
        ? siteHeader.getBoundingClientRect().height
        : 0;
      const startY = window.scrollY;
      const destinationY = computeHomeCatalogScrollTarget({
        currentScrollY: startY,
        containerTop: targetContainer.getBoundingClientRect().top,
        headerHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        documentHeight: document.documentElement.scrollHeight,
      });

      if (destinationY === null) {
        cancelAnimation(true);
        return;
      }

      const distance = destinationY - startY;
      const durationMs = Math.min(950, Math.max(620, Math.round(distance * 2.4)));
      const startedAt = performance.now();
      animating = true;

      function step(now: number) {
        if (!active || reducedMotion.matches) {
          cancelAnimation(true);
          return;
        }
        const elapsed = now - startedAt;
        const progress = Math.min(1, elapsed / durationMs);
        const eased = easeInOutCubic(progress);
        const nextY = Math.round(startY + distance * eased);

        lastProgrammaticY = nextY;
        window.scrollTo({ top: nextY, behavior: "instant" });

        if (progress >= 1) {
          cancelAnimation(true);
          return;
        }
        rafId = window.requestAnimationFrame(step);
      }

      rafId = window.requestAnimationFrame(step);
    }, 280);

    return () => {
      cancelAnimation(false);
      if (
        previousScrollRestoration !== null &&
        "scrollRestoration" in window.history
      ) {
        window.history.scrollRestoration = previousScrollRestoration;
      }
    };
  }, []);

  return null;
}
