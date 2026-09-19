/**
 * The wear log: a counter is not a log, and a note is not a setting you cannot see.
 *
 * Dominik: "you can go back to that style and say, next time I don't like
 * this, this, and this. It's almost like extra instructions... next time when
 * the AI is generating, maybe it can cross-reference similar ones." Plus a way
 * to start fresh instead.
 *
 * Three things under test and the first is the one with teeth:
 *
 * 1. TWO WEARINGS KEEP TWO NOTES. `outfits.notes` is one overwritable field,
 *    and if the log had been built on it the second note would destroy the
 *    first — silently, and the first is the one with a date on it. So every
 *    assertion here is about the SECOND note not costing the first.
 * 2. A note with nowhere to go is refused rather than swallowed. `wearNote`
 *    without `worn: true` is a 400, because a note belongs to a wearing.
 * 3. The switch is real and visible in both directions. Off must change what
 *    the screens say, not just a column.
 *
 * Needs no API key: nothing here calls the model. What it cannot check is that
 * the stylist's answer changes — that is an eval, not a browser assertion — so
 * the prompt half is checked at the bottom by running the real serialiser.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-wear npx next dev -p 3100
 *   node testing/wear-log.mjs
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 3 });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

await signIn(page, BASE, "wear-log");

const api = (p, init) =>
  page.evaluate(
    async ([path, i]) => {
      const r = await fetch(path, i);
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [p, init],
  );

const post = (path, body) =>
  api(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const patch = (path, body) =>
  api(path, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/* ---------------------------------------------------------------- *
 * A closet with one outfit in it
 * ---------------------------------------------------------------- */

const ids = [];
for (const [name, category] of [["Navy sweatshirt", "top"], ["Grey denim", "bottom"]]) {
  const r = await post("/api/items", { name, category });
  ids.push(r.body?.data?.id);
}
check("seeded two garments", ids.every(Boolean), ids.join(", "));

const made = await post("/api/outfits", {
  name: "Sofa Sunday",
  pieces: [
    { itemId: ids[0], slot: "top" },
    { itemId: ids[1], slot: "bottom" },
  ],
});
const outfitId = made.body?.data?.id;
check("seeded an outfit", Boolean(outfitId), `status ${made.status}`);

/* ---------------------------------------------------------------- *
 * The note has to belong to a wearing
 * ---------------------------------------------------------------- */

const orphan = await patch(`/api/outfits/${outfitId}`, { wearNote: "nowhere to go" });
check("a note without a wearing is refused", orphan.status === 400, `status ${orphan.status}`);

/* ---------------------------------------------------------------- *
 * Two wearings, two notes — the whole feature
 * ---------------------------------------------------------------- */

const first = await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wornOn: "2026-09-10",
  wearNote: "sleeves too warm",
});
check("logging a wearing succeeds", first.body?.ok === true, `status ${first.status}`);
check("the counter still counts", first.body?.data?.wearCount === 1, `wearCount ${first.body?.data?.wearCount}`);

const second = await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wornOn: "2026-09-17",
  wearNote: "boots wrong with this skirt",
});
check("a second wearing counts too", second.body?.data?.wearCount === 2, `wearCount ${second.body?.data?.wearCount}`);

await page.goto(`${BASE}/outfits/${outfitId}`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /wore it/i }).first().waitFor({ timeout: 20000 });
const body = await page.locator("body").innerText();

// THE assertion. On `outfits.notes` this is the one that fails.
check("the first note survived the second", body.includes("sleeves too warm"));
check("the second note is there", body.includes("boots wrong with this skirt"));
// "10 Sept 2026" in current ICU, "10 Sep 2026" in older — the app's own
// formatOutfitDate has the same en-GB short month, so match either.
// The lookbehind is not decoration: "19 Sept 2026" — the day this outfit was
// saved — contains "9 Sept 2026", so without it the negative control below
// matches the header and reports a bug that is not there.
const day = (d) => new RegExp(`(?<!\\d)${d} Sept? 2026`).test(body);
check("each wearing carries its own day", day(10) && day(17));
check("the day sent is the day shown", !day(9) && !day(16),
  "a UTC-parsed date would show the day before");

/* ---------------------------------------------------------------- *
 * Wearing it from the screen, the way a thumb does
 * ---------------------------------------------------------------- */

await page.getByRole("button", { name: /wore it today/i }).click();
await page.waitForResponse(
  (r) => r.url().includes(`/api/outfits/${outfitId}`) && r.request().method() === "PATCH",
  { timeout: 20000 },
);
await page.waitForTimeout(500);
const afterTap = await page.locator("body").innerText();
check("the button logs a plain wearing", afterTap.includes("Worn, nothing to change."));

/* ---------------------------------------------------------------- *
 * The switch, in both directions
 * ---------------------------------------------------------------- */

check("the stylist reads them by default", afterTap.includes("stylist reads your recent notes"));

await page.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" });
const accountOn = await page.locator("body").innerText();
check("the account screen says the loop is on", /reads what you said after wearing/i.test(accountOn));

await page.getByRole("button", { name: /ignore my wear notes/i }).click();
await page.waitForURL(/\/account/, { timeout: 20000 });
const accountOff = await page.locator("body").innerText();
check("turning it off says so", /dresses you from the closet alone/i.test(accountOff));
check("and offers the way back", (await page.getByRole("button", { name: /use my wear notes/i }).count()) > 0);

await page.goto(`${BASE}/outfits/${outfitId}`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /wore it/i }).first().waitFor({ timeout: 20000 });
const offBody = await page.locator("body").innerText();
check("the outfit screen stops claiming it is listened to", offBody.includes("not reading these right now"));
check("the notes themselves are untouched", offBody.includes("sleeves too warm"));

/* ---------------------------------------------------------------- *
 * One closet cannot log onto another's outfit
 * ---------------------------------------------------------------- */

const other = await ctx.browser().newContext({ viewport: { width: 430, height: 932 } });
const stranger = await other.newPage();
await signIn(stranger, BASE, "wear-log-b");
const theft = await stranger.evaluate(
  async (id) => {
    const r = await fetch(`/api/outfits/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worn: true, wearNote: "planted" }),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  },
  outfitId,
);
check("a stranger cannot read the outfit at all", theft.status === 404 || theft.body?.ok === false,
  `status ${theft.status}`);

await page.goto(`${BASE}/outfits/${outfitId}`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /wore it/i }).first().waitFor({ timeout: 20000 });
const afterTheft = await page.locator("body").innerText();
check("nothing a stranger wrote lands in her log", !afterTheft.includes("planted"));

check("no uncaught page errors", errors.length === 0, errors.join(" | "));

/* ---------------------------------------------------------------- *
 * What the model is handed — the real function, not a copy
 * ---------------------------------------------------------------- */

const src = readFileSync("src/lib/ai/stylist.ts", "utf8");
const start = src.indexOf("function serialiseWearNotes(");
if (start < 0) throw new Error("stylist.ts no longer defines serialiseWearNotes()");
let depth = 0;
let i = src.indexOf("{", start);
for (; i < src.length; i++) {
  if (src[i] === "{") depth++;
  else if (src[i] === "}" && --depth === 0) break;
}
const lifted = src.slice(start, i + 1).replace(/: WearNote\[\]/g, "").replace(/: string\b/g, "");
const { serialiseWearNotes } = await import(
  `data:text/javascript,${encodeURIComponent(`${lifted}\nexport { serialiseWearNotes };`)}`
);

// Off, or never logged: the prompt is byte-for-byte what it was before this
// feature existed. An empty heading would be worse than absence — it invites
// the model to explain the silence.
check("no notes means no block at all", serialiseWearNotes([]) === "");

const block = serialiseWearNotes([
  { wornOn: "2026-09-17", outfitName: "Sofa Sunday", note: "sleeves too warm" },
]);
check("a note reaches the model with its date", block.includes("2026-09-17") && block.includes("sleeves too warm"));
check("and with the outfit it was about", block.includes("Sofa Sunday"));

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
await other.close();
await browser.close();
process.exit(fails.length ? 1 : 0);
