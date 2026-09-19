/**
 * Putting the queue down: looking is enough, and there is a way out of it.
 *
 * Two changes under test, both of them his words. "If I don't save, if I even
 * just look at it, it should dismiss it. I shouldn't have to go click save."
 * And: "there should be a button somewhere just like dismiss all, in case I'm
 * not going to look through all of them."
 *
 * The third thing under test is the one nobody asked for and the reason this
 * file is long: WHAT GETS RECORDED. `reviewed_at` alone cannot tell a
 * considered "yes, that is a navy linen shirt" from a queue cleared in one tap,
 * and item_analyses is evaluated against the difference. So every assertion
 * about the queue emptying is paired with an assertion about what the row says
 * afterwards, and a glance must never come back as an endorsement.
 *
 * Needs no API key — and needs the absence of one, because that is how a
 * `failed` garment is produced, which is the negative control for "Dismiss all
 * declines labels, it does not drop work".
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-dis CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/dismiss-flow.mjs
 */
import os from "node:os";
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";
import sharp from "sharp";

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

// Accounts exist now: without this every goto below lands on /login.
await signIn(page, BASE, "dismiss-flow");
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

const api = (path, init) =>
  page.evaluate(
    async ([p, i]) => {
      const r = await fetch(p, i);
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [path, init],
  );

const reviewPost = (r) =>
  /\/api\/items\/[^/]+\/review$/.test(new URL(r.url()).pathname) && r.request().method() === "POST";

/**
 * Taps until the server hears it, rather than sleeping and hoping.
 *
 * These are client `onClick` handlers, so a tap that lands before hydration
 * does nothing at all — and a fixed wait for hydration is the same race this
 * suite has already reported two phantom bugs from. Waiting on the REQUEST is
 * the only honest signal, and re-tapping is what a person does anyway.
 */
async function tapUntilHeard(locator, predicate, tries = 6) {
  await locator.waitFor({ state: "visible", timeout: 30000 });
  for (let i = 0; i < tries; i++) {
    const heard = page.waitForResponse(predicate, { timeout: 4000 });
    await locator.click({ timeout: 5000 }).catch(() => {});
    const res = await heard.catch(() => null);
    if (res) return res;
  }
  return null;
}

await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });

// Deltas, never totals: the same data directory is used twice and an assertion
// that passes only on a fresh one is an assertion about the fixture.
const base = (await api("/api/progress")).body.data;

const made = [];
for (const name of ["ZZ-DIS navy tee", "ZZ-DIS tan trouser", "ZZ-DIS grey coat", "ZZ-DIS red scarf"]) {
  const r = await api("/api/items", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, category: "top", aiGenerated: 1 }),
  });
  made.push(r.body.data.id);
}

// One garment the model could not read, made the only way it can be: a real
// photo through /api/capture with no key behind it.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="900">
  <rect width="700" height="900" fill="#efece6"/><circle cx="350" cy="450" r="250" fill="#3b4a5a"/></svg>`;
const shot = `${os.tmpdir()}/dis-failed.jpg`;
await writeFile(shot, await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer());
await page.goto(`${BASE}/add`, { waitUntil: "domcontentloaded" });
// /add is the one page that announces itself, and the file input needs its
// handler attached before a file is set on it.
await page.waitForResponse((r) => r.url().includes("/api/log"), { timeout: 60000 }).catch(() => {});
const captured = page.waitForResponse(
  (r) => r.url().includes("/api/capture") && r.request().method() === "POST",
  { timeout: 60000 },
);
await page.setInputFiles("#capture-library", shot);
const capturedRes = await captured.catch(() => null);
const failedId = (await capturedRes?.json().catch(() => null))?.data?.item?.id ?? null;
check("a garment the model could not read exists", Boolean(failedId), failedId ?? "none");

const seeded = (await api("/api/progress")).body.data;
check(
  "four labels are waiting and one read failed",
  seeded.toReview - base.toReview === 4 && seeded.failed - base.failed === 1,
  `toReview ${base.toReview}->${seeded.toReview}, failed ${base.failed}->${seeded.failed}`,
);

/* ---- looking at one is enough ------------------------------------------ */

const looked = page.waitForResponse(reviewPost, { timeout: 30000 });
await page.goto(`${BASE}/closet/${made[0]}`, { waitUntil: "domcontentloaded" });
const lookedRes = await looked.catch(() => null);
check("opening a garment tells the server on its own", lookedRes?.status() === 200, `status ${lookedRes?.status() ?? "none"}`);

// Nothing was typed and nothing was saved. That is the point of the change.
const savePressed = await page.getByRole("button", { name: /save/i }).count();
check("there was a save button and it was never pressed", savePressed > 0, `${savePressed} found`);

const openedRow = (await api(`/api/items/${made[0]}`)).body.data;
check("it leaves the queue", Boolean(openedRow.reviewedAt), String(openedRow.reviewedAt));
check(
  "and a glance is recorded as a glance, not as agreement",
  openedRow.reviewedVia === "opened",
  String(openedRow.reviewedVia),
);

const afterLook = (await api("/api/progress")).body.data;
check(
  "the count drops by one",
  seeded.toReview - afterLook.toReview === 1,
  `${seeded.toReview} -> ${afterLook.toReview}`,
);

/* ---- dismiss all -------------------------------------------------------- */

await page.goto(`${BASE}/review`, { waitUntil: "domcontentloaded" });
const dismissBtn = page.getByRole("button", { name: /^Dismiss all \d+$/ });
await dismissBtn.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
check("the review screen offers a way out of the queue", await dismissBtn.isVisible().catch(() => false));
/*
 * The number is the QUEUE, not the deck, and those differ by the failed read
 * sitting in front of her. Written against the count the server reports rather
 * than a literal, because this runs against a data directory that may already
 * hold unconfirmed labels — a hard-coded 3 would be an assertion about the
 * fixture, and it silently was one until a seeded row made it four.
 */
const btnText = (await dismissBtn.textContent().catch(() => "")) ?? "";
check(
  "it offers to dismiss only the labels, not the failed read",
  btnText === `Dismiss all ${afterLook.toReview}` && afterLook.failed > 0,
  `${btnText} with ${afterLook.failed} failed also in the deck`,
);

// Reachable by thumb, and a real tap target: this lives in a 52px header row.
const box = await dismissBtn.boundingBox();
check("it is a real tap target", (box?.height ?? 0) >= 44, `${Math.round(box?.height ?? 0)}px tall`);

/*
 * THE BAR MUST NOT BE ABLE TO DO THIS. It carried Dismiss for one commit and he
 * moved it off: "The review thing just takes you maybe to the page or just
 * informs you." The bar sits under the notch where a thumb reaches for the
 * header, so the assertion is that the closet offers nothing that clears six
 * reviews — not merely that /review offers something that does.
 */
await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.getByRole("link", { name: /to check/ }).first().waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
check(
  "the bar informs and does not act",
  (await page.getByRole("button", { name: /dismiss/i }).count()) === 0,
  "no dismiss control on the closet",
);

await page.goto(`${BASE}/review`, { waitUntil: "domcontentloaded" });
const sweptRes = await tapUntilHeard(dismissBtn, (r) => r.url().includes("/api/review/dismiss"));
check("dismissing reaches the server", sweptRes?.status() === 200, `status ${sweptRes?.status() ?? "none"}`);

const afterSweep = (await api("/api/progress")).body.data;
// Zero, not "back to where it started": it clears the whole closet's queue,
// including anything that was already waiting before this run.
check(
  "the queue is empty in one tap",
  afterSweep.toReview === 0,
  `${afterLook.toReview} -> ${afterSweep.toReview}`,
);
check(
  "and every one of them says it was dismissed unread",
  afterSweep.dismissed - base.dismissed === afterLook.toReview,
  `${base.dismissed} -> ${afterSweep.dismissed}, queue was ${afterLook.toReview}`,
);

// THE NEGATIVE CONTROL. A failed read has no label to decline and no name, so
// sweeping it away would lose the garment rather than the chore.
const failedRow = (await api(`/api/items/${failedId}`)).body.data;
check(
  "the garment nobody could read is still waiting",
  failedRow.labelState === "failed" && !failedRow.reviewedAt,
  `${failedRow.labelState}, reviewedAt ${failedRow.reviewedAt}`,
);
check(
  "the deck still shows it",
  afterSweep.failed - base.failed === 1,
  `failed ${base.failed} -> ${afterSweep.failed}`,
);

/* ---- and they are findable again ---------------------------------------- */

await page.goto(`${BASE}/review`, { waitUntil: "domcontentloaded" });
const back = page.getByRole("link", { name: /dismissed without reading/ });
await back.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
check("the screen says what it just did", await back.isVisible().catch(() => false));
await back.click();
await page.waitForURL(/state=unseen/, { timeout: 20000 }).catch(() => {});
/*
 * waitForURL returns when the URL changes, which on a client-side transition is
 * before the new server content has painted — counting there found an empty
 * grid and reported a bug that was not one. The "Not read" chip only exists in
 * this view, so waiting for it waits for the view.
 */
await page
  .getByRole("link", { name: /^Not read/ })
  .waitFor({ state: "visible", timeout: 20000 })
  .catch(() => {});
const cells = await page.locator("a[href^='/closet/']").count();
check(
  "and takes her to exactly those garments",
  cells === afterSweep.dismissed,
  `${cells} shown, ${afterSweep.dismissed} dismissed`,
);

/* ---- the ladder only goes up -------------------------------------------- */

const dismissedId = made[1];
await api(`/api/items/${dismissedId}`, {
  method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "ZZ-DIS tan trouser, corrected" }),
});
const edited = (await api(`/api/items/${dismissedId}`)).body.data;
check("correcting one is recorded as her answer", edited.reviewedVia === "edited", String(edited.reviewedVia));

/*
 * Here the assertion is that NOTHING is sent, so there is no response to wait
 * on. Waiting for one that must not come — and only then reading the row — is
 * the closest a negative can get to a positive signal.
 */
await page.goto(`${BASE}/closet/${dismissedId}`, { waitUntil: "domcontentloaded" });
const stray = await page.waitForResponse(reviewPost, { timeout: 5000 }).catch(() => null);
check("opening an answered garment sends nothing at all", stray === null, stray ? "it posted" : "silent");
const reopened = (await api(`/api/items/${dismissedId}`)).body.data;
check(
  "and looking at it again does not downgrade that to a glance",
  reopened.reviewedVia === "edited",
  String(reopened.reviewedVia),
);

// Opening a dismissed one IS an upgrade, and is how the unread list shrinks.
const upgraded = page.waitForResponse(reviewPost, { timeout: 30000 });
await page.goto(`${BASE}/closet/${made[2]}`, { waitUntil: "domcontentloaded" });
await upgraded.catch(() => null);
const read = (await api(`/api/items/${made[2]}`)).body.data;
check("reading a dismissed one clears it from the unread list", read.reviewedVia === "opened", String(read.reviewedVia));
const finally_ = (await api("/api/progress")).body.data;
check(
  "and the count goes down",
  afterSweep.dismissed - finally_.dismissed === 2,
  `${afterSweep.dismissed} -> ${finally_.dismissed}`,
);

check("no uncaught page errors", errors.length === 0, errors[0] ?? "none");

for (const id of [...made, failedId].filter(Boolean)) {
  await api(`/api/items/${id}`, { method: "DELETE" }).catch(() => {});
}
await browser.close();

if (fails.length) {
  console.error(`\n${fails.length} failed: ${fails.join(", ")}`);
  process.exit(1);
}
console.log("\nall good");
