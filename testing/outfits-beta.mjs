/**
 * The outfits beta: suitcases, typo-tolerant search, and the filter sheet.
 *
 * Dominik asked for a new Outfits page BESIDE the current one — suitcases
 * ("Japan trip", "Summer collection") that a look can be in several of, a
 * search where "zadg" finds Zadig & Voltaire, and filters by brand, garment
 * type, worn / never worn and warmth.
 *
 * What is under test, and why each has teeth:
 *
 * 1. THE FUZZY MATCH, with no server: "zadg" resolves to Zadig & Voltaire,
 *    AND the obvious false positives do not fire — "tee" is not "tea", "silk"
 *    is not "milk", "cat" is not "coat", "zara" is not Zadig. A matcher that
 *    only had the happy case asserted would pass as `() => true`.
 * 2. SUITCASE CRUD, and a delete that never takes a look with it.
 * 3. MANY-TO-MANY: one look in two suitcases, set from either side, and an
 *    archived look out of every list.
 * 4. ISOLATION, each "B cannot" paired with "A still can" (isolation.mjs's
 *    rule): B reading, renaming, deleting, ticking or filling A's suitcase is a
 *    404, and A's suitcase is unchanged afterwards.
 * 5. PACK TICKS PERSIST: ticked on screen, still ticked after a reload.
 * 6. ON SCREEN at 430x932: the beta switch on /outfits, "zadg" naming the
 *    brand with the way out beside it, the filter sheet's count, the create
 *    flow landing in the empty suitcase, and Add to suitcase from a look.
 *
 * 7. DAYS (031): a look moves under its day and back, only inside its own
 *    suitcase; a day that does not exist is refused; adding or removing OTHER
 *    looks keeps it. And migration 031 is replayed FROM THE FILE.
 *
 * No API key needed — nothing here calls a model.
 *
 * Run (the first half needs no server):
 *   CLOTHER_DATA_DIR=/tmp/clother-beta CLOTHER_INVITE_CODE=test-invite npx next dev -p 3750
 *   BASE=http://localhost:3750 npx tsx testing/outfits-beta.mjs
 *   SHOTS=/some/dir …   also writes light and dark screenshots of each screen
 */
import { mkdirSync } from "node:fs";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";
import { editDistance, resolveBrand, textScore, wordScore } from "../src/lib/outfits/fuzzy.ts";
import { dayLabel, groupByDay, isDay, monthGrid } from "../src/lib/outfits/days.ts";
import { lookWarmth, passesFilters, searchLooks, NO_FILTERS } from "../src/lib/outfits/beta.ts";

const BASE = process.env.BASE ?? "http://localhost:3750";
const SHOTS = process.env.SHOTS;
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const fails = [];
let passes = 0;
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (ok) passes += 1;
  else fails.push(n);
};
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/* ---------------------------------------------------------------- *
 * 1. The fuzzy match — no server
 * ---------------------------------------------------------------- */

const BRANDS = ["COS", "Zadig & Voltaire", "Toteme", "Sézane", "Uniqlo", "Arket", "Levi's"];

check("editDistance zadg/zadig is one edit", editDistance("zadg", "zadig") === 1);
check("a swap is one edit (Damerau)", editDistance("zaidg", "zadig") === 1);
check('"zadg" resolves to Zadig & Voltaire', resolveBrand("zadg", BRANDS) === "Zadig & Voltaire");
check('"voltare" resolves to Zadig & Voltaire', resolveBrand("voltare", BRANDS) === "Zadig & Voltaire");
check('"sezane" finds Sézane, accents ignored', resolveBrand("sezane", BRANDS) === "Sézane");
check('"zara" resolves to no brand', resolveBrand("zara", BRANDS) === null, String(resolveBrand("zara", BRANDS)));
check('"co" is too short to be read as a brand', resolveBrand("co", BRANDS) === null);
check('"black" resolves to no brand', resolveBrand("black", BRANDS) === null);
check('"tee" does not match "tea" (short words are exact)', textScore("tee", "Tea party") === 0);
check('"cat" does not match "coat"', textScore("cat", "camel wool coat") === 0);
check('"silk" does not match "milk" (first letter must agree)', wordScore("silk", "milk") === 0);
check('"blazr" matches "blazer"', textScore("blazr", "black wool blazer") > 0);
check('"volt" matches as the start of Voltaire', textScore("volt", "Zadig & Voltaire") > 0);
check("every query word must match", textScore("black coat", "black wool blazer") === 0);

const piece = (itemId, name, brand, category, warmth = 3, slot = category) => ({
  itemId, name, brand, category, slot, warmth, imageId: null,
});
const LOOKS = [
  {
    id: "a", name: "Olive Silk, Dark Leather", source: "ai", wearCount: 3, lastWornAt: 1, createdAt: 3,
    pieces: [piece("i1", "black wool blazer", "Zadig & Voltaire", "outerwear", 4), piece("i2", "olive silk shirt", "Sézane", "top", 2)],
    notes: ["sleeves too warm by lunch"], asked: null, suitcaseIds: [],
  },
  {
    id: "b", name: "Cream Knit, Grey Denim", source: "ai", wearCount: 0, lastWornAt: null, createdAt: 2,
    pieces: [piece("i3", "cream cable knit", "Arket", "top", 4), piece("i4", "grey slim jeans", "Levi's", "bottom", 3)],
    notes: [], asked: "something cute for a lazy Sunday", suitcaseIds: [],
  },
  {
    id: "c", name: "Tea party", source: "manual", wearCount: 1, lastWornAt: 1, createdAt: 1,
    pieces: [piece("i5", "black silk slip dress", "Zadig & Voltaire", "dress", 1)],
    notes: [], asked: null, suitcaseIds: [],
  },
];
const z = searchLooks(LOOKS, "zadg");
check('search "zadg" reads the brand', z.brand === "Zadig & Voltaire");
check(
  'search "zadg" returns exactly the two Zadig looks',
  z.hits.map((h) => h.look.id).sort().join() === "a,c",
  z.hits.map((h) => h.look.id).join(),
);
check("…and names the matching pieces", z.hits.find((h) => h.look.id === "a")?.matched.join() === "i1");
check('search exactly "zadg" finds nothing', searchLooks(LOOKS, "zadg", { exact: true }).hits.length === 0);
check("what she asked the stylist for is searched", searchLooks(LOOKS, "cute").hits.map((h) => h.look.id).join() === "b");
check("…with a typo too", searchLooks(LOOKS, "sundy").hits.map((h) => h.look.id).join() === "b");
check("…and exactly", searchLooks(LOOKS, "lazy sunday", { exact: true }).hits.map((h) => h.look.id).join() === "b");
check("a wear note is searched", searchLooks(LOOKS, "sleeves").hits.map((h) => h.look.id).join() === "a");
check("a piece name is searched with a typo", searchLooks(LOOKS, "cabel").hits.map((h) => h.look.id).join() === "b");
check('"tee" finds no look (no false positive on "Tea party")', searchLooks(LOOKS, "tee").hits.length === 0);
check("a look's warmth is its warmest asked-about piece", lookWarmth(LOOKS[1]) === 4);
check("worn filter: never worn", LOOKS.filter((l) => passesFilters(l, { ...NO_FILTERS, worn: "never" })).map((l) => l.id).join() === "b");
check(
  "brand filter matches regardless of accents and case",
  LOOKS.filter((l) => passesFilters(l, { ...NO_FILTERS, brands: ["sezane"] })).map((l) => l.id).join() === "a",
);
check("category filter", LOOKS.filter((l) => passesFilters(l, { ...NO_FILTERS, categories: ["dress"] })).map((l) => l.id).join() === "c");
check("warmth filter", LOOKS.filter((l) => passesFilters(l, { ...NO_FILTERS, warmth: [1] })).map((l) => l.id).join() === "c");
{
  // "For": the stylist's own rule. Work = every piece Work only or Anytime;
  // Not work = no Work-only piece. An all-Anytime look is in both.
  const p = (id, wearType) => ({ ...piece(id, id, null, "top", 3), wearType });
  const L = [
    { ...LOOKS[0], id: "w", pieces: [p("w1", "work"), p("w2", "anytime")] },
    { ...LOOKS[0], id: "n", pieces: [p("n1", "non_work"), p("n2", "anytime")] },
    { ...LOOKS[0], id: "y", pieces: [p("y1", "anytime")] },
    { ...LOOKS[0], id: "m", pieces: [p("m1", "work"), p("m2", "non_work")] },
    { ...LOOKS[0], id: "u", pieces: [p("u1", null)] },
  ];
  const ids = (f) => L.filter((l) => passesFilters(l, { ...NO_FILTERS, for: f })).map((l) => l.id).join();
  check("For: Work keeps looks whose every piece may go to work", ids("work") === "w,y", ids("work"));
  check("For: Not work drops any look with a Work-only piece", ids("not_work") === "n,y,u", ids("not_work"));
  check("For: Anything keeps all five", ids("any") === "w,n,y,m,u");
}

/* Days: no server. 1 Jan 2027 is a Friday, whatever timezone this runs in. */
check("a day is labelled by its own date", dayLabel("2027-01-01") === "Fri 1 Jan", dayLabel("2027-01-01"));
check("a day that does not exist is not a day", !isDay("2027-02-30") && !isDay("2027-1-1") && isDay("2028-02-29"));
check(
  "a month grid starts on Monday and ends on its last day",
  monthGrid(2027, 0).indexOf("2027-01-01") === 4 && monthGrid(2027, 0).at(-1) === "2027-01-31",
);
check(
  "days group earliest first across a year end, undated last, order kept",
  JSON.stringify(
    groupByDay([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], { a: "2027-01-02", c: "2026-12-31", d: "2027-01-02" })
      .map((g) => [g.day, g.looks.map((l) => l.id).join("")]),
  ) === JSON.stringify([["2026-12-31", "c"], ["2027-01-02", "ad"], [null, "b"]]),
);
{
  const { createClient } = await import("@libsql/client");
  const { readFileSync } = await import("node:fs");
  const db = createClient({ url: ":memory:" });
  await db.executeMultiple(`
    CREATE TABLE accounts (id TEXT PRIMARY KEY, outfits_beta INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE suitcase_outfits (suitcase_id TEXT, outfit_id TEXT, added_at INTEGER);
    INSERT INTO accounts VALUES ('off', 0), ('on', 1);
    INSERT INTO suitcase_outfits VALUES ('s', 'o', 1);`);
  await db.executeMultiple(readFileSync(new URL("../migrations/031_suitcase_days.sql", import.meta.url), "utf8"));
  const on = (await db.execute("SELECT count(*) n FROM accounts WHERE outfits_beta = 1")).rows[0].n;
  const row = (await db.execute("SELECT * FROM suitcase_outfits")).rows[0];
  check("031 turns the new Outfits view on for every account", Number(on) === 2);
  check("031 keeps every look in its suitcase, with no day", row.outfit_id === "o" && row.planned_date === null);
}

/* ---------------------------------------------------------------- *
 * The server half
 * ---------------------------------------------------------------- */

const up = await fetch(`${BASE}/api/version`).then((r) => r.ok).catch(() => false);
if (!up) {
  check(`a dev server answers on ${BASE}`, false, "start one (see the header) for the rest");
  finish();
}

const browser = await chromium.launch({ executablePath: EXE });

async function account(label) {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await signIn(page, BASE, label);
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
  return { ctx, page, api, post: send("POST"), patch: send("PATCH"), put: send("PUT"), del: (p) => api(p, { method: "DELETE" }) };
}

async function shoot(page, name) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

async function onScreen(locator) {
  try {
    await locator.first().waitFor({ state: "visible", timeout: 15000 });
  } catch {
    return false;
  }
  const box = await locator.first().boundingBox();
  return Boolean(box && box.y >= 0 && box.y + box.height <= 932 && box.x >= 0 && box.x + box.width <= 430);
}

/** Tap until it takes: a click can land before hydration. */
async function tapUntil(page, locator, done, tries = 10) {
  for (let i = 0; i < tries; i++) {
    await locator.first().click().catch(() => {});
    for (let j = 0; j < 6; j++) {
      if (await done()) return true;
      await page.waitForTimeout(250);
    }
  }
  return false;
}

/* A garment silhouette, so the screenshots show clothes rather than squares. */
const SHAPES = {
  top: "M150 120 L250 80 Q300 120 350 80 L450 120 L520 260 L440 290 L430 700 L170 700 L160 290 L80 260 Z",
  knit: "M160 110 L250 80 Q300 115 350 80 L440 110 L520 620 L460 640 L430 330 L430 700 L170 700 L170 330 L140 640 L80 620 Z",
  outerwear: "M160 90 L260 70 L300 260 L340 70 L440 90 L520 700 L450 710 L430 330 L430 740 L170 740 L170 330 L150 710 L80 700 Z",
  bottom: "M180 70 L420 70 L450 740 L340 740 L300 260 L260 740 L150 740 Z",
  dress: "M240 70 L270 70 L280 200 L320 200 L330 70 L360 70 L370 260 L470 740 L130 740 L230 260 Z",
  shoes: "M90 520 L240 500 Q330 470 380 420 L430 430 Q520 520 520 600 L90 600 Z",
  boots: "M200 200 L330 200 L340 470 Q480 500 510 600 L190 600 Z",
  bag: "M140 330 L460 330 L500 690 L100 690 Z M220 330 Q220 190 300 190 Q380 190 380 330 L350 330 Q350 230 300 230 Q250 230 250 330 Z",
};
async function garmentPng(shape, color) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><path d="${SHAPES[shape]}" fill="${color}" fill-rule="evenodd" stroke="rgba(0,0,0,0.25)" stroke-width="4"/></svg>`;
  return (await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64");
}

async function garment(who, { name, brand, category, warmth, shape, color }) {
  const b64 = await garmentPng(shape ?? category, color);
  const imageId = await who.page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append("files", new Blob([bytes], { type: "image/png" }), "g.png");
    const r = await (await fetch("/api/images", { method: "POST", body: form })).json();
    return r.data?.[0]?.id ?? null;
  }, b64);
  const made = await who.post("/api/items", { name, brand, category, warmth, imageIds: imageId ? [imageId] : [] });
  return made.body?.data?.id;
}

/* ---------------------------------------------------------------- *
 * A's closet: a believable wardrobe and six looks
 * ---------------------------------------------------------------- */

const A = await account("beta-a");
// On for every new closet since 031; section 6 drives the switch both ways.
await A.page.goto(`${BASE}/outfits`, { waitUntil: "networkidle" });
check("a new closet opens on the new Outfits view", new URL(A.page.url()).pathname === "/outfits/beta");
const G = {};
for (const g of [
  ["blazer", "Black wool blazer", "Zadig & Voltaire", "outerwear", 4, "outerwear", "#1d1d1f"],
  ["slip", "Black silk slip dress", "Zadig & Voltaire", "dress", 1, "dress", "#232224"],
  ["cashmere", "Grey cashmere jumper", "Zadig & Voltaire", "top", 4, "knit", "#c9c3b8"],
  ["coat", "Camel wool coat", "Toteme", "outerwear", 5, "outerwear", "#b98a57"],
  ["wide", "Black wide trousers", "COS", "bottom", 3, "bottom", "#24252a"],
  ["olive", "Olive silk shirt", "Sézane", "top", 2, "top", "#6b7140"],
  ["merino", "Black merino jumper", "Uniqlo", "top", 3, "knit", "#2b2b2e"],
  ["cable", "Cream cable knit", "Arket", "top", 4, "knit", "#ece3cf"],
  ["leather", "Dark leather trousers", "Arket", "bottom", 3, "bottom", "#2e2620"],
  ["jeans", "Grey slim jeans", "Levi's", "bottom", 3, "bottom", "#8b929b"],
  ["white", "White straight jeans", "A.P.C.", "bottom", 2, "bottom", "#f1efe9"],
  ["navy", "Navy striped tee", "A.P.C.", "top", 2, "top", "#2d3d66"],
  ["trainers", "White leather trainers", "Veja", "shoes", 3, "shoes", "#f4f2ee"],
  ["loafers", "Brown leather loafers", "COS", "shoes", 3, "shoes", "#5a3a28"],
  ["boots", "Black chelsea boots", "Arket", "shoes", 3, "boots", "#2a211c"],
  ["bag", "Tan leather bag", "Toteme", "bag", 3, "bag", "#8a4a2e"],
]) {
  const [key, name, brand, category, warmth, shape, color] = g;
  G[key] = await garment(A, { name, brand, category, warmth, shape, color });
}
check("seeded sixteen garments with photos", Object.values(G).every(Boolean));

async function look(name, source, pieces, wears = []) {
  const made = await A.post("/api/outfits", { name, source, pieces: pieces.map(([k, slot]) => ({ itemId: G[k], slot })) });
  const id = made.body?.data?.id;
  for (const [day, note] of wears) await A.patch(`/api/outfits/${id}`, { worn: true, wornOn: day, ...(note ? { wearNote: note } : {}) });
  return id;
}
// Oldest first, so the list (newest first) reads like the mockups.
const L = {};
L.navy = await look("Navy Stripe, White Denim", "manual", [["navy", "top"], ["white", "bottom"], ["trainers", "shoes"]]);
L.slip = await look("Black Silk After Dark", "manual", [["slip", "dress"], ["bag", "bag"]], [["2026-08-02"]]);
L.cashmere = await look("Grey Cashmere, Black Wide-leg", "ai", [["cashmere", "top"], ["wide", "bottom"], ["loafers", "shoes"]], [
  ["2026-09-12"], ["2026-09-19"], ["2026-09-24"], ["2026-09-30"],
]);
L.camel = await look("Camel Over Black", "manual", [["coat", "outerwear"], ["merino", "top"], ["wide", "bottom"], ["boots", "shoes"]], [
  ["2026-09-07"], ["2026-09-14"],
]);
L.cream = await look("Cream Knit, Grey Denim", "ai", [["cable", "top"], ["jeans", "bottom"], ["trainers", "shoes"]], [["2026-09-21"]]);
L.olive = await look("Olive Silk, Dark Leather", "ai", [["blazer", "outerwear"], ["olive", "top"], ["leather", "bottom"], ["loafers", "shoes"]], [
  ["2026-09-14"], ["2026-09-21", "cuffs caught on the bag strap"], ["2026-09-28"],
]);
L.archived = await look("Rainy Monday", "manual", [["coat", "outerwear"], ["jeans", "bottom"]]);
check("seeded seven looks", Object.values(L).every(Boolean));

/* ---------------------------------------------------------------- *
 * 2. Suitcase CRUD
 * ---------------------------------------------------------------- */

const made = await A.post("/api/suitcases", { name: "Japan trp" });
const japan = made.body?.data?.id;
check("create a suitcase (201)", made.status === 201 && Boolean(japan), `status ${made.status}`);
check("a blank name is refused (422)", (await A.post("/api/suitcases", { name: "   " })).status === 422);
const renamed = await A.patch(`/api/suitcases/${japan}`, { name: "Japan trip" });
check("rename it", renamed.body?.data?.name === "Japan trip", `status ${renamed.status}`);
const work = (await A.post("/api/suitcases", { name: "Work week" })).body?.data?.id;
const summer = (await A.post("/api/suitcases", { name: "Summer" })).body?.data?.id;
const doomed = (await A.post("/api/suitcases", { name: "Wedding in Lyon" })).body?.data?.id;
check("list them", ((await A.api("/api/suitcases")).body?.data?.suitcases ?? []).length === 4);

/* ---------------------------------------------------------------- *
 * 3. Many-to-many, both directions, archived looks left out
 * ---------------------------------------------------------------- */

const fill = await A.put(`/api/suitcases/${japan}/outfits`, { outfitIds: [L.olive, L.cream, L.camel, L.cashmere, L.archived] });
check("fill a suitcase with five looks", fill.status === 200, `status ${fill.status}`);
const both = await A.put(`/api/outfits/${L.olive}/suitcases`, { suitcaseIds: [japan, work, doomed] });
check("put one look in three suitcases", both.body?.data?.suitcaseIds?.length === 3, `status ${both.status}`);
await A.put(`/api/outfits/${L.cashmere}/suitcases`, { suitcaseIds: [japan, work] });
await A.put(`/api/suitcases/${summer}/outfits`, { outfitIds: [L.navy] });
await A.put(`/api/outfits/${L.slip}/suitcases`, { suitcaseIds: [doomed] });
check(
  "the look reports every suitcase it is in",
  ((await A.api(`/api/outfits/${L.olive}/suitcases`)).body?.data?.suitcaseIds ?? []).sort().join() === [japan, work, doomed].sort().join(),
);
await A.patch(`/api/outfits/${L.archived}`, { archived: true });
const japanNow = (await A.api(`/api/suitcases/${japan}`)).body?.data;
check("an archived look drops out of the suitcase", japanNow?.outfitIds?.length === 4 && !japanNow.outfitIds.includes(L.archived));

const gone = await A.del(`/api/suitcases/${doomed}`);
check("delete a suitcase", gone.status === 200, `status ${gone.status}`);
check("…its looks are still outfits", (await A.api(`/api/outfits/${L.slip}`)).body?.data?.name === "Black Silk After Dark");
check(
  "…and the look is simply in one fewer suitcase",
  ((await A.api(`/api/outfits/${L.olive}/suitcases`)).body?.data?.suitcaseIds ?? []).sort().join() === [japan, work].sort().join(),
);
check("…and the deleted suitcase is a 404", (await A.api(`/api/suitcases/${doomed}`)).status === 404);
const pruned = await A.put(`/api/suitcases/${japan}/outfits`, { outfitIds: [L.olive, L.cream, L.camel, L.cashmere] });
check("removing via the suitcase side works", pruned.status === 200);

/* ---------------------------------------------------------------- *
 * 4. Another closet cannot touch it — each paired with A still can
 * ---------------------------------------------------------------- */

const B = await account("beta-b");
check("B cannot read A's suitcase (404)", (await B.api(`/api/suitcases/${japan}`)).status === 404);
check("B cannot rename A's suitcase (404)", (await B.patch(`/api/suitcases/${japan}`, { name: "Taken" })).status === 404);
check("…and the name was not written anyway", (await A.api(`/api/suitcases/${japan}`)).body?.data?.name === "Japan trip");
check("B cannot delete A's suitcase (404)", (await B.del(`/api/suitcases/${japan}`)).status === 404);
check("…and A's suitcase still exists", (await A.api(`/api/suitcases/${japan}`)).status === 200);
check("B cannot tick A's pack list (404)", (await B.put(`/api/suitcases/${japan}/packed`, { itemId: G.coat, packed: true })).status === 404);
check("…and A's coat is not ticked", !((await A.api(`/api/suitcases/${japan}`)).body?.data?.packed ?? []).includes(G.coat));
check("B cannot empty A's suitcase (404)", (await B.put(`/api/suitcases/${japan}/outfits`, { outfitIds: [] })).status === 404);
check("…and it still holds four looks", (await A.api(`/api/suitcases/${japan}`)).body?.data?.outfitIds?.length === 4);
check(
  "B cannot move A's look into suitcases (404)",
  (await B.put(`/api/outfits/${L.olive}/suitcases`, { suitcaseIds: [] })).status === 404,
);
const bOwn = (await B.post("/api/suitcases", { name: "B's trip" })).body?.data?.id;
check("B can make its own suitcase", Boolean(bOwn));
check(
  "B cannot put A's look in B's suitcase (404)",
  (await B.put(`/api/suitcases/${bOwn}/outfits`, { outfitIds: [L.olive] })).status === 404,
);
check("A cannot tick B's suitcase either (404)", (await A.put(`/api/suitcases/${bOwn}/packed`, { itemId: G.coat, packed: true })).status === 404);
check("B's list holds only B's suitcase", ((await B.api("/api/suitcases")).body?.data?.suitcases ?? []).map((s) => s.id).join() === bOwn);
// The page streams behind loading.tsx, so notFound() cannot change a status
// line that has already gone out — what B must get is the not-found screen,
// and none of A's suitcase in it.
await B.page.goto(`${BASE}/outfits/suitcases/${japan}`, { waitUntil: "networkidle" });
const bBody = await B.page.locator("body").innerText();
check(
  "B's browser gets the not-found screen for A's suitcase",
  /could not be found|not found|404/i.test(bBody) && !bBody.includes("Japan trip") && (await B.page.getByTestId("pack-count").count()) === 0,
  bBody.slice(0, 80),
);
await B.page.goto(`${BASE}/outfits/beta?tab=suitcases`, { waitUntil: "networkidle" });
check("B's suitcases screen does not show A's", !(await B.page.locator("body").innerText()).includes("Japan trip"));
check("B with no looks… still sees its own suitcase", (await B.page.getByTestId("suitcase-card").count()) === 1);

/* ---------------------------------------------------------------- *
 * 5. Pack ticks persist
 * ---------------------------------------------------------------- */

for (const k of ["coat", "blazer", "cable", "jeans", "trainers"]) {
  await A.put(`/api/suitcases/${japan}/packed`, { itemId: G[k], packed: true });
}
check("ticks are stored", ((await A.api(`/api/suitcases/${japan}`)).body?.data?.packed ?? []).length === 5);
const untick = await A.put(`/api/suitcases/${japan}/packed`, { itemId: G.jeans, packed: false });
check("…and untick", !(untick.body?.data?.packed ?? []).includes(G.jeans) && untick.body?.data?.packed?.length === 4);

await A.page.goto(`${BASE}/outfits/suitcases/${japan}?view=pack`, { waitUntil: "networkidle" });
const count0 = await A.page.getByTestId("pack-count").innerText();
check("the pack list counts unique pieces (4/12)", count0.trim() === "4/12", count0);
const merinoRow = A.page.locator(`[data-testid=pack-item][data-item-id="${G.merino}"]`);
const ticked = await tapUntil(A.page, merinoRow, async () => (await merinoRow.getAttribute("aria-checked")) === "true");
check("tapping a piece ticks it", ticked);
await A.page.waitForTimeout(800);
await A.page.reload({ waitUntil: "networkidle" });
check(
  "the tick survives a reload",
  (await A.page.locator(`[data-testid=pack-item][data-item-id="${G.merino}"]`).getAttribute("aria-checked")) === "true",
);
check("the count says 5/12 after the reload", (await A.page.getByTestId("pack-count").innerText()).trim() === "5/12");
check(
  "the wide trousers are listed once, in 2 looks",
  (await A.page.locator(`[data-testid=pack-item][data-item-id="${G.wide}"]`).innerText()).includes("in 2 looks"),
);
await A.page.evaluate(() => window.scrollTo(0, 0));
await shoot(A.page, "4-suitcase-packlist");

// Tick, leave by the tab bar, come Back: the tick and the pack list are there.
const bootsRow = A.page.locator(`[data-testid=pack-item][data-item-id="${G.boots}"]`);
await bootsRow.click();
await A.page.waitForTimeout(1200);
await A.page.locator('nav a[href="/closet"]').click();
await A.page.waitForURL((u) => u.pathname === "/closet");
await A.page.goBack();
await bootsRow.waitFor({ timeout: 10000 }).catch(() => {});
check("Back returns to the pack list with the tick kept", (await bootsRow.getAttribute("aria-checked").catch(() => null)) === "true");
await bootsRow.click();
await A.page.waitForTimeout(800);

await A.page.getByRole("tab", { name: /Looks/ }).click();
await A.page.waitForTimeout(300);
await shoot(A.page, "4b-suitcase-looks");

/* ---------------------------------------------------------------- *
 * 7. Days
 * ---------------------------------------------------------------- */

const setDay = (who, outfitId, day) => who.put(`/api/suitcases/${japan}/days`, { outfitId, day });
const daysNow = async () => (await A.api(`/api/suitcases/${japan}`)).body?.data?.days ?? {};
check("a day that does not exist is refused (422)", (await setDay(A, L.olive, "2027-02-30")).status === 422);
check("a look that is not in the suitcase cannot get a day (404)", (await setDay(A, L.navy, "2027-01-02")).status === 404);
check("B cannot plan A's suitcase (404)", (await setDay(B, L.olive, "2027-01-02")).status === 404);
check("…and nothing was written by any of those", Object.keys(await daysNow()).length === 0);

const groupOf = (id) =>
  A.page.locator("[data-testid=day-group]", { has: A.page.locator(`[data-testid=pick-day][data-look-id="${id}"]`) }).getAttribute("data-day");
const dayButton = (id) => A.page.locator(`[data-testid=pick-day][data-look-id="${id}"]`);
const daySheet = A.page.getByTestId("day-sheet");
async function pickOnScreen(id, day) {
  await tapUntil(A.page, dayButton(id), () => daySheet.isVisible());
  for (let i = 0; i < 24 && (await A.page.locator(`[data-day="${day}"][data-testid=day-cell]`).count()) === 0; i++) {
    const shown = await A.page.getByTestId("day-cell").first().getAttribute("data-day");
    await A.page.getByRole("button", { name: shown < day ? "Next month" : "Previous month" }).click();
  }
  await A.page.locator(`[data-day="${day}"][data-testid=day-cell]`).click();
}
/** Waits for the look to be under that day ON SCREEN and in the database. */
async function planned(id, day) {
  for (let i = 0; i < 40; i++) {
    if ((await groupOf(id)) === (day ?? "") && ((await daysNow())[id] ?? null) === day) return true;
    await A.page.waitForTimeout(150);
  }
  return false;
}
check("no headings while nothing has a day", (await A.page.getByTestId("day-group").locator("h2").count()) === 0);
await pickOnScreen(L.camel, "2027-01-02");
check("picking a day files the look under it", await planned(L.camel, "2027-01-02"));
check("…headed Sat 2 Jan", (await A.page.getByTestId("day-group").first().locator("h2").innerText()) === "Sat 2 Jan");
check("…with the rest under No day yet", (await A.page.getByTestId("day-group").last().locator("h2").innerText()) === "No day yet");
await pickOnScreen(L.olive, "2027-01-01");
check("an earlier day sorts above it", (await planned(L.olive, "2027-01-01")) && (await A.page.getByTestId("day-group").first().getAttribute("data-day")) === "2027-01-01");
await pickOnScreen(L.cream, "2027-01-02");
check("two looks can share a day", (await planned(L.cream, "2027-01-02")) && (await A.page.getByTestId("day-group").count()) === 3);
await A.page.evaluate(() => window.scrollTo(0, 0));
await shoot(A.page, "11-suitcase-days");
await tapUntil(A.page, dayButton(L.cashmere), () => daySheet.isVisible());
check(
  "the sheet opens on the month being planned, days taken marked",
  (await A.page.getByTestId("day-month").innerText()) === "January 2027" &&
    (await A.page.locator('[data-day="2027-01-01"][data-testid=day-cell]').getAttribute("aria-label")).includes("has a look"),
);
check("the last day of the month is on screen", await onScreen(A.page.locator('[data-day="2027-01-31"][data-testid=day-cell]')));
await shoot(A.page, "12-which-day");
await A.page.getByRole("button", { name: "Cancel" }).click();

// Leave by the tab bar, come back with the browser's Back: still planned.
await A.page.locator('nav a[href="/closet"]').click();
await A.page.waitForURL((u) => u.pathname === "/closet");
await A.page.goBack();
await A.page.getByTestId("day-group").first().waitFor();
check("the plan survives leaving and coming Back", (await groupOf(L.camel)) === "2027-01-02");

await tapUntil(A.page, dayButton(L.cream), () => daySheet.isVisible());
await A.page.getByTestId("day-clear").click();
check("taking the day off returns it to No day yet", await planned(L.cream, null));
await A.put(`/api/suitcases/${japan}/outfits`, { outfitIds: [L.olive, L.cream, L.camel] });
await A.put(`/api/suitcases/${japan}/outfits`, { outfitIds: [L.olive, L.cream, L.camel, L.cashmere] });
check("adding and removing other looks keeps the days", (await daysNow())[L.olive] === "2027-01-01" && (await daysNow())[L.camel] === "2027-01-02");
check(
  "a day in one suitcase is not a day in another",
  Object.keys((await A.api(`/api/suitcases/${work}`)).body?.data?.days ?? { x: 1 }).length === 0,
);
check("the pack list is the same pieces, once each", (await A.page.getByTestId("pack-count").innerText()) === "5/12");

// A failed save puts the look back and says so.
await A.page.route("**/days", (r) => r.fulfill({ status: 500, body: "{}" }));
await A.page.reload({ waitUntil: "networkidle" });
await pickOnScreen(L.cashmere, "2027-01-05");
await A.page.getByRole("alert").filter({ hasText: "did not save" }).waitFor({ timeout: 10000 }).catch(() => {});
check(
  "a day that did not save goes back, and says so",
  (await groupOf(L.cashmere)) === "" && (await A.page.getByRole("alert").filter({ hasText: "did not save" }).count()) === 1,
);
await A.page.unroute("**/days");

/* ---------------------------------------------------------------- *
 * 6. On screen
 * ---------------------------------------------------------------- */

await A.post("/api/outfits-beta", { on: false });
await A.page.goto(`${BASE}/outfits/beta`, { waitUntil: "networkidle" });
check("switched off, /outfits/beta sends you to /outfits", new URL(A.page.url()).pathname === "/outfits");
const betaSwitch = A.page.getByTestId("outfits-beta-switch");
check("/outfits shows the beta switch inside 430x932", await onScreen(betaSwitch));
check("…switched off", (await betaSwitch.getAttribute("aria-checked")) === "false");
const box = await betaSwitch.boundingBox();
check("…and it is a 44px tap target", Boolean(box && box.height >= 44 && box.width >= 44), JSON.stringify(box));
check("no Style me button on /outfits", (await A.page.locator("header").getByText("Style me").count()) === 0);
check(
  "/outfits is otherwise the classic list (full boards, archive link)",
  (await A.page.locator('header a[href="/outfits/archive"]').count()) === 1,
);
await shoot(A.page, "0-classic-outfits-header");
await tapUntil(A.page, betaSwitch, async () => new URL(A.page.url()).pathname === "/outfits/beta");
check("switching on opens the beta", new URL(A.page.url()).pathname === "/outfits/beta");
await A.page.goto(`${BASE}/outfits`, { waitUntil: "networkidle" });
check("…and it sticks: /outfits now IS the beta", new URL(A.page.url()).pathname === "/outfits/beta");
await A.page.waitForLoadState("networkidle");
check("six looks (the archived one is not listed)", (await A.page.getByTestId("beta-look").count()) === 6);
check("the header names looks and suitcases", (await A.page.locator("header").innerText()).includes("6 looks · 3 suitcases"));
check("the switch is in the beta's header, on", (await A.page.getByTestId("outfits-beta-switch").getAttribute("aria-checked")) === "true");
check("no Style me button on the beta either", (await A.page.locator("header").getByText("Style me").count()) === 0);
await shoot(A.page, "1-beta-main");

const search = A.page.getByTestId("beta-search");
await search.fill("zadg");
const brandLine = A.page.getByTestId("beta-brand-line");
check('"zadg" says it matched Zadig & Voltaire, inside 430x932', await onScreen(brandLine));
check("…naming the brand", (await brandLine.innerText()).includes("Zadig & Voltaire"));
check("…and offering the literal search", (await brandLine.innerText()).includes("Search “zadg” instead"));
check("three looks have a Zadig piece", (await A.page.getByTestId("beta-look").count()) === 3);
check("each result names its matching piece", (await A.page.getByTestId("beta-match").count()) === 3);
check("what was typed stays in the field", (await search.inputValue()) === "zadg");
await A.page.locator("body").click({ position: { x: 5, y: 600 } }).catch(() => {});
await shoot(A.page, "2-search-zadg");
await A.page.getByTestId("beta-search-exactly").click();
check('searching exactly "zadg" finds nothing', (await A.page.getByTestId("beta-empty").count()) === 1);
check("…and offers the brand back", (await A.page.getByTestId("beta-exact-line").innerText()).includes("Show Zadig & Voltaire instead"));
await search.fill("");

await A.page.getByTestId("beta-filter-button").click();
const sheet = A.page.getByTestId("beta-filter-sheet");
check("the filter sheet opens", await sheet.isVisible().catch(() => false));
await sheet.getByRole("radio", { name: "Worn before" }).click();
await sheet.getByRole("button", { name: /Zadig & Voltaire/ }).click();
await sheet.getByRole("button", { name: /Outerwear/ }).click();
const apply = A.page.getByTestId("beta-filter-apply");
check("Show N looks counts before the tap (1 look)", (await apply.innerText()).trim() === "Show 1 look", await apply.innerText());
check("Show N looks is inside 430x932", await onScreen(apply));
await shoot(A.page, "3-filter-sheet");
await apply.click();
await A.page.waitForTimeout(300);
check("applying narrows the list to one look", (await A.page.getByTestId("beta-look").count()) === 1);
check("the filter button shows 3 filters on", (await A.page.getByTestId("beta-filter-button").innerText()).includes("3"));
check("the filters ride in the URL", A.page.url().includes("worn=worn") && A.page.url().includes("has=outerwear"));

/* Create: the Suitcases tab, its header action, the name screen, the empty suitcase. */
await A.page.goto(`${BASE}/outfits/beta?tab=suitcases`, { waitUntil: "networkidle" });
check("the Suitcases tab lists three suitcases", (await A.page.getByTestId("suitcase-card").count()) === 3);
check("…with New suitcase first in the grid", (await A.page.getByTestId("suitcase-grid").locator(":scope > *").first().getAttribute("data-testid")) === "new-suitcase-card");
check("the header action is New suitcase", await onScreen(A.page.getByTestId("new-suitcase-header")));
await shoot(A.page, "5-suitcases-tab");
await tapUntil(A.page, A.page.getByTestId("new-suitcase-header"), async () => A.page.getByTestId("name-layer").isVisible());
check("New suitcase opens a name screen", await A.page.getByTestId("name-layer").isVisible());
await A.page.getByTestId("name-input").fill("Lisbon long weekend");
await shoot(A.page, "6-create-name");
await A.page.getByTestId("name-commit").click();
await A.page.waitForURL((u) => u.pathname.startsWith("/outfits/suitcases/"), { timeout: 15000 }).catch(() => {});
check("Create lands in the new suitcase", new URL(A.page.url()).pathname.startsWith("/outfits/suitcases/"));
await A.page.waitForLoadState("networkidle");
check("…which is empty and offers Add looks inside 430x932", await onScreen(A.page.getByTestId("add-looks")));
await shoot(A.page, "7-new-empty-suitcase");
await tapUntil(A.page, A.page.getByTestId("add-looks"), async () => A.page.getByTestId("add-looks-sheet").isVisible());
check("Add looks opens a multi-select of saved looks", (await A.page.getByTestId("add-look-row").count()) === 6);
await A.page.locator(`[data-testid=add-look-row][data-look-id="${L.navy}"]`).click();
await A.page.locator(`[data-testid=add-look-row][data-look-id="${L.slip}"]`).click();
await shoot(A.page, "8-add-looks-sheet");
await A.page.getByTestId("add-looks-done").click();
let lisbonFilled = false;
for (let i = 0; i < 30 && !lisbonFilled; i++) {
  lisbonFilled = (await A.page.getByTestId("beta-look").count()) === 2;
  if (!lisbonFilled) await A.page.waitForTimeout(300);
}
check("Done puts two looks in it", lisbonFilled);

/* Empty state, in B's closet once its only suitcase is gone. */
await B.del(`/api/suitcases/${bOwn}`);
await B.page.goto(`${BASE}/outfits/beta?tab=suitcases`, { waitUntil: "networkidle" });
check("no suitcases: an empty state with one line", (await B.page.getByTestId("suitcases-empty").innerText()).includes("Group looks for a trip or a season"));
check("…and a solid Create your first suitcase inside 430x932", await onScreen(B.page.getByTestId("new-suitcase-empty")));
await shoot(B.page, "9-suitcases-empty");

/* Add to suitcase, from a look. */
await A.page.goto(`${BASE}/outfits/${L.cream}?back=%2Foutfits%2Fbeta`, { waitUntil: "networkidle" });
check("a look opened from the beta goes back to the beta", (await A.page.locator('header a[href="/outfits/beta"]').count()) === 1);
const addRow = A.page.getByTestId("add-to-suitcase");
check("the look page offers its suitcases inside 430x932", await onScreen(addRow));
check("…saying which it is in", (await addRow.innerText()).includes("Japan trip"));
await tapUntil(A.page, addRow, async () => A.page.getByTestId("add-to-suitcase-sheet").isVisible());
check("the sheet offers New suitcase first", (await A.page.getByTestId("add-to-suitcase-sheet").locator("button").first().getAttribute("data-testid")) === "sheet-new-suitcase");
await A.page.locator(`[data-testid=suitcase-chip][data-suitcase-id="${work}"]`).click();
check("ticking a chip updates the summary", (await A.page.getByTestId("suitcase-summary").innerText()).includes("Work week"));
await shoot(A.page, "10-add-to-suitcase");
await A.page.getByTestId("sheet-new-suitcase").click();
await A.page.getByTestId("name-input").fill("Autumn weekends");
await A.page.getByTestId("name-commit").click();
let saved = false;
for (let i = 0; i < 30 && !saved; i++) {
  const ids = (await A.api(`/api/outfits/${L.cream}/suitcases`)).body?.data?.suitcaseIds ?? [];
  saved = ids.length === 3 && ids.includes(work) && ids.includes(japan);
  if (!saved) await A.page.waitForTimeout(300);
}
check("Create puts the look in the new suitcase too, with no second Done", saved);
let named = false;
for (let i = 0; i < 30 && !named; i++) {
  named = (await A.page.getByTestId("add-to-suitcase-sheet").count()) === 0 && (await addRow.innerText()).includes("Autumn weekends");
  if (!named) await A.page.waitForTimeout(300);
}
check("…and the look's page says so, sheet closed", named);

/* The same control right after saving in the builder, where the trip is planned. */
await A.page.goto(`${BASE}/build`, { waitUntil: "networkidle" });
await tapUntil(A.page, A.page.getByRole("button", { name: "Search your closet" }), () => A.page.getByRole("dialog").isVisible());
await A.page.getByRole("dialog").getByRole("button", { name: /Navy striped tee/ }).first().click();
await A.page.waitForTimeout(400);
await A.page.keyboard.press("Escape");
await A.page.locator("header").getByRole("button", { name: "Save" }).click();
await A.page.getByRole("button", { name: "Save look" }).click();
const justSaved = A.page.getByTestId("build-saved");
await justSaved.waitFor({ timeout: 15000 }).catch(() => {});
check("the builder offers Add to suitcase the moment a look is saved", await onScreen(justSaved.getByTestId("add-to-suitcase")));
await shoot(A.page, "14-builder-saved");
await justSaved.getByTestId("add-to-suitcase").click();
await A.page.locator(`[data-testid=suitcase-chip][data-suitcase-id="${summer}"]`).click();
await A.page.getByTestId("add-to-suitcase-done").click();
let fromBuilder = false;
for (let i = 0; i < 30 && !fromBuilder; i++) {
  fromBuilder = (await justSaved.innerText()).includes("In Summer") && (await A.api(`/api/suitcases/${summer}`)).body?.data?.outfitIds?.length === 2;
  if (!fromBuilder) await A.page.waitForTimeout(200);
}
check("…and it lands in the suitcase that was tapped", fromBuilder);
await A.page.goto(`${BASE}/outfits/${L.navy}`, { waitUntil: "networkidle" });
check("a look's page has Edit pieces and its suitcase side by side", await A.page.evaluate(() => {
  const a = document.querySelector("[data-testid=edit-pieces]").getBoundingClientRect();
  const b = document.querySelector("[data-testid=add-to-suitcase]").getBoundingClientRect();
  return Math.abs(a.top - b.top) < 2 && b.right <= 430;
}));
await shoot(A.page, "13-look-page");

/* Put away from the new list still offers Undo. */
await A.page.goto(`${BASE}/outfits/${L.navy}?back=%2Foutfits%2Fbeta`, { waitUntil: "networkidle" });
await tapUntil(A.page, A.page.getByTestId("archive-outfit"), async () => new URL(A.page.url()).pathname === "/outfits/beta");
check("Put away lands on the new list with Undo", await onScreen(A.page.getByTestId("archive-undo")));
await A.page.getByTestId("archive-undo").getByRole("button", { name: "Undo" }).click();
let restored = false;
for (let i = 0; i < 30 && !restored; i++) {
  restored = (await A.api(`/api/outfits/${L.navy}`)).body?.data?.archivedAt === null;
  if (!restored) await A.page.waitForTimeout(200);
}
check("…and Undo brings it back", restored);

/* Switching back loses nothing: the classic page, and every suitcase kept. */
await A.page.goto(`${BASE}/outfits`, { waitUntil: "networkidle" });
const onSwitch = A.page.getByTestId("outfits-beta-switch");
await tapUntil(A.page, onSwitch, async () => new URL(A.page.url()).pathname === "/outfits");
check("switching off returns to the classic page", new URL(A.page.url()).pathname === "/outfits");
check("…and the suitcases are all still there", ((await A.api("/api/suitcases")).body?.data?.suitcases ?? []).length >= 3);

await browser.close();
finish();

function finish() {
  console.log(fails.length ? `\n${passes} passed, ${fails.length} FAILED: ${fails.join("; ")}` : `\nall ${passes} passed`);
  process.exit(fails.length ? 1 : 0);
}
