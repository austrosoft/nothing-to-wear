/**
 * One garment, several photos — and nothing splitting it unless asked.
 *
 * He stopped uploading his wardrobe over this: "I'm not going to take more
 * pictures until you guys make sure that in the picture upload, it doesn't
 * split them unless I have specifically clicked next. It should be simple. The
 * first picture is the front. Then I can add two, three, four, let's say up to
 * four other pictures. And then when I click next, those are grouped together.
 * And then the next one starts."
 *
 * THE ASSERTION WITH TEETH IS NOT THE HAPPY PATH, and it is written first on
 * purpose. The cause was two controls on one screen that both opened the
 * camera and meant different things — one created a garment, one appended to
 * the open one. Every happy-path step below would have passed on the build
 * that split his jeans into four items. What would not have passed is this:
 * while a garment is open, the page must contain EXACTLY ONE file input that
 * can create an item.
 *
 * Invisible to curl, for the same reason `freshness.mjs` exists: it is about
 * what a thumb can reach on a rendered page, not about what an endpoint does.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-ang CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/angles-flow.mjs
 */
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

async function garment(path, hex) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1100">
    <rect width="900" height="1100" fill="#efece6"/>
    <rect x="200" y="200" width="500" height="700" fill="${hex}"/>
  </svg>`;
  await writeFile(path, await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer());
  return path;
}

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

await signIn(page, BASE, "angles");

/** `/api/items` answers `{ items, counts }`, not a bare array. */
const closetCount = () =>
  page.evaluate(async () => {
    const r = await fetch("/api/items");
    return (await r.json()).data.items.length;
  });

/** Puts a file into the one camera input and waits for the server to hear it. */
async function shoot(path, expect) {
  const heard = page.waitForResponse(
    (r) => r.url().includes(expect) && r.request().method() === "POST",
    { timeout: 60000 },
  );
  await page.setInputFiles("#capture-library", path);
  return heard.then(() => true).catch(() => false);
}

await page.goto(`${BASE}/add`, { waitUntil: "domcontentloaded" });
await page.locator("#capture-library").waitFor({ state: "attached", timeout: 20000 });
const before = await closetCount();

/* ---------------------------------------------------------------- *
 * THE ONE THAT MATTERS
 * ---------------------------------------------------------------- */

check("the first photo creates a garment", await shoot(await garment("/tmp/a1.jpg", "#2f4fa8"), "/api/capture"));
await page.getByText(/Saved to your closet/).first().waitFor({ timeout: 30000 });

/*
 * Counted from the DOM rather than trusted from the source. A file input can
 * create an item only by reaching /api/capture, and on this screen that is the
 * staging path — so "how many inputs are there while a garment is open" is the
 * question, and the answer has to be one.
 */
const inputs = await page.evaluate(() =>
  [...document.querySelectorAll('input[type="file"]')].map((i) => i.id || "(no id)"),
);
check(
  "exactly one pair of camera inputs exists while a garment is open",
  inputs.length === 2 && inputs.includes("capture-camera") && inputs.includes("capture-library"),
  inputs.join(", "),
);
check(
  "and no per-draft photo input survives anywhere on the page",
  !inputs.some((id) => /^more-|^angle-/.test(id)),
  "a second control that opens the camera is the shape of the bug",
);

/* ---------------------------------------------------------------- *
 * Four more photos join the same garment
 * ---------------------------------------------------------------- */

for (const [n, hex] of [[2, "#3f5fb8"], [3, "#4f6fc8"], [4, "#5f7fd8"]]) {
  check(
    `photo ${n} joins the same piece`,
    await shoot(await garment(`/tmp/a${n}.jpg`, hex), "/photos"),
  );
  await page.waitForTimeout(400);
}

check("still one garment after four photos", (await closetCount()) - before === 1, `${(await closetCount()) - before} added`);

/*
 * `figure` rather than `.scroll-row img`: the drafts row is also a scroll-row
 * of images, so the looser selector counted one draft thumb plus the photos
 * and would have read 5 for a garment with 4. Only PhotoTile is a figure.
 */
const tiles = await page.locator("figure").count();
check("and the screen shows them as one piece's photos", tiles === 4, `${tiles} tiles`);
const labels = await page.locator("figcaption").allInnerTexts();
check(
  "labelled as this piece's photos, not as angles of something else",
  labels[0] === "Front" && labels.slice(1).join(",") === "2,3,4",
  labels.join(",") || "none",
);

// Five is the cap: the fifth fits, and the camera stops being offered after it.
check("photo 5 fits", await shoot(await garment("/tmp/a5.jpg", "#6f8fe8"), "/photos"));
await page.waitForTimeout(600);
check("still one garment after five", (await closetCount()) - before === 1);
const capped = await page.evaluate(() => {
  const label = [...document.querySelectorAll("label")].find((l) =>
    /another photo|take photo/i.test(l.textContent ?? ""),
  );
  return label ? getComputedStyle(label).pointerEvents : "gone";
});
check("and the camera stops being offered at five", capped === "none" || capped === "gone", capped);
check(
  "the screen says why",
  /5 photos/.test(await page.locator("body").innerText()),
  "a control that quietly stops working reads as broken",
);

/* ---------------------------------------------------------------- *
 * The strip says which piece, and does not hide the garment
 * ---------------------------------------------------------------- */

/*
 * "You see those check marks? That gets confusing. Because I don't know what
 * is that related to... all I see is two green boxes, two check marks."
 *
 * The tick covered the photo at 85% opacity — recognising the piece is the
 * thumbnail's only job — and it marked `saved`, which since capture-first is
 * the resting state of every tile here. A marker that is on for everything
 * always carries no information.
 */
const overlays = await page.evaluate(() =>
  [...document.querySelectorAll("button")].some((b) =>
    [...b.querySelectorAll("span")].some((sp) => {
      const cs = getComputedStyle(sp);
      return cs.position === "absolute" && /rgba?\(/.test(cs.backgroundColor) &&
        cs.backgroundColor.includes("rgb") && sp.querySelector("svg path[d^='m5 12.5']");
    }),
  ),
);
check("no tick covers a saved garment's thumbnail", !overlays);

/* ---------------------------------------------------------------- *
 * Next item, and only then does a photo start a new piece
 * ---------------------------------------------------------------- */

const next = page.getByRole("button", { name: "Next item", exact: true });
check("Next item is in the header, away from the camera", await next.isVisible().catch(() => false));
const nextBox = await next.boundingBox();
check(
  "which is the top of the screen, not next to the thumb",
  (nextBox?.y ?? 999) < 60,
  `y=${Math.round(nextBox?.y ?? -1)}`,
);

await next.click();
await page.waitForTimeout(300);
check(
  "and it says what the next photo will do",
  /starts a new piece/i.test(await page.locator("body").innerText()),
);

check("the next photo creates a second garment", await shoot(await garment("/tmp/b1.jpg", "#a82f4f"), "/api/capture"));
await page.waitForTimeout(800);
check("two garments now, not five", (await closetCount()) - before === 2, `${(await closetCount()) - before} added`);

// And the camera has gone back to appending — to the NEW piece.
check(
  "a photo after that joins the new piece",
  await shoot(await garment("/tmp/b2.jpg", "#b83f5f"), "/photos"),
);
await page.waitForTimeout(600);
check("still two garments", (await closetCount()) - before === 2, `${(await closetCount()) - before} added`);

/*
 * "One and two, like put a number... first article, second current article."
 * The number is what tells him which piece a tile is; the word tells him where
 * he is. Read from the strip rather than from the source.
 */
const strip = await page.evaluate(() => {
  const label = [...document.querySelectorAll("p")].find(
    (p) => p.textContent?.trim() === "This session",
  );
  const row = label?.nextElementSibling;
  return [...(row?.querySelectorAll("button") ?? [])].map((b) =>
    b.lastElementChild?.textContent?.trim(),
  );
});
check("every piece is numbered in capture order", strip[0] === "1", strip.join(","));
check("and the one you are on says so", strip.at(-1) === "Now", strip.join(","));
check(
  "the row is labelled, so it cannot be read as the piece's photos",
  await page.getByText("This session", { exact: true }).isVisible().catch(() => false),
  "two bare numbered rows of 64px tiles are confusable",
);

check("no uncaught page errors", errors.length === 0, errors.join(" | "));

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
await browser.close();
process.exit(fails.length ? 1 : 0);
