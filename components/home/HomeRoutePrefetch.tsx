"use client";

import { useEffect, useRef } from "react";
import { useNavigationMotion } from "@/components/NavigationMotionProvider";
import { loadPublicExamCatalog } from "@/lib/public-exam-catalog-cache";

const PRIORITY_PREFETCH_ROUTES = [
  "/",
  "/exams",
  "/dashboard",
  "/exams/catalog/ssc",
  "/exams/catalog/banking",
  "/exams/catalog/railway",
  "/subscription",
  "/wallet",
  "/profile",
];

export default function HomeRoutePrefetch() {
  const { prefetchAllowed, prefetchRoute } = useNavigationMotion();
  const prefetchStarted = useRef(false);

  useEffect(() => {
    if (!prefetchAllowed || prefetchStarted.current) return;

    let active = true;
    let idleCallbackId: number | null = null;
    let timerId: number | null = null;

    const prefetch = () => {
      if (!active || prefetchStarted.current) return;
      prefetchStarted.current = true;
      for (const route of PRIORITY_PREFETCH_ROUTES) {
        prefetchRoute(route, true);
      }
      void loadPublicExamCatalog().catch(() => {
        // Non-blocking warm-up
      });
    };

    timerId = window.setTimeout(() => {
      if (!active) return;
      if (typeof window.requestIdleCallback === "function") {
        idleCallbackId = window.requestIdleCallback(prefetch);
      } else {
        prefetch();
      }
    }, 350);

    return () => {
      active = false;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      if (idleCallbackId !== null) {
        window.cancelIdleCallback(idleCallbackId);
      }
    };
  }, [prefetchAllowed, prefetchRoute]);

  return null;
}
