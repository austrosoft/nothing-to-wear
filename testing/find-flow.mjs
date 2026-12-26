/**
 * Finding a garment on the phone (find-01): the builder's picker, the closet,
 * the wrong-category note and the sign-in screen, at 430x932.
 *
 * What has teeth: the closet holds 130 garments and the one looked for is the
 * OLDEST, because the picker used to load only the newest 120. And every empty
 * list has to offer a way out.
 *
 *   CLOTHER_DATA_DIR=/tmp/clother-find CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/find-flow.mjs           # SHOTS=1 for coordination/ux/find-01/
 */
import { mkdirSync } from "node:fs";
import { createClient } from "@libsql/client";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3100";
const DB = `file:${process.env.CLOTHER_DATA_DIR ?? "/tmp/clother-find"}/clother.db`;
const SHOTS = process.env.SHOTS === "1" ? "coordination/ux/find-01" : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failed++;
};

const SHAPES = {
  dress: "M240 90h40l20 60h40l20-60h40l30 130-50 60 90 380H170l90-380-50-60z",
  shoes: "M120 520q20-120 90-130 60 80 170 90 130 15 140 80v40H120z",
  top: "M220 160h60q40 40 80 0h60l120 90-60 90-50-30v320H210V310l-50 30-60-90z",
  bottom: "M210 120h220l40 560H350l-30-380-30 380H170z",
  bag: "M170 330h300l40 320H130zM240 330q0-130 80-130t80 130h-30q0-95-50-95t-50 95z",
  accessory: "M130 330h380v90H130z",
  outerwear: "M220 130h200l110 90-40 420h-90V330h-10v350H250V330h-10v310h-90l-40-420z",
};
const photo = (shape, hex) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="800"><rect width="640" height="800" fill="#e7e2d8"/><path d="${SHAPES[shape]}" fill="${hex}"/></svg>`,
    ),
  )
    .jpeg({ quality: 88 })
    .toBuffer();
const HEX = { green: "#2f7d4f", white: "#fbfaf7", black: "#1c1c1e", beige: "#c9b48f", navy: "#1f2a4a", tan: "#c29a68", blue: "#2f5fbf", red: "#c1272d", pink: "#e79ab4" };
/** name, category, shape, colour, rest — oldest first. */
const CLOSET = [
  ["Green silk wrap dress", "dress", "dress", "green", { brand: "Harlow & Vane", seasons: ["summer"] }],
  ["Black sandals", "accessory", "shoes", "black", { subcategory: "flat sandal", seasons: ["summer"] }],
  ["Black evening boots", "bag", "shoes", "black", { subcategory: "clutch", seasons: ["fall", "winter"] }],
  ["White canvas sneakers", "shoes", "shoes", "white", { seasons: ["spring", "summer"], wearType: "anytime" }],
  ["Black leather loafers", "shoes", "shoes", "black", { seasons: ["fall", "winter"], wearType: "work" }],
  ["Tan suede mules", "shoes", "shoes", "tan", { seasons: ["spring", "summer"] }],
  ["White linen dress", "dress", "dress", "white", { material: "linen", seasons: ["summer"] }],
  ["Navy shift dress", "dress", "dress", "navy", { seasons: ["fall"], wearType: "work" }],
  ["Oatmeal crewneck sweater", "top", "top", "beige", { material: "wool", seasons: ["fall", "winter"] }],
  ["Blue poplin shirt", "top", "top", "blue", { seasons: ["spring"], wearType: "work" }],
  ["Straight leg jeans", "bottom", "bottom", "blue", {}],
  ["Tan leather tote", "bag", "bag", "tan", {}],
];

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
const shoot = async (name) => {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
};

const who = await signIn(page, BASE, "find");
const post = (path, body) =>
  page.evaluate(async ([p, b]) => (await fetch(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json(), [path, body]);

const ids = {};
for (const [name, category, shape, colour, rest] of CLOSET) {
  const b64 = (await photo(shape, HEX[colour])).toString("base64");
  const imageId = await page.evaluate(async (b) => {
    const form = new FormData();
    form.append("files", new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], { type: "image/jpeg" }), "g.jpg");
    const up = await (await fetch("/api/images", { method: "POST", body: form })).json();
    for (const v of ["card", "detail"]) await fetch(`/api/images/${up.data[0].id}?v=${v}`);
    return up.data[0].id;
  }, b64);
  ids[name] = (await post("/api/items", { name, category, colors: [{ name: colour, hex: HEX[colour] }], imageIds: [imageId], ...rest })).data.id;
}
const db = createClient({ url: DB });
// 120 newer garments, so the ones above are past where the old picker stopped.
await db.batch(
  Array.from({ length: 120 }, (_, i) => ({
    sql: "INSERT INTO items (id, account_id, name, category, colors, created_at, updated_at, wear_type) SELECT ?, account_id, ?, 'jewelry', '[]', created_at + 100, updated_at, 'non_work' FROM items WHERE id = ?",
    args: [`${ids["Black sandals"].slice(0, 6)}f${i}`, `Plain ring ${i + 1}`, ids["Black sandals"]],
  })),
  "write",
);

// ---- the picker ---------------------------------------------------------
const sheet = page.getByRole("dialog");
const rows = () => sheet.locator("li button").allInnerTexts().then((all) => all.map((x) => x.split("\n")[0]));
const eventually = async (name, get, want) => {
  let got;
  for (let i = 0; i < 40; i++) {
    got = JSON.stringify(await get());
    if (got === JSON.stringify(want)) return check(name, true);
    await page.waitForTimeout(100);
  }
  check(name, false, got);
};
await page.goto(`${BASE}/build`, { waitUntil: "networkidle" });
await page.getByRole("button", { name: /add shoes/i }).click();
await eventually("Shoes lists every pair, the oldest and the misfiled included", async () => (await rows()).sort(), [
  "Black leather loafers", "Black sandals", "Tan suede mules", "White canvas sneakers",
]);
await shoot("1-picker-shoes");

const search = sheet.locator('input[type="search"]');
await sheet.getByRole("button", { name: "Dresses", exact: true }).click();
await search.fill("dresses");
await eventually("a plural finds them all", async () => (await rows()).length, 3);
await search.fill("harlw");
await eventually("a typo in a brand still finds it", rows, ["Green silk wrap dress"]);
check("...and says it is a respelling", await sheet.getByTestId("picker-close").isVisible());
await shoot("2-picker-typo");

await search.fill("linen dress");
await eventually("two words narrow", rows, ["White linen dress"]);
await sheet.getByRole("button", { name: "Shoes", exact: true }).click();
await eventually("a search with nothing in the next slot is dropped, not left behind", async () => [await search.inputValue(), (await rows()).length], ["", 4]);
await search.fill("black");
await sheet.getByRole("button", { name: "Bags", exact: true }).click();
await sheet.getByRole("button", { name: "Shoes", exact: true }).click();
await search.fill("dress");
await sheet.getByTestId("picker-empty").waitFor();
await shoot("3-picker-other-slot");
check("nothing here names where it is", /3 in Dresses/.test(await sheet.getByTestId("picker-empty").innerText()), await sheet.getByTestId("picker-empty").innerText());
await sheet.getByRole("button", { name: /3 in Dresses/ }).click();
await eventually("...and one tap goes there with the search kept", async () => [await search.inputValue(), (await rows()).length], ["dress", 3]);

await search.fill("");
await sheet.getByRole("button", { name: "Shoes", exact: true }).click();
await sheet.getByTestId("filter-button").click();
const filterSheet = page.getByRole("dialog", { name: "Filter" });
await filterSheet.getByRole("button", { name: "summer" }).click();
await filterSheet.getByRole("button", { name: "black", exact: true }).click();
await filterSheet.getByRole("radio", { name: "Not work" }).click();
await eventually("the filter says what it will leave", () => filterSheet.getByTestId("filter-show").innerText(), "Show 1 piece");
await shoot("4-filter");
await filterSheet.getByTestId("filter-show").click();
await eventually("black + summer + not work leaves one pair", rows, ["Black sandals"]);
check("what is on is visible without opening it", /Not work[\s\S]*summer[\s\S]*black/i.test(await sheet.getByTestId("active-filters").innerText()));
await shoot("5-picker-filtered");
await sheet.getByRole("button", { name: "Bags", exact: true }).click();
await sheet.getByTestId("picker-empty").waitFor();
check("a filter that empties a slot offers the way out", await sheet.getByRole("button", { name: "Clear the filter" }).isVisible());
await sheet.getByRole("button", { name: "Done" }).click();
await page.getByRole("button", { name: /add shoes/i }).click();
await eventually("colour ends with the sheet; season and work stay", () => sheet.getByTestId("active-filters").innerText().then((x) => /summer/i.test(x) && /Not work/.test(x) && !/black/i.test(x)), true);
await sheet.getByTestId("active-filters").getByRole("button", { name: "Clear" }).click();
await sheet.locator("li button", { hasText: "Black sandals" }).click();
check("the misfiled pair lands in the Shoes slot", await page.getByRole("button", { name: /Shoes: Black sandals/i }).isVisible().catch(() => false));

// ---- the closet ---------------------------------------------------------
const cards = () => page.locator('main a[href^="/closet/"], a[href^="/closet/"]').count();
await page.goto(`${BASE}/closet?q=jumper`, { waitUntil: "networkidle" });
check("the closet finds a sweater by 'jumper'", (await cards()) === 1, await cards());
await page.goto(`${BASE}/closet?q=dress&category=shoes`, { waitUntil: "networkidle" });
check("a search with nothing in this category offers the rest", await page.getByRole("link", { name: "Show 3 in the whole closet" }).isVisible());
await page.goto(`${BASE}/closet?category=dress`, { waitUntil: "networkidle" });
await page.getByTestId("filter-button").click();
await page.getByRole("radio", { name: "Work", exact: true }).click();
await page.getByTestId("filter-show").click();
await page.waitForURL(/for=work/);
await eventually("the closet filters inside the category it is on", cards, 1);
await page.goto(`${BASE}/closet?season=summer`, { waitUntil: "networkidle" });
await page.goto(`${BASE}/closet?category=shoes&season=summer`, { waitUntil: "networkidle" });
await shoot("6-closet-filtered");
await page.locator('a[href^="/closet/"]').first().click();
await page.getByRole("link", { name: "Back to closet" }).waitFor();
await page.getByRole("link", { name: "Back to closet" }).click();
await page.waitForURL(/season=summer/);
check("opening a garment and coming back keeps the filter", /category=shoes/.test(page.url()));

// ---- wrong categories -----------------------------------------------------
await page.goto(`${BASE}/closet/${ids["Black evening boots"]}`, { waitUntil: "networkidle" });
const notice = page.getByTestId("category-notice");
check("a doubtful one is asked about", /This is in Bags\. Does it belong in Shoes\?/.test(await notice.innerText()));
await notice.scrollIntoViewIfNeeded();
await shoot("7-category-question");
await notice.getByRole("button", { name: "Move to Shoes" }).click();
await notice.waitFor({ state: "detached" });
await page.getByRole("button", { name: /save changes/i }).click();
await page.getByRole("button", { name: /Saved/ }).waitFor();
const boots = await page.evaluate(async (id) => (await (await fetch(`/api/items/${id}`)).json()).data, ids["Black evening boots"]);
check("the answer survives the form's own Save", boots.category === "shoes" && boots.categorySettled === 1, `${boots.category}/${boots.categorySettled}`);

await db.execute({ sql: "UPDATE items SET category = 'shoes', category_from = 'accessory', ai_generated = 1, reviewed_at = NULL, reviewed_via = NULL WHERE id = ?", args: [ids["Black sandals"]] });
await page.goto(`${BASE}/review`, { waitUntil: "networkidle" });
check("a moved piece says so on its review card", /Moved from Accessories to Shoes/.test(await notice.innerText()));
await shoot("8-category-moved");
await notice.getByRole("button", { name: "Undo" }).click();
await notice.waitFor({ state: "detached" });
const sandals = await page.evaluate(async (id) => (await (await fetch(`/api/items/${id}`)).json()).data, ids["Black sandals"]);
check("Undo puts it back, and is not an endorsement", sandals.category === "accessory" && sandals.reviewedVia === null, `${sandals.category}/${sandals.reviewedVia}`);

// ---- signing in ------------------------------------------------------------
await ctx.clearCookies();
await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
const attempt = async (email, password) => {
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
};
const alert = page.getByTestId("login-error");
const texts = [];
for (let i = 1; i <= 3; i++) {
  await attempt(who.email, "wrong-password");
  await page.waitForURL(new RegExp(`tries=${i}`));
  texts.push(await alert.innerText());
}
check("the first two failures do not push a reset", !/Reset/.test(texts[0] + texts[1]));
check("the third offers it in place", /Reset your password/.test(texts[2]), texts[2]);
check("...and the sentence itself never changes", texts.every((x) => x.startsWith("That email and password do not match.")));
await page.locator("#email").fill("name@example.com");
await page.locator("#password").fill("my-password");
await page.getByRole("button", { name: "Show password" }).click();
check("Show shows it", (await page.locator("#password").getAttribute("type")) === "text");
await shoot("9-sign-in");
await page.getByRole("button", { name: "Hide password" }).click();
check("Hide hides it", (await page.locator("#password").getAttribute("type")) === "password");
await attempt(who.email, `${who.password} `);
await page.waitForURL(/\/closet/);
check("a pasted trailing space does not lock her out", true);

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
