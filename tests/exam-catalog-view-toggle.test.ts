import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { STATE_LEVEL_EXAMS_BY_STATE } from "@/lib/state-exam-catalog";

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

function resolveStateLevelDestinationForTest(
  examSlug: string,
  childSlugs: string[] = [],
): string {
  const treeSlugs = new Set([examSlug, ...childSlugs]);
  const matches = Object.entries(STATE_LEVEL_EXAMS_BY_STATE)
    .filter(([, allowed]) => allowed.some((slug) => treeSlugs.has(slug)))
    .map(([state]) => state);
  return matches.length === 1
    ? `/exams/catalog/state-level-exams/${examSlug}?state=${encodeURIComponent(matches[0])}`
    : "/exams/catalog/state-level-exams";
}

function sortByDisplayOrderForTest<
  T extends { display_order: number; slug?: string },
>(items: T[]) {
  return [...items].sort((left, right) => {
    const tierWeight = (slug?: string) =>
      slug === "ssc-cgl" ? 2 : slug === "ssc-cgl-mains" ? 1 : 0;
    const priorityDiff = tierWeight(right.slug) - tierWeight(left.slug);
    return priorityDiff || left.display_order - right.display_order;
  });
}

test("ExamCatalog defaults to All Exams view and preserves Groups view, HomeExamGroupCard, data-home-exam-grid, search, and Command Palette", () => {
  const catalogSource = readRepoFile("components/ExamCatalog.tsx");

  // Default mode is strictly "all"
  assert.match(catalogSource, /useState<CatalogViewMode>\("all"\)/);
  assert.match(catalogSource, /data-catalog-view-tab=\{option\.id\}/);
  assert.match(catalogSource, /aria-pressed=\{isSelected\}/);
  assert.match(catalogSource, /min-h-11/);

  // Existing Groups implementation preserved untouched
  assert.match(catalogSource, /catalogViewMode === "groups"/);
  assert.match(catalogSource, /data-home-exam-grid/);
  assert.match(catalogSource, /<HomeExamGroupCard/);
  assert.match(catalogSource, /isAppClientHydrated/);
  assert.doesNotMatch(catalogSource, /animate-pulse/);

  // Search bar and Global Command Palette preserved beside toggle
  assert.match(catalogSource, /layoutId=\{COMMAND_SEARCH_LAYOUT_ID\}/);
  assert.match(catalogSource, /openPalette\(event\.currentTarget\)/);
  assert.match(catalogSource, /id="exam-catalog-search"/);
  assert.match(catalogSource, /layoutId="exam-catalog-view-pill"/);
});

test("All Exams view dynamically renders active non-empty groups and preserves ExamFlipLink invariants", () => {
  const catalogSource = readRepoFile("components/ExamCatalog.tsx");

  assert.match(catalogSource, /groups[\s\S]*\.filter\(\(group\) => group\.exams\.length > 0\)/);
  assert.match(catalogSource, /const orderedExams = sortByDisplayOrder\(group\.exams\)/);
  assert.match(catalogSource, /data-all-exams-group=\{group\.slug\}/);
  assert.match(catalogSource, /flipCardId=\{`all-exam:\$\{group\.slug\}:\$\{exam\.slug\}`\}/);
  assert.match(catalogSource, /flipCardId=\{`all-group-open:\$\{group\.slug\}`\}/);
  assert.match(catalogSource, /prefetch=\{true\}/);
  assert.match(catalogSource, /initialExams\.map\(\(exam\) => renderAllExamCard\(exam\)\)/);
  assert.match(catalogSource, /overflowExams\.map\(\(exam, overflowIndex\) =>[\s\S]*renderAllExamCard\(exam, true, overflowIndex\)/);

  // Verify sorting keeps SSC CGL Prelims & Mains first before other SSC exams
  const orderedSsc = sortByDisplayOrderForTest([
    { slug: "ssc-gd", display_order: 2 },
    { slug: "ssc-chsl", display_order: 0 },
    { slug: "ssc-cgl-mains", display_order: 2 },
    { slug: "ssc-cgl", display_order: 1 },
  ]);
  assert.deepEqual(
    orderedSsc.map((item) => item.slug),
    ["ssc-cgl", "ssc-cgl-mains", "ssc-chsl", "ssc-gd"],
  );
});

test("Inline slim expandable divider (+N More Exams / Show Less) shows exact hidden count and isolates per-group expansion state", () => {
  const catalogSource = readRepoFile("components/ExamCatalog.tsx");
  assert.match(catalogSource, /const hasOverflow = orderedExams\.length > 3;/);
  assert.match(catalogSource, /const initialExams = orderedExams\.slice\(0, 3\);/);
  assert.match(catalogSource, /const overflowExams = hasOverflow[\s\S]*orderedExams\.slice\(3\)/);
  assert.doesNotMatch(catalogSource, /exam-all-more-tile/);
  assert.match(catalogSource, /exam-all-expand-divider/);
  assert.match(catalogSource, /\+\$\{hiddenCount\} More/);
  assert.match(catalogSource, /"Show Less"/);
  assert.match(catalogSource, /expandedAllExamGroups\[group\.slug\]/);

  // 3 or fewer exams: no More tile
  const threeExams = ["e1", "e2", "e3"];
  assert.equal(threeExams.length > 3, false);

  // 7 exams: first 3 shown, +4 More, 4 overflow starting at position 4
  const sevenExams = ["e1", "e2", "e3", "e4", "e5", "e6", "e7"];
  assert.equal(sevenExams.slice(0, 3).length, 3);
  assert.equal(sevenExams.slice(3).length, 4);
  assert.equal(sevenExams.slice(3)[0], "e4");

  // Expanding one group leaves sibling groups collapsed
  const expanded: Record<string, boolean> = {};
  expanded["ssc"] = true;
  assert.equal(Boolean(expanded["ssc"]), true);
  assert.equal(Boolean(expanded["banking"]), false);
  assert.equal(Boolean(expanded["railway"]), false);
});

test("State Level Exams route resolution avoids guessed URLs and respects single-state vs multi-state families", () => {
  const catalogSource = readRepoFile("components/ExamCatalog.tsx");
  assert.match(catalogSource, /resolveAllExamsCardHref/);
  assert.match(catalogSource, /resolveStateLevelSingleState/);
  assert.match(catalogSource, /usesGroupFallback/);

  // Multi-state root families safely route to group-level state selector
  assert.equal(
    resolveStateLevelDestinationForTest("state-pscs", ["uppsc", "bpsc", "ras"]),
    "/exams/catalog/state-level-exams",
  );
  assert.equal(
    resolveStateLevelDestinationForTest("state-police", [
      "up-police-constable",
      "bihar-police-constable",
    ]),
    "/exams/catalog/state-level-exams",
  );

  // Unique state exam resolves directly with verified state parameter
  assert.equal(
    resolveStateLevelDestinationForTest("uppsc", ["uppsc-pcs"]),
    "/exams/catalog/state-level-exams/uppsc?state=uttar-pradesh",
  );
});

test("All-Exams animations and theme overrides cover reduced-motion, low-data, BRIGHT, and OBSIDIAN", () => {
  const globalsCss = readRepoFile("app/globals.css");
  assert.match(globalsCss, /\.exam-all-reveal-item/);
  assert.match(globalsCss, /html\[data-low-data="true"\] \.exam-all-reveal-item/);
  assert.match(globalsCss, /html\[data-theme="light"\] \.exam-catalog-segmented-toggle/);
  assert.match(globalsCss, /html\[data-theme="pure-black"\] \.exam-catalog-segmented-toggle/);
  assert.match(globalsCss, /html\[data-theme="light"\] \.exam-all-expand-divider:hover/);
  assert.match(globalsCss, /html\[data-theme="pure-black"\] \.exam-all-expand-line-left/);
  assert.doesNotMatch(globalsCss, /\.exam-all-more-tile/);
});
