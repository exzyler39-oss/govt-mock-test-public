import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

function readRepoFile(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("Vercel region alignment and unauthenticated middleware fast-path are configured safely", () => {
  const vercelJson = JSON.parse(readRepoFile("vercel.json")) as {
    regions?: unknown;
  };
  assert.deepEqual(vercelJson.regions, ["bom1"]);

  const proxySource = readRepoFile("proxy.ts");
  assert.match(proxySource, /cookie\.name\.startsWith\("sb-"\)/);
  assert.match(proxySource, /if \(!hasSupabaseAuthCookie\)[\s\S]*return NextResponse\.next\(\{ request \}\)/);
  assert.match(proxySource, /await supabase\.auth\.getClaims\(\)/);
});

test("Client navigation executes non-blockingly on first click without startViewTransition click drops", () => {
  const navProvider = readRepoFile("components/NavigationMotionProvider.tsx");
  const motionLink = readRepoFile("components/MotionLink.tsx");
  const routeSurface = readRepoFile("components/RouteMotionSurface.tsx");
  const globalsCss = readRepoFile("app/globals.css");

  assert.doesNotMatch(navProvider, /startNavigationViewTransition/);
  assert.doesNotMatch(navProvider, /pendingNavigation\.current/);
  assert.doesNotMatch(navProvider, /event\.preventDefault\(\)/);
  assert.doesNotMatch(motionLink, /viewTransitionName/);
  assert.doesNotMatch(routeSurface, /viewTransitionName/);
  assert.match(navProvider, /exitingDirection/);
  assert.match(navProvider, /navigationKind/);
  assert.match(navProvider, /navigationOrigin/);
  assert.match(routeSurface, /data-navigation-direction/);
  assert.match(routeSurface, /data-navigation-kind/);
  assert.match(routeSurface, /data-route-exiting/);
  assert.match(routeSurface, /transformOrigin/);
  assert.match(globalsCss, /translate:\s*0\s*-12px/);
  assert.match(globalsCss, /navigation-enter-backward/);
  assert.match(globalsCss, /navigation-enter-shared/);
  assert.match(globalsCss, /navigation-enter-nav-forward/);
  assert.match(globalsCss, /navigation-exit-forward/);
  assert.match(globalsCss, /navigation-exit-backward/);
  assert.match(globalsCss, /\.motion-stagger-grid/);
  assert.match(globalsCss, /\.motion-reveal-stagger/);

  const catalogRoute = readRepoFile("app/api/exams/catalog/route.ts");
  assert.match(catalogRoute, /supabaseAdmin[\s\S]*from\("exam_test_categories"\)/);
  assert.match(catalogRoute, /Promise\.all\(\[/);
});

test("Mobile menu, navbar active pill, command palette, and support launcher keep original animations with 1-click safety", () => {
  const siteNav = readRepoFile("components/SiteNavigation.tsx");
  const siteNavCss = readRepoFile("components/SiteNavigation.module.css");
  const palette = readRepoFile("components/GlobalCommandPalette.tsx");
  const paletteCss = readRepoFile("components/GlobalCommandPalette.module.css");
  const supportLauncher = readRepoFile("components/home/HomeSupportLauncher.tsx");

  assert.match(siteNav, /document\.documentElement\.style\.overflow\s*=\s*"hidden"/);
  assert.match(siteNav, /function closeMenu\(restoreFocus = false\)/);
  assert.match(siteNav, /preventScroll:\s*true/);
  assert.match(siteNav, /data-nav-sliding-pill="true"/);
  assert.match(siteNav, /computeNavPillTransform/);
  assert.match(siteNav, /stepScalarHarmonicSpring/);
  assert.match(siteNav, /resolveCenterNavTab/);
  assert.match(siteNav, /prefetch=\{true\}/);
  assert.match(siteNav, /routeProgressBar/);
  assert.match(siteNavCss, /\.mobilePanel\s*\{[\s\S]*position:\s*fixed;/);
  assert.match(siteNavCss, /\.activePill\s*\{[\s\S]*pointer-events:\s*none;/);
  assert.match(siteNavCss, /\.slidingNavPill\s*\{[\s\S]*pointer-events:\s*none;/);
  assert.match(siteNavCss, /\.routeProgressBar/);

  assert.doesNotMatch(palette, /<motion\.div\s+className=\{styles\.application\}/);
  assert.match(paletteCss, /\.applicationOpen/);

  assert.match(supportLauncher, /preloadSupportCenter/);
  assert.match(supportLauncher, /loading:\s*\(\)\s*=>/);

  const supportCenter = readRepoFile("components/SupportCenter.tsx");
  assert.match(supportCenter, /document\.addEventListener\("pointerdown", handlePointerDown\)/);
  assert.match(supportCenter, /!container\.contains\(event\.target\)/);
  assert.match(supportCenter, /restoreTriggerFocusRef/);
});

test("Unused starter SVG assets in public/ have been removed", () => {
  for (const filename of ["file.svg", "globe.svg", "next.svg", "vercel.svg", "window.svg"]) {
    assert.equal(
      fs.existsSync(path.join(process.cwd(), "public", filename)),
      false,
      `Expected unused public/${filename} to be removed`,
    );
  }
});

test("BRIGHT contrast rules and OBSIDIAN pure-black transitions remain intact", () => {
  const globalsCss = readRepoFile("app/globals.css");
  const themeProvider = readRepoFile("components/ThemeProvider.tsx");

  assert.match(themeProvider, /theme-transitioning/);
  assert.match(globalsCss, /html\.theme-transitioning/);
  assert.match(globalsCss, /html\[data-theme="light"\] :is\(\s*\[class~="text-amber-50"\][\s\S]*\[class~="text-amber-100"\]/);
  assert.match(globalsCss, /html\[data-theme="light"\] :is\(\s*\[class~="text-cyan-50"\][\s\S]*\[class~="text-cyan-200"\]/);
  assert.match(globalsCss, /html\[data-theme="light"\] input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)/);
  assert.match(globalsCss, /html\[data-theme="pure-black"\] body\s*\{\s*background-color:\s*#000000;/);
  assert.match(globalsCss, /html\[data-theme="pure-black"\] \[data-performance="home"\] \.home-exam-card\s*\{\s*background-color:\s*#090909\s*!important;/);
});
