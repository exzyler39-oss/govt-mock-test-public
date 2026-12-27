"use client";

import Link from "next/link";
import {
  type ComponentProps,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { motion, type MotionProps } from "framer-motion";
import {
  getNavigationMotionPath,
  resolveCenterNavTab,
} from "@/lib/navigation-motion";
import { cardInteractionSpring, spatialSpring } from "@/lib/spatial-motion";
import { useNavigationMotion } from "@/components/NavigationMotionProvider";
import { usePathname } from "next/navigation";

const MotionNextLink = motion.create(Link);

const DESKTOP_NAV_ORDER: Record<string, number> = {
  "/": 0,
  "/exams": 1,
  "/dashboard": 2,
  "/subscription": 3,
};

type MotionLinkProps = Omit<ComponentProps<typeof Link>, keyof MotionProps> &
  MotionProps & {
  children: ReactNode;
  shared?: boolean;
  layoutId?: string;
  tactile?: "control" | "card" | false;
  };

export default function MotionLink({
  children,
  className,
  href,
  onNavigate,
  onClick,
  onMouseEnter,
  onPointerEnter,
  onFocus,
  prefetch,
  replace,
  scroll,
  shared = false,
  layoutId,
  tactile = "control",
  style,
  ...props
}: MotionLinkProps) {
  const {
    prefetchAllowed,
    prefetchRoute,
    markNavigation,
    navigate,
  } = useNavigationMotion();
  const pathname = usePathname();

  const destinationPath = getNavigationMotionPath(href);
  const interactionSpring =
    shared || tactile === "card" ? cardInteractionSpring : spatialSpring;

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

    if (destinationPath && destinationPath !== pathname) {
      const linkLabel = [
        event.currentTarget.getAttribute("aria-label"),
        event.currentTarget.textContent,
      ]
        .filter(Boolean)
        .join(" ");
      const resolvedCenter = resolveCenterNavTab(pathname);
      const currentTabKey =
        resolvedCenter !== null
          ? resolvedCenter
          : pathname === "/subscription" ||
              pathname.startsWith("/subscription/")
            ? "/subscription"
            : null;
      const targetTabOrder = DESKTOP_NAV_ORDER[destinationPath];
      const currentTabOrder =
        currentTabKey !== null ? DESKTOP_NAV_ORDER[currentTabKey] : undefined;
      const isNavbarPeerJump =
        !shared &&
        typeof targetTabOrder === "number" &&
        typeof currentTabOrder === "number" &&
        targetTabOrder !== currentTabOrder;

      let tapOrigin: { x: number; y: number } | null = null;
      if (shared && typeof window !== "undefined" && window.innerWidth > 0 && window.innerHeight > 0) {
        const rect = event.currentTarget.getBoundingClientRect();
        const centerX = ((rect.left + rect.width / 2) / window.innerWidth) * 100;
        const centerY = ((rect.top + rect.height / 2) / window.innerHeight) * 100;
        tapOrigin = {
          x: Math.round(Math.min(82, Math.max(18, centerX))),
          y: Math.round(Math.min(82, Math.max(15, centerY))),
        };
      }

      const isBackNavigation = isNavbarPeerJump
        ? targetTabOrder < currentTabOrder
        : /\b(back|previous|return)\b|←|⟵/i.test(linkLabel) ||
          pathname.startsWith(`${destinationPath}/`);
      markNavigation(
        isBackNavigation ? "backward" : "forward",
        shared,
        shared ? "shared" : isNavbarPeerJump ? "nav" : "route",
        tapOrigin,
      );
    }
  }

  function prefetchOnIntent(hrefToPrefetch: string) {
    if (
      !prefetchAllowed ||
      prefetch === false ||
      !getNavigationMotionPath(hrefToPrefetch)
    ) {
      return;
    }
    prefetchRoute(hrefToPrefetch);
  }

  function handleMouseEnter(event: ReactMouseEvent<HTMLAnchorElement>) {
    onMouseEnter?.(event);
  }

  function handlePointerEnter(event: ReactPointerEvent<HTMLAnchorElement>) {
    onPointerEnter?.(event);
    if (typeof href === "string") prefetchOnIntent(href);
  }

  function handleFocus(event: ReactFocusEvent<HTMLAnchorElement>) {
    onFocus?.(event);
    if (typeof href === "string") prefetchOnIntent(href);
  }

  function handleNavigate(
    event: Parameters<NonNullable<ComponentProps<typeof Link>["onNavigate"]>>[0],
  ) {
    if (onNavigate) {
      onNavigate(event);
      return;
    }
    navigate(event, href, { replace, scroll });
  }

  return (
    <MotionNextLink
      {...props}
      href={href}
      prefetch={prefetchAllowed ? (prefetch ?? false) : false}
      className={["motion-link", className].filter(Boolean).join(" ")}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onPointerEnter={handlePointerEnter}
      onFocus={handleFocus}
      onNavigate={handleNavigate}
      replace={replace}
      scroll={scroll}
      layoutId={layoutId}
      whileHover={tactile === "card" ? { y: -3 } : undefined}
      whileTap={tactile === false ? undefined : { scale: 0.97 }}
      transition={interactionSpring}
      style={style}
      data-navigation-motion={shared ? "shared" : "secondary"}
      data-motion-tactile={tactile === false ? "css" : "spring"}
    >
      {children}
    </MotionNextLink>
  );
}
