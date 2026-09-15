#!/usr/bin/env node
/**
 * Screenshots every page at real iPhone Pro Max dimensions, light and dark.
 *
 * The phone is the target device, not a responsive afterthought, so this is how
 * the UI gets reviewed. Playwright is intentionally NOT a dependency of this
 * project — install it only when you want to look:
 *
 *   npm i -D playwright && npx playwright install chromium
 *   node scripts/shots.mjs [baseUrl] [outDir]
 */
import fs from "node:fs";
import path from "node:path";

const BASE = process.argv[2] ?? "http://127.0.0.1:3500";
const OUT = process.argv[3] ?? "/tmp/shots";

/** iPhone 15/16 Pro Max. The 15 is narrower, so it is the one to design to. */
export const DEVICES = {
  "15promax": { width: 430, height: 932 },
  "16promax": { width: 440, height: 956 },
};

const PAGES = [
  ["closet", "/closet"],
  ["add", "/add"],
  ["stylist", "/stylist"],
  ["build", "/build"],
  ["outfits", "/outfits"],
];

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("playwright is not installed. Run: npm i -D playwright");
  process.exit(1);
}

// Use a browser already on disk when there is one, so CI images and sandboxes
// don't each re-download Chromium.
const candidates = [
  process.env.CHROMIUM_PATH,
  "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
].filter(Boolean);
const executablePath = candidates.find((p) => fs.existsSync(p));

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(executablePath ? { executablePath } : {});

for (const [deviceName, viewport] of Object.entries(DEVICES)) {
  if (process.env.DEVICE && process.env.DEVICE !== deviceName) continue;

  for (const scheme of ["light", "dark"]) {
    if (process.env.SCHEME && process.env.SCHEME !== scheme) continue;

    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      colorScheme: scheme,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 " +
        "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    });

    for (const [name, route] of PAGES) {
      const page = await context.newPage();
      await page.goto(BASE + route, { waitUntil: "networkidle" });
      await page.waitForTimeout(500);

      // Viewport-height shot: what you actually see without scrolling. The
      // full-page shot hides exactly the problem we care about.
      const file = path.join(OUT, `${name}-${deviceName}-${scheme}.png`);
      await page.screenshot({ path: file });

      const scrollHeight = await page.evaluate(() => document.body.scrollHeight);
      const screens = (scrollHeight / viewport.height).toFixed(1);
      console.log(`${name.padEnd(9)} ${deviceName} ${scheme.padEnd(5)} ${screens} screens tall`);
      await page.close();
    }
    await context.close();
  }
}

await browser.close();
console.log(`\nWrote to ${OUT}`);
