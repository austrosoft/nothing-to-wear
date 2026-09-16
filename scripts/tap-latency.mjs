#!/usr/bin/env node
/**
 * Measures what a tab tap actually feels like, in two numbers that are not the
 * same thing:
 *
 *   feedback  tap -> the first pixel that changes. This is what decides whether
 *             a button feels broken. Above ~100ms a person starts to believe
 *             their tap missed, and taps again.
 *   settled   tap -> the destination's real content is on screen.
 *
 * A button can be perfectly fast to settle and still feel broken if feedback is
 * slow, which is exactly the bug this script was written for: feedback was the
 * same as settled, because nothing moved until the whole page arrived.
 *
 * Run it against production to include real network latency, or against a local
 * server to isolate the app from the distance to the server:
 *
 *   node scripts/tap-latency.mjs https://<your-app>.up.railway.app PASSWORD
 *   node scripts/tap-latency.mjs http://127.0.0.1:3000
 *
 * Needs playwright, which is deliberately not a dependency:
 *   npm i -D playwright
 */
import fs from "node:fs";
import { chromium, devices } from "playwright";

const BASE = (process.argv[2] ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const PASSWORD = process.argv[3];

/**
 * Added round-trip latency and CPU slowdown, because a local test against a
 * local server measures neither of the two things that actually make this app
 * feel slow on the phone.
 *
 * The default is not arbitrary: the service runs in Railway's `sfo` region and
 * is used from Europe, which is roughly a 150-200ms round trip before the
 * server has done anything, and a phone is several times slower than this
 * machine. Against a local server with no latency every tab measures "instant"
 * and the bug is invisible — which is how it shipped.
 *
 *   LATENCY_MS=0 node scripts/tap-latency.mjs ...   # isolate the app itself
 *   LATENCY_MS=200 ...                              # what Europe -> SFO feels like
 */
const LATENCY_MS = Number(process.env.LATENCY_MS ?? 180);
const CPU_SLOWDOWN = Number(process.env.CPU_SLOWDOWN ?? 4);

const TABS = [
  { label: "Closet", path: "/closet" },
  { label: "Add", path: "/add" },
  { label: "Stylist", path: "/stylist" },
  { label: "Build", path: "/build" },
  { label: "Outfits", path: "/outfits" },
];

/** The device this app is for, not a generic desktop viewport. */
const IPHONE = devices["iPhone 15 Pro Max"] ?? devices["iPhone 13 Pro Max"];

// Use a browser already on disk when there is one, so sandboxes and CI images
// don't each re-download Chromium. Same resolution as scripts/shots.mjs.
const candidates = [
  process.env.CHROMIUM_PATH,
  ...glob(),
].filter(Boolean);
function glob() {
  const root = "/opt/pw-browsers";
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((d) => d.startsWith("chromium-"))
    .map((d) => `${root}/${d}/chrome-linux/chrome`);
}
const executablePath = candidates.find((c) => fs.existsSync(c));
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const context = await browser.newContext({ ...IPHONE });
const page = await context.newPage();

// Network and CPU emulation go through CDP; Playwright has no first-class API
// for added latency.
const cdp = await context.newCDPSession(page);
if (LATENCY_MS > 0) {
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: LATENCY_MS,
    // Generous bandwidth on purpose: this is a latency problem, not a
    // throughput one, and capping bandwidth would muddle the two.
    downloadThroughput: (12 * 1024 * 1024) / 8,
    uploadThroughput: (3 * 1024 * 1024) / 8,
  });
}
if (CPU_SLOWDOWN > 1) {
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
}

if (PASSWORD) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#password", PASSWORD);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 }),
    page.click('button[type="submit"]'),
  ]);
}

await page.goto(`${BASE}/closet`, { waitUntil: "networkidle" });

/**
 * "First pixel that changes" is measured with a MutationObserver armed just
 * before the tap. A screenshot-diff loop would be more faithful but costs tens
 * of milliseconds per frame, which is the same order as the thing being
 * measured.
 */
async function armObserver() {
  await page.evaluate(() => {
    window.__firstPaint = null;
    window.__t0 = performance.now();
    window.__obs?.disconnect();
    window.__obs = new MutationObserver(() => {
      if (window.__firstPaint === null) {
        window.__firstPaint = performance.now() - window.__t0;
      }
    });
    window.__obs.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });
}

const rows = [];

for (const tab of TABS) {
  // Always start from a different tab, so every measurement is a real change.
  const from = tab.path === "/closet" ? "/outfits" : "/closet";
  await page.goto(`${BASE}${from}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(250);

  await armObserver();
  const started = Date.now();

  await page.click(`nav[aria-label="Main"] a[href="${tab.path}"]`);

  // Settled = the URL is the destination AND the network has gone quiet, which
  // for a dynamic page means the server render actually landed.
  await page.waitForURL(`**${tab.path}`, { timeout: 30_000 });
  await page.waitForLoadState("networkidle", { timeout: 30_000 });
  const settled = Date.now() - started;

  const feedback = await page.evaluate(() => window.__firstPaint);

  rows.push({
    tab: tab.label,
    feedback: feedback === null ? null : Math.round(feedback),
    settled,
  });
}

await browser.close();

const verdict = (ms) =>
  ms === null ? "NO FEEDBACK" : ms <= 100 ? "instant" : ms <= 300 ? "noticeable" : "feels broken";

console.log(`\n  ${BASE}`);
console.log(`  emulating +${LATENCY_MS}ms RTT, ${CPU_SLOWDOWN}x CPU slowdown\n`);
console.log("  tab       feedback   settled   how the tap feels");
console.log("  " + "-".repeat(52));
for (const r of rows) {
  const fb = r.feedback === null ? "  —" : `${String(r.feedback).padStart(4)}ms`;
  console.log(
    `  ${r.tab.padEnd(9)} ${fb.padStart(8)}  ${String(r.settled).padStart(6)}ms   ${verdict(r.feedback)}`,
  );
}

const worst = rows.reduce((a, b) => ((b.feedback ?? 1e9) > (a.feedback ?? 1e9) ? b : a));
console.log(
  `\n  Worst feedback: ${worst.tab} at ${worst.feedback ?? "no feedback"}${worst.feedback ? "ms" : ""}.`,
);
console.log("  Feedback is the number that decides whether a button feels dead.\n");

// Non-zero exit when any tap leaves the screen unchanged for a third of a
// second, so this can gate a change rather than merely describe one.
const bad = rows.filter((r) => r.feedback === null || r.feedback > 300);
process.exit(bad.length ? 1 : 0);
