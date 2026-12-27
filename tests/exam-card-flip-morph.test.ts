import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  EXAM_FLIP_DURATION_MS,
  EXAM_FLIP_EASING,
  computeExamFlipInverseTransform,
} from "@/lib/exam-flip-morph";

function readRepoFile(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("ExamCardFlipMorph exports exact 220ms cubic-bezier spec and GPU FLIP matrix", () => {
  assert.equal(EXAM_FLIP_DURATION_MS, 220);
  assert.equal(EXAM_FLIP_EASING, "cubic-bezier(0.2, 0.9, 0.25, 1)");

  const transform = computeExamFlipInverseTransform(
    { left: 120, top: 480, width: 320, height: 220 },
    1280,
    800,
  );
  assert.equal(transform, "translate3d(120px, 480px, 0) scale(0.25000, 0.27500)");
});

test("ExamCardFlipMorph uses double rAF, GPU-only properties, transitionend cleanup, Escape/Back reverse, and reduced motion", () => {
  const morphSource = readRepoFile("components/motion/ExamCardFlipMorph.tsx");
  const flipHelperSource = readRepoFile("lib/exam-flip-morph.ts");
  const catalogSource = readRepoFile("components/ExamCatalog.tsx");
  const routeSurfaceSource = readRepoFile("components/RouteMotionSurface.tsx");
  const globalsCss = readRepoFile("app/globals.css");

  assert.match(morphSource, /getBoundingClientRect\(\)/);
  assert.match(morphSource, /requestAnimationFrame\(\(\) => \{[\s\S]*requestAnimationFrame\(/);
  assert.match(morphSource, /transitionend/);
  assert.match(morphSource, /willChange\s*=\s*"auto"/);
  assert.match(morphSource, /transform\s*=\s*"none"/);
  assert.match(morphSource, /usePathname/);
  assert.match(morphSource, /isRouteAligned/);
  assert.doesNotMatch(morphSource, /window\.history\.pushState/);
  assert.doesNotMatch(morphSource, /addEventListener\("popstate"/);
  assert.match(morphSource, /event\.key\s*!==\s*"Escape"/);
  assert.match(morphSource, /prefersExamFlipReducedMotion/);
  assert.match(flipHelperSource, /prefers-reduced-motion:\s*reduce/);
  assert.match(morphSource, /inset-0 z-\[75\] box-border h-full w-full/);
  assert.doesNotMatch(morphSource, /w-\[100vw\]/);

  // Do not animate layout properties
  assert.doesNotMatch(morphSource, /transition\s*=.*width|transition\s*=.*height|transition\s*=.*top|transition\s*=.*left/);

  assert.match(catalogSource, /ExamFlipLink/);
  assert.match(catalogSource, /isAppClientHydrated/);
  assert.match(catalogSource, /flipPreview/);
  assert.match(catalogSource, /notifyBackNavigation/);
  assert.match(catalogSource, /data-exam-catalog-content-ready/);
  assert.match(catalogSource, /prefetch=\{true\}/);
  assert.doesNotMatch(catalogSource, /prefetch=\{group\.slug === "ssc" \? false/);
  assert.match(morphSource, /willChange\s*=\s*"transform"/);
  assert.match(morphSource, /flipOpenedPath/);
  assert.match(morphSource, /ExamFlipDirectoryOverlayBody/);
  assert.match(morphSource, /data-exam-flip-pinned-header/);
  assert.match(morphSource, /loadPublicExamCatalog/);
  assert.match(routeSurfaceSource, /data-route-flip/);
  assert.match(globalsCss, /scrollbar-gutter:\s*stable/);
  assert.match(globalsCss, /\.exam-card-flip-overlay/);
  assert.match(globalsCss, /\.route-motion-surface\[data-route-flip="true"\]/);
  assert.match(globalsCss, /\.motion-stagger-grid > \*/);

  const siteNavSource = readRepoFile("components/SiteNavigation.tsx");
  assert.doesNotMatch(siteNavSource, /layoutId="profile-avatar"/);
  assert.doesNotMatch(siteNavSource, /layoutId="desktop-nav-active-pill"/);
  assert.match(siteNavSource, /slidingNavPill/);
  assert.match(morphSource, /cancelAnimationFrame/);
  assert.match(morphSource, /removeTransitionListener/);
  assert.match(morphSource, /backNavigationInFlightRef/);
  assert.match(morphSource, /releaseGlobalLocks/);
  assert.match(morphSource, /EXAM_FLIP_DURATION_MS \+ 60/);
  assert.match(morphSource, /3500/);
  assert.match(morphSource, /waitFramesInner/);

  const catalogPageSource = readRepoFile(
    "app/exams/catalog/[groupSlug]/page.tsx",
  );
  const catalogLoadingSource = readRepoFile(
    "app/exams/catalog/[groupSlug]/loading.tsx",
  );
  const subscriptionLoadingSource = readRepoFile("app/subscription/loading.tsx");
  const profileLoadingSource = readRepoFile("app/profile/loading.tsx");
  const homePrefetchSource = readRepoFile(
    "components/home/HomeRoutePrefetch.tsx",
  );

  assert.match(catalogPageSource, /export const revalidate = 3600/);
  assert.doesNotMatch(catalogPageSource, /searchParams/);
  assert.doesNotMatch(catalogLoadingSource, /animate-pulse/);
  assert.doesNotMatch(subscriptionLoadingSource, /animate-pulse/);
  assert.doesNotMatch(profileLoadingSource, /animate-pulse/);
  assert.match(homePrefetchSource, /\/exams\/catalog\/banking/);
  assert.match(homePrefetchSource, /\/subscription/);
  assert.match(homePrefetchSource, /\/wallet/);
  assert.match(homePrefetchSource, /\/profile/);
  assert.match(homePrefetchSource, /loadPublicExamCatalog/);
  assert.match(morphSource, /translateZ\(0\)/);
  assert.match(morphSource, /examFlipMorphing/);
  assert.doesNotMatch(morphSource, /reachedTarget/);
  assert.match(globalsCss, /backface-visibility:\s*hidden/);
  assert.match(globalsCss, /data-exam-flip-morphing="true"/);
  assert.doesNotMatch(morphSource, /xl:grid-cols-4/);
  assert.doesNotMatch(catalogSource, /xl:grid-cols-4/);
});
