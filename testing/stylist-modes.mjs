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
 *   CLOTHER_DATA_DIR=/tmp/clother-dis CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/stylist-modes.mjs
 */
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

// Accounts exist now: without this every goto below lands on /login.
await signIn(page, BASE, "stylist-modes");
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

/**
 * Types the brief and submits it, waiting for HYDRATION rather than for a
 * duration.
 *
 * "Dress me" is disabled until React has the field's value, so a fill that
 * lands before hydration leaves the button dead and the click times out with a
 * message about the button rather than about the cause. Re-filling until the
 * button enables makes the button's own state the signal.
 */
async function submit(text) {
  const field = page.locator("textarea").first();
  await field.waitFor({ state: "visible", timeout: 20000 });
  const button = page.getByRole("button", { name: /dress me/i });
  for (let i = 0; i < 40; i++) {
    await field.fill(text);
    if (await button.isEnabled()) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await button.click({ timeout: 10000 });
}

/*
 * Seed a closet, because an empty one renders EmptyCloset and there is no
 * field to type in. Accounts are per-run now, so this test used to pass on the
 * contents of whoever's data directory it happened to find and fails outright
 * on a fresh one — the same trap already fixed in build-flow and longtext-flow.
 */
for (const [name, category] of [["Navy sweatshirt", "top"], ["Grey denim", "bottom"]]) {
  await api("/api/items", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, category }),
  });
}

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
const askedFresh = [];
const askedExclude = [];
const outfit = (name, ids = ["a", "b"]) => ({
  name,
  rationale: "It answers the brief without trying too hard.",
  pieces: [
    { itemId: ids[0], imageId: null, slot: "top", name: "Linen shirt", styleNote: "sleeves rolled" },
    { itemId: ids[1], imageId: null, slot: "bottom", name: "Wide trouser", styleNote: null },
  ],
});

await page.route("**/api/style", async (route) => {
  const body = JSON.parse(route.request().postData() ?? "{}");
  if (body.action !== "suggest") return route.continue();
  asked.push(body.depth);
  askedFresh.push(body.fresh === true);
  askedExclude.push(body.exclude ?? []);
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
        /*
         * The stub stands in for the server's guarantee: an excluded
         * combination is never returned. First ask gives a+b; a "try another"
         * gives c+d; a third says there is nothing left.
         */
        outfits: (body.exclude ?? []).length
          ? (body.exclude ?? []).includes("c+d")
            ? []
            : [outfit("Another Reading", ["c", "d"])]
          : body.depth === "deep"
            ? [outfit("Quietly Sharp Dinner"), outfit("Long Way Round"), outfit("Third Reading")]
            : [outfit("Quietly Sharp Dinner")],
        exhausted: (body.exclude ?? []).includes("c+d"),
        shortfall: null,
        warnings: [],
        consideredCount: 6,
        closetSize: 6,
        // Pretend she has logged some wearings, so the screen has a reason to
        // offer to ignore them. `fresh` answers report 0, which is what turns
        // the offer off — see the assertions below.
        usedFeedback: body.fresh ? 0 : 3,
      },
    }),
  });
});

await page.reload({ waitUntil: "domcontentloaded" });
await submit("smart casual dinner");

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
// The cost stays on the button. It used to ride on a second line inside a
// full-width card; those cards cost 250px above the outfit and he could not
// find them — "move options up. They're very hidden." The number is what the
// rule is about, and it is still there, inline.
check(
  "and says what it costs before she agrees to wait",
  /\d+ seconds/.test(moreText),
  moreText.replace(/\s+/g, " ").trim(),
);
const moreBox = await more.boundingBox();
check("it is not a subtle link", (moreBox?.height ?? 0) >= 44, `${Math.round(moreBox?.height ?? 0)}px tall`);

/*
 * ABOVE THE LOOK, not under it. The whole point of moving them: on a 932px
 * screen the board, name, rationale, pieces and Save come first, so anything
 * after the card is off the bottom.
 */
const firstCard = await page.locator("article").first().boundingBox();
check(
  "and the actions sit above the outfit, not below it",
  (moreBox?.y ?? 9999) < (firstCard?.y ?? 0),
  `actions at ${Math.round(moreBox?.y ?? -1)}, look at ${Math.round(firstCard?.y ?? -1)}`,
);
check(
  "while the outfit itself is still the first thing you see",
  (firstCard?.y ?? 9999) < page.viewportSize().height / 2,
  `look at ${Math.round(firstCard?.y ?? -1)} of ${page.viewportSize().height}`,
);

await more.click();
await page.getByRole("heading", { name: "Third Reading" }).waitFor({ timeout: 20000 });
check("tapping it asks the deep question", asked[1] === "deep", asked[1] ?? "nothing");
check(
  "on the same brief, not a fresh one",
  (await page.getByText("smart casual dinner").count()) > 0,
  "brief preserved",
);
check("and three looks come back", (await page.locator("article").count()) === 3, `${await page.locator("article").count()} cards`);

/* ---- try another, and never the same combination twice ------------------ */

/*
 * "It keeps suggesting the same thing... sometimes I just want quick, like try
 * again, try again, before I go to the more advanced one. And of course, if we
 * run out of things, that's fine. Like the same combination should not appear
 * twice."
 *
 * What is checked here is the CLIENT's half: that it remembers what it has
 * been shown and sends it up. The server's half — dropping a returned repeat
 * and asking again — cannot be driven through a stub, and is the reason the
 * feature does not rest on a prompt rule.
 */
const another = page.getByRole("button", { name: /Try another/ });
check("a result offers another combination", await another.isVisible().catch(() => false));

await another.click();
await page.getByRole("heading", { name: "Another Reading" }).waitFor({ timeout: 20000 });
check(
  "and it tells the server what has already been shown",
  askedExclude.at(-1)?.includes("a+b"),
  JSON.stringify(askedExclude.at(-1)),
);
check(
  "as a SET of garments, sorted",
  askedExclude.at(-1)?.every((sig) => sig === [...sig.split("+")].sort().join("+")),
  "the same trousers with a different top is a different outfit",
);
check("it is not the same lever as surprise-me", askedFresh.at(-1) === false);
check("and the same brief", asked.at(-1) === "deep", asked.at(-1) ?? "nothing");

// Out of combinations: say so and stop offering, rather than a button that
// silently does nothing.
await another.click();
await page.waitForTimeout(1200);
check(
  "running out is said plainly",
  /every combination this closet can make/i.test(await page.locator("body").innerText()),
);
check(
  "and the offer goes away",
  (await page.getByRole("button", { name: /Try another/ }).count()) === 0,
);

/* ---- ignoring past feedback, for one answer only ----------------------- */

/*
 * A fresh ask, because the section above deliberately ran the closet out of
 * combinations and "Surprise me" is only offered on an answer that has
 * outfits in it.
 */
await page.getByRole("button", { name: /change/i }).first().click().catch(() => {});
await submit("smart casual dinner");
await page.getByRole("heading", { name: "Quietly Sharp Dinner" }).waitFor({ timeout: 20000 });
await page.getByRole("button", { name: /More options/ }).click();
await page.getByRole("heading", { name: "Third Reading" }).waitFor({ timeout: 20000 });


const surprise = page.getByRole("button", { name: /Surprise me/ });
check("an answer that used her history offers to ignore it", await surprise.isVisible().catch(() => false));
check(
  "and it is a real tap target",
  (await surprise.boundingBox().then((b) => b?.height ?? 0)) >= 44,
  `${Math.round(await surprise.boundingBox().then((b) => b?.height ?? 0))}px`,
);

await surprise.click();
await page.getByRole("heading", { name: "Third Reading" }).waitFor({ timeout: 20000 });
check("tapping it asks for a fresh answer", askedFresh.at(-1) === true);
check("at the same depth, not a different question", asked.at(-1) === "deep", asked.at(-1) ?? "nothing");
check(
  "on the same brief",
  (await page.getByText("smart casual dinner").count()) > 0,
  "brief preserved",
);
// It must not promise to stop doing something it is not doing.
check(
  "and is not offered again on an answer that already ignored everything",
  (await page.getByRole("button", { name: /Surprise me/ }).count()) === 0,
  "no second offer",
);

// Nothing deeper is left, so nothing deeper is offered.
check(
  "the offer is gone once it has been taken",
  (await page.getByRole("button", { name: /More options/ }).count()) === 0,
  "no second offer",
);

check(
  "an answer the closet serves says nothing about shortfalls",
  (await page.getByText(/nothing here is/i).count()) === 0,
  "no headline when there is no shortfall",
);

/* ---- saying the closet cannot do it ------------------------------------ */

/*
 * His ask, and the case the app could not express: "let's differentiate between
 * this is the only outfit you have to wear, [and] it's fine to come back and say
 * you have nothing in the closet that I feel is appropriate."
 *
 * Both halves are checked, because the middle one is the common answer for a
 * half-catalogued wardrobe and the easy mistake is to build only the refusal.
 */
const SHORTFALL = "Nothing here is casual enough to work from home in.";
let withOutfit = true;

await page.unroute("**/api/style");
await page.route("**/api/style", async (route) => {
  const body = JSON.parse(route.request().postData() ?? "{}");
  if (body.action !== "suggest") return route.continue();
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      ok: true,
      data: {
        request: body.request,
        depth: body.depth,
        outfits: withOutfit ? [outfit("Closest Thing You Own")] : [],
        shortfall: SHORTFALL,
        warnings: [],
        consideredCount: 6,
        closetSize: 6,
        // Pretend she has logged some wearings, so the screen has a reason to
        // offer to ignore them. `fresh` answers report 0, which is what turns
        // the offer off — see the assertions below.
        usedFeedback: body.fresh ? 0 : 3,
      },
    }),
  });
});

await page.reload({ waitUntil: "domcontentloaded" });
await submit("work from home");

const headline = page.getByText(SHORTFALL);
await headline.waitFor({ state: "visible", timeout: 20000 });
check("it can say the closet does not serve the request", await headline.isVisible());
check(
  "and still shows the closest thing she owns",
  (await page.getByRole("heading", { name: "Closest Thing You Own" }).count()) === 1,
  "outfit kept",
);

// Above the look, not a footnote under it: an admission printed underneath the
// answer is not an admission.
const hBox = await headline.boundingBox();
const cardBox = await page.locator("article").first().boundingBox();
check(
  "the admission is the headline, not a footnote",
  (hBox?.y ?? 0) < (cardBox?.y ?? 0),
  `shortfall at ${Math.round(hBox?.y ?? 0)}, look at ${Math.round(cardBox?.y ?? 0)}`,
);

// The pure "nothing here" case.
withOutfit = false;
await page.reload({ waitUntil: "domcontentloaded" });
await submit("black tie gala");
await page.getByText(SHORTFALL).waitFor({ state: "visible", timeout: 20000 });
check("an answer with no outfit at all still renders", await page.getByText(SHORTFALL).isVisible());
check(
  "and the app does not blame itself over the top of it",
  (await page.getByText(/No complete look came out of that/).count()) === 0,
  "old empty-state deferred",
);

check("no uncaught page errors", errors.length === 0, errors[0] ?? "none");

await browser.close();
if (fails.length) {
  console.error(`\n${fails.length} failed: ${fails.join(", ")}`);
  process.exit(1);
}
console.log("\nall good");
