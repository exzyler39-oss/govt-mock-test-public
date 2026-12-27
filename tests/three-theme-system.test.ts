import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  DEFAULT_THEME,
  LEGACY_THEME_STORAGE_KEY,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  getNextCycledTheme,
  isDarkTheme,
  normalizeThemePreference,
  resolveStoredTheme,
} from "@/lib/theme";

function readRepoFile(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("ThemeProvider exposes strict 3-theme defaults, normalization, and legacy mapping", () => {
  assert.equal(DEFAULT_THEME, "light");
  assert.equal(THEME_STORAGE_KEY, "govt-mock-test-theme");
  assert.equal(LEGACY_THEME_STORAGE_KEY, "govt-mock-theme");
  assert.deepEqual(
    THEME_OPTIONS.map((option) => option.id),
    ["light", "dark-purple", "pure-black"],
  );
  assert.deepEqual(
    THEME_OPTIONS.map((option) => ({
      id: option.id,
      label: option.label,
      shortLabel: option.shortLabel,
      description: option.description,
    })),
    [
      {
        id: "light",
        label: "BRIGHT",
        shortLabel: "BRIGHT",
        description: "Clean & Light Experience",
      },
      {
        id: "dark-purple",
        label: "NEXORA",
        shortLabel: "NEXORA",
        description: "Futuristic Gaming Experience",
      },
      {
        id: "pure-black",
        label: "OBSIDIAN",
        shortLabel: "OBSIDIAN",
        description: "Pure Black Experience",
      },
    ],
  );

  assert.equal(normalizeThemePreference("light"), "light");
  assert.equal(normalizeThemePreference("dark-purple"), "dark-purple");
  assert.equal(normalizeThemePreference("pure-black"), "pure-black");
  assert.equal(normalizeThemePreference("dark"), "dark-purple");
  assert.equal(normalizeThemePreference("invalid-theme"), "light");
  assert.equal(normalizeThemePreference(null), "light");
  assert.equal(normalizeThemePreference(undefined), "light");

  assert.equal(isDarkTheme("light"), false);
  assert.equal(isDarkTheme("dark-purple"), true);
  assert.equal(isDarkTheme("pure-black"), true);
  assert.equal(isDarkTheme("dark"), true);

  assert.equal(getNextCycledTheme("light"), "dark-purple");
  assert.equal(getNextCycledTheme("dark-purple"), "pure-black");
  assert.equal(getNextCycledTheme("pure-black"), "light");

  assert.equal(
    resolveStoredTheme({
      getItem: (key) => (key === THEME_STORAGE_KEY ? "pure-black" : null),
    }),
    "pure-black",
  );
  assert.equal(
    resolveStoredTheme({
      getItem: (key) => (key === LEGACY_THEME_STORAGE_KEY ? "dark" : null),
    }),
    "dark-purple",
  );
  assert.equal(
    resolveStoredTheme({
      getItem: () => "invalid-value",
    }),
    "light",
  );
  assert.equal(
    resolveStoredTheme({
      getItem: () => {
        throw new Error("SecurityError: localStorage unavailable");
      },
    }),
    "light",
  );
  assert.equal(resolveStoredTheme(null), "light");
});

test("Root layout bootstraps 3 themes synchronously in head before hydration with legacy fallback and try/catch guard", () => {
  const layout = readRepoFile("app/layout.tsx");
  assert.match(layout, /data-theme="light"/);
  assert.match(layout, /<head>/);
  assert.match(layout, /id="theme-bootstrap"/);
  assert.doesNotMatch(layout, /strategy="beforeInteractive"/);
  assert.match(layout, /govt-mock-test-theme/);
  assert.match(layout, /govt-mock-theme/);
  assert.match(layout, /dark-purple/);
  assert.match(layout, /pure-black/);
  assert.match(layout, /catch\(e\)/);
});

test("Navbar ThemeToggle renders accessible 3-option selector without duplicating controls", () => {
  const toggleSource = readRepoFile("components/ThemeToggle.tsx");
  const navSource = readRepoFile("components/SiteNavigation.tsx");

  assert.match(toggleSource, /role="menu"/);
  assert.match(toggleSource, /role="menuitemradio"/);
  assert.match(toggleSource, /aria-checked=\{selected\}/);
  assert.match(toggleSource, /event\.key === "Escape"/);
  assert.match(toggleSource, /event\.key === "ArrowDown"/);
  assert.match(toggleSource, /event\.key === "ArrowUp"/);
  assert.match(toggleSource, /pointerdown/);
  assert.match(toggleSource, /ThemePreviewSwatch/);
  assert.match(toggleSource, /bright-core-/);
  assert.match(toggleSource, /nexora-frame-/);
  assert.match(toggleSource, /obsidian-ring-/);
  assert.match(toggleSource, /Theme Experience/);

  const toggleMounts = navSource.match(/<ThemeToggle\b/g) ?? [];
  assert.equal(toggleMounts.length, 1);
});

test("Pure Black AMOLED palette, Dark Purple, and Light tokens coexist cleanly across app and components", () => {
  const globalsCss = readRepoFile("app/globals.css");
  const adminCss = readRepoFile("components/admin/AdminWorkspace.module.css");
  const mockEngine = readRepoFile("components/MockTestEngine.tsx");
  const mockResult = readRepoFile("components/MockTestResult.tsx");
  const loadingComp = readRepoFile("components/PremiumLoadingExperience.tsx");

  assert.match(globalsCss, /html\[data-theme="dark-purple"\]/);
  assert.match(globalsCss, /html\[data-theme="light"\]/);
  assert.match(globalsCss, /html\[data-theme="pure-black"\]/);
  assert.match(globalsCss, /--background:\s*#000000/);
  assert.match(globalsCss, /--background-secondary:\s*#050505/);
  assert.match(globalsCss, /--surface:\s*#090909/);
  assert.match(globalsCss, /--surface-raised:\s*#101010/);
  assert.match(globalsCss, /--border:\s*#242424/);
  assert.match(globalsCss, /--text-secondary:\s*#a1a1aa/);
  assert.match(globalsCss, /--muted:\s*#71717a/);

  assert.match(adminCss, /\.shell\[data-admin-theme="pure-black"\]/);
  assert.match(adminCss, /--admin-bg:\s*#000000/);
  assert.match(adminCss, /--admin-panel:\s*#090909/);
  assert.match(adminCss, /--admin-border:\s*#242424/);

  assert.match(mockEngine, /resolvedTheme === "pure-black"/);
  assert.match(mockEngine, /data-exam-theme-toggle/);
  assert.match(mockResult, /resolvedTheme === "pure-black"/);
  assert.match(loadingComp, /normalizeThemePreference/);
});
