#!/usr/bin/env node
/**
 * Does the app show you what is actually in your closet?
 *
 * This exists because of a bug that no server-side test could ever have caught.
 * The queries were right, the API was right, `curl` returned all three garments
 * — and the phone showed one. The tab bar's Links carried `prefetch`, which
 * means `prefetch={true}`: a *full* prefetch that captures a page's rendered
 * data and keeps that copy for five minutes. Tapping Closet replayed the closet
 * as it stood when the tab scrolled into view. Tapping a category chip — a URL
 * nobody had prefetched — showed the real thing. Which is why it was reported
 * as "when you click All, it doesn't show all".
 *
 * So the check has to be: write on the server, then reach the page the way a
 * thumb does, and compare. Anything that navigates for you (`page.goto`,
 * `curl`) bypasses the client router cache and passes over the bug.
 *
 *   node scripts/freshness.mjs http://127.0.0.1:3000
 *   node scripts/freshness.mjs https://<host> PASSWORD
 *
 * It works in the TEST closet and deletes what it made, so it is safe to run
 * against the real deployment.
 *
 * Needs playwright, which is deliberately not a dependency:
 *   npm i -D playwright
 */
import fs from "node:fs";
import { chromium, devices } from "playwright";
import { signIn } from "../testing/session.mjs";

const BASE = (process.argv[2] ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const PASSWORD = process.argv[3];
const IPHONE = devices["iPhone 15 Pro Max"] ?? devices["iPhone 13 Pro Max"];

// Same browser resolution as shots.mjs and tap-latency.mjs.
function installedChromium() {
  const root = "/opt/pw-browsers";
  const found = fs.existsSync(root)
    ? fs
        .readdirSync(root)
        .filter((d) => d.startsWith("chromium-"))
        .map((d) => `${root}/${d}/chrome-linux/chrome`)
    : [];
  return [process.env.CHROMIUM_PATH, ...found].find((c) => c && fs.existsSync(c));
}

const failures = [];
function expect(what, actual, wanted) {
  const pass = actual === wanted;
  console.log(`  ${pass ? "ok  " : "FAIL"}  ${what}: ${actual}${pass ? "" : `  (expected ${wanted})`}`);
  if (!pass) failures.push(`${what}: showed ${actual}, closet holds ${wanted}`);
}

const executablePath = installedChromium();
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const context = await browser.newContext({ ...IPHONE });
const host = new URL(BASE).hostname;
// Everything below happens in the test closet, never the owner's.
await context.addCookies([{ name: "clother_account", value: "test", domain: host, path: "/" }]);
const page = await context.newPage();

if (PASSWORD) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#password", PASSWORD);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 }),
    page.click('button[type="submit"]'),
  ]);
} else {
  // One closet per person since accounts: the old shared-password cookie
  // (`clother_account=test`) signs nobody in. Locally, sign up a fresh test
  // account like every browser test does (needs CLOTHER_INVITE_CODE on the
  // server, default "test-invite"). Production still takes the password form.
  // Its own 430x932 context: only the session cookie is carried over. (At the
  // default 1280x720 the floating tab bar sits over "Make my closet".)
  const signup = await browser.newContext({ viewport: { width: 430, height: 932 } });
  await signIn(await signup.newPage(), BASE, "freshness");
  await context.addCookies(await signup.cookies());
  await signup.close();
}

/** Writes go through the page so they carry its cookies — same as the app's own. */
const call = (path, init) =>
  page.evaluate(
    async ([p, i]) => {
      const r = await fetch(p, i);
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [path, init],
  );

const made = [];
async function addItem(name, category) {
  const r = await call("/api/items", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, category }),
  });
  if (r.status !== 201) throw new Error(`could not add a test garment (${r.status})`);
  made.push(r.body.data.id);
}

const cards = () => page.locator("a[href^='/closet/']").count();
const tab = (name) => page.getByRole("link", { name: new RegExp(`^${name}`, "i") }).first();

try {
  await page.goto(`${BASE}/closet`, { waitUntil: "networkidle" });
  const before = await cards();

  await addItem("ZZ-FRESHNESS top", "top");
  await addItem("ZZ-FRESHNESS coat", "outerwear");

  // 1. Walk away, let the tab bar prefetch, come back. This is the reported bug.
  console.log("\nafter adding two garments, tapping the Closet tab:");
  await tab("Outfits").click();
  await page.waitForURL(/\/outfits/);
  await page.waitForTimeout(1500); // time for any prefetch to land
  await tab("Closet").click();
  await page.waitForURL(/\/closet$/);
  await page.waitForTimeout(1200);
  expect("garments on screen", await cards(), before + 2);

  // 2. A category chip, then All. "All" must not show less than a category does.
  console.log("\nfiltering to Outerwear and back to All:");
  const outerwear = page.getByRole("link", { name: /^Outerwear/ }).first();
  if (await outerwear.count()) {
    await outerwear.click();
    await page.waitForTimeout(1000);
    const filtered = await cards();
    await page.getByRole("link", { name: /^All/ }).first().click();
    await page.waitForTimeout(1000);
    const all = await cards();
    console.log(`  Outerwear shows ${filtered}, All shows ${all}`);
    if (all < filtered) failures.push(`All showed ${all} garments while Outerwear alone showed ${filtered}`);
    expect("garments under All", all, before + 2);
  } else {
    failures.push("no Outerwear chip after adding an outerwear garment — the chips are stale too");
  }

  // 3. And a third garment while sitting on the closet, reached by the same tab.
  console.log("\nand once more, with the closet already open:");
  await addItem("ZZ-FRESHNESS shoes", "shoes");
  await tab("Stylist").click();
  await page.waitForURL(/\/stylist/);
  await page.waitForTimeout(1200);
  await tab("Closet").click();
  await page.waitForURL(/\/closet$/);
  await page.waitForTimeout(1200);
  expect("garments on screen", await cards(), before + 3);
} finally {
  for (const id of made) await call(`/api/items/${id}`, { method: "DELETE" }).catch(() => {});
  await browser.close();
}

if (failures.length) {
  console.log(`\nSTALE — the closet on screen is not the closet on the server:`);
  for (const f of failures) console.log(`  · ${f}`);
  process.exit(1);
}
console.log("\nFresh: every route into the closet shows what the closet holds.");
