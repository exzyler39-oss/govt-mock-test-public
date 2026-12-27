"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { GlobalCommandPaletteProvider } from "@/components/GlobalCommandPalette";
import NetworkStatusBanner from "@/components/NetworkStatusBanner";
import { NavigationMotionProvider } from "@/components/NavigationMotionProvider";
import { NavigationProfileProvider } from "@/components/NavigationProfileProvider";
import { PremiumStatusProvider } from "@/components/PremiumStatusProvider";
import SiteNavigation from "@/components/SiteNavigation";
import { HeaderSpringSurface } from "@/components/motion/HeaderControlSpringMorph";

export default function AppRouteChrome({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname() ?? "/";
  const isAdminRoute =
    pathname === "/admin" || pathname.startsWith("/admin/");
  const isSupportPortalRoute =
    pathname === "/support-portal" || pathname.startsWith("/support-portal/");

  if (isAdminRoute || isSupportPortalRoute) {
    return (
      <NavigationMotionProvider>
        {children}
        <NetworkStatusBanner />
      </NavigationMotionProvider>
    );
  }

  return (
    <NavigationMotionProvider>
      <NavigationProfileProvider>
        <PremiumStatusProvider>
          <GlobalCommandPaletteProvider>
            <SiteNavigation />
            <HeaderSpringSurface>{children}</HeaderSpringSurface>
            <NetworkStatusBanner />
          </GlobalCommandPaletteProvider>
        </PremiumStatusProvider>
      </NavigationProfileProvider>
    </NavigationMotionProvider>
  );
}
