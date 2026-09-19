/**
 * Editing text on a phone: it opens its own screen, back accepts into the
 * form, and only "Save changes" writes.
 *
 * His complaint, on production: "I don't think the text editing works. If
 * there's a lot of text, it's hard to follow... it takes you to a new screen.
 * You edit your text there, you click save, and it takes you back." And then,
 * when short fields had been left inline: "anywhere we edit text, new screen,
 * click back."
 *
 * So it covers BOTH kinds — the prose field and NAME, which is the one his
 * screenshot had focused with the keyboard over the category chips. The short
 * one is not a formality: it is a different element with different Enter
 * handling, and it is the field this app asks you to check after every photo.
 *
 * The two assertions that matter are the same for both. Back must carry the
 * text into the form — otherwise it is a screen that loses work — and it must
 * NOT have written to the database, because the screen's own Save is the single
 * commit and two saves with different meanings is its own confusion.
 *
 * Run: CLOTHER_DATA_DIR=... CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100 && node testing/longtext-flow.mjs
 */
import os from "node:os";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";

const BASE = "http://localhost:3100";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const page = await (await b.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2 })).newPage();

// Accounts exist now: without this every goto below lands on /login.
await signIn(page, BASE, "longtext-flow");
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 150)));

const api = (p, i) =>
  page.evaluate(async ([p, i]) => {
    const r = await fetch(p, i);
    return await r.json().catch(() => null);
  }, [p, i]);

await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.waitForResponse((r) => r.url().includes("/api/log"), { timeout: 60000 }).catch(() => {});
/*
 * Seed its own garment. This used to take whatever happened to be in the
 * closet, which worked only because there was one closet and somebody had
 * already put clothes in it — a test that depends on the state of a real
 * wardrobe. A signed-up account starts empty, so now it makes what it needs.
 */
const made = await api("/api/items", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    name: "ZZ-LT navy linen shirt",
    category: "top",
    styleDescription: "Crisp and dry-handed, it lifts plain jeans as easily as it sharpens trousers.",
  }),
});
const target = made.data;

await page.goto(`${BASE}/closet/${target.id}`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);

/*
 * Targeted by `data-field` rather than by "the first Edit on the page". That
 * used to be the prose field; now NAME is above it, and a positional selector
 * would silently have started testing a different control.
 */
const editor = (field) => page.locator(`[data-field="${field}"]`);

// Every text field is a control that opens an editor, not a box to fight with.
const fields = await page.locator("[data-field]").count();
check("every text field opens an editor", fields >= 2, `${fields} of them`);
check(
  "including the one his screenshot had focused",
  await editor("name").isVisible().catch(() => false),
  "name",
);

const edit = editor("how-it-styles");
check("prose fields offer an Edit control", await edit.isVisible().catch(() => false));

await edit.click();
await page.waitForTimeout(600);

const area = page.locator("textarea").first();
check("a full-screen editor opens", await area.isVisible().catch(() => false));

const box = await area.boundingBox();
const vh = page.viewportSize().height;
check(
  "the field fills the screen rather than a fixed box",
  !!box && box.height > vh * 0.5,
  box ? `${Math.round(box.height)}px of ${vh}` : "no box",
);
check("it is focused, so the keyboard is already up", await area.evaluate((el) => el === document.activeElement));

/*
 * Unique per run. It was the constant "Rewritten on its own screen.", which
 * this test then SAVES — so the second run against the same data directory
 * found that string already in the database and reported that Back had written
 * it, before Back had been pressed. The name assertion below already dated its
 * string; this one did not, and passed for as long as nobody ran it twice.
 */
const written = `Rewritten on its own screen ${Date.now()}.`;
await area.fill(written);
await page.getByRole("button", { name: /^Back$/ }).click();
await page.waitForTimeout(600);

check("back returns to the form", !(await area.isVisible().catch(() => false)));
const body = await page.textContent("body");
check("back carried the text into the form", body.includes(written));

// The decisive one: back must not have written to the database.
const fresh = (await api(`/api/items`)).data.items.find((i) => i.id === target.id);
check(
  "back did NOT write — only Save commits",
  fresh.styleDescription !== written,
  `stored: ${String(fresh.styleDescription).slice(0, 40)}`,
);

// And Save does.
await page.getByRole("button", { name: /save changes/i }).first().click();
await page.waitForTimeout(1500);
const saved = (await api(`/api/items`)).data.items.find((i) => i.id === target.id);
check("Save commits it", saved.styleDescription === written, String(saved.styleDescription).slice(0, 40));

/* ---- and the same contract for a short field ---------------------------- */

/*
 * NAME was deliberately left inline in the first pass, on the reasoning that a
 * full-screen push to type one word is slower than typing it. That reasoning
 * lost: it is the field his screenshot had focused, with the keyboard over the
 * category chips and Save floating between them. Same screen, same rules.
 */
await editor("name").click();
await page.waitForTimeout(600);

const line = page.locator("input:focus");
check("the short field opens the same screen", await line.isVisible().catch(() => false));
check(
  "on one line, not a textarea it does not need",
  (await page.locator("textarea").count()) === 0,
  "single-line input",
);
check(
  "and it is 16px, so iOS does not zoom and never zoom back",
  await line.evaluate((el) => getComputedStyle(el).fontSize) === "16px",
  await line.evaluate((el) => getComputedStyle(el).fontSize),
);

const renamed = `ZZ renamed on its own screen ${Date.now()}`;
await line.fill(renamed);
// Enter is Done on one line: there is no other meaning a return could have.
await line.press("Enter");
await page.waitForTimeout(600);
check("Enter accepts and returns to the form", (await page.locator("input:focus").count()) === 0);
check("the new name is in the form", (await page.textContent("body")).includes(renamed));

const afterBack = (await api(`/api/items`)).data.items.find((i) => i.id === target.id);
check(
  "and it did NOT write either",
  afterBack.name !== renamed,
  `stored: ${String(afterBack.name).slice(0, 40)}`,
);

await page.getByRole("button", { name: /save changes/i }).first().click();
await page.waitForTimeout(1500);
const renamedRow = (await api(`/api/items`)).data.items.find((i) => i.id === target.id);
check("Save commits the name too", renamedRow.name === renamed, String(renamedRow.name).slice(0, 40));

/* ---- and there is no floating Done anywhere ------------------------------ */

/*
 * It was removed after he asked about it twice: "I don't know why we have a
 * done button there. It doesn't seem to really do anything and it just floats."
 *
 * The floating was a `fixed` element at `bottom: var(--kb)`, and on Chrome for
 * iOS `position: fixed` resolves against the layout viewport, which the
 * keyboard does not shrink — so a CORRECT --kb still put it beside the header.
 * The doing-nothing was that every field a keyboard can cover now has a
 * labelled exit of its own.
 *
 * Checked on both kinds of screen, because the first fix removed it from only
 * one and left the other floating.
 */
const donePill = page.getByRole("button", { name: "Done", exact: true });

await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.locator('input[type="search"]').first().click();
await page.waitForTimeout(400);
check("no Done pill over a plain field", (await donePill.count()) === 0, "closet search");

await page.goto(`${BASE}/stylist`, { waitUntil: "domcontentloaded" });
await page.locator("textarea").first().click();
await page.waitForTimeout(400);
check("nor over the stylist, which is where he saw it", (await donePill.count()) === 0);

await page.goto(`${BASE}/closet/${target.id}`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(800);
await editor("name").click();
await page.waitForTimeout(600);
check("nor over a full-screen editor", (await donePill.count()) === 0);
check("Back is still the way out", await page.getByRole("button", { name: /^Back$/ }).isVisible());

// The gestures that replaced it still work: tapping off the field ends typing.
await page.getByRole("button", { name: /^Back$/ }).click();
await page.waitForTimeout(400);
await page.locator("body").click({ position: { x: 10, y: 400 } });
await page.waitForTimeout(400);
check(
  "tapping away from a field still lowers the keyboard",
  await page.evaluate(() => !document.documentElement.classList.contains("typing")),
);

check("no page errors", errs.length === 0, errs[0] ?? "none");
await page.screenshot({ path: `${os.tmpdir()}/longtext.png` });
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
process.exit(fails.length ? 1 : 0);
