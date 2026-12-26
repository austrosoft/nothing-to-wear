/**
 * Nothing on a signed-in screen runs past the right edge of a 430px phone.
 *
 * Found on his phone, 9 Oct: on /outfits/beta every look card ran off the
 * right of the screen — the card's border cut away and "Brown striped ringer
 * tee + Brown faux leath…" disappearing past the glass instead of truncating.
 * The search row above it fitted, every test passed, and the screenshots in
 * coordination/ux/ were taken with short fixture names ("Olive Silk, Dark
 * Leather") that never reached the edge. Real names are long because a
 * hand-made look is named after its pieces.
 *
 * So this seeds the closet with the names that break things — long garment
 * names, long look names, manual and AI, in a suitcase with a long name, put
 * away, with an "On you" inset — and walks every main signed-in screen at
 * 430x932, asserting two things on each:
 *
 * 1. `document.documentElement.scrollWidth <= innerWidth` — no sideways page
 *    scroll ("No horizontal page scroll", CLAUDE.md).
 * 2. NO VISIBLE ELEMENT IS PAINTED PAST THE RIGHT EDGE. The page-width check
 *    alone is not enough: a clipped ancestor hides the overflow from
 *    scrollWidth while the card is still cut off on screen. An element counts
 *    as painted off-screen when its right edge is past innerWidth + 1 and no
 *    ancestor that clips (overflow other than visible) ends inside the screen.
 *    That excludes what is MEANT to scroll — a `.scroll-row` is a clipping
 *    ancestor that ends at the edge — and text cut by `truncate`.
 *
 * No API key: nothing here calls a model. The preview inset is a row written
 * straight into look_previews, which needs the data directory the server uses.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-overflow CLOTHER_INVITE_CODE=test-invite npx next dev -p 3760
 *   CLOTHER_DATA_DIR=/tmp/clother-overflow BASE=http://localhost:3760 node testing/no-overflow.mjs
 *   SHOTS=coordination/ux/overflow-fix …   also shoots /outfits/beta, light and dark
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { chromium } from "playwright";
import { createClient } from "@libsql/client";
import { signIn } from "./session.mjs";

const BASE = process.env.BASE ?? "http://localhost:3760";
const DATA_DIR = process.env.CLOTHER_DATA_DIR;
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const W = 430;
const H = 932;

const fails = [];
let passes = 0;
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (ok) passes += 1;
  else fails.push(n);
};
function finish() {
  console.log(`\n${passes} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
}

const up = await fetch(`${BASE}/api/version`).then((r) => r.ok).catch(() => false);
if (!up) {
  check(`a dev server answers on ${BASE}`, false, "start one (see the header)");
  finish();
}

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const { email } = await signIn(page, BASE, "overflow");

const api = (path, init) =>
  page.evaluate(
    async ([p, i]) => {
      const r = await fetch(p, i);
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [path, init],
  );
const send = (method) => (path, body) =>
  api(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const post = send("POST");
const patch = send("PATCH");
const put = send("PUT");

async function upload(color, w = 600, h = 800) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect x="80" y="80" width="${w - 160}" height="${h - 160}" rx="40" fill="${color}"/></svg>`;
  const b64 = (await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64");
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append("files", new Blob([bytes], { type: "image/png" }), "g.png");
    const r = await (await fetch("/api/images", { method: "POST", body: form })).json();
    return r.data?.[0]?.id ?? null;
  }, b64);
}

/* ---- the closet: names as long as the ones on his phone ---- */
const G = {};
for (const [key, name, brand, category, color] of [
  ["tee", "Brown striped ringer tee with contrast collar and cuffs", "Abercrombie & Fitch", "top", "#7a5236"],
  ["peplum", "Rust brown knit peplum top with puff sleeves", "& Other Stories", "top", "#9b4a2a"],
  ["skirt", "Brown faux leather midi skirt with front slit", "Massimo Dutti", "bottom", "#4a3226"],
  ["denim", "Dark rinse denim skirt with raw hem and patch pockets", "Levi's", "bottom", "#2b3550"],
  ["boots", "Black knee-high leather boots with block heel", "Zadig & Voltaire", "shoes", "#1f1b19"],
  ["coat", "Camel double-breasted wool-blend overcoat", "Toteme", "outerwear", "#b98a57"],
  ["bag", "Cognac leather shoulder bag with braided strap", "Polène", "bag", "#8a4a2e"],
]) {
  const imageId = await upload(color);
  const made = await post("/api/items", { name, brand, category, imageIds: imageId ? [imageId] : [] });
  G[key] = made.body?.data?.id;
}
check("seeded seven garments with long names", Object.values(G).every(Boolean));

// 60 is the most a suitcase name may be (SuitcaseNameSchema), so use all of it.
const LONG_SUITCASE = "Japan — Tokyo, Kyoto and Osaka in late autumn, all together";
const suitcase = (await post("/api/suitcases", { name: LONG_SUITCASE })).body?.data?.id;
const suitcase2 = (await post("/api/suitcases", { name: "Weekend in Lyon for the wedding" })).body?.data?.id;
check("two suitcases, one with a 60-character name", Boolean(suitcase && suitcase2), String(LONG_SUITCASE.length));

const L = {};
async function look(key, name, source, pieces) {
  const made = await post("/api/outfits", { name, source, pieces: pieces.map(([k, slot]) => ({ itemId: G[k], slot })) });
  L[key] = made.body?.data?.id;
}
await look("manual", "Brown striped ringer tee + Brown faux leather midi skirt + Black knee-high leather boots", "manual", [
  ["tee", "top"], ["skirt", "bottom"], ["boots", "shoes"],
]);
await look("manual2", "Rust brown knit peplum top + Dark rinse denim skirt", "manual", [
  ["peplum", "top"], ["denim", "bottom"], ["boots", "shoes"], ["bag", "bag"],
]);
await look("ai", "Rust Knit, Raw Denim and a Camel Overcoat for Cold Mornings", "ai", [
  ["peplum", "top"], ["denim", "bottom"], ["coat", "outerwear"], ["boots", "shoes"],
]);
await look("away", "Brown striped ringer tee + Dark rinse denim skirt + Cognac leather shoulder bag", "manual", [
  ["tee", "top"], ["denim", "bottom"], ["bag", "bag"],
]);
check("seeded four looks with long names", Object.values(L).every(Boolean));

check("looks packed into the suitcases",
  (await put(`/api/suitcases/${suitcase}/outfits`, { outfitIds: [L.manual, L.ai] })).status === 200 &&
  (await put(`/api/outfits/${L.ai}/suitcases`, { suitcaseIds: [suitcase, suitcase2] })).status === 200);
await patch(`/api/outfits/${L.manual2}`, { worn: true, wornOn: "2026-10-01", wearNote: "the skirt rode up a little when I sat down at dinner" });
check("one look put away", (await patch(`/api/outfits/${L.away}`, { archived: true })).status === 200);

/* ---- an "On you" inset, written straight in: no model ---- */
if (DATA_DIR) {
  const db = createClient({ url: `file:${DATA_DIR}/clother.db` });
  const acct = (await db.execute({ sql: "select id from accounts where email = ?", args: [email] })).rows[0]?.id;
  const previewImg = await upload("#c9a27e", 768, 1024);
  const sig = [G.tee, G.skirt, G.boots].sort().join("+");
  await db.execute({
    sql: "insert into look_previews (id, account_id, signature, image_id, model, created_at) values (?, ?, ?, ?, 'stub', ?)",
    args: [randomUUID(), acct, sig, previewImg, Math.floor(Date.now() / 1000)],
  });
  check("an On you preview on the long manual look", Boolean(acct && previewImg));
} else {
  console.log("skip  On you inset — set CLOTHER_DATA_DIR to the server's data directory to include it");
}

/* ---- the measurement ---- */
async function overflow() {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const clips = (el) => {
      const s = getComputedStyle(el);
      return s.overflowX !== "visible" || s.overflow === "hidden" || s.overflow === "clip";
    };
    const out = [];
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.right <= vw + 1) continue;
      const s = getComputedStyle(el);
      if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) continue;
      if (s.position === "fixed" && r.left >= vw) continue; // a sheet parked off-screen
      // Clipped by an ancestor that itself ends on screen? Then nothing paints out there.
      let clipped = false;
      for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        if (clips(a) && a.getBoundingClientRect().right <= vw + 1) {
          clipped = true;
          break;
        }
      }
      if (clipped) continue;
      const tag = el.tagName.toLowerCase();
      const id = el.getAttribute("data-testid") ? `[data-testid=${el.getAttribute("data-testid")}]` : "";
      const cls = (el.getAttribute("class") || "").split(/\s+/).slice(0, 4).join(".");
      out.push(`${tag}${id}${cls ? "." + cls : ""} right=${Math.round(r.right)}`);
    }
    return { scrollWidth: document.documentElement.scrollWidth, innerWidth: vw, out };
  });
}

async function screen(label, path, ready) {
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  try {
    if (ready) await page.locator(ready).first().waitFor({ state: "visible", timeout: 30000 });
    else await page.waitForLoadState("load", { timeout: 30000 });
  } catch {
    check(`${label}: rendered`, false, `${ready ?? "load"} never appeared at ${page.url()}`);
    return;
  }
  await page.waitForLoadState("load").catch(() => {});
  await page.waitForTimeout(400);
  const m = await overflow();
  check(`${label}: no sideways page scroll`, m.scrollWidth <= m.innerWidth, `scrollWidth ${m.scrollWidth} vs ${m.innerWidth}`);
  check(`${label}: nothing painted past the right edge`, m.out.length === 0, m.out.slice(0, 5).join(" | "));
}

await screen("/closet", "/closet", "main");
await screen("/closet/[id]", `/closet/${G.tee}`, "main");
await post("/api/outfits-beta", { on: false });
await screen("/outfits (classic)", "/outfits", "main");
// The beta is a per-account switch (024); the owner runs with it on.
check("the outfits beta switched on", (await post("/api/outfits-beta", { on: true })).status === 200);
await screen("/outfits/beta (Outfits)", "/outfits/beta", '[data-testid="beta-look"]');
await screen("/outfits/beta (Suitcases)", "/outfits/beta?tab=suitcases", "main");
await screen("/outfits/suitcases/[id]", `/outfits/suitcases/${suitcase}`, '[data-testid="beta-look"]');
await screen("/outfits/[id] manual", `/outfits/${L.manual}`, "main");
await screen("/outfits/[id] ai", `/outfits/${L.ai}`, "main");
await screen("/outfits/archive", "/outfits/archive", "main");
await screen("/build", "/build", "main");
await screen("/build?outfit=", `/build?outfit=${L.manual}`, "main");
await screen("/stylist", "/stylist", "main");
await screen("/account", "/account", "main");
await screen("/review", "/review", "main");

// The bug itself, named: every look card ends inside the screen.
await page.goto(`${BASE}/outfits/beta`, { waitUntil: "domcontentloaded" });
await page.locator('[data-testid="beta-look"]').first().waitFor({ state: "visible", timeout: 30000 });
const rights = await page.locator('[data-testid="beta-look"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)));
check("every beta look card ends inside 430px", rights.length >= 3 && rights.every((r) => r <= W), rights.join(","));
check("…the suitcase tag is on the card", (await page.locator('[data-testid="beta-look"]', { hasText: "Japan" }).count()) >= 2);
check("…and the On you inset", !DATA_DIR || (await page.locator('[data-testid="beta-look-preview"]').count()) === 1);
const titleTruncates = await page.locator('[data-testid="beta-look"] p').first().evaluate((p) => p.scrollWidth > p.clientWidth && p.getBoundingClientRect().right <= window.innerWidth);
check("…and a long name truncates inside its card", titleTruncates);

if (process.env.SHOTS) {
  const { mkdirSync } = await import("node:fs");
  mkdirSync(process.env.SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${process.env.SHOTS}/outfits-beta-${scheme}.png` });
  }
}

await browser.close();
finish();
