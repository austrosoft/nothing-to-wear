#!/usr/bin/env node
/**
 * Visual regression: the screens do not change unless somebody meant them to.
 *
 * His words — "the visuals don't change unless we want to". In one hour this
 * app produced four screen-legibility bugs on screens whose tests all passed,
 * because a test checks that an element is THERE, not what it looks like. A
 * baseline is the only assertion that catches a tick that hides a garment or a
 * banner over the wrong piece.
 *
 *   node scripts/visual.mjs update     write the baselines
 *   node scripts/visual.mjs            compare against them
 *   node scripts/visual.mjs selftest   capture twice, prove it is deterministic
 *
 * Needs a dev server started exactly as `npm run visual:server` starts one.
 *
 * DETERMINISM IS THE WHOLE PROBLEM, and a harness that cries wolf is worse
 * than no harness: the second time a green diff is a false alarm, everybody
 * stops looking, and then it never catches anything again. Three things make
 * these screens reproducible, and all three are load-bearing:
 *
 *   1. `CLOTHER_VERSION` IS PINNED, and this refuses to run otherwise.
 *      `PageHeader` prints the build stamp at the foot of EVERY page — commit
 *      hash plus time. Unpinned, every baseline differs on every commit, which
 *      is the fastest imaginable way to make this whole file worthless. The
 *      check is here rather than in a README because a README does not fail.
 *   2. THE FIXTURE IS BUILT HERE, with a seeded PRNG. `scripts/seed.ts` uses
 *      `Math.random()` for photographic grain — right for a perf fixture,
 *      where incompressible noise is the point, and fatal here.
 *   3. ONE FIXED ACCOUNT AND ONE FIXED CLOSET, built before any shot is
 *      taken. `testing/session.mjs` mints a fresh account per run with a
 *      timestamp in the address — right for the other tests, where shared
 *      state makes "B's closet is empty" unassertable, and wrong here: the
 *      account screen prints the email, so every run differed. And building
 *      the closet DURING the first pass caught the cards before their
 *      renditions existed, so the first shot was placeholders and the second
 *      was garments. The fixture is finished, renditions and all, before the
 *      browser is pointed at anything.
 *
 * `selftest` is what proves all of that, and it runs before any update: two
 * captures of the same server must be pixel-identical. If they are not,
 * something on a screen is volatile and the baselines are not worth taking.
 *
 * DEVICE PIXEL RATIO 1, deliberately. These are committed to git and a dpr-3
 * shot is nine times the bytes; what is being guarded is layout, colour and
 * what fits above the fold, and a one-pixel shift shows at dpr 1 too. The
 * sharpness rules are `scripts/perf.mjs`'s job and it measures them properly.
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { chromium } from "playwright";

const BASE = process.env.VISUAL_BASE ?? "http://127.0.0.1:3400";
const DIR = "testing/baselines";
const OUT = process.env.VISUAL_OUT ?? "/tmp/visual";
const EXE =
  process.env.CHROMIUM_PATH ??
  "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";

/** What the server must report. See point 1 above. */
const PINNED_VERSION = "visual-baseline";

/**
 * How different a pixel may be before it counts, and how many may count.
 *
 * Not zero: text antialiasing moves by a point or two between runs of the same
 * renderer, and a harness that fails on that fails always. `CHANNEL` is how
 * far one colour channel may drift; `FRACTION` is the share of pixels allowed
 * to exceed it. 0.1% of a 430x932 screen is about 400 pixels — smaller than
 * any element on this app's screens, and far more than antialiasing produces.
 */
const CHANNEL = 12;
const FRACTION = 0.001;

const VIEWPORT = { width: 430, height: 932 };

/** Signed out, these are the only two screens a stranger can reach. */
const PUBLIC_PAGES = [
  ["login", "/login"],
  ["signup", "/signup"],
];

/**
 * Signed in. `scripts/shots.mjs` never signed in, so every page it claimed to
 * shoot was in fact the login redirect — which is its own finding and why this
 * does not build on it.
 */
const PAGES = [
  ["closet", "/closet"],
  ["add", "/add"],
  ["stylist", "/stylist"],
  ["build", "/build"],
  ["outfits", "/outfits"],
  ["account", "/account"],
];

const mode = process.argv[2] ?? "compare";

/* ---------------------------------------------------------------- *
 * A closet that is the same closet every time
 * ---------------------------------------------------------------- */

/** mulberry32 — small, seeded, and identical on every machine. */
function rng(seed) {
  return function next() {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIXTURE = [
  ["Navy merino sweatshirt", "top", "#2f3a4a"],
  ["Grey selvedge denim", "bottom", "#5a5f66"],
  ["White cotton tee", "top", "#e3e0d8"],
  ["Olive field jacket", "outerwear", "#6b7a5e"],
  ["Tan leather boots", "shoes", "#8c5a32"],
  ["Charcoal wool trousers", "bottom", "#3a3336"],
];

/** A garment photo with reproducible grain. See point 2 in the header. */
async function photo(hex, seed) {
  const next = rng(seed);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const w = 600;
  const h = 800;
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i += 3) {
    const n = Math.floor(next() * 40) - 20;
    raw[i] = Math.max(0, Math.min(255, r + n));
    raw[i + 1] = Math.max(0, Math.min(255, g + n));
    raw[i + 2] = Math.max(0, Math.min(255, b + n));
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .jpeg({ quality: 85 })
    .toBuffer();
}

/**
 * The one account these screens belong to.
 *
 * Fixed, not minted per run: `/account` prints the email, so a fresh address
 * every run is a guaranteed diff on two screens. Signs in if it exists and
 * signs up if it does not, so the data directory can be thrown away without
 * anybody having to remember a seeding step.
 */
const FIXTURE_EMAIL = "baseline@example.com";
const FIXTURE_PASSWORD = "baseline-password";

/**
 * Signs in ONCE, and every context afterwards reuses the cookie.
 *
 * Signing in per context burns the login rate limiter: ten attempts per
 * fifteen minutes on one address, and a run needs three. Two runs in a row and
 * the fixture account locks itself out — which surfaced as "could not sign in"
 * and looked like a broken password. The limiter is doing exactly its job; the
 * harness was the thing behaving like an attacker.
 *
 * Sign-ups are exempt from that worry because there is only ever one.
 */
async function signInFixed(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.locator("#email").fill(FIXTURE_EMAIL);
  await page.locator("#password").fill(FIXTURE_PASSWORD);

  /*
   * The waiter is armed BEFORE the click, or it races the navigation it is
   * waiting for. Waiting on the navigation rather than sleeping a fixed
   * 1200ms, which decided "did the login work?" by whether the dev server
   * happened to have the route compiled — signed in on a warm server, fell
   * through to signup on a cold one.
   */
  const leaving = page
    .waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  await page.getByRole("button", { name: /sign in/i }).click();
  if (await leaving) return;

  const refused = await page.locator("body").innerText();
  if (/too many/i.test(refused)) {
    throw new Error(
      "The login rate limiter has locked the fixture account out.\n" +
        "The bucket is in-process, so restarting the server clears it:\n" +
        "  npm run visual:server",
    );
  }

  const { TEST_INVITE } = await import("../testing/session.mjs");
  await page.goto(`${BASE}/signup`, { waitUntil: "domcontentloaded" });
  await page.locator("#name").waitFor({ state: "visible", timeout: 30_000 });
  await page.locator("#invite").fill(TEST_INVITE);
  await page.locator("#name").fill("Baseline");
  await page.locator("#email").fill(FIXTURE_EMAIL);
  await page.locator("#password").fill(FIXTURE_PASSWORD);
  await page.getByText("Womenswear", { exact: true }).click();

  const madeIt = page
    .waitForURL((u) => !u.pathname.startsWith("/signup"), { timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  await page.getByRole("button", { name: /make my closet/i }).click();
  if (await madeIt) return;

  /*
   * Almost always one thing: the fixture account exists with a different
   * password, left by an older version of this script. Say so, rather than
   * letting whoever runs this read a Playwright timeout and guess.
   */
  const why = await page.locator("body").innerText();
  throw new Error(
    `Could not sign in as ${FIXTURE_EMAIL}, and could not create it either.\n` +
      (/already has a closet/i.test(why)
        ? "That address exists with a different password. Delete the visual\n" +
          "data directory and start the server again: rm -rf /tmp/clother-visual"
        : why.slice(0, 200)),
  );
}

async function ensureCloset(page) {
  const count = await page.evaluate(async () => {
    const r = await fetch("/api/items");
    const body = await r.json();
    const items = body.data?.items ?? body.data ?? [];
    return Array.isArray(items) ? items.length : 0;
  });
  if (count >= FIXTURE.length) return count;

  for (const [i, [name, category, hex]] of FIXTURE.entries()) {
    const bytes = await photo(hex, i + 1);
    await page.evaluate(
      async ([n, c, b64]) => {
        const bin = atob(b64);
        const buf = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
        const form = new FormData();
        form.append("files", new Blob([buf], { type: "image/jpeg" }), "g.jpg");
        const up = await (
          await fetch("/api/images", { method: "POST", body: form })
        ).json();
        await fetch("/api/items", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: n,
            category: c,
            imageIds: [up.data[0].id],
          }),
        });
      },
      [name, category, bytes.toString("base64")],
    );
  }

  /*
   * Renditions are derived on demand, so a card whose `card` size has never
   * been asked for renders empty the first time and correctly the second.
   * That is exactly the 37% difference the self-test found on the closet.
   * Asking for every one of them here makes the fixture actually finished.
   */
  await page.evaluate(async () => {
    const body = await (await fetch("/api/items")).json();
    const items = body.data?.items ?? body.data ?? [];
    for (const item of items) {
      for (const id of item.imageIds ?? (item.imageId ? [item.imageId] : [])) {
        for (const v of ["chip", "card", "detail", "thumb"]) {
          await fetch(`/api/images/${id}?v=${v}`).catch(() => {});
        }
      }
    }
  });
  return FIXTURE.length;
}

/* ---------------------------------------------------------------- *
 * Capture
 * ---------------------------------------------------------------- */

/**
 * Account and closet, finished, before a single screenshot is taken — and the
 * signed-in session, handed back so nothing signs in again.
 */
async function prepare() {
  const browser = await chromium.launch({ executablePath: EXE });
  try {
    const ctx = await browser.newContext({ viewport: VIEWPORT });
    const page = await ctx.newPage();
    await signInFixed(page);
    await ensureCloset(page);
    const state = await ctx.storageState();
    await ctx.close();
    return state;
  } finally {
    await browser.close();
  }
}

async function capture(outDir, session) {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXE });
  const shots = [];

  try {
    for (const scheme of ["light", "dark"]) {
      // Signed OUT, for the two public screens. A separate context, because a
      // session cookie would redirect /login straight to the closet.
      const anon = await browser.newContext({
        viewport: VIEWPORT,
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        colorScheme: scheme,
        reducedMotion: "reduce",
      });
      const anonPage = await anon.newPage();
      for (const [name, route] of PUBLIC_PAGES) {
        await anonPage.goto(BASE + route, { waitUntil: "domcontentloaded" });
        await settle(anonPage);
        await anonPage.screenshot({
          path: path.join(outDir, `${name}-${scheme}.png`),
        });
        shots.push(`${name}-${scheme}`);
      }
      await anon.close();

      const ctx = await browser.newContext({
        storageState: session,
        viewport: VIEWPORT,
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        colorScheme: scheme,
        // Freezes anything that would otherwise animate mid-shot.
        reducedMotion: "reduce",
      });
      const page = await ctx.newPage();

      for (const [name, route] of PAGES) {
        await page.goto(BASE + route, { waitUntil: "domcontentloaded" });
        await settle(page);
        const file = path.join(outDir, `${name}-${scheme}.png`);
        await page.screenshot({ path: file });
        shots.push(`${name}-${scheme}`);
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  return shots;
}

/**
 * Waits for the page to stop moving rather than for a fixed time.
 *
 * Garment cards are `loading="lazy"`, so a screenshot taken too early catches
 * a grid of empty boxes — and then the baseline IS a grid of empty boxes and
 * the check passes for ever against a broken closet.
 */
async function settle(page) {
  await page.waitForLoadState("load").catch(() => {});
  await page
    .waitForFunction(
      () => Array.from(document.images).every((img) => img.complete),
      undefined,
      { timeout: 10_000 },
    )
    .catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.waitForTimeout(500);
}

/* ---------------------------------------------------------------- *
 * Compare
 * ---------------------------------------------------------------- */

/** Fraction of pixels differing by more than CHANNEL, plus a diff image. */
async function difference(aPath, bPath, diffPath) {
  const a = await sharp(aPath).raw().toBuffer({ resolveWithObject: true });
  const b = await sharp(bPath).raw().toBuffer({ resolveWithObject: true });

  if (a.info.width !== b.info.width || a.info.height !== b.info.height) {
    return {
      fraction: 1,
      note: `${a.info.width}x${a.info.height} vs ${b.info.width}x${b.info.height}`,
    };
  }

  const channels = a.info.channels;
  const pixels = a.info.width * a.info.height;
  const mark = Buffer.alloc(pixels * 3);
  let changed = 0;

  for (let p = 0; p < pixels; p++) {
    const i = p * channels;
    let worst = 0;
    for (let c = 0; c < Math.min(channels, 3); c++) {
      const d = Math.abs(a.data[i + c] - b.data[i + c]);
      if (d > worst) worst = d;
    }
    const o = p * 3;
    if (worst > CHANNEL) {
      changed++;
      mark[o] = 255;
      mark[o + 1] = 0;
      mark[o + 2] = 0;
    } else {
      // The old screen, dimmed, so the red actually reads as a location.
      const grey = Math.round(
        (a.data[i] * 0.3 + a.data[i + 1] * 0.5 + a.data[i + 2] * 0.2) * 0.4 +
          140,
      );
      mark[o] = mark[o + 1] = mark[o + 2] = grey;
    }
  }

  if (changed && diffPath) {
    await sharp(mark, {
      raw: { width: a.info.width, height: a.info.height, channels: 3 },
    })
      .png()
      .toFile(diffPath);
  }
  return { fraction: changed / pixels, note: "" };
}

/* ---------------------------------------------------------------- *
 * Run
 * ---------------------------------------------------------------- */

const version = await fetch(`${BASE}/api/version`)
  .then((r) => r.json())
  .then((b) => b.data?.version)
  .catch(() => null);

if (!version) {
  console.error(`No server at ${BASE}. Start one with: npm run visual:server`);
  process.exit(2);
}
if (version !== PINNED_VERSION) {
  console.error(
    `The server reports version "${version}", not "${PINNED_VERSION}".\n` +
      "Every page prints the build stamp at its foot, so baselines taken\n" +
      "against a real version differ on every single commit. Start the server\n" +
      "with: npm run visual:server",
  );
  process.exit(2);
}

const SESSION = await prepare();

if (mode === "selftest") {
  const a = "/tmp/visual-self-a";
  const b = "/tmp/visual-self-b";
  fs.rmSync(a, { recursive: true, force: true });
  fs.rmSync(b, { recursive: true, force: true });
  const names = await capture(a, SESSION);
  await capture(b, SESSION);
  let moved = 0;
  for (const name of names) {
    const { fraction } = await difference(
      path.join(a, `${name}.png`),
      path.join(b, `${name}.png`),
      `/tmp/visual-self-${name}.png`,
    );
    if (fraction > 0) {
      moved++;
      console.log(
        `MOVES  ${name} — ${(fraction * 100).toFixed(3)}% of pixels differ between two runs`,
      );
    }
  }
  console.log(
    moved
      ? `\n${moved} screen(s) are not reproducible. Baselines taken now would cry wolf.`
      : `\nAll ${names.length} screens are pixel-identical across two runs.`,
  );
  process.exit(moved ? 1 : 0);
}

if (mode === "update") {
  fs.rmSync(DIR, { recursive: true, force: true });
  const names = await capture(DIR, SESSION);
  console.log(`Wrote ${names.length} baselines to ${DIR}`);
  console.log(
    "Look at them before committing — an ugly screen baselined is an ugly screen blessed.",
  );
  process.exit(0);
}

if (!fs.existsSync(DIR)) {
  console.error(
    `No baselines in ${DIR}. Take them with: node scripts/visual.mjs update`,
  );
  process.exit(2);
}

fs.rmSync(OUT, { recursive: true, force: true });
const names = await capture(OUT, SESSION);
let failed = 0;
let missing = 0;

for (const name of names) {
  const baseline = path.join(DIR, `${name}.png`);
  if (!fs.existsSync(baseline)) {
    missing++;
    console.log(`NEW    ${name} — no baseline yet`);
    continue;
  }
  const diffPath = path.join(OUT, `${name}-diff.png`);
  const { fraction, note } = await difference(
    baseline,
    path.join(OUT, `${name}.png`),
    diffPath,
  );
  if (fraction > FRACTION) {
    failed++;
    console.log(
      `CHANGED ${name} — ${(fraction * 100).toFixed(3)}% of pixels${note ? ` (${note})` : ""}\n` +
        `        ${diffPath}`,
    );
  } else {
    console.log(
      `same   ${name}${fraction ? ` (${(fraction * 100).toFixed(3)}%)` : ""}`,
    );
  }
}

/*
 * A baseline nobody looks at is a rubber stamp. The instruction to LOOK is the
 * point of the failure message: the tool can only say a screen changed, and
 * whether that change was wanted is the one question it cannot answer.
 */
if (failed) {
  console.log(
    `\n${failed} screen(s) changed. Open the diffs. If the change was intended,\n` +
      "re-take the baselines with: node scripts/visual.mjs update",
  );
} else {
  console.log(`\nAll ${names.length - missing} screens unchanged.`);
}
process.exit(failed ? 1 : 0);
