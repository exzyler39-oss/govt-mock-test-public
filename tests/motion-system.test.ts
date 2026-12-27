import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  APPLE_EASE,
  CINEMATIC_EASE,
  MOTION_DURATIONS,
  ROUTE_MOTION,
  SHEET_EASE,
  STAGGER_MOTION,
  cardInteractionSpring,
  menuInteractionSpring,
  modalBackdropMotionProps,
  modalPanelMotionProps,
  paletteMorphSpring,
  popoverMotionProps,
  spatialSpring,
  tabContentMotionProps,
} from "@/lib/spatial-motion";

function readRepoFile(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("Spatial motion system exports unified curves, durations, and Framer Motion presets", () => {
  assert.deepEqual(APPLE_EASE, [0.22, 1, 0.36, 1]);
  assert.deepEqual(SHEET_EASE, [0.32, 0.72, 0, 1]);
  assert.deepEqual(CINEMATIC_EASE, [0.19, 1, 0.22, 1]);
  assert.equal(ROUTE_MOTION.exitDurationMs, 165);
  assert.equal(ROUTE_MOTION.enterDurationMs, 360);
  assert.equal(STAGGER_MOTION.stepMs, 38);
  assert.equal(MOTION_DURATIONS.micro, 0.14);
  assert.equal(MOTION_DURATIONS.control, 0.18);
  assert.equal(MOTION_DURATIONS.popover, 0.2);
  assert.equal(MOTION_DURATIONS.modal, 0.24);
  assert.equal(MOTION_DURATIONS.page, 0.26);
  assert.equal(MOTION_DURATIONS.theme, 0.32);

  assert.equal(spatialSpring.type, "spring");
  assert.equal(cardInteractionSpring.type, "spring");
  assert.equal(menuInteractionSpring.type, "spring");
  assert.equal(paletteMorphSpring.type, "spring");

  assert.equal(popoverMotionProps.animate.opacity, 1);
  assert.equal(modalBackdropMotionProps.animate.opacity, 1);
  assert.equal(modalPanelMotionProps.animate.scale, 1);
  assert.equal(tabContentMotionProps.animate.opacity, 1);
});

test("Global CSS defines theme transition, reduced-motion, skeleton wave, and exam protection rules", () => {
  const globalsCss = readRepoFile("app/globals.css");

  assert.match(globalsCss, /--motion-duration-theme:\s*320ms/);
  assert.match(globalsCss, /--motion-ease-apple:\s*cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
  assert.match(globalsCss, /--motion-ease-spring:\s*cubic-bezier\(0\.32, 0\.72, 0, 1\)/);
  assert.match(globalsCss, /html\.theme-transitioning/);
  assert.match(globalsCss, /\.motion-reveal\[data-revealed="true"\]/);
  assert.match(globalsCss, /apple-skeleton-pulse/);
  assert.match(globalsCss, /\[data-route-motion="exam-active"\]/);
  assert.match(globalsCss, /\[data-exam-question-interface\] :where\(button, \[role="button"\]\):active/);
  assert.match(globalsCss, /@media \(prefers-reduced-motion: reduce\)/);
});

test("ThemeProvider, RouteMotionSurface, ScrollReveal, and popovers/modals integrate motion cleanly", () => {
  const themeProvider = readRepoFile("components/ThemeProvider.tsx");
  const routeSurface = readRepoFile("components/RouteMotionSurface.tsx");
  const scrollReveal = readRepoFile("components/motion/ScrollReveal.tsx");
  const themeToggle = readRepoFile("components/ThemeToggle.tsx");
  const bell = readRepoFile("components/notifications/NotificationBell.tsx");
  const adminUi = readRepoFile("components/admin/AdminUI.tsx");
  const adminShell = readRepoFile("components/admin/AdminWorkspaceShell.tsx");
  const playTogetherRoom = readRepoFile("components/play-together/PlayTogetherRoomClient.tsx");
  const walletDashboard = readRepoFile("components/wallet/WalletDashboardClient.tsx");

  assert.match(themeProvider, /theme-transitioning/);
  assert.match(themeProvider, /prefers-reduced-motion: reduce/);
  assert.match(routeSurface, /exam-active/);
  assert.match(scrollReveal, /IntersectionObserver/);
  assert.match(scrollReveal, /observer\.disconnect\(\)/);

  for (const src of [
    themeToggle,
    bell,
    adminUi,
    adminShell,
    playTogetherRoom,
    walletDashboard,
  ]) {
    assert.match(src, /AnimatePresence/);
  }
});

test("Custom cursor-following circular effects are completely removed", () => {
  const homeMotion = readRepoFile("components/home/HomeMotionEffects.tsx");
  const globalsCss = readRepoFile("app/globals.css");
  const loginTsx = readRepoFile("components/login/InteractiveLampLogin.tsx");
  const loginCss = readRepoFile("components/login/InteractiveLampLogin.module.css");

  assert.doesNotMatch(homeMotion, /home-cursor-glow/);
  assert.doesNotMatch(globalsCss, /home-cursor-glow|cursor:\s*none/i);
  assert.doesNotMatch(loginTsx, /spotlight|onPointerMove|--pointer-x|--pointer-y/);
  assert.doesNotMatch(loginCss, /\.spotlight|--pointer-x|--pointer-y|cursor:\s*none/i);
});
