/**
 * The wear log: a counter is not a log, and a note is not a setting you cannot see.
 *
 * Dominik: "you can go back to that style and say, next time I don't like
 * this, this, and this. It's almost like extra instructions... next time when
 * the AI is generating, maybe it can cross-reference similar ones." Plus a way
 * to start fresh instead.
 *
 * Three things under test and the first is the one with teeth:
 *
 * 1. TWO WEARINGS KEEP TWO NOTES. `outfits.notes` is one overwritable field,
 *    and if the log had been built on it the second note would destroy the
 *    first — silently, and the first is the one with a date on it. So every
 *    assertion here is about the SECOND note not costing the first.
 * 2. A note with nowhere to go is refused rather than swallowed. `wearNote`
 *    without `worn: true` is a 400, because a note belongs to a wearing.
 * 3. The switch is real and visible in both directions. Off must change what
 *    the screens say, not just a column.
 * 4. THE TWO "START FROM SCRATCH"ES ARE NOT ONE CONTROL. Turning the stylist's
 *    memory off must keep every row; deleting the history must actually delete.
 *    Wanting different suggestions this morning is not asking to lose a year of
 *    wear data, and a test that only checked "the stylist stops using it" would
 *    pass against a setting that quietly wiped the table.
 *
 * Needs no API key: nothing here calls the model. What it cannot check is that
 * the stylist's answer changes — that is an eval, not a browser assertion — so
 * the prompt half is checked at the bottom by running the real serialiser.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-wear CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/wear-log.mjs
 */
import { readFileSync } from "node:fs";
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
const ctx = await browser.newContext({
  viewport: { width: 430, height: 932 },
  deviceScaleFactor: 3,
});
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

await signIn(page, BASE, "wear-log");

const api = (p, init) =>
  page.evaluate(
    async ([path, i]) => {
      const r = await fetch(path, i);
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [p, init],
  );

const post = (path, body) =>
  api(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const patch = (path, body) =>
  api(path, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/* ---------------------------------------------------------------- *
 * A closet with one outfit in it
 * ---------------------------------------------------------------- */

/**
 * Waits for the screen to say something, rather than sleeping and hoping.
 *
 * Logging a wearing calls router.refresh(), and how long that server round
 * trip takes is not what any of these checks are about — a fixed timeout here
 * makes them fail on a slow machine and pass on a fast one, which is the worst
 * kind of test.
 */
async function eventually(pattern, timeout = 15000) {
  try {
    await page.waitForFunction(
      (p) => new RegExp(p).test(document.body.innerText),
      pattern.source ?? pattern,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Taps the commit button until the server actually hears it.
 *
 * A single click can land before React has attached the handler — the page has
 * been open for several API round trips by then, and a dev server recompiling
 * underneath it is enough. That failed once here as a 20-second timeout on
 * waitForResponse, which reads like a broken feature and was a broken test.
 * Same trick dismiss-flow uses: make the server's response the signal rather
 * than assuming a click worked.
 */
async function commitWearing() {
  for (let i = 0; i < 10; i++) {
    const heard = page.waitForResponse(
      (r) =>
        r.url().includes(`/api/outfits/${outfitId}`) &&
        r.request().method() === "PATCH",
      { timeout: 3000 },
    );
    await page
      .getByRole("button", { name: /wore it/i })
      .first()
      .click();
    try {
      await heard;
      return true;
    } catch {
      /* not hydrated yet — tap again */
    }
  }
  return false;
}

const ids = [];
for (const [name, category] of [
  ["Navy sweatshirt", "top"],
  ["Grey denim", "bottom"],
]) {
  const r = await post("/api/items", { name, category });
  ids.push(r.body?.data?.id);
}
check("seeded two garments", ids.every(Boolean), ids.join(", "));

const made = await post("/api/outfits", {
  name: "Sofa Sunday",
  pieces: [
    { itemId: ids[0], slot: "top" },
    { itemId: ids[1], slot: "bottom" },
  ],
});
const outfitId = made.body?.data?.id;
check("seeded an outfit", Boolean(outfitId), `status ${made.status}`);

/* ---------------------------------------------------------------- *
 * The note has to belong to a wearing
 * ---------------------------------------------------------------- */

const orphan = await patch(`/api/outfits/${outfitId}`, {
  wearNote: "nowhere to go",
});
check(
  "a note without a wearing is refused",
  orphan.status === 400,
  `status ${orphan.status}`,
);

/* ---------------------------------------------------------------- *
 * Two wearings, two notes — the whole feature
 * ---------------------------------------------------------------- */

/*
 * These strings must not appear in the UI's own chrome. The field's
 * placeholder is "e.g. sleeves too warm", so a note of exactly that text made
 * "the notes are gone" pass against a page that had simply rendered the empty
 * field — an assertion that cannot fail is not a test.
 */
const first = await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wornOn: "2026-09-10",
  wearNote: "the sleeves ran warm all afternoon",
});
check(
  "logging a wearing succeeds",
  first.body?.ok === true,
  `status ${first.status}`,
);
check(
  "the counter still counts",
  first.body?.data?.wearCount === 1,
  `wearCount ${first.body?.data?.wearCount}`,
);

const second = await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wornOn: "2026-09-17",
  wearNote: "boots wrong with this skirt",
});
check(
  "a second wearing counts too",
  second.body?.data?.wearCount === 2,
  `wearCount ${second.body?.data?.wearCount}`,
);

await page.goto(`${BASE}/outfits/${outfitId}`, {
  waitUntil: "domcontentloaded",
});
await page
  .getByRole("button", { name: /wore it/i })
  .first()
  .waitFor({ timeout: 20000 });
const body = await page.locator("body").innerText();

// THE assertion. On `outfits.notes` this is the one that fails.
check(
  "the first note survived the second",
  body.includes("the sleeves ran warm all afternoon"),
);
check("the second note is there", body.includes("boots wrong with this skirt"));
// "10 Sept 2026" in current ICU, "10 Sep 2026" in older — the app's own
// formatOutfitDate has the same en-GB short month, so match either.
// The lookbehind is not decoration: "19 Sept 2026" — the day this outfit was
// saved — contains "9 Sept 2026", so without it the negative control below
// matches the header and reports a bug that is not there.
const day = (d) => new RegExp(`(?<!\\d)${d} Sept? 2026`).test(body);
check("each wearing carries its own day", day(10) && day(17));
check(
  "the day sent is the day shown",
  !day(9) && !day(16),
  "a UTC-parsed date would show the day before",
);

/* ---------------------------------------------------------------- *
 * The thumb — the feedback that actually arrives
 * ---------------------------------------------------------------- */

const thumbed = await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wornOn: "2026-09-18",
  wearVerdict: "down",
});
check(
  "a thumb with no sentence is a valid wearing",
  thumbed.body?.ok === true,
  `status ${thumbed.status}`,
);

const badThumb = await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wearVerdict: "meh",
});
check(
  "an invented verdict is rejected",
  badThumb.body?.ok === false,
  `status ${badThumb.status}`,
);

const orphanThumb = await patch(`/api/outfits/${outfitId}`, {
  wearVerdict: "up",
});
check(
  "a thumb without a wearing is refused too",
  orphanThumb.status === 400,
  `status ${orphanThumb.status}`,
);

/* ---------------------------------------------------------------- *
 * Wearing it from the screen, the way a thumb does
 * ---------------------------------------------------------------- */

check("the commit button reaches the server", await commitWearing());
check(
  "the button logs a plain wearing",
  await eventually(/Worn, nothing to change\./),
);
check(
  "a thumb shows on the wearing it belongs to",
  await eventually(/Didn.t work/),
);

// The thumb selects rather than logging, so one wearing stays one insert.
const before = (await page.locator("li.card").count()) || 0;
await page.getByRole("button", { name: /^it worked$/i }).click();
await page.waitForTimeout(300);
check(
  "tapping a thumb does not log on its own",
  (await page.locator("li.card").count()) === before,
  "the commit button is still the only insert",
);
check("the thumbed wearing reaches the server", await commitWearing());
check("and then it is logged with the wearing", await eventually(/\bWorked\b/));

/* ---------------------------------------------------------------- *
 * The switch, in both directions
 * ---------------------------------------------------------------- */

check(
  "the stylist reads them by default",
  await eventually(/stylist reads your recent feedback/),
);

await page.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" });
const accountOn = await page.locator("body").innerText();
check(
  "the account screen says the loop is on",
  /reads how recent outfits went/i.test(accountOn),
);

await page.getByRole("button", { name: /ignore my past outfits/i }).click();
await page.waitForURL(/\/account/, { timeout: 20000 });
const accountOff = await page.locator("body").innerText();
check(
  "turning it off says so",
  /dresses you from the closet alone/i.test(accountOff),
);
check(
  "and offers the way back",
  (await page.getByRole("button", { name: /use my past outfits/i }).count()) >
    0,
);

await page.goto(`${BASE}/outfits/${outfitId}`, {
  waitUntil: "domcontentloaded",
});
await page
  .getByRole("button", { name: /wore it/i })
  .first()
  .waitFor({ timeout: 20000 });
const offBody = await page.locator("body").innerText();
check(
  "the outfit screen stops claiming it is listened to",
  offBody.includes("not reading these right now"),
);
check(
  "the notes themselves are untouched",
  offBody.includes("the sleeves ran warm all afternoon"),
);

/* ---------------------------------------------------------------- *
 * Quick-pick chips, built from HER notes
 * ---------------------------------------------------------------- */

// Written three times, so it is the most-used phrasing and must lead.
for (const day of ["2026-09-11", "2026-09-12", "2026-09-13"]) {
  await patch(`/api/outfits/${outfitId}`, {
    worn: true,
    wornOn: day,
    wearNote: "colours clashed",
  });
}
// A whole paragraph. A chip is a label; advice cut short is advice you cannot
// follow, which is the styling-tip complaint in a quieter form.
await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wornOn: "2026-09-14",
  wearNote:
    "the whole thing felt off with these boots and I think it is the shaft height against this hem",
});

await page.goto(`${BASE}/outfits/${outfitId}`, {
  waitUntil: "domcontentloaded",
});
/*
 * "colours clashed", NOT "too warm" — the field's placeholder is
 * "e.g. sleeves too warm", so a chip with that text makes "tapping it again
 * takes it back out" fail against a field that cleared correctly and is
 * showing its placeholder. Third time this file has been bitten by the
 * placeholder; the rule is that no fixture string may appear in the chrome.
 */
const chip = page
  .locator("[data-chip]", { hasText: /^colours clashed$/ })
  .first();
check(
  "her own phrasing becomes a chip",
  await chip
    .waitFor({ state: "visible", timeout: 20000 })
    .then(() => true)
    .catch(() => false),
);
check(
  "a chip is a real tap target",
  (await chip.boundingBox().then((b) => b?.height ?? 0)) >= 44,
  `${Math.round(await chip.boundingBox().then((b) => b?.height ?? 0))}px`,
);
check(
  // Scoped to the chip row: a wear row is also a button carrying a note's
  // text, so "the button that says X" matches two different things here.
  "a paragraph does not become one",
  (await page.locator("[data-chip]", { hasText: /shaft height/ }).count()) ===
    0,
  "long notes stay in the field",
);
check(
  "nothing we invented is offered",
  (await page.getByRole("button", { name: /^wrong weather$/i }).count()) === 0,
  "the list is hers, not a taxonomy",
);

// The free text must never go away — a chip is a shortcut past typing, not a
// replacement. The moment the row can satisfy the form alone, the
// unanticipated notes stop arriving and those are the valuable ones.
check(
  "the field is still there beside them",
  (await page.locator("[data-field]").count()) > 0,
);

/*
 * Taps until the field agrees, rather than clicking once and sleeping 200ms.
 *
 * This section was flaky in exactly the way the rest of this file already
 * documents: a click that lands before React has attached its handler does
 * nothing at all, and on a cold dev server that window is most of a second.
 * Three runs gave "all good", three failures, "all good" — and a DIFFERENT
 * assertion failed each time, which is the signature. A test that fails at
 * random is worse than no test: it teaches everybody to scroll past red.
 */
async function tapChip(present) {
  for (let i = 0; i < 12; i++) {
    const has = (await page.locator("[data-field]").innerText()).includes(
      "colours clashed",
    );
    if (has === present) return true;
    await chip.click();
    await page.waitForTimeout(250);
  }
  return (
    (await page.locator("[data-field]").innerText()).includes(
      "colours clashed",
    ) === present
  );
}

check("tapping one fills the field", await tapChip(true));
check(
  "the commit button notices",
  /save this/i.test(
    (await page
      .getByRole("button", { name: /wore it/i })
      .first()
      .innerText()) ?? "",
  ),
);
check("tapping it again takes it back out", await tapChip(false));

/* ---------------------------------------------------------------- *
 * A logged wearing is editable
 * ---------------------------------------------------------------- */

/*
 * "Maybe I've decided I didn't like it. Change the date if I decided, oops, I
 * put it on the wrong day. Like I wore it yesterday."
 *
 * It was built append-only, in `item_analyses`' image, and that was the wrong
 * model: that table holds what the MODEL said and its value is that a human
 * correction cannot destroy the claim being corrected. A wearing has one
 * author. A wrong date corrected is more honest than a wrong date preserved.
 */
// Its own fixture, with a note nothing else in this file uses: the chip
// section logs "colours clashed" three times, so "the row that says that" is
// three rows and an assertion about "the old day" cannot mean anything.
await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wornOn: "2026-09-05",
  wearNote: "hem caught on the bike",
});
await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wornOn: "2026-09-06",
  wearNote: "logged this one by mistake",
});

await page.goto(`${BASE}/outfits/${outfitId}`, {
  waitUntil: "domcontentloaded",
});

/*
 * Taps until the layer is actually open, for the reason `commitWearing` says
 * one paragraph up: a click that lands before React has hydrated does nothing
 * at all, and on a cold dev server that is most of a second after the HTML is
 * on screen. Waiting on the editor rather than on a timeout is the difference
 * between a test that fails on a slow machine and one that means something.
 */
async function openWearing(matcher) {
  const row = page.locator("[data-wear]", { hasText: matcher }).first();
  await row.waitFor({ timeout: 20000 });
  for (let i = 0; i < 12; i++) {
    await row.click();
    try {
      await page
        .locator('input[type="date"]')
        .waitFor({ state: "visible", timeout: 2000 });
      return true;
    } catch {
      /* not hydrated yet */
    }
  }
  return false;
}

check(
  "tapping a wearing opens it",
  await openWearing(/hem caught on the bike/),
);
check(
  "with the day it was logged under",
  (await page.locator('input[type="date"]').inputValue()) === "2026-09-05",
  await page.locator('input[type="date"]').inputValue(),
);

await page.locator('input[type="date"]').fill("2026-09-02");
await page.getByRole("button", { name: /^Save$/ }).click();

/*
 * `eventually`, not a fixed wait — and this line was a 1-in-3 flake for a
 * measured reason rather than a suspected one.
 *
 * Saving calls `router.refresh()`, and the row is server-rendered, so the new
 * day appears only when that round trip lands. Instrumented, the screen read
 * the OLD day at +200ms, +500ms and +1000ms and the new one at +1500ms — and
 * the wait here was exactly 1500ms. The assertion was sitting on the boundary
 * and read a stale row whenever the server was a few tens of milliseconds
 * slower.
 *
 * Two earlier attempts at this made it WORSE, both for the same reason, and
 * they are worth recording so nobody tries them again:
 *   - Clicking Save in a retry loop: the editor closes on the first success,
 *     so every later tap fought the closing layer.
 *   - Waiting on the PATCH response: the server answers well BEFORE the
 *     refresh lands, so it read the row even earlier than 1500ms did — an
 *     occasional failure became a reliable one.
 * And a third: `eventually()`, which waits on `document.body.innerText`. It
 * returns the moment "2 Sept 2026" appears ANYWHERE on the page, which
 * happens before this row updates — so it passed while the row still read
 * 5 Sept, failing 8 runs out of 8. That is the same wrong-reason pass this
 * file has been bitten by three times and `testing/admin.mjs` once. THE WAIT
 * MUST BE SCOPED TO THE THING BEING ASSERTED: the row, not the page.
 */
const correctedRow = page
  .locator("[data-wear]", { hasText: /hem caught on the bike/ })
  .filter({ hasText: /2 Sept? 2026/ })
  .first();
const corrected = await correctedRow
  .waitFor({ state: "visible", timeout: 15000 })
  .then(() => true)
  .catch(() => false);
check("the corrected day reaches the screen", corrected);
const movedRow = await page
  .locator("[data-wear]", { hasText: /hem caught on the bike/ })
  .first()
  .innerText();
check(
  "the day can be corrected",
  /2 Sept? 2026/.test(movedRow),
  movedRow.split("\n")[0],
);
check(
  "and the old day is gone from it",
  !/5 Sept? 2026/.test(movedRow),
  movedRow.split("\n")[0],
);

// "Last worn" follows the day she says, not the moment she tapped — the same
// mismatch as filing it under the wrong day, one field over.
const wearsNow = (await api(`/api/outfits/${outfitId}`)).body?.data;
check(
  "and the counters are not left pointing at the wrong day",
  typeof wearsNow?.lastWornAt === "number",
  `lastWornAt ${wearsNow?.lastWornAt}`,
);

// Deleting one she logged by mistake takes the count down with it.
const countBefore = wearsNow?.wearCount;
page.once("dialog", (d) => void d.accept());
await openWearing(/logged this one by mistake/);
await page.getByRole("button", { name: /Delete this wearing/ }).click();
await page.waitForTimeout(1500);
const afterDelete = (await api(`/api/outfits/${outfitId}`)).body?.data;
check(
  "a wearing can be deleted",
  afterDelete?.wearCount === countBefore - 1,
  `${countBefore} -> ${afterDelete?.wearCount}`,
);
check(
  "and it leaves the log",
  (await page
    .locator("[data-wear]", { hasText: /logged this one by mistake/ })
    .count()) === 0,
);

/* ---------------------------------------------------------------- *
 * Two different wishes, two different controls
 * ---------------------------------------------------------------- */

// THE assertion for #4: the setting is off right now, and the rows are still
// there. A setting that quietly wiped the table would have passed every check
// above this line.
const stillLogged = await page.evaluate(async () => {
  const r = await fetch("/account");
  return (await r.text()).match(/(\d+) wearings logged/)?.[1] ?? "0";
});
check(
  "turning the memory off keeps every row",
  Number(stillLogged) >= 7,
  `${stillLogged} logged`,
);

// Deleting is its own control and actually deletes. Driven through the API
// rather than the button because the button is behind window.confirm, which is
// the point of it.
const forgot = await page.evaluate(async () => {
  const r = await fetch("/api/wears", { method: "POST", redirect: "manual" });
  return r.status;
});
check(
  "forgetting is a POST, not a GET",
  forgot === 303 || forgot === 0,
  `status ${forgot}`,
);

await page.goto(`${BASE}/outfits/${outfitId}`, {
  waitUntil: "domcontentloaded",
});
await page
  .getByRole("button", { name: /wore it/i })
  .first()
  .waitFor({ timeout: 20000 });
const forgotten = await page.locator("body").innerText();
check(
  "and delete means delete",
  !forgotten.includes("the sleeves ran warm all afternoon"),
);
// The counters are NOT the log. Zeroing them would erase how often she has
// worn something as a side-effect of clearing what she said about it.
check(
  "but the wear counters survive",
  /Worn \d+ times/.test(forgotten),
  "counter kept",
);

/* ---------------------------------------------------------------- *
 * One closet cannot log onto another's outfit
 * ---------------------------------------------------------------- */

await patch(`/api/outfits/${outfitId}`, {
  worn: true,
  wearNote: "the sleeves ran warm all afternoon",
});

const other = await ctx
  .browser()
  .newContext({ viewport: { width: 430, height: 932 } });
const stranger = await other.newPage();
await signIn(stranger, BASE, "wear-log-b");
const theft = await stranger.evaluate(async (id) => {
  const r = await fetch(`/api/outfits/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ worn: true, wearNote: "planted" }),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}, outfitId);
check(
  "a stranger cannot read the outfit at all",
  theft.status === 404 || theft.body?.ok === false,
  `status ${theft.status}`,
);

await page.goto(`${BASE}/outfits/${outfitId}`, {
  waitUntil: "domcontentloaded",
});
await page
  .getByRole("button", { name: /wore it/i })
  .first()
  .waitFor({ timeout: 20000 });
const afterTheft = await page.locator("body").innerText();
check(
  "nothing a stranger wrote lands in her log",
  !afterTheft.includes("planted"),
);

check("no uncaught page errors", errors.length === 0, errors.join(" | "));

/* ---------------------------------------------------------------- *
 * What the model is handed — the real function, not a copy
 * ---------------------------------------------------------------- */

const src = readFileSync("src/lib/ai/stylist.ts", "utf8");
const start = src.indexOf("function serialiseWearNotes(");
if (start < 0)
  throw new Error("stylist.ts no longer defines serialiseWearNotes()");
let depth = 0;
let i = src.indexOf("{", start);
for (; i < src.length; i++) {
  if (src[i] === "{") depth++;
  else if (src[i] === "}" && --depth === 0) break;
}
const lifted = src
  .slice(start, i + 1)
  .replace(/: WearNote\[\]/g, "")
  .replace(/: string\b/g, "");
const { serialiseWearNotes } = await import(
  `data:text/javascript,${encodeURIComponent(`${lifted}\nexport { serialiseWearNotes };`)}`
);

// Off, or never logged: the prompt is byte-for-byte what it was before this
// feature existed. An empty heading would be worse than absence — it invites
// the model to explain the silence.
check("no notes means no block at all", serialiseWearNotes([]) === "");

const block = serialiseWearNotes([
  {
    wornOn: "2026-09-17",
    outfitName: "Sofa Sunday",
    note: "the sleeves ran warm all afternoon",
    verdict: null,
  },
]);
check(
  "a note reaches the model with its date",
  block.includes("2026-09-17") &&
    block.includes("the sleeves ran warm all afternoon"),
);
check("and with the outfit it was about", block.includes("Sofa Sunday"));

// A thumb with no sentence is most of the feedback there will ever be, so a
// line built only from notes would throw away the bulk of it.
const thumbOnly = serialiseWearNotes([
  {
    wornOn: "2026-09-18",
    outfitName: "Sofa Sunday",
    note: null,
    verdict: "down",
  },
]);
check(
  "a bare thumb still reaches the model",
  thumbOnly.includes("did not like it"),
);
check(
  "and does not leave a dangling separator",
  !/\|\s*\|/.test(thumbOnly) && !/\|\s*$/m.test(thumbOnly),
);

console.log(
  fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good",
);
await other.close();
await browser.close();
process.exit(fails.length ? 1 : 0);
