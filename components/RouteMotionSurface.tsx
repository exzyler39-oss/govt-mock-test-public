"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useNavigationRouteTransition } from "@/components/NavigationMotionProvider";
import { useOptionalExamCardFlipMorph } from "@/components/motion/ExamCardFlipMorph";
import { useOptionalHeaderSpringMorph } from "@/components/motion/HeaderControlSpringMorph";

export default function RouteMotionSurface({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname() ?? "/";
  const flipMorph = useOptionalExamCardFlipMorph();
  const headerSpring = useOptionalHeaderSpringMorph();
  const {
    direction,
    hasSharedSource,
    navigationKind,
    navigationOrigin,
    exitingDirection,
    exitingKind,
  } = useNavigationRouteTransition();
  const isActiveExamRoute =
    pathname.startsWith("/test/") &&
    !pathname.endsWith("/instructions") &&
    !pathname.endsWith("/result");

  const isFlipRoute = Boolean(
    flipMorph &&
      (flipMorph.isMorphActive || flipMorph.flipOpenedPath === pathname),
  );
  const isSpringRoute = Boolean(
    headerSpring &&
      (headerSpring.isSpringMorphActive ||
        headerSpring.springOpenedPath === pathname),
  );

  return (
    <div
      key={pathname}
      className="route-motion-surface"
      data-navigation-direction={direction}
      data-navigation-kind={navigationKind}
      data-route-shared={hasSharedSource ? "true" : undefined}
      data-route-flip={isFlipRoute ? "true" : undefined}
      data-route-spring={isSpringRoute ? "true" : undefined}
      data-route-exiting={
        isActiveExamRoute ? undefined : (exitingDirection ?? undefined)
      }
      data-route-exiting-kind={
        isActiveExamRoute || !exitingDirection ? undefined : (exitingKind ?? undefined)
      }
      data-route-motion={
        isActiveExamRoute
          ? "exam-active"
          : pathname.startsWith("/profile")
            ? "profile"
            : "page"
      }
      style={
        !isActiveExamRoute && hasSharedSource && navigationOrigin
          ? { transformOrigin: `${navigationOrigin.x}% ${navigationOrigin.y}%` }
          : undefined
      }
    >
      {children}
    </div>
  );
}
