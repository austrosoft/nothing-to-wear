#!/usr/bin/env node
/**
 * What the app costs the phone, measured on a closet with photos in it.
 *
 * Three things, because they fail independently:
 *
 *   feedback  tap -> first pixel changes. Decides whether a control feels dead.
 *   painted   tap -> the images actually on screen are decoded and shown.
 *   jank      the worst main-thread block during a scroll, plus total blocked
 *             time. This is what "choppy" means; it is invisible to any
 *             navigation timing.
 *   bytes     what the page pulled over the wire, and the largest single asset.
 *
 * `painted` deliberately does NOT use networkidle. Cards are loading="lazy", so
 * off-screen images never load and networkidle reports success while the grid
 * is still blank — the measurement that let a full-resolution-PNG-per-card bug
 * ship twice. This waits for the <img>s in the viewport to report complete.
 *
 *   node scripts/perf.mjs http://127.0.0.1:3000
 *   node scripts/perf.mjs https://host PASSWORD
 */
import fs from "node:fs";
import { chromium, devices } from "playwright";
import { signIn } from "../testing/session.mjs";

const BASE = (process.argv[2] ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const PASSWORD = process.argv[3];
const LATENCY_MS = Number(process.env.LATENCY_MS ?? 0);
const CPU_SLOWDOWN = Number(process.env.CPU_SLOWDOWN ?? 4);

const PAGES = [
  { label: "Closet", path: "/closet" },
  { label: "Add", path: "/add" },
  { label: "Stylist", path: "/stylist" },
  { label: "Build", path: "/build" },
  { label: "Outfits", path: "/outfits" },
];

const exe = [process.env.CHROMIUM_PATH, ...(fs.existsSync("/opt/pw-browsers")
  ? fs.readdirSync("/opt/pw-browsers").filter((d) => d.startsWith("chromium-"))
      .map((d) => `/opt/pw-browsers/${d}/chrome-linux/chrome`)
  : [])].filter(Boolean).find((p) => fs.existsSync(p));

const browser = await chromium.launch(exe ? { executablePath: exe } : {});
const context = await browser.newContext({
  ...(devices["iPhone 15 Pro Max"] ?? devices["iPhone 13 Pro Max"]),
});
const page = await context.newPage();

const cdp = await context.newCDPSession(page);
// Network.enable must come first: emulateNetworkConditions is silently ignored
// without it, which would make every "with latency" run secretly latency-free.
await cdp.send("Network.enable");
if (LATENCY_MS > 0) {
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: LATENCY_MS,
    downloadThroughput: (12 * 1024 * 1024) / 8, uploadThroughput: (3 * 1024 * 1024) / 8,
  });
}
if (CPU_SLOWDOWN > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });

/*
 * Byte accounting through CDP, not response headers.
 *
 * A Next response is usually chunked and carries no content-length, so reading
 * headers reports 0 KB for everything — which is exactly the number that would
 * have made a megabyte-per-card bug obvious, silently absent. loadingFinished
 * gives the encoded size actually transferred.
 */
let transferred = 0;
let largest = { url: "", bytes: 0 };
const urlByRequest = new Map();
cdp.on("Network.requestWillBeSent", (e) => urlByRequest.set(e.requestId, e.request.url));
cdp.on("Network.loadingFinished", (e) => {
  const bytes = e.encodedDataLength ?? 0;
  transferred += bytes;
  if (bytes > largest.bytes) {
    const raw = urlByRequest.get(e.requestId) ?? "";
    let label = raw;
    try {
      const u = new URL(raw);
      label = u.pathname + u.search;
    } catch { /* keep raw */ }
    largest = { url: label, bytes };
  }
});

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
  const { email } = await signIn(await signup.newPage(), BASE, "perf");
  await context.addCookies(await signup.cookies());
  await signup.close();
  /*
   * A fresh account's closet is empty, and an empty closet hides everything
   * this script exists to measure. PERF_SEED_DIR names the SERVER's data
   * directory: the account just made gets `seed.ts`'s photo-sized garments.
   * Local only — never the real data directory.
   */
  if (process.env.PERF_SEED_DIR) {
    const { createClient } = await import("@libsql/client");
    const { execFileSync } = await import("node:child_process");
    const db = createClient({ url: `file:${process.env.PERF_SEED_DIR}/clother.db` });
    const id = (await db.execute({ sql: "select id from accounts where email = ?", args: [email] })).rows[0].id;
    db.close();
    execFileSync("npx", ["tsx", "scripts/seed.ts", process.env.PERF_SEED_COUNT ?? "30"], {
      env: { ...process.env, CLOTHER_DATA_DIR: process.env.PERF_SEED_DIR, CLOTHER_ACCOUNT: String(id) },
      stdio: "inherit",
    });
  }
}

/** Every <img> intersecting the viewport has decoded. */
async function waitForVisibleImages(timeout = 30_000) {
  await page.waitForFunction(
    () => {
      const vh = window.innerHeight, vw = window.innerWidth;
      const imgs = [...document.querySelectorAll("img")].filter((img) => {
        const r = img.getBoundingClientRect();
        return r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
      });
      return imgs.length === 0 || imgs.every((i) => i.complete && i.naturalWidth > 0);
    },
    null,
    { timeout },
  );
}

/**
 * Every visible image, compared against the box it is drawn in.
 *
 * This is the check that would have caught the full-resolution-PNG-per-card bug
 * without anyone remembering to seed realistic photos first, and that is the
 * point of it. It is a RATIO, not a byte count: a 3024px image in a 140px box
 * is just as wrong when the fixture is a flat colour that compresses to 16KB as
 * when it is a real photo that does not. Byte budgets only fail on realistic
 * data; this fails on anything.
 *
 * The allowance is 2x the device pixels, which covers a 2x/3x screen and any
 * reasonable rounding, and still leaves a 20x oversize nowhere to hide.
 */
async function findOversizedImages() {
  return page.evaluate(() => {
    const dpr = window.devicePixelRatio || 1;
    const vh = window.innerHeight, vw = window.innerWidth;
    const out = [];
    for (const img of document.querySelectorAll("img")) {
      const r = img.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
      if (!img.complete || !img.naturalWidth || r.width < 1) continue;

      /*
       * Compare against the size the image is actually PAINTED at, not the box
       * it sits in. Every image here is object-contain inside a square cell, so
       * a portrait garment is letterboxed and paints far narrower than its box.
       * Measuring against the box declares a correctly sized portrait image
       * "soft" and would push every rendition up by a third for nothing — this
       * check reported exactly that before it accounted for object-fit.
       */
      const fit = getComputedStyle(img).objectFit || "fill";
      const box = { w: r.width, h: r.height };
      let paintedW = box.w;
      if (fit === "contain" || fit === "scale-down") {
        const scale = Math.min(box.w / img.naturalWidth, box.h / img.naturalHeight);
        paintedW = img.naturalWidth * (fit === "scale-down" ? Math.min(1, scale) : scale);
      } else if (fit === "cover") {
        const scale = Math.max(box.w / img.naturalWidth, box.h / img.naturalHeight);
        paintedW = img.naturalWidth * scale;
      }

      const needed = paintedW * dpr;
      if (needed < 1) continue;
      const ratio = img.naturalWidth / needed;
      // Both directions are defects. Too large wastes bytes and, worse, main
      // thread time decoding. Too small is visibly soft on a 3x screen — which
      // is the mistake that shipped when a "card" size was picked from a
      // remembered 140px instead of the measured 181px cell.
      if (ratio > 2 || ratio < 0.9) {
        out.push({
          src: (() => { try { const u = new URL(img.currentSrc || img.src); return u.pathname + u.search; }
                        catch { return img.currentSrc || img.src; } })(),
          natural: img.naturalWidth,
          displayed: Math.round(needed),
          ratio: Number(ratio.toFixed(2)),
          kind: ratio > 2 ? "oversized" : "soft",
        });
      }
    }
    return out;
  });
}

/** Worst long task and total blocking time while scrolling the page. */
async function measureScrollJank() {
  await page.evaluate(() => {
    window.__tasks = [];
    window.__po?.disconnect();
    window.__po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__tasks.push(e.duration);
    });
    try { window.__po.observe({ entryTypes: ["longtask"] }); } catch { /* unsupported */ }
  });

  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(160);
  }

  return page.evaluate(() => {
    const t = window.__tasks ?? [];
    return {
      worst: t.length ? Math.round(Math.max(...t)) : 0,
      // Total Blocking Time: the part of each long task beyond 50ms, which is
      // the part a person perceives as the page not responding.
      blocking: Math.round(t.reduce((sum, d) => sum + Math.max(0, d - 50), 0)),
      count: t.length,
    };
  });
}

const rows = [];
for (const p of PAGES) {
  const from = p.path === "/closet" ? "/outfits" : "/closet";
  await page.goto(`${BASE}${from}`, { waitUntil: "domcontentloaded" });
  await waitForVisibleImages().catch(() => {});
  await page.waitForTimeout(300);

  transferred = 0;
  largest = { url: "", bytes: 0 };

  await page.evaluate(() => {
    window.__fp = null; window.__t0 = performance.now();
    window.__mo?.disconnect();
    window.__mo = new MutationObserver(() => {
      if (window.__fp === null) window.__fp = performance.now() - window.__t0;
    });
    window.__mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });

  const t0 = Date.now();
  await page.click(`nav[aria-label="Main"] a[href="${p.path}"]`);
  await page.waitForURL(`**${p.path}`, { timeout: 30_000 });
  const feedback = await page.evaluate(() => window.__fp);
  await waitForVisibleImages().catch(() => {});
  const painted = Date.now() - t0;

  const oversized = await findOversizedImages();
  const jank = await measureScrollJank();
  rows.push({ ...p, feedback: feedback === null ? null : Math.round(feedback), painted, jank,
              kb: Math.round(transferred / 1024), largest: { ...largest }, oversized });
}

await browser.close();

console.log(`\n  ${BASE}   (+${LATENCY_MS}ms RTT, ${CPU_SLOWDOWN}x CPU)\n`);
console.log("  page      feedback  painted   scroll: worst / blocked    transfer");
console.log("  " + "-".repeat(72));
for (const r of rows) {
  console.log(
    `  ${r.label.padEnd(9)} ${String(r.feedback ?? "—").padStart(6)}ms ${String(r.painted).padStart(7)}ms` +
    `   ${String(r.jank.worst).padStart(6)}ms / ${String(r.jank.blocking).padStart(5)}ms` +
    `        ${String(r.kb).padStart(5)} KB`,
  );
}
const heaviest = rows.reduce((a, b) => (b.largest.bytes > a.largest.bytes ? b : a));
if (heaviest.largest.bytes > 0) {
  console.log(`\n  Largest single asset: ${Math.round(heaviest.largest.bytes / 1024)} KB  ${heaviest.largest.url}`);
}

const allOversized = rows.flatMap((r) => r.oversized.map((o) => ({ page: r.label, ...o })));
if (allOversized.length) {
  console.log("\n  Images that do not match the box they are drawn in:");
  for (const o of allOversized.slice(0, 12)) {
    console.log(`    ${o.page.padEnd(8)} ${o.kind.padEnd(9)} ${String(o.ratio).padStart(5)}x  ${o.natural}px into ${o.displayed}px   ${o.src}`);
  }
}

// Thresholds are the point: this has to be able to fail, not merely describe.
const slow = rows.filter((r) => r.feedback === null || r.feedback > 200 || r.jank.worst > 250);
if (slow.length || allOversized.length) {
  const why = [
    slow.length ? `slow: ${slow.map((b) => b.label).join(", ")}` : null,
    allOversized.length
      ? `${allOversized.filter((o) => o.kind === "oversized").length} oversized, ` +
        `${allOversized.filter((o) => o.kind === "soft").length} soft image(s)`
      : null,
  ].filter(Boolean).join("; ");
  console.log(`\n  FAIL — ${why}\n`);
  process.exit(1);
}
console.log("\n  PASS\n");
