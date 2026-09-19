/**
 * The afterwards: a bar that says what is outstanding, and a deck to clear it.
 *
 * The capture loop moved checking to after the fact, which only works if the
 * outstanding work is visible and cheap to clear. So this drives it the way she
 * would: land some AI-labelled garments, see the count, open the deck, agree
 * with one, and watch it leave the queue.
 *
 * Needs no API key. The labels are written straight into the database the way
 * the job would, because what is under test is the reviewing, not the model.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-rev CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/review-flow.mjs
 */
import os from "node:os";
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
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();

// Accounts exist now: without this every goto below lands on /login.
await signIn(page, BASE, "review-flow");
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

await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.waitForResponse((r) => r.url().includes("/api/log"), { timeout: 60000 }).catch(() => {});

const before = (await api("/api/progress")).body.data;

// Three garments the AI has labelled and nobody has confirmed.
const made = [];
for (const name of ["ZZ-REV navy tee", "ZZ-REV tan trouser", "ZZ-REV grey coat"]) {
  const r = await api("/api/items", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, category: "top", aiGenerated: 1 }),
  });
  made.push(r.body.data.id);
}

const after = (await api("/api/progress")).body.data;
check(
  "the progress endpoint counts what needs checking",
  after.toReview - before.toReview === 3,
  `${before.toReview} -> ${after.toReview}`,
);

// The bar has to appear, on whatever page she is on, and say so.
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(1500);
const bar = page.locator('a[href="/review"]').first();
check("a bar appears saying what is waiting", await bar.isVisible().catch(() => false));
check("it says how many", /to check/.test((await bar.textContent().catch(() => "")) ?? ""), (await bar.textContent().catch(() => "")) ?? "");

/*
 * The closet must say WHICH garments are waiting, and the card badge is now the
 * only thing that does. The "To check" chip used to answer this and was removed
 * as a third copy of a count the bar already gives — so this assertion moved to
 * the badge rather than being deleted with the chip.
 */
const badges = await page.locator("span:text-is('Check')").count();
check("the closet marks which garments need checking", badges >= 3, `${badges} badges`);
check(
  "and the count is not repeated in the filter row",
  (await page.getByRole("link", { name: /^To check/ }).count()) === 0,
  "no To check chip",
);

/*
 * AND THE BADGE HAS TO CLEAR. It keyed on `ai_generated` alone, which is a
 * permanent fact about who wrote the label — so every AI-named garment said
 * "Check" for ever, including ones already opened and confirmed, while the bar
 * above counted `reviewedAt IS NULL` and said there was nothing left. Two
 * numbers for one fact, disagreeing.
 */
const firstCard = page.locator("a[href^='/closet/']").first();
const openedName = (await firstCard.innerText()).split("\n")[0];
await firstCard.click();
await page.waitForURL(/\/closet\/[^/]+$/, { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
const badgesAfterOpen = await page.locator("span:text-is('Check')").count();
check(
  "opening a garment clears its Check badge",
  badgesAfterOpen === badges - 1,
  `${badges} before, ${badgesAfterOpen} after (${openedName})`,
);

// One at a time, and agreeing is one tap.
await bar.click();
await page.waitForURL(/\/review$/, { timeout: 20000 }).catch(() => {});
check("the bar opens the review deck", page.url().endsWith("/review"), page.url());
await page.waitForTimeout(800);

const remaining = await page.getByText(/\d+ left/).first().textContent().catch(() => "");
check("the deck shows one garment with a count", /\d+ left/.test(remaining ?? ""), remaining ?? "none");

/*
 * Walk past the failed reads first.
 *
 * The deck puts garments the model could not read at the FRONT — they need a
 * name, which is more urgent than confirming a label — so on any closet that
 * has some, the first card offers "Name it" and not "Looks right". This test
 * used to assume its own three garments were at the top, which was true only on
 * a data directory with no failed reads in it, and false the moment it ran
 * after capture-loop or add-flow. That is an assertion about the fixture
 * wearing the clothes of an assertion about the app.
 */
const looksRight = page.getByRole("button", { name: /looks right/i }).first();
const skip = page.getByRole("button", { name: /skip for now/i });
for (let i = 0; i < 20; i++) {
  if (await looksRight.isVisible().catch(() => false)) break;
  if (!(await skip.isVisible().catch(() => false))) break;
  await skip.click();
  await page.waitForTimeout(150);
}
check("agreeing is one tap", await looksRight.isVisible().catch(() => false));
/*
 * Wait for the WRITE, not for a duration.
 *
 * The tap is optimistic — the card advances immediately and the server is told
 * in the background, which is the whole point — so a fixed sleep races it. The
 * first version of this test waited 1200ms against a request that took 1299ms
 * and reported a product bug that did not exist.
 */
const written = page.waitForResponse(
  (r) => /\/api\/items\/[^/]+\/review$/.test(new URL(r.url()).pathname) && r.request().method() === "POST",
  { timeout: 30000 },
);
/*
 * Re-baselined here rather than reusing the count from before the badge
 * checks: opening a garment IS a review ("if I even just look at it, it should
 * dismiss it"), so the step above legitimately takes one off the queue. The
 * assertion is about what AGREEING does, so it has to measure from just before
 * the tap.
 */
const beforeAgreeing = (await api("/api/progress")).body.data;
await looksRight.click();
const reviewRes = await written.catch(() => null);
check("the acceptance reaches the server", reviewRes?.status() === 200, `status ${reviewRes?.status() ?? "none"}`);

const cleared = (await api("/api/progress")).body.data;
check(
  "agreeing removes it from the queue",
  cleared.toReview === beforeAgreeing.toReview - 1,
  `${beforeAgreeing.toReview} -> ${cleared.toReview}`,
);

check("no uncaught page errors", errors.length === 0, errors[0] ?? "none");

for (const id of made) await api(`/api/items/${id}`, { method: "DELETE" }).catch(() => {});
await page.screenshot({ path: `${os.tmpdir()}/clother-review.png` }).catch(() => {});
await browser.close();

if (fails.length) {
  console.error(`\n${fails.length} failed: ${fails.join(", ")}`);
  process.exit(1);
}
console.log("\nall good");
