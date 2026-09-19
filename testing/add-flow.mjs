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

// The thing this change is for.
/*
 * "Add next item", not "Add next". The button was renamed in b2e12ba — he read
 * the old label as "another angle of this garment" — and this selector was not,
 * so the check has been failing ever since on a string that no longer exists.
 * An assertion nobody re-read is how a test stops measuring the product and
 * starts measuring its own history.
 */
const addNext = page.getByText("Add next item", { exact: true });
const done = page.getByRole("link", { name: "Done", exact: true });
const angle = page.getByText("Another angle of this piece", { exact: true });
check("'Another angle of this piece' is offered after saving", await angle.isVisible().catch(() => false));
check("'Add next item' is offered after saving", await addNext.isVisible().catch(() => false));
check("'Done' is offered after saving", await done.isVisible().catch(() => false));

// Both have to be reachable by thumb, not just present in the DOM.
for (const [label, loc] of [["Another angle", angle], ["Add next item", addNext], ["Done", done]]) {
  const box = await loc.boundingBox().catch(() => null);
  const vh = page.viewportSize().height;
  check(`'${label}' is on screen and tappable`, !!box && box.y >= 0 && box.y + box.height <= vh && box.height >= 40,
    box ? `y=${Math.round(box.y)} h=${Math.round(box.height)} viewport=${vh}` : "no box");
}

// "Add next item" must actually open the picker, not just look like it does.
const chooser = page.waitForEvent("filechooser", { timeout: 5000 }).then(() => true).catch(() => false);
await addNext.click();
check("'Add next item' opens the photo picker", await chooser);

// And "Done" must land in the closet with the garment in it.
await page.goto(`${BASE}/add`, { waitUntil: "domcontentloaded" });
await attach(await garment("/tmp/g2.jpg", "#7a5c3a"), "second garment");
await page
  .waitForResponse((r) => r.url().includes("/api/capture") && r.request().method() === "POST", { timeout: 60000 })
  .catch(() => {});
await page.waitForTimeout(400);
await page.getByRole("link", { name: "Done", exact: true }).click();
await page.waitForURL(/\/closet$/, { timeout: 20000 }).catch(() => {});
check("'Done' lands on the closet", page.url().endsWith("/closet"), page.url());

// By count, not by name: nothing is typed on this path any more, so the names
// are whatever the model said — or the placeholder, when there is no model.
await page.waitForTimeout(800);
const closetAfter = await page.locator("a[href^='/closet/']").count();
check(
  "both captured garments are in the closet",
  closetAfter - closetBefore === 2,
  `${closetBefore} before, ${closetAfter} after`,
);

check("no uncaught page errors", errors.length === 0, errors.join(" | "));

// The system temp directory: a hardcoded path from whichever machine wrote
// this test is not a path that exists anywhere else.
await page.screenshot({ path: `${os.tmpdir()}/clother-add-flow-closet.png` });
await browser.close();

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
process.exit(fails.length ? 1 : 0);
