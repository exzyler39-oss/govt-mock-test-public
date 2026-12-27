import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  DEFAULT_HEADER_SPRING_PRESET,
  HEADER_SPRING_PRESETS,
  NAV_PILL_BASE_WIDTH,
  computeCounterScaledMorphTransforms,
  computeNavPillTransform,
  normalizeHeaderSpringPreset,
  stepHarmonicSpring,
  stepScalarHarmonicSpring,
} from "@/lib/spring-morph-engine";
import {
  resolveCenterNavTab,
  resolveCenterNavTransition,
} from "@/lib/navigation-motion";

function readRepoFile(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("Harmonic spring integrator converges cleanly across all presets without overshoot", () => {
  assert.equal(DEFAULT_HEADER_SPRING_PRESET, "ios-native");
  assert.equal(normalizeHeaderSpringPreset("snappy-pro"), "snappy-pro");
  assert.equal(normalizeHeaderSpringPreset("silky-sheet"), "silky-sheet");
  assert.equal(normalizeHeaderSpringPreset("invalid"), "ios-native");

  for (const preset of Object.values(HEADER_SPRING_PRESETS)) {
    let state = { position: 0, velocity: 0, settled: false };
    for (let i = 0; i < 180 && !state.settled; i += 1) {
      state = stepHarmonicSpring(state, 1, preset, 1 / 60);
      assert.ok(
        state.position >= 0 && state.position <= 1,
        `Expected ${preset.id} open position within [0, 1], got ${state.position}`,
      );
    }
    assert.equal(state.settled, true);
    assert.equal(state.position, 1);

    let closeState = { position: 1, velocity: -2, settled: false };
    for (let i = 0; i < 180 && !closeState.settled; i += 1) {
      closeState = stepHarmonicSpring(closeState, 0, preset, 1 / 60);
      assert.ok(
        closeState.position >= 0 && closeState.position <= 1,
        `Expected ${preset.id} close position within [0, 1], got ${closeState.position}`,
      );
    }
    assert.equal(closeState.settled, true);
    assert.equal(closeState.position, 0);
  }
});

test("Counter-scaled inner morph keeps composite scale at 1.0 and opacity solid on open", () => {
  const result = computeCounterScaledMorphTransforms(
    { left: 960, top: 18, width: 92, height: 40 },
    1265,
    800,
    0.35,
    "open",
  );
  assert.equal(result.opacity, 1);

  const outerMatch = /scale\(([^,]+),\s*([^)]+)\)/.exec(result.outerTransform);
  const innerMatch = /scale\(([^,]+),\s*([^)]+)\)/.exec(
    result.innerCounterTransform,
  );
  assert.ok(outerMatch && innerMatch);
  const compositeX = Number(outerMatch[1]) * Number(innerMatch[1]);
  const compositeY = Number(outerMatch[2]) * Number(innerMatch[2]);
  assert.ok(Math.abs(compositeX - 1) < 0.001);
  assert.ok(Math.abs(compositeY - 1) < 0.001);
});

test("Header spring morph wires Premium, Wallet, Notifications, Profile, edge-swipe, and reduced motion", () => {
  const springMorphSource = readRepoFile(
    "components/motion/HeaderControlSpringMorph.tsx",
  );
  const appChromeSource = readRepoFile("components/AppRouteChrome.tsx");
  const siteNavSource = readRepoFile("components/SiteNavigation.tsx");
  const walletNavSource = readRepoFile(
    "components/wallet/WalletNavbarControl.tsx",
  );
  const walletPageSource = readRepoFile(
    "components/wallet/WalletDashboardClient.tsx",
  );
  const bellSource = readRepoFile(
    "components/notifications/NotificationBell.tsx",
  );
  const routeSurfaceSource = readRepoFile("components/RouteMotionSurface.tsx");
  const globalsCss = readRepoFile("app/globals.css");

  assert.match(springMorphSource, /stepHarmonicSpring/);
  assert.match(springMorphSource, /computeCounterScaledMorphTransforms/);
  assert.match(springMorphSource, /HeaderSpringSurface/);
  assert.match(springMorphSource, /key="header-spring-surface"/);
  assert.doesNotMatch(springMorphSource, /w-\[100vw\]/);
  assert.match(springMorphSource, /willChange\s*=\s*"auto"/);
  assert.match(springMorphSource, /transform\s*=\s*"none"/);
  assert.match(springMorphSource, /clientX > 28/);
  assert.match(springMorphSource, /usePathname/);
  assert.doesNotMatch(springMorphSource, /window\.history\.pushState/);
  assert.doesNotMatch(springMorphSource, /addEventListener\("popstate"/);
  assert.match(springMorphSource, /prefers-reduced-motion:\s*reduce/);
  assert.match(appChromeSource, /<HeaderSpringSurface>\{children\}<\/HeaderSpringSurface>/);
  assert.doesNotMatch(walletPageSource, /initial=\{\{\s*opacity:\s*0/);

  assert.match(siteNavSource, /kind:\s*"subscription"/);
  assert.match(siteNavSource, /kind:\s*"profile"/);
  assert.match(walletNavSource, /kind:\s*"wallet"/);
  assert.match(bellSource, /kind:\s*"notifications"/);
  assert.match(routeSurfaceSource, /data-route-spring/);
  assert.match(globalsCss, /\.header-spring-morph-surface/);
  assert.match(globalsCss, /scrollbar-gutter:\s*stable/);
  assert.match(springMorphSource, /cancelAnimationFrame/);
  assert.match(springMorphSource, /backNavigationInFlightRef/);
  assert.match(springMorphSource, /releaseGlobalLocks/);
  assert.match(springMorphSource, /stopSpringLoop\(\)/);
  assert.match(springMorphSource, /280/);
});

test("Center navigation segmented pill spring and zero-blink nav transition contracts hold", () => {
  assert.equal(NAV_PILL_BASE_WIDTH, 100);
  assert.equal(
    computeNavPillTransform(184.5, 0, 74, 100),
    "translate3d(184.5px, 0px, 0) scaleX(0.74000)",
  );

  for (const preset of Object.values(HEADER_SPRING_PRESETS)) {
    let xState = { position: 42, velocity: 0, settled: false };
    for (let i = 0; i < 240 && !xState.settled; i += 1) {
      // Simulate mid-flight rapid tab switch at step 4 (Home -> Exams -> Dashboard)
      const target = i >= 4 ? 240 : 140;
      xState = stepScalarHarmonicSpring(xState, target, preset, 1 / 60);
    }
    assert.equal(xState.settled, true);
    assert.equal(xState.position, 240);
  }

  assert.equal(resolveCenterNavTab("/"), "/");
  assert.equal(resolveCenterNavTab("/exams/catalog/ssc"), "/exams");
  assert.equal(resolveCenterNavTab("/dashboard"), "/dashboard");
  assert.equal(resolveCenterNavTab("/dashboard/wallet"), null);
  assert.deepEqual(resolveCenterNavTransition("/", "/exams"), {
    direction: "forward",
  });
  assert.deepEqual(resolveCenterNavTransition("/dashboard", "/"), {
    direction: "backward",
  });

  const globalsCss = readRepoFile("app/globals.css");
  const navProviderSource = readRepoFile("components/NavigationMotionProvider.tsx");
  const dashboardPageSource = readRepoFile("app/dashboard/page.tsx");

  assert.match(navProviderSource, /resolveCenterNavTransition/);
  assert.doesNotMatch(
    globalsCss,
    /@keyframes navigation-enter-nav-(?:forward|backward)\s*\{\s*from\s*\{[^}]*?opacity:\s*0;/,
  );
  assert.match(
    globalsCss,
    /\.route-motion-surface\[data-navigation-kind="nav"\]\s+\.motion-stagger-grid\s*>\s*\*/,
  );
  assert.doesNotMatch(dashboardPageSource, /animate-pulse/);
  assert.match(dashboardPageSource, /getCachedDashboardAttemptsSnapshot/);
  assert.match(dashboardPageSource, /DashboardInstantShell/);

  const examsLoadingSource = readRepoFile("app/exams/loading.tsx");
  const examsShellSource = readRepoFile("components/exams/ExamsInstantShell.tsx");
  const dashboardLoadingSource = readRepoFile("app/dashboard/loading.tsx");
  const dashboardWalletLoadingSource = readRepoFile("app/dashboard/wallet/loading.tsx");
  const dashboardShellSource = readRepoFile("components/dashboard/DashboardInstantShell.tsx");
  const examSwitcherSource = readRepoFile("components/dashboard/DashboardExamSwitcher.tsx");
  const examCatalogSource = readRepoFile("components/ExamCatalog.tsx");
  const siteNavSource = readRepoFile("components/SiteNavigation.tsx");

  assert.match(examsLoadingSource, /ExamsInstantShell/);
  assert.match(dashboardLoadingSource, /DashboardInstantShell/);
  assert.match(dashboardWalletLoadingSource, /min-h-screen/);
  assert.match(examsShellSource, /min-h-\[220px\]/);
  assert.match(dashboardShellSource, /min-h-\[154px\]/);
  assert.doesNotMatch(examsShellSource, /animate-pulse/);
  assert.doesNotMatch(dashboardShellSource, /animate-pulse/);
  assert.doesNotMatch(examSwitcherSource, /animate-pulse/);
  assert.doesNotMatch(examCatalogSource, /animate-pulse/);
  assert.match(siteNavSource, /effectiveCenterNavPath/);
  assert.match(siteNavSource, /setOptimisticNav/);
});
