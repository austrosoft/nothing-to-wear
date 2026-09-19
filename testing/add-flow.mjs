/**
 * End-to-end check of the capture loop, on a real browser against a real server.
 *
 * Cataloguing a wardrobe is a loop, and the loop is the thing that breaks: a
 * garment saves fine in isolation and the person is then left staring at a
 * "Saved" card with no way onward. So this drives the whole circuit — photo,
 * review, save, add another, finish — and asserts the exits exist, sit on
 * screen at phone size, and actually do what they say.
 *
 * No ANTHROPIC_API_KEY is needed. Labelling fails without one and the draft
 * lands in "ready" carrying an error, which is deliberate: that is the same
 * state a dropped connection produces mid-label, and the save path still has
 * to work from it.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-e2e CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   npm i playwright sharp && node testing/add-flow.mjs
 *
 * Playwright is not a project dependency — this is a manual gate, not part of
 * `npm run check`, because it needs a browser and a running server.
 */
import os from "node:os";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";
import sharp from "sharp";
import { writeFile } from "node:fs/promises";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";

const fails = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) fails.push(name);
};

async function garment(path, hex) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1100">
    <rect width="900" height="1100" fill="#efece6"/>
    <path d="M300 200 L380 160 Q450 230 520 160 L600 200 L760 300 L690 400 L620 350 L620 900 L280 900 L280 350 L210 400 L140 300 Z" fill="${hex}"/>
  </svg>`;
  await writeFile(path, await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer());
  return path;
}

const browser = await chromium.launch({ executablePath: EXE });
// iPhone-ish viewport: this flow is a phone flow and nothing else matters.
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();

// Accounts exist now: without this every goto below lands on /login.
await signIn(page, BASE, "add-flow");
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

/**
 * Hand a photo to the page, and do not proceed until the upload has actually
 * started.
 *
 * setInputFiles on an input React has not hydrated yet sets the file and fires
 * an event with nothing listening: no upload, no draft, and then a two-minute
 * wait for a form that will never appear. It is a race — it passes on a warm
 * server and fails on a cold one, where /add takes seconds to compile — which
 * is the worst way for a test to be wrong, because the result is decided by
 * the machine rather than by the code.
 *
 * Waits on something the CLIENT does rather than on a duration: the app posts
 * to /api/log when it mounts, so that request IS the hydration signal. Every
 * navigation to /add needs this, which is why it is a function and not a line
 * copied to the two places that happen to need it today.
 */
async function attach(file, label) {
  await page.waitForResponse((r) => r.url().includes("/api/log"), { timeout: 60000 }).catch(() => {});
  await page.setInputFiles("#capture-library", file);
  const uploaded = await page
    .waitForResponse((r) => r.url().includes("/api/images") && r.request().method() === "POST", {
      timeout: 60000,
    })
    .then(() => true)
    .catch(() => false);
  check(`${label} uploads`, uploaded, uploaded ? "POST /api/images" : "the input never fired — hydration?");
}

// Counted first, so the closet assertion is about what THIS run added rather
// than about whatever a previous run happened to leave behind.
await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1000);
const closetBefore = await page.locator("a[href^='/closet/']").count();

await page.goto(`${BASE}/add`, { waitUntil: "domcontentloaded" });
check("add page loads", await page.getByText("Photograph a garment").isVisible().catch(() => false));

const a = await garment("/tmp/g1.jpg", "#2f4562");
await attach(a, "first garment");

/*
 * The photo goes straight into the closet now. There is no review form and no
 * Save button on this path any more: cataloguing a wardrobe is dozens of
 * pieces and the old flow made her watch a 7-20 second spinner before each one
 * existed. Correcting a label happens afterwards, in the closet, if she wants
 * to — see testing/capture-loop.mjs for the timing this buys.
 */
await page
  .waitForResponse((r) => r.url().includes("/api/capture") && r.request().method() === "POST", { timeout: 60000 })
  .catch(() => {});
await page.waitForTimeout(400);
check(
  "the garment lands in the closet without a review step",
  await page.getByText(/In your closet|Saved to your closet/).first().isVisible().catch(() => false),
);
check(
  "no spinner to wait on",
  !(await page.getByText("Claude is reading the photo…").isVisible().catch(() => false)),
);

/*
 * THE EXITS, AND THERE IS ONE FEWER THAN THERE WAS.
 *
 * This used to check three: "Another angle of this piece", "Add next item" and
 * "Done". Two of those were controls that opened the camera and meant
 * different things, which is what split a pair of jeans into four items. The
 * camera now lives in exactly one place — the row at the top, which APPENDS —
 * and starting a new garment is a header action, ~880px away from the thumb.
 *
 * So the assertion changed shape with the screen rather than being deleted:
 * what is checked now is that the second create-path is GONE. See
 * testing/angles-flow.mjs for the input-count version of the same rule.
 */
const gone = await page.getByText("Another angle of this piece", { exact: true }).count();
check("the second camera control is gone from the card", gone === 0, `${gone} found`);
const inCard = await page.getByText("Add next item", { exact: true }).count();
check("and so is the third", inCard === 0, `${inCard} found`);

const next = page.getByRole("button", { name: "Next item", exact: true });
check("starting a new piece moved to the header", await next.isVisible().catch(() => false));
const done = page.getByRole("link", { name: /Done for now/i });
check("leaving the loop is still offered", await done.isVisible().catch(() => false));

for (const [label, loc] of [["Next item", next], ["Done for now", done]]) {
  const box = await loc.boundingBox().catch(() => null);
  const vh = page.viewportSize().height;
  check(
    `'${label}' is on screen and tappable`,
    !!box && box.y >= 0 && box.y + box.height <= vh && box.height >= 40,
    box ? `y=${Math.round(box.y)} h=${Math.round(box.height)} viewport=${vh}` : "no box",
  );
}

/*
 * THE SECOND PHOTO MUST BECOME THE ONE ON SCREEN.
 *
 * Reported while he was uploading his real wardrobe: "when I added the next
 * thing, it still shows the blue as the main... for a moment I was like, oh,
 * am I continually adding to the blue one?" The selection was set with
 * `current ?? new`, so it stuck on garment one forever.
 *
 * It is not a cosmetic bug, which is why the assertion is here rather than in
 * a screenshot review. The card on screen is the one carrying "Another angle
 * of this piece": while it belongs to the PREVIOUS garment, tapping next-item
 * by mistake and then adding the angle you meant puts that angle on the wrong
 * piece and leaves you with two items where you wanted one. That is exactly
 * what happened to him.
 */
await next.click();
await page.waitForTimeout(300);
await attach(await garment("/tmp/g-next.jpg", "#4a5fb0"), "a second garment in the same session");
await page.waitForTimeout(600);

const strip = await page.evaluate(() => {
  const row = document.querySelector(".scroll-row");
  const buttons = row ? [...row.querySelectorAll("button")] : [];
  return {
    count: buttons.length,
    selected: buttons.findIndex((b) => b.getAttribute("aria-current") === "true"),
  };
});
check("a second photo adds a second draft", strip.count === 2, `${strip.count} tiles`);
check(
  "and the screen moves to it, rather than staying on the first",
  strip.selected === strip.count - 1,
  `tile ${strip.selected + 1} of ${strip.count} is selected`,
);

/*
 * Only one Review is ever rendered — for the selected draft — so with the
 * selection fixed there is exactly one "Another angle of this piece" on the
 * page and it belongs to the garment being looked at. A second would mean the
 * previous piece was still offering operations against itself.
 */
check(
  "no stale angle button from the previous piece",
  (await page.getByText("Another angle of this piece", { exact: true }).count()) <= 1,
);

// And "Done" must land in the closet with the garment in it.
await page.goto(`${BASE}/add`, { waitUntil: "domcontentloaded" });
await attach(await garment("/tmp/g2.jpg", "#7a5c3a"), "second garment");
await page
  .waitForResponse((r) => r.url().includes("/api/capture") && r.request().method() === "POST", { timeout: 60000 })
  .catch(() => {});
await page.waitForTimeout(400);
await page.getByRole("link", { name: /Done for now/i }).click();
await page.waitForURL(/\/closet$/, { timeout: 20000 }).catch(() => {});
check("'Done for now' lands on the closet", page.url().endsWith("/closet"), page.url());

// By count, not by name: nothing is typed on this path any more, so the names
// are whatever the model said — or the placeholder, when there is no model.
await page.waitForTimeout(800);
const closetAfter = await page.locator("a[href^='/closet/']").count();
check(
  // THREE: two in the first session — the second only because "Next item" was
  // tapped, which is now the ONLY thing that starts a garment — and one in the
  // second session.
  "every captured garment is in the closet",
  closetAfter - closetBefore === 3,
  `${closetBefore} before, ${closetAfter} after`,
);

check("no uncaught page errors", errors.length === 0, errors.join(" | "));

// The system temp directory: a hardcoded path from whichever machine wrote
// this test is not a path that exists anywhere else.
await page.screenshot({ path: `${os.tmpdir()}/clother-add-flow-closet.png` });
await browser.close();

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
process.exit(fails.length ? 1 : 0);
