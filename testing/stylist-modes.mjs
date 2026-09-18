/**
 * Quick by default, deeper on request — and the screen saying which.
 *
 * Dominik: "Quick as default. But then it should be very clear that you say
 * more options. And then later we can evolve the options, right? We can say
 * like multiple options, think harder, etc."
 *
 * WHAT THIS CAN AND CANNOT CHECK. There is no API key here, so nothing below
 * measures whether quick is actually three seconds or whether its outfits are
 * any good — that was benchmarked separately and is not something a browser can
 * re-derive. What it holds is the contract around the call: what the client
 * asks for, what the route accepts, and what the person is told it will cost
 * before they agree to wait. Those are the parts that silently rot.
 *
 * The suggest call is STUBBED for the UI half, deliberately. A test that needs
 * a key to run is a test that never runs, and the behaviour under test — which
 * depth gets requested, and when the deeper offer appears — is entirely on this
 * side of the wire.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-dis npx next dev -p 3100
 *   node testing/stylist-modes.mjs
 */
import { chromium } from "playwright";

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

const api = (path, init) =>
  page.evaluate(
    async ([p, i]) => {
      const r = await fetch(p, i);
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [path, init],
  );

await page.goto(`${BASE}/stylist`, { waitUntil: "domcontentloaded" });

/* ---- the route's own contract, unstubbed ------------------------------- */

const post = (body) =>
  api("/api/style", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const nonsense = await post({ action: "suggest", request: "something warm", depth: "sideways" });
check(
  "an unknown depth is rejected, not quietly defaulted",
  nonsense.status === 422,
  `status ${nonsense.status}`,
);

/*
 * With no key both of these end at the model and come back 503. That is the
 * assertion: they got PAST validation. A 422 here would mean the depth field
 * broke the body, which is exactly the regression a default invites.
 */
const noDepth = await post({ action: "suggest", request: "something warm" });
const deep = await post({ action: "suggest", request: "something warm", depth: "deep" });
check(
  "omitting depth is valid and reaches the model",
  noDepth.status === 503,
  `status ${noDepth.status} — ${noDepth.body?.error ?? ""}`,
);
check("asking for depth explicitly is too", deep.status === 503, `status ${deep.status}`);

/* ---- what the screen asks for ------------------------------------------ */

const asked = [];
const outfit = (name) => ({
  name,
  rationale: "It answers the brief without trying too hard.",
  confidence: 0.8,
  pieces: [
    { itemId: "a", imageId: null, slot: "top", name: "Linen shirt", styleNote: "sleeves rolled" },
    { itemId: "b", imageId: null, slot: "bottom", name: "Wide trouser", styleNote: null },
  ],
});

await page.route("**/api/style", async (route) => {
  const body = JSON.parse(route.request().postData() ?? "{}");
  if (body.action !== "suggest") return route.continue();
  asked.push(body.depth);
  // Slow enough to see the waiting screen, fast enough not to pad the run.
  await new Promise((r) => setTimeout(r, 700));
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      ok: true,
      data: {
        request: body.request,
        depth: body.depth,
        outfits:
          body.depth === "deep"
            ? [outfit("Quietly Sharp Dinner"), outfit("Long Way Round"), outfit("Third Reading")]
            : [outfit("Quietly Sharp Dinner")],
        warnings: [],
        consideredCount: 6,
        closetSize: 6,
      },
    }),
  });
});

await page.reload({ waitUntil: "domcontentloaded" });
const field = page.locator("textarea").first();
await field.waitFor({ state: "visible", timeout: 20000 });
await field.fill("smart casual dinner");
await page.getByRole("button", { name: /dress me/i }).click();

// The waiting screen must not promise half a minute for a three-second answer.
const waiting = await page.getByRole("status").textContent().catch(() => "");
check(
  "the wait says what this depth actually costs",
  /Picking you something/.test(waiting ?? ""),
  waiting ?? "nothing",
);

await page.getByRole("heading", { name: "Quietly Sharp Dinner" }).waitFor({ timeout: 20000 });
check("submitting asks the quick question", asked[0] === "quick", asked[0] ?? "nothing");
check("and one look comes back", (await page.locator("article").count()) === 1, `${await page.locator("article").count()} cards`);

const more = page.getByRole("button", { name: /More options/ });
await more.waitFor({ state: "visible", timeout: 10000 });
check("the result offers a deeper one", await more.isVisible().catch(() => false));
const moreText = (await more.textContent()) ?? "";
check(
  "and says what it costs before she agrees to wait",
  /Three looks/.test(moreText) && /\d+ seconds/.test(moreText),
  moreText.replace(/\s+/g, " ").trim(),
);
const moreBox = await more.boundingBox();
check("it is not a subtle link", (moreBox?.height ?? 0) >= 44, `${Math.round(moreBox?.height ?? 0)}px tall`);

await more.click();
await page.getByRole("heading", { name: "Third Reading" }).waitFor({ timeout: 20000 });
check("tapping it asks the deep question", asked[1] === "deep", asked[1] ?? "nothing");
check(
  "on the same brief, not a fresh one",
  (await page.getByText("smart casual dinner").count()) > 0,
  "brief preserved",
);
check("and three looks come back", (await page.locator("article").count()) === 3, `${await page.locator("article").count()} cards`);

// Nothing deeper is left, so nothing deeper is offered.
check(
  "the offer is gone once it has been taken",
  (await page.getByRole("button", { name: /More options/ }).count()) === 0,
  "no second offer",
);

check("no uncaught page errors", errors.length === 0, errors[0] ?? "none");

await browser.close();
if (fails.length) {
  console.error(`\n${fails.length} failed: ${fails.join(", ")}`);
  process.exit(1);
}
console.log("\nall good");
