import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

function readRepoFile(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("Root layout defines responsive safe-area viewport without disabling pinch-to-zoom", () => {
  const layout = readRepoFile("app/layout.tsx");
  assert.match(layout, /export const viewport:\s*Viewport/);
  assert.match(layout, /width:\s*"device-width"/);
  assert.match(layout, /initialScale:\s*1/);
  assert.match(layout, /viewportFit:\s*"cover"/);
  assert.doesNotMatch(layout, /userScalable:\s*false/);
  assert.doesNotMatch(layout, /maximumScale:\s*1\b/);
});

test("Global CSS enforces touch ergonomics, input zoom prevention, low-end GPU caps, and portrait mock-test layout", () => {
  const globalsCss = readRepoFile("app/globals.css");

  assert.match(globalsCss, /touch-action:\s*manipulation/);
  assert.match(globalsCss, /font-size:\s*max\(16px,\s*1em\)/);
  assert.match(globalsCss, /filter:\s*blur\(36px\)\s*!important/);
  assert.match(
    globalsCss,
    /backdrop-blur-[\s\S]*backdrop-filter:\s*none\s*!important/,
  );
  assert.match(globalsCss, /\[data-exam-stats\][\s\S]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(globalsCss, /\[data-exam-palette\]\[data-mobile-collapsed="true"\]/);
  assert.match(globalsCss, /min-height:\s*44px\s*!important/);
});

test("MockTestEngine supports portrait mobile collapsible question palette without breaking landscape/desktop", () => {
  const mockEngine = readRepoFile("components/MockTestEngine.tsx");

  assert.match(mockEngine, /mobilePaletteOpen/);
  assert.match(mockEngine, /data-mobile-collapsed=\{!mobilePaletteOpen \? "true" : "false"\}/);
  assert.match(mockEngine, /className="exam-mobile-palette-toggle"/);
  assert.match(mockEngine, /aria-expanded=\{mobilePaletteOpen\}/);
});

test("PlayTogether, Admin, Notifications, Wallet popovers, Navigation, and Search enforce mobile responsive contracts", () => {
  const playTogetherRoom = readRepoFile("components/play-together/PlayTogetherRoomClient.tsx");
  const adminUiCss = readRepoFile("components/admin/AdminUI.module.css");
  const notifBellCss = readRepoFile("components/notifications/NotificationBell.module.css");
  const notifCenterCss = readRepoFile("components/notifications/NotificationsCenter.module.css");
  const walletNavCss = readRepoFile("components/wallet/WalletNavbarControl.module.css");
  const walletShowcaseCss = readRepoFile("components/wallet/ReferralProgramShowcase.module.css");
  const siteNavCss = readRepoFile("components/SiteNavigation.module.css");
  const searchCss = readRepoFile("components/GlobalCommandPalette.module.css");

  assert.match(playTogetherRoom, /md:hidden/);
  assert.match(playTogetherRoom, /hidden overflow-x-auto md:block/);
  assert.match(adminUiCss, /min-height:\s*44px/);
  assert.match(adminUiCss, /font-size:\s*16px/);
  assert.match(notifBellCss, /env\(safe-area-inset-top\)/);
  assert.match(walletNavCss, /env\(safe-area-inset-bottom\)/);
  assert.match(notifCenterCss, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(walletShowcaseCss, /min-width:\s*0/);
  assert.match(walletShowcaseCss, /overflow-wrap:\s*anywhere/);
  assert.match(siteNavCss, /text-overflow:\s*ellipsis/);
  assert.match(siteNavCss, /background:\s*rgb\(4 10 22 \/ 96%\)/);
  assert.match(siteNavCss, /@media \(max-width: 400px\)/);
  assert.match(searchCss, /font-size:\s*16px/);
  assert.match(searchCss, /\.closeButton\s*\{[\s\S]*width:\s*42px/);
});
