/**
 * Getting out of the keyboard, on the fields that still raise one inline.
 *
 * His original complaint: "if I'm typing, I'm typing. If I'm scrolling, I'm
 * scrolling — it shouldn't feel like I have to guess where do I click on the
 * screen to get out of the text."
 *
 * THIS FILE USED TO TEST A DESIGN THAT NO LONGER EXISTS. It opened a garment,
 * typed into the inline Name input and pressed Enter. There is no inline Name
 * input any more — every text field opens on a full screen with its own Back —
 * so it was driving a control that had been gone for a day, and the closet it
 * read from belonged to whoever happened to be signed in.
 *
 * What is left inline, and therefore what this covers: the stylist's composer
 * and the closet's search box. Both deliberately stay inline — one IS the
 * screen, the other has to show results while you type.
 *
 * Run: CLOTHER_DATA_DIR=... CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100 && node testing/keyboard-dismiss.mjs
 */
import { chromium } from "playwright";
import { signIn } from "./session.mjs";

const BASE = "http://localhost:3100";
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const page = await (await b.newContext({ viewport: { width: 430, height: 932 } })).newPage();

await signIn(page, BASE, "keyboard-dismiss");

const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 150)));

/*
 * `html.typing` is the app's own answer to "is a keyboard up". A headless
 * browser has no keyboard, so asserting on pixels would measure nothing —
 * this measures the state every bit of chrome in the app reads.
 */
const typing = () => page.evaluate(() => document.documentElement.classList.contains("typing"));

/*
 * Seed a garment first. The stylist refuses to show a composer to an empty
 * closet — "Nothing to dress you in yet", which is right, and which means a
 * freshly signed-up account has no textarea to type into. The third test today
 * to have been quietly depending on somebody else's wardrobe.
 */
await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.evaluate(async () => {
  await fetch("/api/items", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ZZ-KB linen shirt", category: "top" }),
  });
});

/* ---- the stylist composer ------------------------------------------------ */

await page.goto(`${BASE}/stylist`, { waitUntil: "domcontentloaded" });
const brief = page.locator("textarea").first();
await brief.waitFor({ state: "visible", timeout: 30000 });

await brief.click();
await page.waitForTimeout(300);
check("focusing the brief counts as typing", await typing());

// 1. Tap anything that is not a form control.
await page.locator("h1").first().click();
await page.waitForTimeout(300);
check("tapping away ends it", !(await typing()));

await brief.click();
await page.waitForTimeout(300);
check("and it comes back on the next tap", await typing());

/*
 * 2. Drag to scroll. The gesture itself ends typing, which is what makes "if
 *    I'm scrolling, I'm scrolling" literally true.
 *
 * The listener is on `touchmove`, so the event has to be a real TouchEvent
 * with a real Touch in it — a plain object in `touches` is rejected by the
 * constructor, which is how the first version of this failed loudly rather
 * than passing while testing nothing.
 */
await page.evaluate(() => {
  const target = document.querySelector("textarea");
  const touch = new Touch({ identifier: 1, target, clientX: 215, clientY: 400 });
  document.dispatchEvent(
    new TouchEvent("touchmove", { bubbles: true, touches: [touch], targetTouches: [touch] }),
  );
});
await page.waitForTimeout(300);
check("a drag ends it too", !(await typing()));

/* ---- and nothing floats over either of them ------------------------------ */

await brief.click();
await page.waitForTimeout(300);
check(
  "no floating Done to hunt for",
  (await page.getByRole("button", { name: "Done", exact: true }).count()) === 0,
);

await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
const search = page.locator('input[type="search"]').first();
await search.click();
await page.waitForTimeout(300);
check("search raises a keyboard", await typing());
check(
  "and search stays inline, because results have to be visible while typing",
  await search.isVisible(),
);

check("no page errors", errs.length === 0, errs[0] ?? "none");
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
process.exit(fails.length ? 1 : 0);
